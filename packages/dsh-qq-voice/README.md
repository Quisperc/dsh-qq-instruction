# dsh-qq-voice

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 QQ 机器人加**语音合成**（TTS）。

> 版本 **0.4.0** · 92 项测试 · **只合成、不发送**（发送交给官方 QQ 插件）

它做一件事：把文字合成为音频文件，**返回文件路径**。真正发出去要再调 `qqbot_send_file` ——
官方插件 `@tencent-connect/dsh-qqbot` 会按扩展名（`.wav/.mp3/.ogg/.aac/.silk/.amr`）把它当语音发。

---

## 一、它长什么样

工具：`qq_voice(text, voice?, seed?, style?, rate?, pitch?, volume?)`

```jsonc
// 返回值（节选）
{
  "ok": true,
  "path": "/data/dsh/home/.../QQ_msg/voice-out/qqvoice-1796000000000.wav",
  "bytes": 195884,
  "seconds": 6.6,
  "voice": "qwen-audio-3.0-tts-flash-longlinx-…",
  "seed": 1018336154, "seedSource": "random",
  "rate": 0.85, "pitch": 1, "volume": 50,
  "notes": ["rate 3 已夹到 2"],
  "next": "调用 qqbot_send_file，path 传 /…/qqvoice-1796000000000.wav"
}
```

**两步走**（工具描述里也这么写，否则模型会以为已经发出去了）：

```
1) qq_voice  →  得到 path
2) qqbot_send_file { path }  →  真的发到会话里
```

### 一次真实用法

```text
用户：用语音说一句「我饿了」
模型：qq_voice { text: "我饿了", rate: 0.9, style: "有气无力" }
     → { ok: true, path: "/…/voice-out/qqvoice-….wav", seconds: 3.2, next: "…" }
模型：qqbot_send_file { path: "/…/voice-out/qqvoice-….wav" }
     → 对方收到一条语音气泡
```

---

## 二、安装

本包**依赖宿主 profile 的依赖**（`@deepseek-ai/schemastery` 不在公开 npm），所以不能独立 `npm install` 后直接跑：

```bash
# 1) 软链进 profile
ln -sfn /path/to/dsh-qq-instruction/packages/dsh-qq-voice \
        /data/dsh/profiles/web/node_modules/dsh-qq-voice

# 2) 包目录里也要有 node_modules 软链（Node 按真实路径解析，否则 dsh-tools 导入失败、工具静默不注册）
ln -sfn /data/dsh/profiles/web/node_modules \
        /path/to/dsh-qq-instruction/packages/dsh-qq-voice/node_modules

# 3) 加进 bundles，并在 profile 的 cordis.patch.yml 里给 `- id: dsh-qq-voice` 写 config
```

### ⚠️ 必须配 `sendFile.extraRoots`

官方插件默认只允许发送 **media 目录 + 会话 cwd + `extraRoots`** 里的文件。产物目录不在其中就会被拒发：

```yaml
# profile 的 cordis.patch.yml
- id: im-qqbot
  config:
    sendFile:
      extraRoots:
        - /data/dsh/home/Documents/deepseek-harness/QQ_msg/voice-out
```

`outDir` 与这个路径必须一致（默认值就是它）。

---

## 三、配置

全部字段 **volatile**（设置页改完即时生效）。

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `false` | 总开关。关着不注册工具 |
| `ttsBaseUrl` | DashScope 原生端点 | 换 qianwenai 时见 §四 |
| `ttsModel` | `qwen3-tts-flash` | 见 §四的型号对照 |
| `ttsVoice` | 空 | 默认音色 id |
| `voices` | `[]` | 可选音色目录（`{id,label,note}`）；**会写进工具描述**让模型挑 |
| `seedMode` | `model` | `model`=模型可传、没传随机；`fixed`=固定 `defaultSeed`；`random`=每次随机 |
| `defaultSeed` | `2024` | fixed 模式用 |
| `defaultRate` / `defaultPitch` / `defaultVolume` | `1.0` / `1.0` / `50` | 模型没传时的兜底；填哨兵值（0 / -1）表示不传该字段 |
| `apiKey` / `apiKeyEnv` | 空 / `DASHSCOPE_API_KEY` | 前者优先 |
| `format` | `wav` | 决定产物扩展名，也决定官方插件按哪种方式发 |
| **`outDir`** | `/data/dsh/home/Documents/deepseek-harness/QQ_msg/voice-out` | 产物目录，必须在 `extraRoots` 里 |
| **`keepFiles`** | `20` | 按 mtime 保留最近 N 个（0 = 不清理） |
| `maxChars` | `300` | 超长截断并如实告知 |
| `maxPerHour` | `6` | 0 = 不限 |
| `cooldownSec` | `10` | 两条之间最小间隔 |
| `ownerOnly` | `true` | 只认拥有者（见 §五） |
| `timeoutMs` | `60000` | 合成+下载超时 |
| `requestTemplate` | 空 | 覆盖请求体，支持 `{{text}}/{{model}}/{{voice}}/{{format}}/{{seed}}/{{instruction}}/{{rate}}/{{pitch}}/{{volume}}` |

---

## 四、端点与型号（实测）

| 型号 | 端点 | 结果 |
|---|---|---|
| `qwen3-tts-flash` | DashScope 原生 `aigc/multimodal-generation/generation` | ✅ 200，只支持**系统音色** |
| `qwen-audio-3.1-tts-flash` / `-tts-plus` | 同上 / 换 qianwenai `audio/tts/SpeechSynthesizer` | ❌ 400 `url error`（实时 WS 型号） |
| `qwen-audio-3.0-tts-flash` | qianwenai `api/v1/services/audio/tts/SpeechSynthesizer` | ✅ 可用，且**支持复刻音色** |

qianwenai 上的配置示例：

```yaml
ttsBaseUrl: https://maas.qianwenaiapi.com/api/v1/services/audio/tts/SpeechSynthesizer
ttsModel: qwen-audio-3.0-tts-flash
ttsVoice: qwen-audio-3.0-tts-flash-longlinx-efc30de…
requestTemplate: '{"model":"{{model}}","input":{"text":"{{text}}","voice":"{{voice}}","format":"{{format}}","sample_rate":24000,"seed":{{seed}},"instruction":"{{instruction}}"}}'
```

复刻音色流程见 `docs/DETAIL.md` 与仓库 OPERATIONS。

---

## 五、权限与节流

| 闸 | 行为 |
|---|---|
| 发言人 | 从最近一条 QQ 消息头解析；**解析不到就拒**（不猜） |
| 拥有者 | `ownerOnly=true` 时只认 `身份:拥有者`；群主/管理员不算 |
| 节流 | 每小时条数 + 冷却，**在合成之前**判断（不烧钱） |

### ⚠️ 官方协议下的身份判定

- 官方插件**群聊**消息头是 `[昵称 (openid)] 正文 (@you)`，**不含身份字段**
- 官方插件**私聊**消息头**完全没有前缀**

所以 `ownerOnly=true` 在官方协议下**会把所有人都拒掉**（错误信息会说明「官方协议消息头不含身份标记」）。
两种落地方案：

1. **把准入交给平台**：官方插件的 `access.c2cAllow` / `access.groupAllow` 用 OpenID 白名单，然后本插件 `ownerOnly: false`
2. 保持 `ownerOnly: true` 并接受「官方协议下不可用」（本插件目前就到这里为止）

---

## 六、为什么不再自己发（发送原理）

2026-12-01 之前，QQ 通道是 NapCat/OneBot，入站把 `record` 丢成 `[语音]`、出站没有发送入口，
所以本插件曾自己连一条 **只发不收** 的 WS 发 `record` 段——那套复杂度（WS 连接、`base64://`、
双回复纪律）**随协议切换整体作废**。

现在官方插件原生就有：

| 能力 | 官方实现 |
|---|---|
| 语音发送 | `send-media.ts` 按扩展名分流 `.wav/.mp3/…` → `bot.sendVoice()` |
| 语音转文字 | 入站读 `asr_refer_text`，渲染成 `[Voice message] …` |
| 文件发送 | `qqbot_send_file`（带路径白名单） |

于是本插件只剩「合成 + 落盘」两件事，模型多调一次 `qqbot_send_file` 即可。

---

## 七、测试

```bash
node --test test/*.mjs     # 92 项
```

覆盖：配置回落与 volatile、owner 解析（两代消息头）、节流在合成前生效、落盘/自动建目录/
`keepFiles` 清理、时长解析、截断、越界夹取、音色目录校验、合成/下载失败的降级。

---

## 八、已知限制

- **只验证过 WAV 直发**（官方插件对 mp3/ogg 的分流未真机测）
- `ownerOnly` 在官方协议下无法判定拥有者（见 §五）
- 产物目录不在 `sendFile.extraRoots` 里时，`qqbot_send_file` 会拒发——这是官方插件的安全设计，不是本插件的 bug

---

## 九、卸载

1. 从 profile 的 `dsh.profile.bundles` 去掉 `dsh-qq-voice`
2. 删 `cordis.patch.yml` 里的 `- id: dsh-qq-voice` 条目
3. 删 `node_modules/dsh-qq-voice` 软链与产物目录

## 许可

MIT。人格卡相关素材见仓库根目录 `LICENSE-PERSONA`。
