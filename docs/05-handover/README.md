# QQBot 文档索引（05-handover）

> 面向两类读者：**第一次接手的人**（先读 ARCHITECTURE）与**要动手改东西的人**（先读 OPERATIONS + CONVENTIONS）。
> 全部文档已于 **2026-12-17** 按 **DSH `0.3.0-rc.3` + 官方 QQ Bot 协议**复核；NapCat/OneBot 栈已彻底移除（只剩 git tag `napcat-final`，决策见 [ADR-014](../04-explanation/decisions/ADR-014-official-qqbot.md)）。

| 文档 | 什么时候读 | 主要内容 |
|---|---|---|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | 想搞懂「消息怎么变成回复」「每个部件是谁的」 | 链路图（QQ 平台 → 出站 WS → 官方插件 → DSH）、一次消息 10 步、三层权限、为什么不再用 NapCat、7 条常见误解、目录索引、**§10 已验证能力清单（每条附证据形态）** |
| [OPERATIONS.md](./OPERATIONS.md) | 要改配置、装插件、排障、回滚、卸载 | 环境事实、改配置三条路、装插件、验证与回滚、**§5.8 官方协议排障清单**、数据与备份、能力线现状、**§10 卸载矩阵与顺序**、发布与上架 |
| [CONVENTIONS.md](./CONVENTIONS.md) | 要改代码、改仓库、提交 | 真源与同步流程、插件开发约定（whale 范本）、测试规范、双轨版本、已知坑清单 |
| [FEATURE-CHECKLIST.md](./FEATURE-CHECKLIST.md) | 要加功能、发版、上架插件 | 可勾选执行清单：查重 → ADR 判据 → 放哪个包 → 测试五类坑 → 文档同步 → 发版顺序 → 收尾 |
| [CHANGE-PLAYBOOK.md](./CHANGE-PLAYBOOK.md) | 要加东西、先查该动哪些文件 | 按变更类型索引（9 类）：文件级清单 + 必加测试 + 常见坑 + 验收命令 |

## 一页速查（最容易搞错的五件事）

1. **群里必须 @ 机器人**：QQ 平台只推送 @ 消息；插件的 `requireMention: false` 只是「收到后不过滤」，**不能让平台多推**。
2. **「这是不是 QQ 会话」靠 preset 判断**：官方插件会话 id 是 `session-<uuid>`（没有前缀），whale 用 `agent.session.header.agentPreset === 'qq'`。写成 `session.meta` 永远拿不到值；而且**恢复会话时 `agent/created` 早于 header 恢复**，所以 whale 会在首个 `pre-step` 再认一次。
3. **preset 不是沙箱**：它只决定「挂哪些插件行」（→ scoped 工具），**遮不住全局工具**。收窄 = whale 用 `deny` 遮掉白名单外的全局工具 + `guard` 执行期兜底，结果 **22 项**。
4. **人格只有一个入口**：大肥鱼人设卡（4497 字）在 preset 的 `persona.prefix`，进系统提示、每轮都在。旧的 `persona.text` 通道已随 `dsh-qq-bot` 移除。
5. **卸 whale 前先改 preset**：把 `im-qqbot.preset` 改成 `standard`，否则每条消息都回「内部错误」。

## 相关但不在本目录

- 工具面细节：[`../03-reference/tool-surface.md`](../03-reference/tool-surface.md)
- preset 契约：[`../03-reference/preset-qq-contract.md`](../03-reference/preset-qq-contract.md)
- 第一次装：[`../01-tutorial/quick-start.md`](../01-tutorial/quick-start.md)
- 迁移与工具面决策：[ADR-014](../04-explanation/decisions/ADR-014-official-qqbot.md) · [ADR-015](../04-explanation/decisions/ADR-015-tool-surface-restrict-semantics.md) · [ADR-022](../04-explanation/decisions/ADR-022-fail-closed-tool-surface.md)
| [qqbot-config.md](../03-reference/qqbot-config.md) | QQBot 全部可配置项（含默认值与现值） | ✅ 现行 |
