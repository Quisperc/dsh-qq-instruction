# ADR-021：DSH 0.3.0-rc.2 升级适配（只动自研插件）

- 状态：已落地（待升级后真机验收）
- 日期：2026-12-17
- 目标：用户把本机 DSH 从 `0.2.2-rc.5` 升级到 `0.3.0-rc.2` 之前，把**自研插件**调到目标版本可用

## 背景

升级前需要确认 0.2.2-rc.5 → 0.3.0-rc.2 之间的 DSH 破坏性变更是否会打到我们的六个自研包：

`dsh-qq-core` / `dsh-qq-whale` / `dsh-qq-share` / `dsh-qq-image` / `dsh-qq-voice` / `dsh-qq-vault`。

用户明确边界：**只更新 QBot 的自研插件，不更新其他提供商的插件**；若第三方 profile 插件被改动，必须恢复。

## 相关升级指南（0.2.2-rc.5 → 0.3.0-rc.2）

逐条核对后，只有下面几项可能命中我们：

| 指南 | 是否命中 | 处理 |
|---|---|---|
| `v0.2.3-alpha.2/tool-registry-roots` | 命中 · whale 读工具清单 | `tools.definitions(scope)` → `tools.getAll(scope)`；0.2.2 保留 `definitions` 兜底 |
| `v0.2.3-alpha.2/apply-patch-default-on` | 命中 · preset 的 `tool-fs` | 显式 `applyPatch: false`，守住 22 项工具面 |
| `v0.2.3-alpha.2/react-19-client-runtime` | 未命中 · 客户端无移除 API | 三个带 client 的包只用 `React.createElement/useState/useEffect` |
| `v0.2.3-alpha.4/agent-creation-registry` | 未命中 · 不改代码 | 我们读 `ctx.get('agents').list()` 与 `agent/created`，目标版本仍保留 |
| `v0.2.3-alpha.3/tool-call-parent` | 未命中 | 工具不读 `exec.parent` |
| `v0.3.0-rc.1/cua-bundle-retired`、`v0.3.0-alpha.1/client-ui-rewind-removed` | 未命中 | profile 未使用这些 bundle |
| `v0.2.3-alpha.1/node-24-22-3` | 命中 · 环境要求 | 六个包 `engines.node` 对齐 `^24.22.3 || >=26.13.1` |

另外抽查了目标版本源码仍存在：`session.header`、`agent/pre-step`、`tools.register/guard/restrict`、
`defineTool`、`webServer` 路由、`configForms`、`plugins.bundle.config`、`ctx.agents.list()`、
`workspaceRegistry.attachSession()`。这些没有改代码。

## 决策

1. **兼容范围放宽到 `<0.4.0`**：六个包的 `engines.dsh`（及 `dsh.compatibility.dsh`）统一为
   `>=0.2.2-rc.5 <0.4.0`。保留 `0.2.2-rc.5` 下限是因为升级发生在用户操作之后：调整期间
   当前运行实例仍能通过兼容性预检，升级后 `0.3.0-rc.2` 也在范围内。
2. **whale 的 `namesOf()` 双形态**：优先 `tools.getAll(scope)`，没有时退回
   `tools.definitions(scope)`。理由同上：同一份代码要同时跑在升级前/后的宿主上；
   目标版本的 `getAll(scope)` 语义与旧的 `definitions(scope)` 一致（按 scope 解析注册与限制）。
3. **`tool-fs.applyPatch: false`**：0.2.3-alpha.2 起 `applyPatch` 默认取 `edit` 的值；
   不显式关掉会多出 `apply_patch`，工具面从 22 变 23，且它不在 `allowTools` 里。
   这是配置值，不是补丁。
4. **voice 同步注册**：把 `@deepseek-ai/dsh-tools` 从异步 `import()` 改为静态 import，
   在 `apply()` 内立即 `registerTool`。异步 IIFE 在 bundle 热重载时可能落到已失效的 ctx；
   这是 2026-12-06 踩过的坑，与 DSH 0.3 无关但一并在本版修掉，并补单测锁住。
5. **只改自研插件**：`dsh-cost-meter`、`dshmarket`、`dsh-relay`、`dsh-workspace-gate`、
   `dsh-prompt-lab`、`@perrylink/dsh-github` 以及官方 `@tencent-connect/dsh-qqbot` 保持原版本。
   之前误动过的第三方 profile 目录已从备份恢复；误装的 `dsh-github-bot` 已移除。

## 为什么不顺便升级第三方插件

用户明确要求不升级其他提供商。第三方插件是否兼容 0.3 由各自维护者负责；本仓库只保证
自研插件不成为升级阻塞。若升级后第三方插件出问题，按各自 changelog 单独处理，不混进本次变更。

## 验证

- 自研包单测：whale 76 / vault 94 / voice 81 / share 75 / image 26，全部 0 fail
- `npm run verify:official`：15 项全过；真机 QQ 会话 `session-69924a19…` 的
  `request/header.tools` 长度 = 22，且不含 `apply_patch`
- 目标版本源码核对：以上保留 API 均在；`tools.getAll(scope)` 在 `dsh-tools 0.3.0-rc.2` 已实现
- 未做：真正升级 DSH。升级后必须重跑 `npm run verify:official`，并确认 QQ 群/私聊各跑通一轮

## 回滚

- 代码：`git revert` 本次提交即可；所有变更都在自研包与 docs/scripts 内
- profile：用户配置与第三方插件未改；若升级后需回滚 DSH，插件兼容范围仍覆盖 `0.2.2-rc.5`
