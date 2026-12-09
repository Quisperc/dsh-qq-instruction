/**
 * dsh-qq-whale 的配置契约 —— 设置页表单就是这个文件。
 *
 * 只有**两个**字段：`mode`（收到什么程度）与 `allowTools`（留下哪些工具）。
 * 为什么不做成「启用 / 隐藏」两个布尔：`enabled=false` + `hideFromModel=true` 是个
 * 自相矛盾的组合（关了还要隐藏？），两个布尔能拼出 4 种状态、其中 1 种没意义。
 * 改成一个三值枚举后，面板上不会出现"配了也不生效"的组合。
 *
 * DSH 的机制（读宿主插件源码核对过）：
 *   - 插件导出 `Config`（schemastery schema），DSH 拿它当设置表单的数据源；
 *   - 标 `.volatile()` 的字段可以**热改**：写回 profile 的 `cordis.patch.yml`，
 *     不重挂插件，下一回合读到的就是新值；
 *   - 嵌套 volatile 不允许，所以这里保持扁平。
 *
 * ⚠️ import 写法：本机 `@deepseek-ai/schemastery` 是 CJS 包，ESM 命名空间里
 *   只有 default（`import { Schema }` 会拿到 undefined）。
 */

import SchemaModule from '@deepseek-ai/schemastery';

/** schemastery 的构造函数（CJS 互操作：有时在 default 上，有时是命名空间本身）。 */
const Schema = SchemaModule?.default ?? SchemaModule;

/**
 * 收窄强度。三档而不是两个布尔，见文件头。
 *
 * - `off`   ：完全不碰工具面（不装 guard、不改可见名单）；
 * - `guard` ：执行期拦截——模型仍看得见全部工具，调用时被拒并给出理由；
 * - `hide`  ：guard + 首个 pre-step 用 restrict 把名单外的工具从可见列表摘掉（默认）。
 */
export const MODES = Object.freeze(['off', 'guard', 'hide']);

/** 默认档位。默认取最严格的一档：不配就是收窄。 */
export const DEFAULT_MODE = 'hide';

/**
 * 出厂白名单：人格聊天需要的最小集（23 项）。
 *
 * 刻意**不含** `web_search` / `web_fetch`：QQ 场景不需要通用联网工具，
 * `qq_webfetch` 是同一件事的完成版（带多引擎与代理配置）。两个等价工具同时在场，
 * 只会让模型每次联网都犹豫一下，还多占 token。
 *
 * `read_image` 必须留：识图唯一可用通路就是让 agent 打开落盘原图
 * （旧插件的「描述注入」实测空返回，已随协议迁移整体移除）。
 *
 * 改之前先想清楚「群友能不能借它搞事」：QQ 自有工具在插件内部还有拥有者/管理员二次鉴权，
 * 而 shell、子代理、后台任务这类根本不在名单里。
 */
/**
 * 工具面白名单，分两层：
 *   - CORE_ALLOW：少了它这个会话就没法正常工作（读写、发文件、记忆、提问）；
 *   - OPTIONAL_ALLOW：锦上添花（语音）。对应插件被卸载时**自动降级**，不让整个收窄失效。
 *
 * 2026-12-02 的教训：以前是「一项缺失就整体跳过」，于是卸载 voice 后收窄会**静默失效**，
 * 会话又拿到全量工具面。分层后：缺 CORE 仍然拒绝动手（宁可不动也不能把工具面削成残废），
 * 缺 OPTIONAL 只告警并从名单里剔除。
 */
export const CORE_ALLOW = Object.freeze([
  'qqbot_send_file', // 官方 QQ 插件：发文件/语音的唯一出口
  'read', 'write', 'edit', 'read_image',
  'ask_user_question', 'todo_write',
  'memory_search', 'memory_read', 'memory_remember', 'memory_update',
  'memory_project', 'memory_find_similar', 'memory_dream', 'memory_home',
]);

export const OPTIONAL_ALLOW = Object.freeze([
  'qq_voice', // dsh-qq-voice：合成落盘（卸载后由 qqbot_send_file 直接发文件）
  /**
   * 联网（ADR-016）。这两个工具由 preset 的 tool-web 注册在 agent scope（scoped），
   * restrict 遮不到它们、也不会 deny 它们；但 **guard 是执行期白名单**——
   * 不写进来，模型能看见、一调用就被拒（2026-12-02 真机踩到：
   * 「QQ 场景：工具 web_search 不可用」）。
   * 放在 OPTIONAL 层：没挂 tool-web 时名单里多两个名字也无害（guard 只比对名字）。
   */
  'web_search',
  'web_fetch',
  /**
   * 分享解析（ADR-017，dsh-qq-share）。同样道理：它注册在全局，
   * restrict 会把它当"白名单外"遮掉、guard 也会拒——必须显式放行。
   * 放在 OPTIONAL：不装 share 插件时名单里多一个名字无害。
   */
  'share_post',
  /** 发图（ADR-018）：本地/网络/表情包/生图，三条工具都由 dsh-qq-image 提供。 */
  'image_send',
  'sticker_manage',
  'image_generate',
]);

export const DEFAULT_ALLOW = Object.freeze([...CORE_ALLOW, ...OPTIONAL_ALLOW]);

/**
 * preset 的 id —— **由包内 `cordis.patch.yml` 的条目 id 决定**，不是配置项。
 *
 * 想改名是可以的，但要同时改三处（见 README）：patch 的条目 id、preset 的 `config.id`、
 * 以及官方插件的 `preset`（它指向本插件提供的 preset）。做成面板字段就变成"改了必然坏"的假旋钮：
 * `agentPresetCustom` 是拿字符串去 registry 查的，指不到就是每条 QQ 消息内部错误。
 */
export const PRESET_ID = 'qq';

/** 出厂默认值（readConfig 在字段缺失/类型不对时回落用）。 */
export const DEFAULT_CONFIG = Object.freeze({
  mode: DEFAULT_MODE,
  allowTools: DEFAULT_ALLOW,
});

/**
 * 配置契约。
 *
 * `mode` 用 union-of-const + `.loose()`：YAML 里写错值（比如 `mode: disable`）时
 * 回落到默认档而不是让整个条目校验失败——一个错字不该让插件装不上。
 */
export const Config = Schema.object({
  // 用 string 而不是 union-of-const：union 在 JSON Schema 投影里会退化成 anyOf:[{}]，
  // 枚举值丢失、还会带一条 loose 限制告警；合法值由 readConfig 兜（越界即回落默认）。
  mode: Schema.string().default(DEFAULT_MODE).volatile()
    .description('收窄强度，三选一：off=不限制 / guard=调用时拦（模型仍可见）/ hide=同时隐藏（默认）'),
  allowTools: Schema.array(Schema.string()).default(DEFAULT_ALLOW).volatile()
    .description('允许 QQ 会话使用的工具白名单；留空 = 不限制'),
});

/** cosmokit 的 volatile 引用标记（跨模块共享 symbol，用 Symbol.for 取同一份）。 */
const VOLATILE_WRITE = Symbol.for('cosmokit.volatile.write');

/** 是否是 volatile 引用对象。 */
const isVolatileRef = (value) => typeof value === 'object' && value !== null && VOLATILE_WRITE in value;

/**
 * 把（可能含 volatile 引用的）已解析配置还原成普通对象。
 *
 * volatile 字段在运行时是**引用对象**（`.get()` 才是当前值），
 * 直接读 `config.mode` 拿到的是引用而不是字符串。
 *
 * @param {unknown} value 任意配置值
 * @returns {any} 纯普通对象 / 数组 / 标量
 */
export function plainConfig(value) {
  if (isVolatileRef(value)) {
    try {
      return plainConfig(value.get());
    } catch {
      return undefined;
    }
  }
  if (Array.isArray(value)) return value.map(plainConfig);
  if (value !== null && typeof value === 'object') {
    // 兜底：个别运行时把引用暴露成带 get() 的普通对象，但没有那个 symbol。
    if (typeof value.get === 'function' && !(value instanceof Map) && !(value instanceof Set)) {
      try {
        return plainConfig(value.get());
      } catch { /* 不是引用，按普通对象继续 */ }
    }
    const out = {};
    for (const key of Object.keys(value)) out[key] = plainConfig(value[key]);
    return out;
  }
  return value;
}

/**
 * 读出**当前**配置（每次事件调用一次，天然拿到热改后的值）。
 *
 * 逐字段做类型校验：缺失、类型不对、枚举外的值，一律回落出厂默认——
 * 宁可退回安全默认，也不要让 `{}` 被当成"关闭收窄"。
 *
 * @param {unknown} rawConfig 插件收到的原始配置（volatile 字段可能是引用）
 * @returns {{ mode: 'off'|'guard'|'hide', allowTools: string[] }}
 */
export function readConfig(rawConfig) {
  const plain = plainConfig(rawConfig) ?? {};
  const mode = MODES.includes(plain.mode) ? plain.mode : DEFAULT_CONFIG.mode;
  const allowTools = Array.isArray(plain.allowTools) && plain.allowTools.every((n) => typeof n === 'string')
    ? plain.allowTools
    : DEFAULT_CONFIG.allowTools;
  return { mode, allowTools };
}

/**
 * 是否真的要做收窄。
 *
 * `allowTools` 为空数组的语义是**不限制**（不是"什么都不允许"），
 * 这条语义必须由这里统一兜住，调用方不要自己判断。
 *
 * @param {{ mode: string, allowTools: string[] }} cfg readConfig 的结果
 * @returns {boolean}
 */
export function isRestrictionActive(cfg) {
  return cfg.mode !== 'off' && Array.isArray(cfg.allowTools) && cfg.allowTools.length > 0;
}

/**
 * 是否连"看不见"也要做（mode=hide）。
 * @param {{ mode: string }} cfg readConfig 的结果
 * @returns {boolean}
 */
export function wantsHide(cfg) {
  return cfg.mode === 'hide';
}
