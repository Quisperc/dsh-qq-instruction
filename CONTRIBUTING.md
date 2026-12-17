# 贡献规范（入口）

> 本文件是贡献入口；操作、架构与细节的现行真源在 [`docs/05-handover/`](docs/05-handover/)。
> 发现别处与 05-handover 冲突时，以 05-handover 为准，并顺手修掉过期处。

## 0. 动手前先读

1. [`README.md`](README.md) —— 项目是什么、当前版本基线。
2. [`docs/05-handover/ARCHITECTURE.md`](docs/05-handover/ARCHITECTURE.md) —— 链路与部件职责。
3. [`docs/05-handover/OPERATIONS.md`](docs/05-handover/OPERATIONS.md) —— 操作唯一真源（配置、热重载、排障、回滚、发布）。
4. [`docs/05-handover/CONVENTIONS.md`](docs/05-handover/CONVENTIONS.md) —— 开发约定、测试与已知坑。
5. [`docs/05-handover/CHANGE-PLAYBOOK.md`](docs/05-handover/CHANGE-PLAYBOOK.md) + [`FEATURE-CHECKLIST.md`](docs/05-handover/FEATURE-CHECKLIST.md) —— 按变更类型查要动哪些文件、怎么验收。
6. [`TODO.md`](TODO.md) 与最近几条 [`CHANGELOG.md`](CHANGELOG.md)。
7. [`docs/04-explanation/decisions/README.md`](docs/04-explanation/decisions/README.md) 最新两篇 ADR。

## 1. 真源、范围与红线

- **Git 是真源**：`github.com/Quisperc/dsh-qq-instruction`（公开）；CNB 是镜像。本机工作副本的 `gh` remote 指向 GitHub、`origin` 指向 CNB；推送用 `GITHUB_TOKEN=… CNB_TOKEN=… bash scripts/push-all.sh`（令牌只从环境变量读，绝不写进 `.git/config`/仓库/文档）。
- **只维护自研 QQBot 插件**：`packages/` 下的 `dsh-qq-*`。官方 `@tencent-connect/dsh-qqbot` 与其它第三方插件不修改；DSH 升级时也只调整自研包（若误改第三方，按备份恢复）。
- **不改 `node_modules`、不写补丁脚本**。第三方插件问题优先查它自己的配置；没有开关就如实报告并建议走上游。
- **不提交真实凭据**。真实配置在部署机 `$DSH_HOME/profiles/web/cordis.patch.yml`；仓库只放脱敏模板。任何 token、`appSecret`、`apiKey` 不进仓库/文档/日志/截图；打印配置前先脱敏全部密钥字段。
- 旧版本文档进 [`docs/99-archive/`](docs/99-archive/) 并登记；**ADR 不归档**（只增不改，状态看索引）。

## 2. 目录

```
docs/01-tutorial/      教程（安装、迁移）
docs/03-reference/     参考（工具面、配置、插件清单、preset 契约）
docs/04-explanation/   解释 + decisions/（ADR）
docs/05-handover/      ★ 接手：架构 / 运维 / 规范 / 清单（操作真源）
docs/99-archive/       旧版本文档（非现行）
packages/              自研 npm 包：core / whale / share / image / voice / vault
persona/               人格卡真源（persona/whale.md）
market/                插件市场索引 index.json
scripts/               校验、构建索引、推送、重建会话
TODO.md / CHANGELOG.md 唯一待办清单 / 变更记录
```

`dsh-qq-core` 是共享库（没有插件条目），被 `share`/`image` 复用；`share`/`image` 只通过 peerDependencies 引用它，安装/升级说明见 [`docs/01-tutorial/installation.md`](docs/01-tutorial/installation.md)。

## 3. 改动流程

1. **查**：用 `CHANGE-PLAYBOOK.md` 确定要改的包/文档/索引；涉及能力或架构的，先写 ADR（见 §4）。
2. **改**：
   - 插件代码：直接改 `packages/<pkg>`（profile 里是软链）；同步更新该包 `CHANGELOG.md` 与版本号。
   - 配置：运行时真源是 `$DSH_HOME/profiles/web/cordis.patch.yml`，改前备份；仓库只留模板/示例。
   - 人格卡：真源 `persona/whale.md`；按 `installation.md` 的同步流程写回 preset 的 `persona.prefix`（保留开头风格锚点）。
   - 文档：更新 `docs/README.md` 与相关现行文档；旧文档移到 `docs/99-archive/` 并在原路径留跳转页。
3. **验**：
   - `npm test`（五个自研包：whale / vault / voice / share / image）
   - `npm run verify:official`（QQ 工具面/自检）
   - 动过 HTTP/配置面/设置页：`node scripts/verify-live.mjs`（1Panel 部署需 `ONEPANEL_DSH_PROXY_TOKEN` 或 `--token`；DSH 0.3 具名路由默认要宿主鉴权）
   - 改了插件代码后：`plugin_manager set_bundle` 关→开验证热重载（注意别在会话里 kill 进程）。
4. **记**：更新根 `CHANGELOG.md`（和包自己的 `CHANGELOG.md`）。
5. **发**：按 §5 同步版本、市场索引；提交/push（GitHub Pages 会从 `main` 根目录自动构建，发现页索引随 `market/index.json` 更新）。

## 4. ADR 与文档

- ADR 放 `docs/04-explanation/decisions/ADR-NNN-短横线标题.md`，编号递增、**只增不改**；写完在 `decisions/README.md` 登记并填状态。
- 被新决策取代时只改索引里的状态，不改旧 ADR 正文。
- 文档遵循 `docs/README.md` 的索引；历史/废止文档归档到 `docs/99-archive/`，原路径留极短跳转页避免断链。

## 5. 版本与发布

- **双轨版本**：根 `CHANGELOG.md`（当前 2.x）记仓库级变化；各包 `package.json` 的 `0.x` 记插件级变化，改了哪个包就 bump 哪个包。
- 发布顺序：改版本与 CHANGELOG → 提交 → `node scripts/make-market-index.mjs --repo https://github.com/Quisperc/dsh-qq-instruction --write`（索引钉当前 HEAD commit）→ 提交索引 → push。
- GitHub Pages 为 `main` 根目录自动构建；发现页读取 `https://quisperc.github.io/dsh-qq-instruction/market/index.json`。推送后用 GitHub Pages API/URL 确认构建完成。

## 6. 安全

- 令牌只经环境变量传入；不写进 shell 历史命令、不写进文件。
- 曾在聊天/日志/截图中出现过的凭据按已泄露处理：用后轮换/撤销。
- 反代/1Panel 相关：`x-1panel-dsh-token` 不进仓库；`verify-live` 不打印令牌。

## 7. 待办

只有 [`TODO.md`](TODO.md) 是待办清单；完成一项先记 `CHANGELOG.md`，再回 TODO 划掉。非自研 QQBot 插件与旧协议事项不写进本清单。
