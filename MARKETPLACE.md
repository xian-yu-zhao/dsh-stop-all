# Community listing: awesome-dsh-plugin

Status of this plugin's listing in the DSH community store
([awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin),
which serves <https://awesome-dsh-plugin.com/> and storefronts such as dsh-market).

## Where we are

| Step | State |
|---|---|
| Public repo with `dsh.bundle.patch` in `package.json` | ✅ `./cordis.patch.yml` on `main` |
| `cordis.patch.yml` present on the default branch | ✅ |
| Real code, not a placeholder | ✅ `lib/`, `client.js`, tests |
| GitHub topic `dsh-plugin` | ✅ (plus `dsh`, `deepseek-harness`, `cordis`, `subagent`, `stop`) |
| Published on npm | ✅ `@xian-yu-zhao/dsh-stop-all@0.2.0` (scoped; `dist-tags.latest` → `0.2.0`, shasum `909d7e6072592f5d65421311d1cde8e55bd054e3`). Unscoped `dsh-stop-all` (last `0.1.1`) is deprecated: `renamed to @xian-yu-zhao/dsh-stop-all — install that instead` |
| GitHub release | ✅ [v0.2.0](https://github.com/xian-yu-zhao/dsh-stop-all/releases/tag/v0.2.0) with attached [prebuilt tarball](https://github.com/xian-yu-zhao/dsh-stop-all/releases/download/v0.2.0/xian-yu-zhao-dsh-stop-all-0.2.0.tgz) (85,340 bytes, SHA-256 `c5c1cb22ab9c7dd2afbf9a73ceaadbf3d814de3179f2757f40dedda438ca9744`, identical to the npm tarball) |
| Registry entry file | ✅ `data/plugins/xian-yu-zhao__dsh-stop-all.yml` on upstream `main`, listed via merged [#19212](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/19212) |
| Storefront icon | ✅ `assets/icon-180.png` (180×180 PNG rasterized from `icon.svg`) |
| Registry update for 0.2.0 | ✅ [#26058](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/26058) open: updates `description.en` and `description.zh` only (one file, `+2/-2`, branch `update-stop-all-0.2.0`) |
| Verdict | ✅ #19212 both checks green. ✅ #26058 `check` run success (all steps green, including stale-fork guard, READMEs match data, awesome-lint and build), `mergeable: true`, `mergeable_state: clean`; awaiting maintainer review/merge |

## History

- **2026-11-29** — initial listing [#19212](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/19212) merged by `fkysly`. The first submission gate failed on repository age only (0.6 days; minimum 1 day), and `regate.yml` turned it green at 2026-11-29 09:34 local without a push.
- **2026-12-24** — 0.2.0 published; description update opened as [#26058](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/26058).

## What is left

Nothing on our side. [#26058](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/26058) is open, mergeable and green; it awaits maintainer review/merge. The description is the only changed content.

## The entry (on the update branch)

`data/plugins/xian-yu-zhao__dsh-stop-all.yml` in the fork
(`xian-yu-zhao/awesome-dsh-plugin`, branch `update-stop-all-0.2.0`):

```yaml
url: https://github.com/xian-yu-zhao/dsh-stop-all
name: xian-yu-zhao/dsh-stop-all
category: session
description:
  en: 'Stop an entire conversation tree in one click, or preview and selectively stop subagents, background jobs, or the current branch. Includes status feedback, safe retries, and smart visibility while preserving queued input and schedules.'
  zh: '一键停止整棵对话树，支持右键预览运行任务，按需停止子代理、后台任务或当前分支。提供停止结果反馈、安全重试及智能显示，保留排队输入和定时任务。'
icon: https://raw.githubusercontent.com/xian-yu-zhao/dsh-stop-all/main/assets/icon-180.png
```

Notes on the fields:

- `category: session` — the plugin controls a conversation (its turn, subagents and their jobs).
- `description.en` is a single line ending with a period; the English text contains `: `, so it stays quoted. Keep `description.en` and `description.zh` in sync on future updates.
- `icon:` points at `assets/icon-180.png`, a 180×180 PNG rasterized from `icon.svg` — the registry only accepts a GitHub-hosted **raster** image, not a vector.
- The `tarball:` field is optional in the current registry rules and is meant for prebuilt packages that cannot install from npm. This entry omits it because the plugin is published on npm and installs from there; the release asset is still available for direct download. `npm:` in an entry is rejected.
- Update only this entry; do not hand-edit the generated READMEs. The registry resolves npm packages from `package.json`'s `repository` field.

## How the update PR was opened

The local `origin` (github.com over git) was unreachable from this machine, so both the repository push and the fork update went through the GitHub REST API using the stored GitHub OAuth credential. The fork's `main` was 1,278 commits behind upstream; instead of syncing it, the update branch was created directly on the fork at upstream `main`'s SHA (`0d4cdaa5b73b9f6e40190c0e0648c9e6737636ce`), then the entry was committed to that branch:

1. `POST /repos/xian-yu-zhao/awesome-dsh-plugin/git/refs` with `ref: refs/heads/update-stop-all-0.2.0` and the upstream `main` SHA.
2. `PUT /repos/xian-yu-zhao/awesome-dsh-plugin/contents/data/plugins/xian-yu-zhao__dsh-stop-all.yml` with the new content, the previous blob SHA, and the update branch.
3. `POST /repos/awesome-dsh-plugin/awesome-dsh-plugin/pulls` with `head: xian-yu-zhao:update-stop-all-0.2.0`, `base: main`.

For a future release, open a fresh branch from the current upstream `main` the same way, update only `data/plugins/xian-yu-zhao__dsh-stop-all.yml`, and check the PR's check run.
