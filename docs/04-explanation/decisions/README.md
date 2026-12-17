# ADR 索引（架构决策记录）

> **ADR 只增不改。** 每篇正文保持写下时的原貌，后续变化用「被谁修订/取代」表达，不回头改历史。
> 本文是导航：一句话结论 + 当前状态。**读 ADR 时先看状态**，别把已被取代的方案当成现行设计。

| 编号 | 一句话 | 状态 |
|---|---|---|
| [ADR-001](./ADR-001-adopt-dsh-qq-bot.md) | 采用社区插件 `dsh-qq-bot` 接 OneBot，不自研桥接层 | 🕚 历史（现行见 ADR-014/015） |
| [ADR-002](./ADR-002-tts-realtime-websocket.md) | TTS 走实时 WebSocket，不走 HTTP 接口 | 🕚 历史（现行见 ADR-014/015） |
| [ADR-003](./ADR-003-whale-plugin.md) | 把人格/配置做成独立插件，而不是继续堆 YAML | 🕚 历史（现行见 ADR-014/015） |
| [ADR-004](./ADR-004-client-half-required.md) | 插件配置区必须由 client 半注入 slot `plugins.bundle.config` | 🕚 历史（现行见 ADR-014/015） |
| [ADR-005](./ADR-005-soul-md-evaluation.md) | 不采用 `dsh-soul-md`，记忆改用 `meow-memory` | 🕚 历史（现行见 ADR-014/015） |
| [ADR-006](./ADR-006-persona-vs-agent-preset.md) | 人格走 `persona.*`，preset 只管「挂哪些插件」 | 🕚 历史（现行见 ADR-014/015） |
| [ADR-007](./ADR-007-whale-scope.md) | whale 降级为「内容 + 生成器」，不装为插件 | 🕚 历史（现行见 ADR-014/015） |
| [ADR-008](./ADR-008-whale-as-preset-provider.md) | whale 改做「preset 提供者」 | 🕚 历史（现行见 ADR-014/015） |
| [ADR-009](./ADR-009-preset-plugins-no-inherit.md) | `plugins: []` 不是继承默认，是「什么都没有」 | 🕚 历史（现行见 ADR-014/015） |
| [ADR-010](./ADR-010-restricted-preset-for-qq.md) | QQ 场景用受限 preset，从标准 22 行**裁剪**而非照抄 | 🕚 历史（现行见 ADR-014/015） |
| [ADR-011](./ADR-011-host-provide-and-activation-tests.md) | host 半必须 `ctx.provide` 注册服务；「能激活」要进测试 | 🕚 历史（现行见 ADR-014/015） |
| [ADR-012](./ADR-012-whale-preset-only.md) | whale 收窄为「只提供 preset」，删掉人格配置面/设置页/导出 | 🕚 历史（现行见 ADR-014/015） |
| [ADR-013](./ADR-013-voice-tts-stt-route.md) | 语音（TTS/STT）的实现路线与协议评估：qq-bot 入站丢音频、出站无入口；社区插件均错位（官方协议/浏览器朗读）；TTS 自建只发不收的 WS，STT 等上游 | 🕚 历史（现行见 ADR-014/015） |
| [ADR-014](./ADR-014-official-qqbot.md) | 从 NapCat/OneBot 转向官方 QQ Bot 协议：官方插件自带 STT 与原生 sendVoice，voice 改做 TTS 落盘、whale 重写白名单、vault 待适配 | ✅ **已落地**（2026-12-02） |
| [ADR-015](./ADR-015-tool-surface-restrict-semantics.md) | `tools.restrict` 只遮**全局**工具，scoped 注册遮不掉 → 收窄改为「preset 控制 scoped + deny 精确遮全局」 | ✅ **有效**（「CORE 缺项就跳过」部分被 ADR-022 修订） |

| [ADR-016](./ADR-016-enable-web-tools.md) | 给 QQ 会话加回联网工具（web_search / web_fetch）：玩梗需要时效信息 | ✅ **有效**（修订 ADR-010 的「裁掉联网」） |

| [ADR-017](./ADR-017-share-native-media.md) | 分享解析走「原生媒体流」（图片/视频自己上传），不做卡片：卡片封面需国内图床，外链一律 40034141 | ✅ **有效** |

| [ADR-018](./ADR-018-image-plugin-and-core.md) | 抽 `dsh-qq-core`（transport/peer/media/hash）+ 新增 `dsh-qq-image`（本地/网络/表情包/生图） | ✅ **有效** |

| [ADR-019](./ADR-019-collect-by-model.md) | 收表情包改为模型决定（`sticker_manage action=collect`），关闭自动扫描 | ✅ **有效** |

| [ADR-020](./ADR-020-autonomous-image.md) | 让模型自主决定发不发图：persona 显式授权 + 插件层节流（12 张/小时、15 秒间隔） | ✅ **有效** |

| [ADR-021](./ADR-021-dsh-0-3-upgrade.md) | DSH 0.3 升级适配：只动自研插件（工具注册表 API / tool-fs.applyPatch / 兼容范围），第三方插件原样保留 | ✅ **已落地**（实际升级 `0.3.0-rc.3` 并完成真机验收，见 ADR-022） |

| [ADR-022](./ADR-022-fail-closed-tool-surface.md) | 工具面收窄改为 fail-closed：缺官方/可选工具只告警、不再整体跳过 `restrict`；常驻监听 `tools/change`；权限层 v2 与卸载失效 | ✅ **现行**（修订 ADR-015 的缺项跳过策略） |

---

## 版本状态（2026-12-17）

- **ADR-001 ~ ADR-013 = 历史决策**：记录的是 NapCat/OneBot 时代与插件演进过程中的判断，**仅作考古**，不要照此实现。
  被时代淘汰的具体表现：ADR-001/002/007/008/012 描述的对象（`dsh-qq-bot`、自建第二条 WS、qq-bot 的 persona.text）都已不存在。
- **ADR-014 = 现行**：官方 QQ Bot 协议迁移（已落地）。
- **ADR-015 = 现行**：工具面收窄的正确语义（`restrict` 只遮全局工具）。
- **ADR-021 = 现行**：DSH 0.3 升级适配；只改自研插件，第三方提供商插件不动。
- **ADR-022 = 现行**：工具面收窄改为 fail-closed（2026-12-17 升级后实锤）。

## 读 ADR 的两个提醒

1. **过期结论仍留着是故意的**：ADR-007 被取代、ADR-003 的自动渲染论断被推翻，正文都没改——它们的价值在于「为什么当时会这么判断、后来怎么被证伪」。要现行结论，看状态列。
2. **ADR 不是操作手册**：怎么改配置、怎么验证、怎么回滚，一律看 [`../../05-handover/OPERATIONS.md`](../../05-handover/OPERATIONS.md)。

## 已补的缺口

- 工具面收窄的正确实现 → ADR-015（2026-12-02）。
- 工具面收窄的 fail-closed 修订 → ADR-022（2026-12-17）。

## 还缺的 ADR（已知）

- **未记录**：`dsh-qq-vault` 的诞生决策（为什么单独一个插件而不是并进 whale）。
- **未记录**：工具收窄为什么从 `restrict` 改成 guard 优先 + 首个 pre-step 隐藏（2026-11-14 的缩表事故）。
- **未记录**：平台限制（webserver 仅 GET/HEAD、`inject` 必须声明服务）——目前只写在 `05-handover/OPERATIONS.md` §7。

需要时再补，不必为了凑数造 ADR。
