# 配置参考：QQBot 配置归属、交互约束与需求映射

> 截至 **2026-12-17**：`@tencent-connect/dsh-qqbot 0.5.6` · whale 0.21.0 · voice 0.5.1 · vault 0.7.2 · core 0.1.1 · share 0.1.4 · image 0.3.1 · DSH `0.3.0-rc.3`（兼容 `>=0.2.2-rc.5 <0.4.0`）。
>
> 本文不是「字段字典」，而是回答四个问题：**这个键归谁管、它和别的键有什么硬约束、用户的哪个需求落在哪、改完怎么验**。
> 字段默认值全部来自各插件 `lib/config.js` 源码。

---

## 0. 先分清三套「配置」

三套配置互不相通，改一套不会影响另两套。

| # | 位置 | 管什么 | 改法 |
|---|---|---|---|
| A | **profile 配置** `/data/dsh/profiles/web/cordis.patch.yml` | 插件行为（本文主体） | 改文件 / 插件设置页 / DSH 配置编辑器 |
| B | **QQ 开发平台** q.qq.com 控制台 | 沙箱成员与沙箱群、事件订阅、能力权限、上线审核 | 网页控制台 |
| C | **仓库内置 preset** `packages/dsh-qq-whale/cordis.patch.yml` | QQ 会话挂哪些插件（决定 8 个 scoped 工具）、人设卡 | 改仓库 → 重载 whale |

**profile 只写 override**：`dsh --profile web --dump-config` 只显示你覆盖过的项；没写的键等于用插件默认值。**「文件里没有这行」≠「没生效」**。

---

## 1. 配置归属矩阵

| 归属 | 谁维护 | 负责范围 | 它的键写在哪 |
|---|---|---|---|
| `@tencent-connect/dsh-qqbot`（`im-qqbot`） | **腾讯** | 通道：收发、会话映射、媒体下载、语音发送、OpenID 准入 | `cordis.patch.yml` 的 `- id: im-qqbot` |
| `dsh-qq-whale` | 我们 | preset `qq`（挂哪些插件 → 8 个 scoped 工具）、人设卡、工具面收窄、会话归组 | 同名条目（当前**无 override**） |
| `dsh-qq-voice` | 我们 | 只做 TTS 合成落盘（不发送、不做身份判断） | 同名条目 |
| `dsh-qq-vault` | 我们 | 逐项备份 / 导入 | 同名条目（当前**无 override**） |
| **插件默认值** | 插件自己的 `lib/config.js` | 没写进 profile 的键都是这里 | 代码即真源 |

**划分原则**：通道能力一律下沉到官方插件，我们只做「通道不提供、但项目需要」的三件事（人格与工具面、语音合成、备份）。各插件的历史与取舍见 [ADR-014](../04-explanation/decisions/ADR-014-official-qqbot.md)、[ADR-015](../04-explanation/decisions/ADR-015-tool-surface-restrict-semantics.md)。

---

## 2. 官方插件 `im-qqbot`（归属：腾讯）

### 2.1 连接与身份

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `appId` | `''` | `102049577` | QQ 机器人 AppID |
| `appSecret` | `''` | 已配 | AppSecret（**敏感**；vault 导出包内为明文，见 §3.3） |
| `provider` / `model` | 未设 | 未设 | 覆盖 LLM 路由；不设则用 DSH 默认 |
| `preset` | 未设 | `qq` | 会话用哪张 preset（**由 whale 提供**，硬约束见 §4.2） |
| `cwd` | `~/.dsh-qqbot/workspace` | `.../QQ_msg` | 会话工作目录（决定记忆库与归属，硬约束见 §4.3） |

### 2.2 触发与提示

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `requireMention` | `true` | `false` | 群里是否必须 @。**平台只推 @ 消息，此开关只是不过滤**（要真正收全部消息须平台授权） |
| `groupPrompt` | 空 | 空 | 群聊额外 system prompt（追加在人设卡之后） |
| `directPrompt` | 空 | 空 | 私聊额外 system prompt |
| `historyLimit` | `10` | `10` | 群历史缓冲条数（决定给模型看几条群消息，与平台「全量消息」权限无关） |

### 2.3 输出与节奏

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `textChunkLimit` | `4500` | `4500` | 单条消息最大字符数 |
| `streaming` | `true` | `true` | 流式输出（**群聊始终不启用**） |
| `maxQueue` | `20` | `20` | 并发队列最大长度 |
| `sessionIdleTimeout` | `1800000`（30 min） | 默认 | 会话闲置超时（ms），超时释放 agent |
| `processingTimeoutMs` | `1800000` | 默认 | 单次处理超时（ms） |
| `askTimeoutMs` | `300000`（5 min） | 默认 | `ask_user_question` 等待超时 |
| `showToolResults` | `false` | 默认 | 是否把工具成功结果发进聊天（错误始终发） |
| `debug` | `false` | 默认 | 调试日志 |

### 2.4 访问控制（按 OpenID）

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `access.c2cMode` | `open` | `open` | 私聊：`open` / `allowlist` / `disabled` |
| `access.c2cAllow` | `[]` | `[]` | 私聊白名单（OpenID） |
| `access.groupMode` | `open` | `open` | 群聊：`open` / `allowlist` / `disabled` |
| `access.groupAllow` | `[]` | `[]` | 群白名单（群 OpenID） |

> **项目决定**：保持 `open`，准入交给 QQ 开放平台维护（用户原话：「权限收紧没必要，QQ开发端维护即可」）。

### 2.5 富媒体（图片/视频）

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `media.enabled` | `true` | `true`（默认） | 图片/视频下载到 `.dsh-qqbot/media/`，模型可 `read_image` |
| `media.maxMB` | `200` | 默认 | 单文件大小上限（MB） |
| `media.ttlHours` | `24` | 默认 | 媒体存活时长，`0` = 永不过期 |

### 2.6 视觉理解（可选，默认关）

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `vision.enabled` | `false` | `false` | 开则提供 `qqbot_describe_image` 工具 |
| `vision.provider` | `''` | 空 | **DSH 已注册的 LLM 适配器**（如 `leaflow`），不是腾讯的模型 |
| `vision.model` | `''` | 空 | 视觉模型 id（如 `qwen-vl-max`） |
| `vision.defaultPrompt` | `Describe this image in detail.` | 默认 | 默认描述提示词 |
| `vision.maxBytes` | `10485760`（10 MB） | 默认 | 单图字节上限 |
| `vision.maxTokens` | `1024` | 默认 | 输出 token 上限 |
| `vision.timeoutMs` | `120000` | 默认 | 视觉调用超时 |

> 不开也能看图：图片会下载到磁盘，模型用 `read_image` 打开原图——**当前就是这条路径**（已验证）。

### 2.7 文件 / 语音发送

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `sendFile.restrictPaths` | `true` | `true` | 路径白名单：只允许 media、`cwd`、`extraRoots` |
| `sendFile.extraRoots` | `[]` | `[.../QQ_msg/voice-out]` | 额外允许目录（**voice 落盘目录必须在里面**，见 §4.1） |
| `sendFile.sendPresentedFiles` | `true` | 默认 | 把 `present` 声明的交付文件也发出去 |
| `sendFile.maxFiles` | `4` | 默认 | 单轮最多投递几个文件 |

> 语音发送原理：`qqbot_send_file` 传 `.wav/.mp3/.ogg/.aac/.silk/.amr` 时自动走 `sendVoice()`。

---

## 3. 自研插件配置（归属：我们）

### 3.1 `dsh-qq-whale`（治理层）

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `mode` | `hide` | 默认 | `off`（全放行）/ `guard`（只拦不藏）/ `hide`（藏 + 拦） |
| `allowTools` | 22 项 | 默认 | 白名单；CORE 缺项只告警、OPTIONAL 缺项自动降级，**不会**让收窄整体跳过（ADR-022；见 §4.4） |

**白名单 22 项**：`qqbot_send_file`、`qq_voice`、`share_post`、`image_send`、`sticker_manage`、`image_generate`、`read`、`write`、`edit`、`read_image`、`ask_user_question`、`todo_write`、`web_search`、`web_fetch`、`memory_search`、`memory_read`、`memory_remember`、`memory_update`、`memory_project`、`memory_find_similar`、`memory_dream`、`memory_home`。

> 其中 8 个（`read`/`write`/`edit`/`read_image`/`ask_user_question`/`todo_write`/`web_search`/`web_fetch`）由 preset 里的插件以 **scoped** 方式注册，`restrict` 遮不到——但 `guard` 是执行期白名单，`allowTools` 里必须有它们，详见 §4.4。

### 3.2 `dsh-qq-voice`（合成层）

| 键 | 默认 | 现值 | 说明 |
|---|---|---|---|
| `enabled` | `false` | `true` | 总开关 |
| `ttsBaseUrl` | DashScope 端点 | qianwenai `.../audio/tts/SpeechSynthesizer` | TTS 端点 |
| `ttsModel` | `qwen3-tts-flash` | `qwen-audio-3.0-tts-flash` | 型号（3.1 系列不可用） |
| `ttsVoice` | `''` | 龙灵安希 voice_id | 复刻音色 |
| `apiKey` / `apiKeyEnv` | 空 / `DASHSCOPE_API_KEY` | 已配 | 密钥（敏感） |
| `format` | `wav` | `wav` | 产物格式，同时决定官方插件怎么发 |
| `outDir` | `.../QQ_msg/voice-out` | 同 | 产物目录，**必须在 `sendFile.extraRoots` 内**（§4.1） |
| `keepFiles` | `20` | `20` | 按 mtime 保留最近 N 个（0 = 不清理） |
| `maxChars` | `300` | `300` | 单条文本上限（超出截断并如实告知） |
| `maxPerHour` | `6` | `6` | 每小时条数（0 = 不限） |
| `cooldownSec` | `10` | `10` | 两条之间的冷却 |
| `seedMode` | `model` | `model` | 种子来源：模型自决 / 固定 / 随机 |
| `defaultSeed` | `2024` | `2024` | 默认种子 |
| `defaultRate` / `defaultPitch` / `defaultVolume` | `1.0` / `1.0` / `50` | 默认 | 语速 / 音调 / 音量（模型没传时用） |
| `voices` | `[]` | 两个音色 | 可选音色目录，写进工具描述 |
| `requestTemplate` | 空 | 已配 | 覆盖请求体，支持 `{{text}}`/`{{model}}`/`{{voice}}`/`{{format}}`/`{{seed}}`/`{{instruction}}`/`{{rate}}`/`{{pitch}}`/`{{volume}}` |
| `timeoutMs` | `60000` | 默认 | 合成 + 下载超时 |

### 3.3 `dsh-qq-vault`（备份层）

无配置键。设置页勾选要备份/导入的配置项，分三组：

- `im-qqbot.*`（含 `access.*`、`sendFile.*` 二级项）
- `whale.*`
- `voice.*`

**安全**：导出包内密钥是**明文原值**（为了能还原），只有预览（`plan` / `preview-import`）脱敏成 `***`。包按凭据保管。

### 3.4 `dsh-qq-share`（分享解析层）

| 键 | 说明 |
|---|---|
| `enabled` | 总开关（默认开启） |
| `appId` / `appSecret` | 与官方 QQ 插件同一 bot；只用于换 access_token |
| `timeoutMs` | 抓取推文/下载媒体的超时 |
| `maxImageMB` / `maxVideoMB` | 单张图/单个视频体积上限 |
| `maxImages` / `maxVideoSeconds` | 单条推文最多发几张图 / 视频最长秒数 |
| `maxTextChars` | 正文截断长度 |

### 3.5 `dsh-qq-image`（发图层）

| 键 | 说明 |
|---|---|
| `enabled` | 总开关（默认开启） |
| `appId` / `appSecret` | 与官方 QQ 插件同一 bot；只用于换 access_token |
| `timeoutMs` / `maxImageMB` | 发送/下载超时与图片体积上限 |
| `stickerDir` / `stickerMaxFiles` / `stickerMaxMB` | 表情包库目录、文件数软上限、体积软上限（超限只告警不删） |
| `send.maxPerHour` / `send.cooldownSec` | 发送节流：每会话每小时张数、两条最小间隔（默认 12 / 15s） |
| `collect.enabled` / `collect.sourceDir` / `collect.cooldownSec` | 自动扫描收图（默认**关**）；源目录默认 `~/.dsh-qqbot/media` |
| `gen.provider` / `gen.baseUrl` / `gen.model` / `gen.size` / `gen.apiKey` / `gen.timeoutMs` | 火山方舟 Seedream 生图（超时默认 120s） |

> 详细默认值与示例见 [`packages/dsh-qq-share/README.md`](../../packages/dsh-qq-share/README.md) 与 [`packages/dsh-qq-image/README.md`](../../packages/dsh-qq-image/README.md)。

---

## 4. 交互约束（5 条硬合同）

这五条不是「最佳实践」，是**违反就会坏**的约束。每条给：约束 / 为什么 / 违反后果 / 怎么验。

### 4.1 `voice.outDir` 必须落在 `im-qqbot.sendFile.extraRoots` 内

- **为什么**：voice 只落盘不发送，真正的发送由官方插件的 `qqbot_send_file` 完成；它默认开路径白名单（`restrictPaths: true`），只允许 media、`cwd`、`extraRoots`。
- **违反后果**：TTS **合成成功、文件也在**，但发送被拒——表现为「鱼说发了但你没收到」，且 voice 的返回值仍是 `ok: true`。
- **怎么验**：`voice.outDir` 是否等于/位于 `extraRoots` 某一项之下；发一条语音看工具回执是否带 `已发送 … → c2c:/group:`。

### 4.2 `im-qqbot.preset` 必须等于 whale 提供的 preset id（`qq`）

- **为什么**：preset 由 whale 通过 bundle patch 注册，`preset: qq` 是引用而非内联。
- **违反后果**：whale 被卸载/禁用时 preset 消失 → 每条消息都「无法创建对话会话」。**卸载 whale 前必须先把 `preset` 改回 `standard` 或留空**。
- **怎么验**：`dsh --profile web --dump-config` 里 `im-qqbot.preset` 的值与 whale 包内 `cordis.patch.yml` 的 preset `id` 一致；新会话首行 `agentPreset` 也是 `qq`。

### 4.3 `im-qqbot.cwd` 决定工作目录

- **为什么**：记忆库 `.dsh-meow/memory.db`、媒体目录、会话归属、workspace 归组全都按这个 cwd 算。
- **违反后果**：改它 = 换记忆库（鱼会「失忆」）+ 会话掉进新工作区；旧记忆不会自动迁移。
- **怎么验**：`QQ_msg/.dsh-meow/memory.db` 存在；会话目录在 `sessions/--...QQ_msg--/` 下；workspace 注册能匹配到该路径。

### 4.4 `whale.allowTools` 里的名字必须真实注册，且分两层

- **为什么**：DSH 的 `tools.restrict` **只遮全局注册的工具**；8 个 scoped 工具（`read/write/edit/read_image/ask_user_question/todo_write/web_search/web_fetch`）由 preset 里的插件注册，收窄逻辑遮不掉也管不着。
- **违反后果**：把 scoped 工具写进 `allowTools` → 改了没反应；把不存在的名字写进去 → 该名字被当作可选工具**自动剔除并告警**（不会整体失败，但你以为加上了的能力其实没有）。
- **怎么验**：改完看会话 `request/header` 的 tools 数量；`npm run verify:official` 会断言「工具面含核心工具」且「未暴露 terminal 等」。
- **正确做法**：想减 scoped 工具 → 改 preset 的 `plugins` 列表；想加/减全局工具 → 改 `allowTools`。机制细节见 [ADR-015](../04-explanation/decisions/ADR-015-tool-surface-restrict-semantics.md) 与 [whale-guard.md](./whale-guard.md)。

### 4.5 `dump-config` 只显示 override，默认值在插件 schema

- **为什么**：profile 只写差异；没写的键取插件 `lib/config.js` 的默认值。
- **违反后果**：误判「某个键没配 = 没生效」，于是重复添加、或误以为某功能关闭。
- **怎么验**：查两项——dump 里有没有 override，插件 schema 里默认是多少。例如 `streaming`、`historyLimit`、`media`、`vision` 都不在 dump 里，但都有生效值。

---

## 5. 需求 → 配置映射

用户提过的需求，逐条落到「谁实现、在哪配」。

| 需求 | 由谁实现 | 在哪配 | 状态 |
|---|---|---|---|
| 私聊 / 群聊能对话 | 官方插件 | `appId` / `appSecret` / `preset` / `cwd` | ✅ 已验证 |
| 群里不 @ 也回 | 官方插件 + **平台侧全量消息** | `requireMention: false`；平台权限 | ✅ 已验证（平台已开全量） |
| 听语音（ASR） | 官方插件（`asr_refer_text`） | 无需配置 | ✅ 已验证（私聊 + 群） |
| 会发语音 | voice 合成 + 官方发送 | `voice.*` + `sendFile.extraRoots` | ✅ 已验证（私聊 + 群） |
| 会看图 | 官方 `media` 下载 + 模型 `read_image` | `media.enabled`（默认开）；`vision.*` 未启用 | ✅ 已验证（`read_image` 路径） |
| 推文链接 → 图文/视频 | **我们** `dsh-qq-share`（独立 REST，不启 WS） | `share_post` + `allowTools` 放行；凭据与官方插件同一个 bot（ADR-017） | ✅ 真机已发（图片/视频 200） |
| 发图（本地/网络/表情包/生图） | **我们** `dsh-qq-image` | `image_send` / `sticker_manage` / `image_generate`；图库在 `QQ_msg/stickers`（ADR-018） |
| 人格是大肥鱼 | whale 的 preset `persona.prefix` | 仓库 `packages/dsh-qq-whale/cordis.patch.yml` + `persona/whale.md` | ✅ 已验证（系统提示含人设） |
| 只给它该用的工具 | whale | `mode` / `allowTools` | ✅ 已验证（22 项） |
| 会话不出现在「未分组」 | whale 自动归组 | 无配置 | ✅ 已验证 |
| 能备份 / 换机 | vault | 设置页勾选 | ✅ 路由已验证（UI 未点） |
| 权限不收紧 | 用户决定 | `access.*` 保持 `open`，平台侧维护 | ✅ 已决定 |
| 主动推送（机器人自己起话头） | **无实现** | 无配置项 | ❌ 本版本不存在（见 §9） |

---

## 6. 可视化入口

| 入口 | 路径 | 能配 | 归属 |
|---|---|---|---|
| 插件设置页 | 侧栏「插件」→ 已安装 → 对应插件 | whale、voice（`configForms` 表单） | 我们 |
| 插件设置页（卡片） | 同上 | vault（自定义卡片） | 我们 |
| DSH 配置编辑器 | 设置 → 配置编辑器 | **任何 Loader 条目的 config**，写回 profile patch | 宿主 |
| 官方插件 client 半 | 同上入口 | **只有扫码绑定页，无配置表单** | 腾讯 |

> 官方插件的配置只能改文件或用配置编辑器——这是它的设计，不是我们少做。

---

## 7. 改配置 → 验证

```bash
# 1) 看组合后的真实值（只显示 override）
dsh --profile web --dump-config | less

# 2) 热重载（不必重启容器）：plugin_manager set_bundle 关→开；或等 HMR 自动重组

# 3) 一键自检：15 项断言，失败给下一步提示
npm run verify:official
```

**改完必须验三件事**：配置能组合（dump 无警告）、会话 preset 仍是 `qq`、工具面仍是 22 项。

---

## 8. 常见配方

### 群聊与私聊语气分开
```yaml
- id: im-qqbot
  config:
    groupPrompt: 你在群里更克制，一句话能说完就别两段。
    directPrompt: 私聊可以放松一点。
```

### 开视觉描述（用我们自己的模型，不是腾讯的）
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
- id: im-qqbot
  config:
    historyLimit: 20
```

### 给鱼加一个全局工具
```yaml
- id: dsh-qq-whale
  config:
    allowTools: [ ...原 22 项..., skill ]
```
> `skill` 需要 DSH 已注册该工具；`allowTools` 里写未注册的名字不会让收窄整体失败（deny 只遮已注册全局名，CORE 缺项只 warn），但 guard 会放行同名工具，所以仍应确认该工具真的存在（`web_search`/`web_fetch` 已在默认 22 项里）。

### 换语音产物目录
```yaml
- id: dsh-qq-voice
  config:
    outDir: /path/inside/extraRoots
- id: im-qqbot
  config:
    sendFile:
      extraRoots: [ /path/inside/extraRoots ]
```
> 两边必须同时改，见 §4.1。

---

## 9. 本版本不存在的配置（别再找）

| 想找的东西 | 结论 |
|---|---|
| `proactiveDelivery`（主动推送） | ❌ 不存在。`transport/` 里的 "proactive" 只是「回复 token 过期时降级发送」 |
| 配对码 / pairing | ❌ 不存在 |
| 气泡拆分 / 表情包收集 / 生图 | ❌ 那是已删除的 OneBot 插件功能 |
| `qq_voice.ownerOnly` | ❌ voice 0.5.0 已删除（官方协议无身份字段） |

---

## 10. 平台侧（q.qq.com）要配什么

| 项 | 作用 |
|---|---|
| 沙箱成员 / 沙箱群 | 测试期只有沙箱里的用户/群能触发机器人 |
| 事件订阅 | 群@消息、私聊消息等（默认已开） |
| 能力权限 | 群聊能力；「全量群消息」需单独申请（不申请只推 @ 消息） |
| 上线审核 | 正式对非沙箱用户开放需要审核 |

> 现状：已加入沙箱群并验证通过；机器人已设为可读全部消息。
