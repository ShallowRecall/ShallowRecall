# metrics 插件补丁

[`../workflows/metrics.yml`](../workflows/metrics.yml) 没有直接使用官方 action `lowlighter/metrics`，
而是运行它的预构建镜像 `ghcr.io/lowlighter/metrics:v3.34-beta`，并用本目录的文件覆盖镜像里已经失效的几个插件文件。

## 为什么需要补丁

上游 [lowlighter/metrics](https://github.com/lowlighter/metrics) 自 2023-12 起没有再发布，之后 GitHub 改了两处接口，
`habits`（编码习惯）和 `achievements`（成就徽章）两个插件随之失效。工作流设了 `plugins_errors_fatal: no`，
所以整体显示成功，只是卡片里对应位置显示 `Unexpected error`：

- **Events API 的 PushEvent 不再带 `commits` 数组**（本仓库 2026-10-16 的运行开始报错；`payload` 只剩 `before`、`head`、`push_id`、`ref`、`repository_id`）。
  `habits` 用 `payload.commits.flatMap(...)` 取提交，拿到 `undefined` 后解构崩溃：
  `Cannot destructure property 'author' of 'undefined'`。它依赖的语言分析器 `RecentAnalyzer` 是同样的写法。
- **Projects (classic) 已下线**。`achievements` 的 GraphQL 查询还在请求 `user.projects`，GitHub 直接返回 `NOT_FOUND`：
  `Projects (classic) is being deprecated in favor of the new Projects experience`。

`habits` 恢复后顺带暴露了第三个上游 bug（与接口变更无关，之前被报错盖住了）：

- **登录名含大写字母时，`RecentAnalyzer` 把自己的事件全过滤掉**。它用 `filters.text(actor.login, [this.login])` 判断事件是否属于本人，
  一边转成了小写、一边保留原样，`ShallowRecall` 永远匹配不上，语言统计恒为空，卡片上只剩一个空标题 `Language activity`。

## 文件一览

补丁基于镜像 `v3.34-beta` 内的文件。该镜像构建于 2023-09-12，对应上游 commit [`0749611`](https://github.com/lowlighter/metrics/commit/0749611)
（版本号 `3.34.0-beta` 吻合；它与 action 的 `latest` 分支之间只差 `lines` 插件和 package.json，被补丁的文件完全一致）。

| 文件 | 镜像内对应的路径 | 作用 |
| --- | --- | --- |
| `run.mjs` | 无（替代镜像的 ENTRYPOINT） | 容器入口：覆盖下面的文件、补齐未设置的默认配置，再启动官方入口 |
| `push-commits.mjs` | `source/app/metrics/push-commits.mjs`（新增） | 公共函数：PushEvent 没有 `commits` 时，用 compare 接口取回该次 push 的提交 |
| `habits.mjs` | `source/plugins/habits/index.mjs` | 改为调用 `pushCommits()`，其余与上游一致 |
| `recent.mjs` | `source/plugins/languages/analyzer/recent.mjs` | 改为调用 `pushCommits()`，修掉语言分析器里的同一处写法；并把事件归属判断改为忽略大小写 |
| `achievements.graphql` | `source/plugins/achievements/queries/achievements.graphql` | 去掉对 `projects` 字段的查询 |
| `achievements_users.mjs` | `source/plugins/achievements/list/users.mjs` | 去掉依赖该字段的 `Manager` 成就 |

`run.mjs` 里有一张「补丁文件 → 镜像内路径」的对照表，新增或删除补丁时同步改那里。

### push-commits.mjs 的取舍

- 每次 push 用 `GET /repos/{owner}/{repo}/compare/{before}...{head}` 取提交，最多保留最近 20 个（与旧 `payload.commits` 的上限一致），
  所以请求量与插件原本的设计相当。
- 新建的分支（`before` 全 0）改为和仓库默认分支比较；没有共同祖先（强推过的分支）退回取 `head` 最近的提交；
  实在取不到的 push 直接跳过，不让整个插件失败。
- 结果按 `仓库:before:head` 缓存，`habits` 和语言分析器处理同一批事件时只请求一次。

## 代价与局限

- 镜像标签在 `metrics.yml` 里写死为 `v3.34-beta`（官方 action 的 `@latest` 实际拉取的就是它）。
  补丁是针对这个版本写的，换镜像前需要重新对照上游源码。
- 每次运行会多用一次 `actions/checkout`（为了取出本目录），大约 2 秒。
- `habits` 恢复工作后会真的去拉每个提交的 diff（本账号近两周约 300 个提交、12,000 个文件），
  整个工作流比插件报错时慢几分钟，属于正常现象。

## 上游修好之后

把 `metrics.yml` 里的 `Generate GitHub metrics` 步骤改回 `uses: lowlighter/metrics@latest` 加原来的 `with:` 配置，
然后删掉本目录即可。
