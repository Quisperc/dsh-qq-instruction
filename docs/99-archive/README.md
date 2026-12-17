# 旧版本文档归档（99-archive）

> 2026-12-17 整理。这里保存 **NapCat/OneBot 时期**或**已被现行实现取代**的文档，仅供考古。
> 这些内容**不是现行事实**；现行入口见 [`../README.md`](../README.md)，操作真源见 [`../05-handover/`](../05-handover/)。

## 归档清单

| 归档文件 | 原路径 | 归档原因 | 现行替代 |
|---|---|---|---|
| [`README-2026-11-napcat.md`](./README-2026-11-napcat.md) | `README.md` | OneBot/NapCat 时期的项目首页，版本/插件/状态全部过时 | 根 [`README.md`](../../README.md) |
| [`CONTRIBUTING-2026-11-napcat.md`](./CONTRIBUTING-2026-11-napcat.md) | `CONTRIBUTING.md` | 旧贡献规范（仓库内 `config/cordis.patch.yml` 为真源、旧插件数量/脚本等） | 根 [`CONTRIBUTING.md`](../../CONTRIBUTING.md)、[`CONVENTIONS.md`](../05-handover/CONVENTIONS.md) |
| [`TODO-2026-11-napcat.md`](./TODO-2026-11-napcat.md) | `TODO.md` | 旧待办（NapCat token、qq-bot 等已不存在的事项） | 根 [`TODO.md`](../../TODO.md) |
| [`02-how-to/add-feature.md`](./02-how-to/add-feature.md) | `docs/02-how-to/add-feature.md` | 旧版加功能教程（以旧配置/旧插件为例） | [`CHANGE-PLAYBOOK.md`](../05-handover/CHANGE-PLAYBOOK.md)、[`FEATURE-CHECKLIST.md`](../05-handover/FEATURE-CHECKLIST.md) |
| [`02-how-to/operate.md`](./02-how-to/operate.md) | `docs/02-how-to/operate.md` | 旧运维页（内容已并入 OPERATIONS） | [`OPERATIONS.md`](../05-handover/OPERATIONS.md) |
| [`02-how-to/sync-assets.md`](./02-how-to/sync-assets.md) | `docs/02-how-to/sync-assets.md` | 旧的 Git↔本地↔网盘同步流程（路径/命令/包数量已过时） | [`CONVENTIONS.md`](../05-handover/CONVENTIONS.md)、[`CHANGE-PLAYBOOK.md`](../05-handover/CHANGE-PLAYBOOK.md) |
| [`03-reference/capability-report.md`](./03-reference/capability-report.md) | `docs/03-reference/capability-report.md` | NapCat 时期端点实测（2026-12-02 已作废） | [`ARCHITECTURE.md` §10](../05-handover/ARCHITECTURE.md)、[`plugin-inventory.md`](../03-reference/plugin-inventory.md) |
| [`03-reference/feature-matrix.md`](./03-reference/feature-matrix.md) | `docs/03-reference/feature-matrix.md` | 旧需求覆盖矩阵（作废） | [`ARCHITECTURE.md` §10](../05-handover/ARCHITECTURE.md)、[`plugin-inventory.md`](../03-reference/plugin-inventory.md) |
| [`03-reference/PLUGIN-SPEC-COMPLIANCE-2026-11-15.md`](./03-reference/PLUGIN-SPEC-COMPLIANCE-2026-11-15.md) | `docs/03-reference/PLUGIN-SPEC-COMPLIANCE.md` | 2026-11-15 的旧版本合规快照（whale 0.14.2 / vault 0.6.0 / voice 0.3.0） | [`docs/README.md`](../README.md) 的版本基线、[`CHANGE-PLAYBOOK.md`](../05-handover/CHANGE-PLAYBOOK.md) |
| [`04-explanation/memory-model.md`](./04-explanation/memory-model.md) | `docs/04-explanation/memory-model.md` | `dsh-soul-md` 四层记忆模型（ADR-005 已否决） | 现行 `meow-memory`（工作区 `QQ_msg/.dsh-meow/memory.db`） |

## 规则

- 原路径保留极短的**跳转页**，历史 ADR / persona 里的旧链接不会 404；跳转页只指向这里和现行替代，不再维护旧内容。
- **ADR 不归档**：`docs/04-explanation/decisions/ADR-001~013` 是历史决策，按 ADR「只增不改」规则留在 `decisions/`，状态见 [`decisions/README.md`](../04-explanation/decisions/README.md)。
- 之后再有旧版本文档，按同样方式移入本目录并登记到上表。
