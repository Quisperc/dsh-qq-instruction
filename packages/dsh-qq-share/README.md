# dsh-qq-share

把 **Twitter/X 链接**解析成内容，并以**原生媒体流**发到当前 QQ 会话。

> 版本 **0.1.0** · 工具 `share_post` · 零第三方依赖（只用 Node 内置 + 宿主的 schemastery）

它做一件事：收到 `x.com` / `twitter.com` 的推文链接，抓正文/作者/互动数据/图片/视频，
然后**按固定顺序**投递到当前 QQ 会话——先文字块，再图片，最后视频。

---

## 一、它长什么样

工具：`share_post(url, send?)`

```jsonc
// 返回值（成功）
{
  "ok": true,
  "provider": "twitter",
  "title": "Elon Musk 的推文",
  "markdown": "**Elon Musk** @elonmusk\n…",
  "images": 2,
  "video": true,
  "sent": true,
  "messageIds": ["…", "…", "…", "…"]
}
// 失败
{ "ok": false, "reason": "not_a_qq_session", "message": "当前不在 QQ 会话里，无法发送" }
```

`reason` 取值：`unsupported_provider` / `not_a_qq_session` / `missing_credentials` /
`fetch_failed` / `no_content` / `send_failed` / `disabled`。

### 发送顺序（固定）

1. **markdown 文本块**：`**作者** @handle` + 正文（截断到 `maxTextChars`）+ 互动数据 + 原链接
2. **图片**：按推文里的顺序，最多 `maxImages` 张，逐张上传后发送
3. **视频**：`duration ≤ maxVideoSeconds` 且字节 ≤ `maxVideoMB` 才发；否则**不发视频**，
   在第 1 步的 markdown 末尾加一行 `🎬 视频较长/较大，点链接看原推`

视频能不能发，在发文字块**之前**就定下来（需要的话先把字节下下来）——QQ 主动消息不能补发文字，
分两条既多花配额也对不上。

---

## 二、为什么不用图床（重要）

QQ 的 markdown 卡片 / 图片消息要求图片资源在 **QQ 自己的域**内；直接把
`pbs.twimg.com` 的外链塞进去，平台会以 **40034141** 拒绝。用第三方图床还要多一次外链审核、
多一个失效点，并且同样可能被拒。

所以本包走的是「**自己上传字节**」：

```
POST /v2/{users|groups}/{openid}/files
     { file_type: 1|2, file_data: <base64>, srv_send_msg: false }   → { file_info }
POST /v2/{users|groups}/{openid}/messages
     { msg_type: 7, media: { file_info } }
```

这条路上没有外网 URL，不受 40034141 限制，也不依赖任何图床。

---

## 三、配置项

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 总开关。关掉后工具返回 `disabled` |
| `appId` | `''` | QQ 机器人 AppID（与官方 QQ 插件同一套）。空 = `missing_credentials` |
| `appSecret` | `''` | QQ 机器人 AppSecret（只写字段） |
| `timeoutMs` | `20000` | 单次请求超时（fxtwitter / 媒体下载 / QQ 接口） |
| `maxImageMB` | `10` | 单张图片体积上限（流式检查，超了不发这张） |
| `maxVideoMB` | `50` | 视频体积上限（流式检查，超了不发视频） |
| `maxImages` | `4` | 最多发几张图（`0` = 不发图） |
| `maxVideoSeconds` | `180` | 视频时长上限（秒），超了只留提示 |
| `maxTextChars` | `1000` | 正文最多多少字，超过截断 |

凭据来源：QQ 开放平台 → 机器人 → 开发设置。**代码里不写死任何 bot 身份**，缺凭据一律
`missing_credentials`，不会静默用别的号发。

### 当前会话怎么定位

工具拿到的是 `exec.agent.session.id`，然后反查官方 QQ 插件的映射文件
`~/.dsh-qqbot/model-prefs.json`（容器内 `/data/dsh/home/.dsh-qqbot/model-prefs.json`）：

```json
{ "sessionIds": { "qqbot:102049577:c2c:C0D9…": "session-74f4ea3e-…" } }
```

找到 `value === sessionId` 的键后解析出 `qqbot:<appId>:<c2c|group>:<openid>`。
读不到 / 没有匹配项 → `not_a_qq_session`（在 Web GUI 里点链接就是这种情况，不是错误）。
路径可用环境变量 `DSH_QQBOT_PREFS` 覆盖。

---

## 四、在 profile 里怎么挂

本包依赖宿主 profile 的 `@deepseek-ai/schemastery`（不在公开 npm），不能独立 `npm install` 后直接跑：

```bash
# 1) 软链进 profile（依赖名 = 包名）
ln -sfn /data/dsh/home/QQBotV2/dsh-qq-instruction/packages/dsh-qq-share \
        /data/dsh/profiles/web/node_modules/dsh-qq-share

# 2) 包目录里也要有 node_modules 软链（Node 按真实路径解析，否则 dsh-tools / schemastery 导入失败、工具静默不注册）
ln -sfn /data/dsh/profiles/web/node_modules \
        /data/dsh/home/QQBotV2/dsh-qq-instruction/packages/dsh-qq-share/node_modules
```

然后在 profile 的 `cordis.patch.yml` 里加一条（`dsh.bundle.patch` 会自动带进来，
手工挂时就是这一条）：

```yaml
- insert:
    - id: dsh-qq-share
      name: 'dsh-qq-share'
      config:
        appId: '102049577'
        appSecret: '<填自己的>'
```

改配置不需要重启插件：所有字段都是 `volatile`，设置页改完立即生效。

---

## 五、扩展新 provider（三步）

1. 新建 `lib/providers/<site>.js`，导出 `createXxxProvider()`，返回
   `{ id, match(url) → {statusId} | null, fetchPost(statusId, {timeoutMs, signal}) → post }`；
2. `post` 归一成 `{provider, statusId, url, text, createdAt, author:{name, screen_name}, stats:{likes,reposts,replies,views}, media:{photos:[{url}], video:{url, durationSec}|null}}`；
3. 在 `lib/providers/index.js` 的 `createRegistry()` 里注册一行（或调用方启动时 `register(provider)`）。

工具层只认 `match` / `fetchPost`，不会因为多一个站点而改动。`match` 命中未知域名返回 `null`，
工具回 `unsupported_provider`——不猜。

---

## 六、已知边界

- **未在真机验证**：文字块已实测 200、图片/视频上传与 `msg_type=7` 已实测 200；
  大文件截断、超时长降级的**端到端**行为只有单测覆盖。
- 只发主动消息，不拿 `msg_id`；平台频控 60qpm（bot）/ 20qpm（单关系）/ 每群每天 1000 条。
- 一条推文只发**第一个**视频；图片按 `maxImages` 截断。
- 不做转码：视频格式由 fxtwitter 给出（mp4），QQ 是否接受取决于平台侧。

## 依赖与兼容性

本包**静态 import** `@deepseek-ai/dsh-tools` 的 `defineTool`（与官方 `dsh-tool-todo` / `dsh-tool-ask-user` / `dsh-tool-fs` 完全一致的写法）：

```js
import { defineTool } from '@deepseek-ai/dsh-tools';

export const inject = ['tools'];

export function apply(ctx, config) {
  const def = defineTool(createShareTool({ getConfig: () => readConfig(config) }));
  ctx.effect(() => ctx.tools.register(def));   // 同步注册
}
```

**为什么不动态 import**：工具注册必须与插件生命周期同步。放进 `void (async () => { await import(...) })` 后，bundle 热重载时可能落在失效的 ctx 上——schema 有、执行器没有，调用报 `unknown tool`（2026-12-06 真机踩过，见 CHANGELOG 0.1.1）。

**代价与应对**：静态 import 带来版本耦合，所以：

| 声明 | 作用 |
|---|---|
| `peerDependencies['@deepseek-ai/dsh-tools']` | 让安装器在安装期就校验宿主版本，而不是运行期报"模块找不到" |
| `engines.dsh` 与 `dsh.compatibility.dsh` | 同一个范围 `>=0.2.2-rc.5 <0.3.0`，DSH 升大版本时明确拒绝而不是半死不活 |

升级 DSH 时先跑 `npm test`；若 `defineTool` 签名变化，会在加载期直接报错（fail fast），按报错改一行即可。
