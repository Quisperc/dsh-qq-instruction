# ADR-014 从 NapCat/OneBot 转向官方 QQ Bot 协议

- 状态：**执行中**（2026-12-01 起），分支 `official-bot`，旧方案以 tag `napcat-final` 冻结
- 相关：ADR-001（采用 dsh-qq-bot）、ADR-013（语音走第二条 WS）
- 决策人：用户（2026-12-01）：「现在 napcat 已死，我希望能转战官方 QQBot」「如果涉及到彻底管控，那就把剩下的余晖推到 git 然后重新开始吧」

## 背景

2026-11-15 之后 NapCat 侧 OneBot 服务反复不可用（先 6199 未监听、后整机失联），2026-12-01 确认 `connected:false` 且长时间无法恢复。
ADR-013 时期为了让语音能发出去，我们自建了「第二条只发不收的 WS」——这条链路的**全部复杂度都源于 OneBot 的能力缺口**（入站丢 record、出站无发送入口）。

用户拍板转官方协议，并接受**直接替换 `web` profile**（不做并存）。

## 关键事实（读 `tencent-connect/dsh-qqbot` v0.5.5 源码与 README，2026-12-01）

| 能力 | 官方插件实现 | 与本项目的关系 |
|---|---|---|
| 入站语音 → 文本 | `src/transport/inbound.ts`：`voiceSource: 'stt' \| 'asr' \| 'fallback'`，读 QQ 的 `asr_refer_text`，渲染成 `[Voice message] <text>` | **ADR-013 里「STT 等上游」直接结案**，不需要自研 |
| 出站语音 | `src/media/send-media.ts:32,118`：按扩展名分流，`.mp3/.wav/.ogg/.aac/.silk/.amr` → `bot.sendVoice()` | `dsh-qq-voice` 的两条 WS、record 段、只发不收纪律**全部退役** |
| 文件/图片 | `qqbot_send_file`（路径白名单）、`qqbot_describe_image`、媒体下载（`media.maxMB` 默认 200） | 替代 qq-bot 的 imageGen/vision 手工配置 |
| 访问控制 | `access.{c2cMode,c2cAllow,groupMode,groupAllow}`，按 **OpenID**；支持**配对码**添加（OpenID ≠ QQ 号） | 替代 qq-bot 的 `group.allow` / `private.allow` |
| 主动推送 | `proactiveDelivery.externalTurns`：入站回合始终被动回复，只控「非 QQ 输入」的回合 | 不再需要自己算节流窗口 |
| 传输 | QQ WebSocket（**出站**），出站即可，无需公网 IP | 容器内可直接跑，不再依赖 `qapi.civer.cn` 反代 |
| 凭据 | `appId` + secret；首次启动可扫码绑定 | 用户选择去 q.qq.com 自建机器人并提供凭据 |

## 决策

### D1. 直接替换 `web` profile（用户选择）
不新开 profile。理由与代价：

- 省掉双份记忆/会话/索引，避免「两套人格」漂移
- **代价**：没有并存窗口，迁移期 QQ 会断一次；回退靠 profile 备份 + `napcat-final` 标签
- 备份：`/data/dsh/home/QQBotV2/backups/profile-before-official-20261201-150702/`（cordis.patch.yml / package.json / cordis.yml）

### D2. 三个自有插件的去向
| 插件 | 处置 | 理由 |
|---|---|---|
| `dsh-qq-voice` | **退役**（不安装） | 官方 `sendVoice` 已覆盖；保留代码与 tag 备查 |
| `dsh-qq-whale` | **保留但重写白名单** | preset `qq` 与「工具面收窄」的思路仍成立，只是工具名从 `qq_*` 换成 `qqbot_*` |
| `dsh-qq-vault` | **保留并适配** | 逐项备份机制可复用；需识别新配置段（`appId`/`access.*`/`media.*`/`vision.*`） |

### D3. 人格与记忆
- 人格：现 `dsh-qq-bot.persona.text`（4473 字）→ 官方插件的 `groupPrompt` / `directPrompt`，或仍走 preset 的系统提示段
- 记忆：workspace 继续指向 `/data/dsh/home/Documents/deepseek-harness/QQ_msg`，`meow-memory` 库不动
- 会话：`sessionKey` 变为 `qqbot:${appId}:${scope}:${peerId}`，旧 `qqbot-<scope>` 会话不再复用（历史保留，不做迁移）

### D4. 不迁移的东西（明确放弃）
`samples/`、旧 OneBot 适配器配置、`qapi.civer.cn` 反代、第二条 WS 的全部纪律与代码路径、`sticker.collectChance` 一类 qq-bot 专有调参。

## 执行顺序

| 阶段 | 内容 | 回退点 |
|---|---|---|
| P0 | tag `napcat-final` 双推；profile 配置备份；分支 `official-bot` | 已可回退 |
| P1 | 装 `@tencent-connect/dsh-qqbot`，配 `appId`/secret，验证私聊与群聊收发 | 恢复备份的 cordis.patch.yml + 重装 qq-bot |
| P2 | 人格迁移（groupPrompt/directPrompt）、workspace 指向不变 | 同上 |
| P3 | whale 重写白名单（官方工具名）、vault 适配新配置段 | 不装这两个插件即可回到「全量工具面」 |
| P4 | 卸载 `@sputnikzaychik/dsh-qq-bot` 与 qq-voice，清理 OneBot 残留配置 | 备份 + tag |
| P5 | 文档重构：旧 NapCat 篇标 🕚已过期，OPERATIONS/ARCHITECTURE 重写 | — |

## 后果

- **能力净增**：STT 免费获得、语音发送原生、文件发送、OpenID 配对码白名单
- **能力净减**：QQ 官方协议对「群主动消息」有平台侧限制，`proactiveDelivery` 的群聊主动推送可能受限；自定义表情包偷取（NapCat/OneBot 图像元数据）不再可用
- **运维简化**：少一个 NapCat 容器、少一条反代域名、少一条 WS 连接
- **风险**：官方机器人需要审核/权限申请（群聊能力可能需申请），若审批不通过则需回退 NapCat

## 未决

- AppID/Secret 待用户提供
- 群聊能力是否需要单独申请（取决于机器人类型）
- `dsh-qq-whale` 的 preset 在新工具面上如何裁剪（待 P3 用真实工具清单确定）
