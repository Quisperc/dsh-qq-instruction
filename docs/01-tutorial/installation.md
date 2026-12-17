# 安装与配置（官方 QQ Bot 协议）

> 面向「已经会跑 DSH、要把 QQ 机器人接进来并配完整」的人。
> 只想最快看到回复 → [快速开始](./quick-start.md)。排障 → [运维手册](../05-handover/OPERATIONS.md)。

## 1. 装什么

| 组件 | 包 | 作用 |
|---|---|---|
| 官方通道 | `@tencent-connect/dsh-qqbot@0.5.6` | 收发消息、会话映射、媒体、语音发送、OpenID 准入 |
| 协议连接器 | `@tencent-connect/qqbot-connector@1.2.0` | peer 依赖，随上一条自动装 |
| 通用底座 | `dsh-qq-core@0.1.2` | QQ REST/媒体下载/peer 反查，被 `share` 与 `image` 复用（无插件条目）；REST 走 `api.bot.qq.com` |
| preset 与工具面 | `dsh-qq-whale@0.21.0` | 提供 preset `qq`、人设卡、工具面收窄、会话归组 |
| 分享解析 | `dsh-qq-share@0.1.4` | 推文链接 → 正文/图片/视频，原生媒体流发到当前 QQ 会话 |
| 发图 | `dsh-qq-image@0.3.1` | `image_send` / `sticker_manage` / `image_generate` |
| 语音合成 | `dsh-qq-voice@0.5.1` | 只做 TTS 合成落盘（发送交给官方插件） |
| 备份 | `dsh-qq-vault@0.7.2` | 逐项备份/恢复（配置 + 人格卡） |

```bash
dsh plugin --profile web add @tencent-connect/dsh-qqbot
dsh plugin --profile web add ./packages/dsh-qq-core       # 被 share/image 复用
dsh plugin --profile web add ./packages/dsh-qq-whale      # 或用仓库市场源安装
dsh plugin --profile web add ./packages/dsh-qq-share
dsh plugin --profile web add ./packages/dsh-qq-image
dsh plugin --profile web add ./packages/dsh-qq-voice
dsh plugin --profile web add ./packages/dsh-qq-vault
```

> 本仓库六个自有包也可以从自建市场装（索引源见 [OPERATIONS §6](../05-handover/OPERATIONS.md)）。

---

## 2. 配置分三段，别混

| 段 | 在哪 | 谁读 |
|---|---|---|
| `im-qqbot` | profile `cordis.patch.yml` | 官方插件：AppID/Secret、preset、cwd、媒体、路径白名单 |
| `dsh-qq-whale` | 同上（或 GUI 表单） | 工具面模式与白名单 |
| `dsh-qq-voice` | 同上（或 GUI 表单） | TTS 端点、音色、输出目录、节流 |

**真源约定**：改 profile 前先改仓库里的模板，再同步过去；**绝不要在 `node_modules` 里改**（升级会被覆盖）。

---

## 3. `im-qqbot` 关键字段

| 字段 | 值 | 说明 |
|---|---|---|
| `appId` / `appSecret` | 开放平台给的 | Secret 是随机串；填错的表现是「连不上」而不是报错文案 |
| `preset` | `qq` | **必须是 whale 提供的 preset**；whale 卸载时会话创建会失败 |
| `cwd` | `…/QQ_msg` | 会话与记忆库都落这里 |
| `requireMention` | `false` | 只是不过滤；群里仍受平台「只推 @ 消息」限制 |
| `access.c2cMode` / `groupMode` | `open` | 默认全开，准入交给 QQ 平台侧（用户决定不收紧） |
| `sendFile.extraRoots` | `…/QQ_msg/voice-out` | 不配这项，语音文件会被**路径白名单拒发** |

---

## 4. 人格卡（大肥鱼）

人设卡是 **`packages/dsh-qq-whale/cordis.patch.yml` 里 preset `qq` 的 `persona.prefix`**，正文来自 `persona/whale.md`（4497 字），进**系统提示**、每轮都在。

改人设的流程：

```bash
# 1. 改正文
$EDITOR persona/whale.md
# 2. 同步进 preset 的 persona.prefix（保留首行风格锚点）
#    见 packages/dsh-qq-whale/cordis.patch.yml 的注释
# 3. 重载 whale
dsh plugin --profile web disable dsh-qq-whale && dsh plugin --profile web enable dsh-qq-whale
# 4. 验证：新会话的系统提示里应出现「大肥鱼」
```

> 旧协议时代人格走 `persona.text`（拼在首轮用户消息里）；那条通道随 `dsh-qq-bot` 一起移除了，**不要再找它**。

---

## 5. 语音

两件事分开看：

| 方向 | 谁做 | 要不要配 |
|---|---|---|
| 入站（你发语音） | QQ 平台自带 ASR → 插件渲染成 `[Voice message] 文本` | 不用配 |
| 出站（它发语音） | `qq_voice` 合成 WAV → 模型再调 `qqbot_send_file` | 要配 TTS Key + `extraRoots` |

细节与参数见 [工具面 §5](../03-reference/tool-surface.md)。

---

## 6. 装完自检清单

| 检查 | 命令 / 位置 | 期望 |
|---|---|---|
| 配置能组合 | `dsh --profile web --dump-config` | exit 0、**零警告** |
| 插件都活着 | GUI → 插件，或 `plugin_list` | 五个自研插件 `active`（core 是共享库，不是插件条目） |
| 连上了 | `ss -tnp \| grep 443` 对端含 `api.bot.qq.com` | ESTABLISHED |
| 入站通了 | 私聊一句 | 有回复，且 `sessions/--…QQ_msg--/session-<uuid>/` 出现 |
| preset 生效 | 会话日志首行 `agentPreset: "qq"` | 是 |
| 工具面收窄 | 会话日志 `request/header` 的工具数 | **16** |
| 归组 | GUI 会话列表 | 在 `QQ_msg` 工作区里，不在「未分组」 |

---

## 7. 卸载顺序（重要）

| 卸谁 | 先做什么 | 否则 |
|---|---|---|
| `dsh-qq-voice` | 直接卸 | ✅ 安全（whale 白名单自动降级） |
| `dsh-qq-vault` | 直接卸 | ✅ 安全 |
| `dsh-qq-whale` | **先把 `im-qqbot.preset` 改成 `standard`** | ❌ 所有 QQ 会话创建失败 |
| `im-qqbot` | 直接卸 | 通道消失，其余正常 |

---

## 8. 参考

- 结构：[架构说明](../05-handover/ARCHITECTURE.md) · 操作：[运维手册](../05-handover/OPERATIONS.md)
- 决策：[ADR-014 迁移](../04-explanation/decisions/ADR-014-official-qqbot.md) · [ADR-015 工具面](../04-explanation/decisions/ADR-015-tool-surface-restrict-semantics.md)
- 换机器：[迁移](./migrate.md)
