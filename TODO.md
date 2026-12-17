# 待办

> 本清单只记**本仓库与自研 QQBot 插件**的待办；官方插件、第三方 QQBot 插件（`dshmarket` 等）不在此维护。
> 用户 2026-12-17 决定：**发图/生图/语音合成等留到后续实际使用再确认**，不在升级后主动追真机。
> 完成一项 → 记 `CHANGELOG.md` → 回来划掉；详细原则见 [`CONTRIBUTING.md`](./CONTRIBUTING.md)。

## 一、还没做

| # | 事项 | 说明 / 验证 |
|---|---|---|
| 1 | 观察模型是否真的会自主发图 | 等实际使用观察；授权与节流见 ADR-020 |
| 2 | **后续实际使用再确认**：`image_send` / `image_generate` / `share_post` / `qq_voice` / `dsh-qq-core` 新 REST 域发媒体 | 工具在位、单测通过；2026-12-17 升级后未再真机重触发，等实际使用 |
| 3 | 扩展分享平台：B 站 provider；小红书/抖音待评估 | 见 `dsh-qq-share` provider 结构；有实际需求再做 |
| 4 | 主动推送评估 | 官方 0.5.6 已支持 `proactiveDelivery.externalTurns`；本机未配置/验证，等实际使用 |
| 5 | `historyLimit` 实测定参 | 群历史缓冲条数，见 `qqbot-config.md` |
| 6 | 官方插件上游：DSH 重启后首启可能漏注册 `qqbot_send_file` | 官方 0.5.5/0.5.6 只 `inject ['agents']`（上游问题，不在本仓库修）；每次重启后看 `verify:official`，必要时重载该 bundle |

## 二、定期复查

| # | 事项 | 触发时机 | 依据 |
|---|---|---|---|
| 7 | 复查 `docs/03-reference/preset-qq-contract.md` 与 `tool-surface.md` | DSH / 官方插件升级后 | preset 键与工具面会随宿主变化 |
| 8 | 复查 `market/index.json` 与发现页索引 | 发版或推送后 | GitHub Pages 自动构建（`main` 根目录） |
| 9 | 复查第三方插件兼容性 | 用户决定升级时 | 不在本清单主动处理 |

## 三、当前不做

- 非自研 QQBot 插件（官方 `dsh-qqbot` 的代码、`dshmarket` / `dsh-relay` / `dsh-workspace-gate` 等）：不维护、不主动升级；`dshmarket` 由用户决定等成熟后再更新。
- 旧 OneBot/NapCat 相关功能与文档：已移除/归档，见 [docs/99-archive/](docs/99-archive/README.md)。
