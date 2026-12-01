# QQBot 文档索引（05-handover）

> 面向两类读者：**第一次接手的人**（先读 ARCHITECTURE）与**要动手改东西的人**（先读 OPERATIONS + CONVENTIONS）。
> 三份核心文档已于 **2026-12-01** 按**官方 QQ Bot 协议**重新核对（NapCat/OneBot 已停用，迁移见 [ADR-014](../04-explanation/decisions/ADR-014-official-qqbot.md)）。

| 文档 | 什么时候读 | 主要内容 |
|---|---|---|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | 想搞懂「消息怎么变成回复」「每个部件是谁的」 | 一句话总览、ASCII 链路图（QQ 平台 → 出站 WS → 官方插件 → DSH）、一次消息 10 步、三层权限（AppID / OpenID / preset+whale）、为什么不再用 NapCat、7 条常见误解、目录索引 |
| [OPERATIONS.md](./OPERATIONS.md) | 要改配置、装插件、排障、回滚 | 环境事实表、改配置三条路、手工装插件流程、验证与回滚清单、**故障速查（含 §5.8 官方协议排障清单）**、数据与备份、能力线现状、卸载矩阵 |
| [CONVENTIONS.md](./CONVENTIONS.md) | 要改代码、改仓库、提交 | 真源与同步流程、同步前强制检查、插件开发约定（whale 范本）、测试规范、双轨版本、已知坑清单 |
| [FEATURE-CHECKLIST.md](./FEATURE-CHECKLIST.md) | **要加功能、发版、上架插件** | 可勾选执行清单：动手前查重 → ADR 判据 → 放哪个包 → 测试五类坑 → 文档六处同步 → 发版顺序 → 配置与权限 → 收尾命令 |
| [CHANGE-PLAYBOOK.md](./CHANGE-PLAYBOOK.md) | **要加东西、先查该动哪些文件** | 按变更类型索引的处理手册（9 类）：文件级清单 + 必加测试 + 常见坑 + 验收命令 |

## 一页速查（最容易搞错的四件事）

1. **群里必须 @ 机器人**：QQ 平台只推送 @ 消息（除非申请「全量群消息」）；插件的 `requireMention: false` 只是「收到后不过滤」，**不能让平台多推**。
2. **「这是不是 QQ 会话」靠 preset 判断**：官方插件的会话 id 是 `session-<uuid>`（没有 `qqbot-` 前缀），whale 用 `agent.session.header.agentPreset === 'qq'` 识别。写成 `session.meta` 永远拿不到值。
3. **preset 不是沙箱**：它只决定「挂哪些插件行」，不收窄全局注册的工具；真正收窄靠 `dsh-qq-whale` 的 `tools.guard()`（执行期）+ `tools.restrict()`（可见面），白名单 **15 项**。
4. **人格现状是缺口**：旧 `dsh-qq-bot.persona.text` 的首轮注入机制随旧插件消失；大肥鱼人设卡（约 4.5k 字）**尚未迁移**，待写进官方插件的 `groupPrompt` / `directPrompt`。

## 相关但不在本目录

- 工具面细节：[`../03-reference/tool-surface.md`](../03-reference/tool-surface.md)
- 迁移决策与执行结果：[`../04-explanation/decisions/ADR-014-official-qqbot.md`](../04-explanation/decisions/ADR-014-official-qqbot.md)
- 文档真源仓库（含 ADR、教程、参考）：`/data/dsh/home/QQBotV2/dsh-qq-instruction`
