# preset `qq` 契约（事实源）

> 谁在用它：官方插件 `im-qqbot` 的 `preset: qq`。
> 定义在哪：`packages/dsh-qq-whale/cordis.patch.yml` 的 `preset-qq` 行（**包内文件，别在 profile 里改**）。
> 工具面为什么不能只靠这张清单 → [ADR-015](../04-explanation/decisions/ADR-015-tool-surface-restrict-semantics.md)。

## 1. 这张 preset 决定什么

| 它决定 | 它不决定 |
|---|---|
| 挂哪些插件行（→ 提供哪些 **scoped 工具**） | 全局工具能不能被看见（那是 whale 的 `deny` 名单） |
| 系统提示里的人格与指令段 | 收发消息、会话映射（官方插件的事） |
| 压缩策略、交互工具 | 准入（OpenID，官方插件的事） |

**一句话**：preset = 「这个会话天生有什么能力」；whale 的 deny = 「宿主多给的东西里，哪些不许它看见」。

## 2. 现行清单（2026-12-17）

| 行 id | 包 | 提供什么 | 备注 |
|---|---|---|---|
| `persona` | `@deepseek-ai/dsh-persona` | 系统提示里的人格段 | `prefix` = 风格锚点 + **大肥鱼人设卡全文（约 4.9k 字）** |
| `agent-instructions` | `@deepseek-ai/dsh-agent-instructions` | 工作区 `AGENTS.md` 注入 | `maxBytes: 65536` |
| `time-context` | `@deepseek-ai/dsh-time-context` | 每回合的时间上下文 | 会往会话里插 pseudo-user 消息 |
| `tool-fs` | `@deepseek-ai/dsh-tool-fs` | `read` `write` `edit` `read_image` | **scoped 注册，`restrict` 遮不掉**；`applyPatch: false`（否则 DSH 0.3 会多出 `apply_patch`） |
| `compaction`（group） | basic / command-compact / tool-result-pruner | 长会话压缩、`/compact` | pruner 阈值 8192 |
| `tool-ask-user` | `@deepseek-ai/dsh-tool-ask-user` | `ask_user_question` | 活人感来源 |
| `tool-todo` | `@deepseek-ai/dsh-tool-todo` | `todo_write` | 允许并行 in-progress |
| `tool-web` | `@deepseek-ai/dsh-tool-web` | `web_search` `web_fetch` | `fetch: true`，搜索超时 60s（ADR-016） |
| `tool-plugin-manager` | `@deepseek-ai/dsh-plugin-manager/tools` | — | **显式 `disabled: true`** |
| `tool-plugin-market` | `@deepseek-ai/dsh-plugin-market/tools` | — | **显式 `disabled: true`** |

评估过但**不启用**：`tool-schedule`（不受 QQ 侧节流约束，怕刷屏）、`tool-jobs`（缺启动工具）、`tool-goal`/planning（群里不可控）、`tool-skill`（收益低）。

## 3. 这份清单产出 8 个 scoped 工具

```
read  write  edit  read_image  ask_user_question  todo_write  web_search  web_fetch
```

它们和 14 个全局工具（`qqbot_send_file`、`qq_voice`、`share_post`、`image_send`、`sticker_manage`、`image_generate`、`memory_*` 8）合起来正好是 QQ 会话能看到的 **22 项**（[工具面](./tool-surface.md)）。

> 想增删这 8 项 → 只能改这张清单（增删插件行或换插件）。`tools.restrict` 对它们**无效**。

## 4. 改这张清单的规矩

1. **改包内文件**，不是 profile；改完重载 `dsh-qq-whale`（关→开）生效。
2. `plugins` 是**完整声明**，不是增量：`[]` 等于「什么插件都不挂」，不会继承 standard。
3. 加插件前先确认它装在 profile 里，否则 preset 激活失败、整张 preset 不可用。
4. **别在这里写收窄逻辑**：`restrict` 需要工具已注册齐全，preset 激活时做不到；收窄归 `lib/agent-guard.js`。
5. 人格卡改了 `persona/whale.md` 之后，要把正文同步进 `persona.prefix`（流程见[安装 §4](../01-tutorial/installation.md)）。

## 5. 相关文档

- [工具面](./tool-surface.md) · [ADR-015](../04-explanation/decisions/ADR-015-tool-surface-restrict-semantics.md)
- [插件清单](./plugin-inventory.md) · [架构说明 §10 已验证能力](../05-handover/ARCHITECTURE.md)
