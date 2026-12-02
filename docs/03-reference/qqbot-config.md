# 配置参考：QQBot 全部可配置项

> 截至 **2026-12-02**，`@tencent-connect/dsh-qqbot 0.5.5` + whale 0.16.1 + voice 0.5.0 + vault 0.7.0。
> 本文回答：**能配什么、默认是什么、现在配了什么、改了怎么验**。
> 默认值全部来自各插件 `lib/config.js` 源码，不是猜的。

---

## 0. 先分清三套「配置」

新手最容易混的是：以为改了一个地方就全生效。其实是三套互不相通的配置。

| 在哪 | 管什么 | 改法 |
|---|---|---|
| **A. profile 配置** `/data/dsh/profiles/web/cordis.patch.yml` | 插件行为（本文绝大部分内容） | 改文件 / 插件设置页 / DSH 配置编辑器 |
| **B. QQ 开发平台**（q.qq.com 控制台） | 沙箱成员与沙箱群、事件订阅、能力权限、上线审核 | 网页控制台 |
| **C. 仓库内置 preset** `packages/dsh-qq-whale/cordis.patch.yml` | QQ 会话挂哪些插件（决定 6 个 scoped 工具）、人设卡 | 改仓库 → 重载 whale |

**关键概念：`dsh --profile web --dump-config` 只显示「你覆盖过的项」**，没写的等于用插件默认值。所以「配置文件里没有这行」≠「没生效」。

---

## 1. 官方插件 `im-qqbot`（通道层）

文件位置：`cordis.patch.yml` 的 `- id: im-qqbot`。

### 1.1 连接与身份

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `appId` | `''` | `102049577` | QQ 机器人 AppID |
| `appSecret` | `''` | 已配 | AppSecret（**敏感**，导出包内是明文） |
| `provider` / `model` | 未设 | 未设 | 覆盖 LLM 路由；不设则用 DSH 默认 |
| `preset` | 未设 | `qq` | 会话用哪张 preset（**whale 提供**，卸 whale 前必须改回 `standard`） |
| `cwd` | `~/.dsh-qqbot/workspace` | `.../QQ_msg` | 会话工作目录（决定记忆库与文件落点） |

### 1.2 触发与提示

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `requireMention` | `true` | `false` | 群里是否必须 @。**注意：平台只推 @ 消息，这个开关只是不过滤** |
| `groupPrompt` | 空 | 空 | 群聊额外 system prompt（追加在人设卡之后） |
| `directPrompt` | 空 | 空 | 私聊额外 system prompt |
| `historyLimit` | `10` | `10` | 群历史缓冲条数（聊天密集时可调大） |

### 1.3 输出与节奏

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `textChunkLimit` | `4500` | `4500` | 单条消息最大字符数 |
| `streaming` | `true` | `true` | 流式输出（**群聊始终不启用**） |
| `maxQueue` | `20` | `20` | 并发队列最大长度 |
| `sessionIdleTimeout` | `1800000`（30min） | 默认 | 会话闲置超时（ms），超时释放 agent |
| `processingTimeoutMs` | `1800000` | 默认 | 单次处理超时（ms） |
| `askTimeoutMs` | `300000`（5min） | 默认 | `ask_user_question` 等待超时 |
| `showToolResults` | `false` | 默认 | 是否把工具成功结果也发到聊天里（错误始终发） |
| `debug` | `false` | 默认 | 调试日志 |

### 1.4 访问控制（按 OpenID）

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `access.c2cMode` | `open` | `open` | 私聊：`open` / `allowlist` / `disabled` |
| `access.c2cAllow` | `[]` | `[]` | 私聊白名单（OpenID） |
| `access.groupMode` | `open` | `open` | 群聊：`open` / `allowlist` / `disabled` |
| `access.groupAllow` | `[]` | `[]` | 群白名单（群 OpenID） |

> **本项目决定**：保持 `open`，准入交给 QQ 开放平台维护（用户原话：「权限收紧没必要，QQ开发端维护即可」）。

### 1.5 富媒体（图片/视频）

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `media.enabled` | `true` | `true`（默认） | 图片/视频下载到 `.dsh-qqbot/media/`，模型可 `read_image` |
| `media.maxMB` | `200` | 默认 | 单文件大小上限（MB） |
| `media.ttlHours` | `24` | 默认 | 媒体存活时长，`0` = 永不过期 |

### 1.6 视觉理解（可选）

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `vision.enabled` | `false` | `false` | 开则提供 `qqbot_describe_image` 工具 |
| `vision.provider` | `''` | 空 | **DSH 已注册的 LLM 适配器**（如 `leaflow`），**不是腾讯的模型** |
| `vision.model` | `''` | 空 | 视觉模型 id（如 `qwen-vl-max`） |
| `vision.defaultPrompt` | `Describe this image in detail.` | 默认 | 默认描述提示词 |
| `vision.maxBytes` | `10485760`（10MB） | 默认 | 单图字节上限 |
| `vision.maxTokens` | `1024` | 默认 | 输出 token 上限 |
| `vision.timeoutMs` | `120000` | 默认 | 视觉调用超时 |

> 不开也能看图：图片会下载到磁盘，模型用 `read_image` 打开原图（本项目当前就是这么工作的）。

### 1.7 文件/语音发送

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `sendFile.restrictPaths` | `true` | `true` | 路径白名单（只允许 media + cwd + `extraRoots`） |
| `sendFile.extraRoots` | `[]` | `[.../QQ_msg/voice-out]` | 额外允许目录（**voice 落盘目录必须在这里**） |
| `sendFile.sendPresentedFiles` | `true` | 默认 | 把 `present` 声明的交付文件也发出去 |
| `sendFile.maxFiles` | `4` | 默认 | 单轮最多投递几个文件 |

> 语音发送原理：`qqbot_send_file` 传 `.wav/.mp3/.ogg/.aac/.silk/.amr` 时自动走 `sendVoice()`。

### 1.8 本版本**没有**的配置（别再找）

- ❌ `proactiveDelivery`（主动推送）——不存在。`transport/` 里的 "proactive" 只是"回复 token 过期时降级发送"。
- ❌ 配对码 / pairing——不存在。
- ❌ 气泡拆分、表情包收集、生图——那是已删除的 OneBot 插件的功能。

---

## 2. `dsh-qq-whale`（治理层）

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `enabled` | `true` | 默认 | 总开关 |
| `mode` | `hide` | 默认 | `off`（全放行）/ `guard`（只拦不藏）/ `hide`（藏 + 拦） |
| `allowTools` | 16 项 | 默认 | 白名单；**名字必须是真实注册的**，可选工具缺失会自动降级 |

**白名单 16 项**：`qqbot_send_file`、`qq_voice`、`read`、`write`、`edit`、`read_image`、`ask_user_question`、`todo_write`、`memory_search`、`memory_read`、`memory_remember`、`memory_update`、`memory_project`、`memory_find_similar`、`memory_dream`、`memory_home`。

> 想给鱼加能力（如联网）→ 加在这里；但**前 6 个（read/write/edit/read_image/ask_user_question/todo_write）是 preset 提供的，改这里没用**，要改 preset 的 `plugins`。

---

## 3. `dsh-qq-voice`（合成层）

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `enabled` | `false` | `true` | 总开关 |
| `ttsBaseUrl` | DashScope 端点 | qianwenai `.../audio/tts/SpeechSynthesizer` | TTS 端点 |
| `ttsModel` | `qwen3-tts-flash` | `qwen-audio-3.0-tts-flash` | 型号（3.1 系列不可用） |
| `ttsVoice` | `''` | 龙灵安希 voice_id | 复刻音色 |
| `apiKey` / `apiKeyEnv` | 空 / `DASHSCOPE_API_KEY` | 已配 | 密钥（敏感） |
| `format` | `wav` | `wav` | 产物格式，同时决定官方插件怎么发 |
| `outDir` | `.../QQ_msg/voice-out` | 同 | 产物目录，**必须在 `sendFile.extraRoots` 内** |
| `keepFiles` | `20` | `20` | 按 mtime 保留最近 N 个（0 = 不清理） |
| `maxChars` | `300` | `300` | 单条文本上限（超出截断并在返回里说明） |
| `maxPerHour` | `6` | `6` | 每小时条数（0 = 不限） |
| `cooldownSec` | `10` | `10` | 两条之间的冷却 |
| `seedMode` | `model` | `model` | 种子来源：模型自决 / 固定 / 随机 |
| `defaultSeed` | `2024` | `2024` | 默认种子 |
| `defaultRate` / `Pitch` / `Volume` | `1.0` / `1.0` / `50` | 默认 | 语速 / 音调 / 音量（模型没传时用） |
| `voices` | `[]` | 两个音色 | 可选音色目录，写进工具描述 |
| `requestTemplate` | 空 | 已配 | 覆盖请求体，支持 `{{text}}/{{model}}/{{voice}}/{{format}}/{{seed}}/{{instruction}}/{{rate}}/{{pitch}}/{{volume}}` |
| `timeoutMs` | `60000` | 默认 | 合成+下载超时 |

---

## 4. `dsh-qq-vault`（备份层）

无配置键。设置页里选择要备份/导入的**配置项**，分三组：

- `im-qqbot.*`（含 `access.*`、`sendFile.*` 二级项）
- `whale.*`
- `voice.*`

**安全**：导出包内密钥是**明文原值**（为可还原），只有预览脱敏成 `***`。包要按凭据保管。

---

## 5. 可视化配置在哪

| 入口 | 路径 | 能配 |
|---|---|---|
| 插件设置页 | 侧栏「插件」→ 已安装 → 对应插件 | whale、voice、vault（有 client 半） |
| DSH 配置编辑器 | 设置 → 配置编辑器 | **任何 Loader 条目的 config**，写回 `cordis.patch.yml` |
| 官方插件的 client 半 | 同上入口 | **只有扫码绑定页，没有配置表单** |

> 官方插件的配置只能改文件或用配置编辑器——这是腾讯这个插件的设计，不是我们少做。

---

## 6. 改配置 → 验证

```bash
# 1) 看组合后的真实值（只显示你覆盖的项）
dsh --profile web --dump-config | less

# 2) 热重载（不必重启容器）
#    用 plugin_manager set_bundle 关→开，或让 HMR 自动重组

# 3) 一键自检（9 项断言，失败给下一步提示）
npm run verify:official
```

**改完必须验的三件事**：配置能组合（dump 无警告）、会话 preset 仍是 `qq`、工具面仍是 16 项。

---

## 7. 常见配方

### 群聊和私聊语气分开
```yaml
- id: im-qqbot
  config:
    groupPrompt: 你在群里更克制，一句话能说完就别两段。
    directPrompt: 私聊可以放松一点。
```

### 开视觉描述（用自己配的模型，不是腾讯的）
```yaml
- id: im-qqbot
  config:
    vision:
      enabled: true
      provider: leaflow          # DSH 里已注册的 provider
      model: qwen-vl-max
```

### 群聊历史不够用
```yaml
    historyLimit: 20
```

### 给鱼加一个新工具
```yaml
- id: dsh-qq-whale
  config:
    allowTools: [ ...原 16 项..., web_search ]
```
> 但 `web_search` 需要对应插件已挂载并注册，否则会被自动降级剔除（`OPTIONAL` 逻辑）。

---

## 8. 平台侧（q.qq.com）要配什么

与 profile 完全是两套：

| 项 | 作用 |
|---|---|
| 沙箱成员 / 沙箱群 | 测试期只有沙箱里的用户/群能触发机器人 |
| 事件订阅 | 群@消息、私聊消息等（默认已开） |
| 能力权限 | 群聊能力；「全量群消息」需要单独申请（不申请就只推 @ 消息） |
| 上线审核 | 正式对非沙箱用户开放需要审核 |

> 本项目现状：已加入沙箱群并验证通过；用户已把机器人设为可读全部消息。
