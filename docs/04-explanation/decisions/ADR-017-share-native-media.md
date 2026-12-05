# ADR-017：分享解析走「原生媒体流」，不做卡片

- 状态：已落地（dsh-qq-share 0.1.0 / whale 0.18.0）
- 日期：2026-12-06

## 背景

用户要求：群里出现 Twitter/X 链接时，鱼能取回正文、图片、视频；「最好用 QQ 官方卡片的形式」；并且后期要能接哔哩哔哩 / 小红书 / 抖音。

社区里有现成方案（[@zaofan/dsh-qqbot](https://dshfind.com/zh/plugins/zaofan-make/dsh-qqbot) 是官方插件的活跃 fork，内置 `env.card()` / markdown 卡片 / 按钮，市场里还有 `bili-share`）。但它换掉了底座，我们要为一张卡片迁移整条链路。

所以先做真机探针，用实测结果决定，而不是靠文档推断。

## 探针结果（2026-12-06，qlab 单聊，真实 API）

| 测试 | 结果 |
|---|---|
| `msg_type=8` 图文卡片，pic_url = picsum / GitHub raw / **pbs.twimg.com** / jsdelivr | ❌ `40034141 图片转存失败` |
| `msg_type=8` 图文卡片，pic_url = 腾讯 qlogo CDN / 百度 | ✅ 200 |
| `msg_type=2` markdown（无图） | ✅ 200 |
| `/v2/users/{openid}/files` 上传字节 + `msg_type=7` | ✅ 200（图片、视频都成功） |

**结论**：卡片本身无需模板/权限（`template_id` 官方已废弃）；真正的门槛是 QQ 会把 `pic_url` 转存，**只有国内可达图床能过**。Twitter 的 `pbs.twimg.com` 永远过不了。

## 决策

**做「原生媒体流」**，而不是卡片：

1. **markdown 文本块**：作者、正文摘要、互动数据、原链
2. **图片**：下载字节 → `/files` 上传 → `msg_type=7` 发出（聊天里直接显示）
3. **视频**：同上，`file_type=2`（聊天里可直接播放，**卡片做不到**）

这样零图床依赖，而且「直接能看/能播」正是用户要的体验。卡片如果将来有备案图床，可作为可选门面加回来（不返工）。

## 架构（面向扩展）

```
dsh-qq-share
├─ providers/<platform>.js   每个文件导出 {id, match(url), fetchPost(id)}
│    twitter.js  → api.fxtwitter.com/2/status/<id>（免 key）
│    （bilibili / xhs / douyin 按同一契约新增文件即可，工具层不动）
├─ render.js    markdown 组装（截断、数字格式化、视频跳过提示）
├─ transport.js 独立 QQ REST 客户端（appId+secret 换 token；不启 WS，不干扰官方插件）
├─ peer.js      sessionId → peer（读 ~/.dsh-qqbot/model-prefs.json 反查）
└─ tools/share.js  工具 share_post(url, send=true)
```

**peer 定位**：官方插件把 `qqbot:<appId>:<c2c|group>:<openid>` → `sessionId` 存在 `model-prefs.json`，反查即可，不需要改上游。

**发送用主动消息**（不传 `msg_id`）：频控 60qpm（bot）/ 20qpm（单关系）/ 每群每天 1000 条，够用；也就不必为拿 `msg_id` 去改官方插件的回复链路。

## 代价

| 项 | 说明 |
|---|---|
| 频控 | 主动消息有上限；一条推文会占 1 + 图片数 + 视频数条配额 |
| 视频体积 | 超过 `maxVideoMB`（默认 50）或时长 > `maxVideoSeconds`（默认 180）不发视频，只在文本里提示点链接 |
| 无「卡片门面」 | 观感不如卡片；需要图床时可后续加 |

## 验证

- 单测 75 项（URL 路由、解析、渲染、peer、payload、降级）
- 真机：markdown → 图片 → **视频上传发送均 200**
- `verify:official` 断言：插件条目存在 + `whale.allowTools` 含 `share_post`
