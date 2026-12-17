# 文档索引

> 按 **Diátaxis 四象限**组织。找东西前先判断你在干什么。
> **操作类问题只有一个真源：`05-handover/`。** 其它地方读到冲突，以 05 为准。
> 旧版本文档已归档到 [`99-archive/`](./99-archive/README.md)，只作考古。

| 你在… | 去哪 | 真源？ |
|---|---|---|
| 第一次接手 / 换人 / 换 Agent | [`05-handover/`](./05-handover/) | ✅ **唯一操作真源** |
| 第一次装一台机器 | [`01-tutorial/quick-start.md`](./01-tutorial/quick-start.md) → [`installation.md`](./01-tutorial/installation.md) | ✅ |
| 换机器 / 换机器人 | [`01-tutorial/migrate.md`](./01-tutorial/migrate.md) | ✅ |
| 干活中，要解决一个具体问题 | [`05-handover/CHANGE-PLAYBOOK.md`](./05-handover/CHANGE-PLAYBOOK.md) + [`FEATURE-CHECKLIST.md`](./05-handover/FEATURE-CHECKLIST.md) | ✅（旧 `02-how-to/` 已归档） |
| 查字段、查参数、查结论 | `03-reference/` | ✅ 现行 |
| 想知道为什么这么设计 | `04-explanation/` | ✅ 解释层，不含操作 |
| 找旧版本时期的文档 | [`99-archive/README.md`](./99-archive/README.md) | 🕚 仅考古 |

**版本基线（2026-12-17）**：DSH `0.3.0-rc.3`（兼容范围 `>=0.2.2-rc.5 <0.4.0`） · 官方 QQ Bot 协议 `@tencent-connect/dsh-qqbot 0.5.6` · `dsh-qq-whale 0.21.0` · `dsh-qq-core 0.1.2` · `dsh-qq-share 0.1.4` · `dsh-qq-image 0.3.1` · `dsh-qq-voice 0.5.1` · `dsh-qq-vault 0.7.2` · `meow-memory 0.35.x`。
读到与这行不符的版本号，以这行为准。旧的 NapCat/OneBot 通道**已彻底移除**，只留在 git tag `napcat-final` 里（决策见 [ADR-014](./04-explanation/decisions/ADR-014-official-qqbot.md)）。
**REST/token 统一域**：`https://api.bot.qq.com`（官方插件 0.5.6 与 `dsh-qq-core 0.1.2` 一致；旧 `api.sgroup.qq.com` 仍通但属遗留域）。

**状态标记**：✅ 现行 · 📖 参考 · 🕚 历史（内容已归档，仅保留跳转）

---

## 05-handover —— 接手（先读这里）

| 文档 | 什么时候读 | 状态 |
|---|---|---|
| [`ARCHITECTURE.md`](./05-handover/ARCHITECTURE.md) | **纯小白先读这篇**：链路图、各部件职责、一次消息 10 步、三层权限、为什么不用 NapCat、常见误解、**§10 已验证能力清单（含证据形态）** | ✅ 现行（2026-12-17） |
| [`OPERATIONS.md`](./05-handover/OPERATIONS.md) | 改配置 / 装插件 / 热重载 / 验证 / 回滚 / **§5.8 官方协议排障清单** / 能力线现状 / **§10 卸载矩阵与卸载顺序** / 发布与上架（§11） | ✅ **操作唯一真源**（2026-12-17） |
| [`CONVENTIONS.md`](./05-handover/CONVENTIONS.md) | 真源与同步流程、插件开发约定、测试规范、已知坑清单 | ✅ 现行 |
| [`README.md`](./05-handover/README.md) | 三份文档的分工与阅读顺序 | ✅ 现行 |
| [`FEATURE-CHECKLIST.md`](./05-handover/FEATURE-CHECKLIST.md) | 加功能 / 发版本 / 上架前的可勾选清单 | ✅ 现行 |
| [`CHANGE-PLAYBOOK.md`](./05-handover/CHANGE-PLAYBOOK.md) | 按变更类型查「该动哪些文件」 | ✅ 现行 |

---

## 01-tutorial —— 教程（跟着做能完成一件事）

| 文档 | 内容 | 状态 |
|---|---|---|
| [`quick-start.md`](./01-tutorial/quick-start.md) | **15 分钟从零到「私聊一句它回一句」**：q.qq.com 建机器人 → 装插件 → 最小配置 → 三步验证 | ✅ **推荐入口** |
| [`installation.md`](./01-tutorial/installation.md) | 完整安装：六个自研包（5 插件 + core 底座）、三段配置、人格卡同步流程、自检清单、**卸载顺序** | ✅ 现行（2026-12-17） |
| [`migrate.md`](./01-tutorial/migrate.md) | 换机器：导出四样东西 → 新机装 → 导入 → 六项检查 → 回滚 | ✅ 现行 |

---

## 02-how-to —— 旧指南（已归档）

> 2026-12-17 起，OneBot 时期的指南已归档到 [`99-archive/02-how-to/`](./99-archive/02-how-to/)；原路径只留跳转页。现行做法见 [`CHANGE-PLAYBOOK.md`](./05-handover/CHANGE-PLAYBOOK.md)、[`FEATURE-CHECKLIST.md`](./05-handover/FEATURE-CHECKLIST.md)、[`CONVENTIONS.md`](./05-handover/CONVENTIONS.md)。

| 旧文档 | 原路径 | 现状 |
|---|---|---|
| [`add-feature.md`](./02-how-to/add-feature.md) | 加功能路线 | 🕚 已归档 |
| [`sync-assets.md`](./02-how-to/sync-assets.md) | Git↔本地↔网盘同步 | 🕚 已归档 |
| [`operate.md`](./02-how-to/operate.md) | 旧运维页 | 🕚 已归档 |

---

## 03-reference —— 参考（查事实）

| 文档 | 查什么 | 状态 |
|---|---|---|
| [`tool-surface.md`](./03-reference/tool-surface.md) | **QQ 会话能用哪些工具**：22 项（scoped 8 + 全局 14）、`restrict` 只遮全局的语义、语音两步、guard 与 deny 分工 | ✅ 现行（2026-12-17） |
| [`whale-guard.md`](./03-reference/whale-guard.md) | **whale 守门机制**：识别时序、guard 与 restrict 两层、CORE/OPTIONAL 白名单、热更新、卸载顺序、排障清单、代码地图 | ✅ 现行（2026-12-17） |
| [`preset-qq-contract.md`](./03-reference/preset-qq-contract.md) | preset `qq` 挂了哪些插件、产出哪 8 个 scoped 工具、改清单的规矩 | ✅ 现行（2026-12-17） |
| [`plugin-inventory.md`](./03-reference/plugin-inventory.md) | 六个自研包各管什么、怎么查已装、哪些包不该再出现 | ✅ 现行（2026-12-17） |
| [`qqbot-config.md`](./03-reference/qqbot-config.md) | QQBot 全部可配置项（含默认值与现值） | ✅ 现行 |
| [`tts.md`](./03-reference/tts.md) | 语音（`qq_voice`）参数与发送分工的当前指针 | ✅ 现行 |

---

## 04-explanation —— 解释（为什么）

| 文档 | 讲什么 | 状态 |
|---|---|---|
| [`design-rationale.md`](./04-explanation/design-rationale.md) | 设计理念：定位、分层、原则、为什么不再自建桥接层 | ✅ 现行 |
| [`decisions/`](./04-explanation/decisions/) | ADR 架构决策记录（只增不改） | 📚 状态见 [`decisions/README.md`](./04-explanation/decisions/README.md) |

旧的 `dsh-soul-md` 记忆模型已归档：[`99-archive/04-explanation/memory-model.md`](./99-archive/04-explanation/memory-model.md)。

---

## 99-archive —— 旧版本文档

[`99-archive/README.md`](./99-archive/README.md) 列出全部归档：旧版 README/CONTRIBUTING/TODO、OneBot 时期的指南、已作废的能力报告/需求矩阵、旧记忆模型、旧版合规快照。**仅供考古，不是现行事实**。

---

## 其它目录

| 目录 | 内容 |
|---|---|
| [`../packages/`](../packages/) | 自研包：`dsh-qq-core`（共享底座）、`dsh-qq-whale`（preset + 人设卡 + 工具面 + 归组）、`dsh-qq-share`（推文 → 原生媒体）、`dsh-qq-image`（发图/图库/生图）、`dsh-qq-voice`（TTS 合成落盘）、`dsh-qq-vault`（逐项备份/恢复） |
| [`../market/`](../market/) | 插件市场索引：`index.json`（format 1）+ 托管/发版说明；GitHub Pages 从 `main` 自动构建 |
| [`../scripts/`](../scripts/) | `verify-official`、`verify-live`（真机自检，1Panel 需代理令牌）、`make-market-index`、`push-all`、`rebuild-qq-session` 等 |
| [`../persona/`](../persona/) | 人格卡真源 `whale.md`（大肥鱼） |
