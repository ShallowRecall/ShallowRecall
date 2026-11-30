//Entrypoint used in place of the image's own (node /metrics/source/app/action/index.mjs)
//
//1. Overwrite the broken plugin files inside the image with the patched versions stored next to this script
//2. Apply the same input defaults as the official composite action
//3. Start the official entrypoint
import fs from "fs/promises"
import paths from "path"
import { fileURLToPath } from "url"

const here = paths.dirname(fileURLToPath(import.meta.url))

//1. Patched files and the image files they replace
const patches = {
  "push-commits.mjs": "source/app/metrics/push-commits.mjs",
  "habits.mjs": "source/plugins/habits/index.mjs",
  "recent.mjs": "source/plugins/languages/analyzer/recent.mjs",
  "achievements_users.mjs": "source/plugins/achievements/list/users.mjs",
  "achievements.graphql": "source/plugins/achievements/queries/achievements.graphql",
}
for (const [from, to] of Object.entries(patches))
  await fs.copyFile(paths.join(here, from), paths.join("/metrics", to))

//2. The official composite action declares every input in action.yml with a `default:` that it passes
//   as-is ("<default-value>" for almost all of them), and the app resolves those to the real defaults
//   found in the plugins metadata. Only the configured inputs are passed to this container, so reproduce
//   that convention with the action.yml shipped in the image.
//   Inputs whose default is a workflow expression (e.g. `${{ github.token }}`) must be passed explicitly.
const action = await fs.readFile("/metrics/action.yml", "utf8")
let input = null
for (const line of action.split("\n")) {
  //Leave the inputs section on the next top-level key
  if ((line.trim()) && (!/^[\s#]/.test(line)) && (line !== "inputs:"))
    break
  //Input declarations are indented by two spaces and have no inline value
  if (/^ {2}[\w.-]+:$/.test(line))
    input = line.trim().slice(0, -1)
  else if ((input) && (/^ {4}default: /.test(line))) {
    const value = line.trim().slice("default: ".length).replace(/^"(.*)"$/, "$1")
    if (!value.startsWith("${{"))
      process.env[`INPUT_${input.toUpperCase()}`] ??= value
  }
}

//3. Official entrypoint
await import("/metrics/source/app/action/index.mjs")
