//Resolve the commits of push events when the Events API omits them
//
//GitHub stopped returning the `commits` array in PushEvent payloads (the `size` and `distinct_size`
//fields disappeared with it), so `payload.commits` is now undefined and every code path that assumed
//its presence crashes when destructuring it.
//When the field is missing, the commits are recovered with the compare API.
//
//Returned objects mimic the legacy payload shape: { sha, author, committer, message, distinct, url }

/**Maximum number of commits kept per push (matches the legacy payload limit) */
const LIMIT = 20

/**All-zero sha used by GitHub as the previous tip of newly created refs */
const EMPTY_SHA = /^0+$/

/**Convert a commit returned by the REST API to the legacy payload shape */
function legacy({sha, commit: {author, committer, message}, url}) {
  return {sha, author: {email: author.email, name: author.name}, committer: {email: committer.email, name: committer.name}, message, distinct: true, url}
}

/**Resolve the commits of a single push event */
async function resolve({rest, limit, name, payload}) {
  const [owner, repo] = name.split("/")

  //Newly created ref: compare against the default branch to keep only its own commits
  let base = payload.before
  if (EMPTY_SHA.test(`${base}`)) {
    if (!pushCommits.branches.has(name))
      pushCommits.branches.set(name, (await rest.repos.get({owner, repo})).data.default_branch)
    base = pushCommits.branches.get(name)
  }

  try {
    const {data} = await rest.repos.compareCommits({owner, repo, base, head: payload.head, per_page: 100})
    return data.commits.slice(-limit).map(legacy)
  }
  catch (error) {
    //Unrelated histories (e.g. a force-pushed branch): fall back to the latest commits reachable from the new tip
    console.debug(`metrics/push-commits > compare failed for ${name} (${error})`)
    return (await rest.repos.listCommits({owner, repo, sha: payload.head, per_page: limit})).data.map(legacy)
  }
}

/**Resolve the commits of each push event */
export async function pushCommits(events, {rest, limit = LIMIT} = {}) {
  //Results are shared between callers since the same events are usually analyzed more than once
  const cache = pushCommits.cache
  return (await Promise.allSettled(events.map(async ({repo: {name}, payload}) => {
    //Legacy payload, nothing to do
    if (Array.isArray(payload.commits))
      return payload.commits
    if (!payload?.head)
      return []
    const key = `${name}:${payload.before}:${payload.head}`
    if (!cache.has(key))
      cache.set(key, resolve({rest, limit, name, payload}).catch(error => {
        cache.delete(key)
        throw error
      }))
    return cache.get(key)
  })))
    //Drop pushes that could not be resolved rather than failing the whole plugin
    .flatMap(({status, value}) => status === "fulfilled" ? value : [])
}
pushCommits.cache = new Map()
pushCommits.branches = new Map()
