# 快速开始：让 QQ 里那条鱼动起来

> 从零到「私聊一句，它回一句」，大约 **15 分钟**。全流程不需要公网 IP、不需要反向代理、不需要另开端口。
> 出问题直接跳 [运维手册 §5.8 排障清单](../05-handover/OPERATIONS.md)。

## 一句话原理

```
QQ 用户 ──> 腾讯服务器 api.sgroup.qq.com ──(出站 WebSocket)──> DSH 里的官方插件 ──> 模型 ──> 回消息
```

**是 DSH 主动连出去**，所以你在 NAT 后面、容器里、没有域名，都能跑。

---

## 0. 前置条件

| 需要 | 说明 |
|---|---|
| DSH `0.3.0-rc.2`（本仓库支持 `>=0.2.2-rc.5 <0.4.0`） | `dsh --version` |
| 一个 QQ 开放平台机器人 | 见第 1 步，个人可申请 |
| 一个工作目录 | 建议 `/data/dsh/home/Documents/deepseek-harness/QQ_msg`（记忆库会建在这里） |

---

## 1. 在 q.qq.com 建机器人

1. 打开 <https://q.qq.com> → 登录 → **创建机器人**（个人/企业主体按提示走）。
2. 记下两个值：
   - **AppID**（纯数字，例如 `102049577`）
   - **AppSecret**（一串随机字符，**不是**包名、不是 token）
3. 在「开发设置 / 沙箱配置」里：
   - 把**你自己**加进沙箱成员（否则私聊收不到）；
   - 建一个**沙箱群**并把机器人拉进去（群里调它需要 @，这是平台限制）。

> ⚠️ 别把 AppSecret 和安装命令搞混。曾经有人把 `@tencent-connect/dsh-qqbot@latest` 粘进密钥框，机器人一直连不上，排查了很久。

---

## 2. 装官方插件

```bash
dsh plugin --profile web add @tencent-connect/dsh-qqbot
```

它会带上协议连接器 `@tencent-connect/qqbot-connector`（peer 依赖，约 35 个包）。

装完确认条目存在：

```bash
dsh --profile web --dump-config | grep -A3 'id: im-qqbot'
```

---

## 3. 写配置（三条路选一条）

| 方式 | 适合 |
|---|---|
| Web GUI → 插件 → QQ 机器人 → 填表单 | 日常 |
| 直接改 `$DSH_HOME/profiles/web/cordis.patch.yml` | 一次配好、要版本化 |
| 让 AI 改（本仓库的开发流程） | 见 [安装](./installation.md) |

**最小配置**（YAML 片段，`im-qqbot` 条目下）：

```yaml
- id: im-qqbot
  config:
    appId: '102049577'
    appSecret: '<你的 Secret>'
    preset: qq                                   # 受限 preset，由 dsh-qq-whale 提供
    cwd: /data/dsh/home/Documents/deepseek-harness/QQ_msg
    requireMention: false                        # 群里不复述 @ 判定，但平台仍只推 @ 消息
    sendFile:
      restrictPaths: true
      extraRoots:
        - /data/dsh/home/Documents/deepseek-harness/QQ_msg/voice-out
```

> `preset: qq` 要求 **dsh-qq-whale** 已安装（它提供这张 preset 和工具面）。没装就填 `standard`。

---

## 4. 重启 / 重载

```bash
# 改的是 profile 配置：让宿主重新组合
dsh plugin --profile web disable im-qqbot && dsh plugin --profile web enable im-qqbot
```

容器里跑的话，重启容器更省事（1Panel → 容器 → 重启）。

---

## 5. 验证（三步，逐级放大）

| 步 | 做什么 | 期望 |
|---|---|---|
| 1 | 私聊机器人发「在吗」 | 几秒内回一句话 |
| 2 | 看会话是否落盘 | `$DSH_HOME/sessions/--…QQ_msg--/session-<uuid>/` 出现新目录 |
| 3 | 沙箱群里 **@机器人** 说一句 | 有回复；不 @ 则永远没有（平台限制） |

想看得更细（工具面是否生效、语音是否走通），看 [运维手册 §5.8](../05-handover/OPERATIONS.md)。

---

## 6. 下一步

| 想做的事 | 文档 |
|---|---|
| 让它有性格（大肥鱼人设卡） | [安装 §4 人格卡](./installation.md) |
| 会发语音 | [工具面 §5](../03-reference/tool-surface.md) |
| 限制它能用哪些工具 | [工具面](../03-reference/tool-surface.md) + [ADR-015](../04-explanation/decisions/ADR-015-tool-surface-restrict-semantics.md) |
| 换机器 / 迁移 | [迁移](./migrate.md) |
| 搞不懂为什么没反应 | [运维手册 §5.8](../05-handover/OPERATIONS.md) |
