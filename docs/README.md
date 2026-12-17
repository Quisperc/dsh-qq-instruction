# 文档索引

> 按 **Diátaxis 四象限**组织。找东西前先判断你在干什么。
> **操作类问题只有一个真源：`05-handover/`。** 其它地方读到冲突，以 05 为准。

| 你在… | 去哪 | 真源？ |
|---|---|---|
| 第一次接手 / 换人 / 换 Agent | [`05-handover/`](./05-handover/) | ✅ **唯一操作真源** |
| 第一次装一台机器 | [`01-tutorial/quick-start.md`](./01-tutorial/quick-start.md) → [`installation.md`](./01-tutorial/installation.md) | ✅ |
| 换机器 / 换机器人 | [`01-tutorial/migrate.md`](./01-tutorial/migrate.md) | ✅ |
| 干活中，要解决一个具体问题 | `02-how-to/` | ⚠️ 多数已并入 05，见标记 |
| 查字段、查参数、查结论 | `03-reference/` | ✅ 现行（历史项已标注） |
| 想知道为什么这么设计 | `04-explanation/` | ✅ 解释层，不含操作 |

**版本基线（2026-12-17）**：DSH `0.3.0-rc.3`（兼容范围 `>=0.2.2-rc.5 <0.4.0`） · 官方 QQ Bot 协议 `@tencent-connect/dsh-qqbot 0.5.6` · `dsh-qq-whale 0.21.0` · `dsh-qq-core 0.1.1` · `dsh-qq-share 0.1.4` · `dsh-qq-image 0.3.1` · `dsh-qq-voice 0.5.1` · `dsh-qq-vault 0.7.2` · `meow-memory 0.35.x`。
读到与这行不符的版本号，以这行为准。旧的 NapCat/OneBot 通道**已彻底移除**，只留在 git tag `napcat-final` 里（决策见 [ADR-014](./04-explanation/decisions/ADR-014-official-qqbot.md)）。

**状态标记**：✅ 现行 · 📖 参考 · 🕚 历史（内容作废，仅保留链接或考古价值）

---

## 05-handover —— 接手（先读这里）

| 文档 | 什么时候读 | 状态 |
|---|---|---|
| [`ARCHITECTURE.md`](./05-handover/ARCHITECTURE.md) | **纯小白先读这篇**：链路图、各部件职责、一次消息 10 步、三层权限、为什么不用 NapCat、常见误解、目录索引、**§10 已验证能力清单（含证据形态）** | ✅ 现行（2026-12-02） |
| [`OPERATIONS.md`](./05-handover/OPERATIONS.md) | 改配置 / 装插件 / 热重载 / 验证 / 回滚 / **§5.8 官方协议排障清单** / 紧急静音 / 成本 / 能力线现状 / **§10 卸载矩阵与卸载顺序** / 发布与上架（§11） | ✅ **操作唯一真源**（2026-12-02） |
| [`CONVENTIONS.md`](./05-handover/CONVENTIONS.md) | 真源与同步流程、插件开发约定、测试规范、已知坑清单 | ✅ 现行 |
| [`README.md`](./05-handover/README.md) | 三份文档的分工与阅读顺序 | ✅ 现行 |
| [`FEATURE-CHECKLIST.md`](./05-handover/FEATURE-CHECKLIST.md) | 加功能 / 发版本 / 上架前的可勾选清单 | ✅ 现行 |
| [`CHANGE-PLAYBOOK.md`](./05-handover/CHANGE-PLAYBOOK.md) | 按变更类型查「该动哪些文件」 | ✅ 现行 |

---

## 01-tutorial —— 教程（跟着做能完成一件事）

| 文档 | 内容 | 状态 |
|---|---|---|
| [`quick-start.md`](./01-tutorial/quick-start.md) | **15 分钟从零到「私聊一句它回一句」**：q.qq.com 建机器人 → 装插件 → 最小配置 → 三步验证 | ✅ **推荐入口**（2026-12-02 重写） |
| [`installation.md`](./01-tutorial/installation.md) | 完整安装：六个自研包（5 插件 + core 底座）、三段配置、人格卡同步流程、自检清单、**卸载顺序** | ✅ 现行（2026-12-17 复核） |
| [`migrate.md`](./01-tutorial/migrate.md) | 换机器：导出四样东西 → 新机装 → 导入 → 六项检查 → 回滚 | ✅ 现行（2026-12-02 重写） |

---

## 02-how-to —— 指南（解决一个具体问题）

| 文档 | 什么时候看 | 状态 |
|---|---|---|
| [`add-feature.md`](./02-how-to/add-feature.md) | 要加新功能：决策树 + 工具骨架 + 上线顺序 | ✅ 有效 |
| [`sync-assets.md`](./02-how-to/sync-assets.md) | Git ↔ 本地 ↔ 网盘三层同步、密钥风险与脱敏处置 | ✅ 有效（与 `CONVENTIONS.md` §1–2 有重叠，以 05 为准） |
| [`operate.md`](./02-how-to/operate.md) | 旧的运维页 | 🚚 只剩跳转页，内容并入 `05-handover/OPERATIONS.md` |

---

## 03-reference —— 参考（查事实）

| 文档 | 查什么 | 状态 |
|---|---|---|
| [`tool-surface.md`](./03-reference/tool-surface.md) | **QQ 会话能用哪些工具**：22 项（scoped 8 + 全局 14）、`restrict` 只遮全局的语义、语音两步、guard 与 deny 分工 | ✅ 现行（2026-12-17） |
| [`whale-guard.md`](./03-reference/whale-guard.md) | **whale 守门机制**：识别时序、guard 与 restrict 两层、CORE/OPTIONAL 白名单、热更新、卸载顺序、排障清单、代码地图 | ✅ 现行（2026-12-02） |
| [`preset-qq-contract.md`](./03-reference/preset-qq-contract.md) | preset `qq` 挂了哪些插件、产出哪 8 个 scoped 工具、改清单的规矩 | ✅ 现行（2026-12-17 更新） |
| [`plugin-inventory.md`](./03-reference/plugin-inventory.md) | 六个自研包各管什么、怎么查已装、哪些包不该再出现 | ✅ 现行（2026-12-17 更新） |
| [`PLUGIN-SPEC-COMPLIANCE.md`](./03-reference/PLUGIN-SPEC-COMPLIANCE.md) | 三个自有插件对 DSH 插件规范的逐条合规矩阵 | ✅ 有效（2026-11-15） |
| [`capability-report.md`](./03-reference/capability-report.md) | —（旧端点实测，内容已删） | 🕚 历史：仅保留跳转，供历史 ADR 链接 |
| [`feature-matrix.md`](./03-reference/feature-matrix.md) | —（旧需求覆盖矩阵，内容已删） | 🕚 历史：同上 |

---

## 04-explanation —— 解释（为什么）

| 文档 | 讲什么 | 状态 |
|---|---|---|
| [`design-rationale.md`](./04-explanation/design-rationale.md) | 设计理念：定位、分层、三条不可让渡原则、为什么不再自建桥接层 | ✅ 现行（2026-12-02 重写） |
| [`memory-model.md`](./04-explanation/memory-model.md) | 旧的 `dsh-soul-md` 四层记忆模型 | 🕚 已过期：ADR-005 否决 soul-md，现用 `meow-memory`（`QQ_msg/.dsh-meow/`） |
| [`decisions/`](./04-explanation/decisions/) | ADR 架构决策记录（只增不改） | 📚 **ADR-001~013 = 历史**（现行见 ADR-014/015）；ADR-014 迁移、ADR-015 工具面语义 = ✅ 现行 |

---

## 其它目录

| 目录 | 内容 |
|---|---|
| [`../packages/`](../packages/) | 自研插件：`dsh-qq-whale`（preset + 人设卡 + 工具面 + 归组）、`dsh-qq-core`（传输底座，ADR-018）、`dsh-qq-share`（推文 → 原生媒体流，ADR-017）、`dsh-qq-image`（发图/图库/生图，ADR-018）、`dsh-qq-voice`（TTS 合成落盘）、`dsh-qq-vault`（逐项备份/恢复） |
| [`../market/`](../market/) | 插件市场索引：`index.json`（format 1）+ 托管/发版手册 |
| [`../scripts/`](../scripts/) | `install-whale`、`verify-live`（真机自检）、`make-market-index`、`push-all`、换机三件套 |
| [`../persona/`](../persona/) | 人格卡真源 `whale.md`（大肥鱼，4497 字） |
| [qqbot-config.md](03-reference/qqbot-config.md) | QQBot 全部可配置项（含默认值与现值） | ✅ 现行 |
