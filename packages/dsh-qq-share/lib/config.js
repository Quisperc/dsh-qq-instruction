/**
 * dsh-qq-share 的配置契约。
 *
 * 两条贯穿全包的规矩（与同仓 voice/whale 一致）：
 *   1. **全部字段 volatile**：设置页改完立刻生效，不用重载插件。所以调用方必须
 *      「每次用时现读」，不能把 readConfig 的结果缓存到模块作用域。
 *   2. **读到的值一律做类型校验 / 越界回落默认**：一个错字不该让插件装不上，
 *      也不该把 `undefined` 当成「关闭」或「不限」。
 *
 * 凭据（appId / appSecret）必须显式配置，代码里不写死任何 bot 身份：
 * 同一套凭据官方 QQ 插件也在用，这里只读、只用来换 access_token。
 */

import SchemaModule from '@deepseek-ai/schemastery';

// schemastery 是 CJS 包：ESM 侧只有 default 导出，直接 `import { Schema }` 拿到的是
// undefined（同仓踩过）。两种形态都兼容。
const Schema = SchemaModule?.default ?? SchemaModule;

/** 出厂默认值：readConfig 在字段缺失/类型不对时回落到这里。 */
export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  appId: '',
  appSecret: '',
  timeoutMs: 20000,
  maxImageMB: 10,
  maxVideoMB: 50,
  maxImages: 4,
  maxVideoSeconds: 180,
  maxTextChars: 1000,
});

/**
 * 只写字段。
 *
 * 为什么不写 `.default('')`：写了默认值，求值结果里「一定有这个键」，设置页会把
 * **没填过**的凭据显示成「已设置」。空串直接归一成 undefined。
 *
 * @param {string} description 设置页上的说明
 * @returns {any} schemastery 字段
 */
const secretString = (description) => Schema.transform(Schema.string(), (value) => (
  typeof value === 'string' && value.trim() === '' ? undefined : value
)).role('secret').volatile().description(description);

/** 配置契约。字段顺序即设置页里的呈现顺序。 */
export const Config = Schema.object({
  enabled: Schema.boolean().default(DEFAULT_CONFIG.enabled).volatile()
    .description('总开关。默认开：装上即可用；关掉后 share_post 直接返回 disabled'),
  appId: Schema.string().default(DEFAULT_CONFIG.appId).volatile()
    .description('QQ 机器人 AppID（QQ 开放平台 → 机器人 → 开发设置）。留空 = 不下发，share_post 返回 missing_credentials'),
  appSecret: secretString('QQ 机器人 AppSecret（只写字段，与 appId 一起换 access_token）。留空 = missing_credentials'),
  timeoutMs: Schema.number().default(DEFAULT_CONFIG.timeoutMs).volatile()
    .description('单次网络请求超时（毫秒）。fxtwitter 抓取、媒体下载、QQ 接口都受它约束'),
  maxImageMB: Schema.number().default(DEFAULT_CONFIG.maxImageMB).volatile()
    .description('单张图片的体积上限（MB）。下载时边下边数，超了立刻放弃、不发这张'),
  maxVideoMB: Schema.number().default(DEFAULT_CONFIG.maxVideoMB).volatile()
    .description('视频体积上限（MB）。同样边下边数，超了不发视频，只在文字里留「点链接看原推」'),
  maxImages: Schema.number().default(DEFAULT_CONFIG.maxImages).volatile()
    .description('一条推文最多发几张图（0 = 不发图，只发文字块）'),
  maxVideoSeconds: Schema.number().default(DEFAULT_CONFIG.maxVideoSeconds).volatile()
    .description('视频时长上限（秒）。超过就只发文字并提示点链接，不下载、不上传'),
  maxTextChars: Schema.number().default(DEFAULT_CONFIG.maxTextChars).volatile()
    .description('正文最多多少字，超过截断（QQ markdown 单条不宜过长）'),
});

/** cosmokit 的 volatile 引用标记（跨模块共享 symbol）。 */
const VOLATILE_WRITE = Symbol.for('cosmokit.volatile.write');

/** @param {unknown} value */
const isVolatileRef = (value) => typeof value === 'object' && value !== null && VOLATILE_WRITE in value;

/**
 * 把（可能含 volatile 引用的）已解析配置还原成普通对象。
 *
 * volatile 字段运行时是**引用对象**（`.get()` 才是当前值），直接读拿到的是引用。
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

/** @param {unknown} value @param {number} fallback @returns {string} */
const str = (value, fallback) => (typeof value === 'string' ? value : fallback);

/** @param {unknown} value @param {boolean} fallback @returns {boolean} */
const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);

/**
 * 数字归一：非数字回落默认，越界夹到边界（而不是当成"关闭"）。
 *
 * @param {unknown} value
 * @param {number} fallback
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function num(value, fallback, min, max) {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

/**
 * 读出**当前**配置（每次调用一次，天然拿到热改后的值）。
 *
 * @param {unknown} rawConfig 插件收到的原始配置（volatile 字段可能是引用）
 * @returns {typeof DEFAULT_CONFIG}
 */
export function readConfig(rawConfig) {
  const plain = plainConfig(rawConfig) ?? {};
  return {
    enabled: bool(plain.enabled, DEFAULT_CONFIG.enabled),
    appId: str(plain.appId, '').trim(),
    appSecret: str(plain.appSecret, '').trim(),
    timeoutMs: Math.floor(num(plain.timeoutMs, DEFAULT_CONFIG.timeoutMs, 1000, 120000)),
    maxImageMB: num(plain.maxImageMB, DEFAULT_CONFIG.maxImageMB, 1, 50),
    maxVideoMB: num(plain.maxVideoMB, DEFAULT_CONFIG.maxVideoMB, 1, 200),
    maxImages: Math.floor(num(plain.maxImages, DEFAULT_CONFIG.maxImages, 0, 9)),
    maxVideoSeconds: num(plain.maxVideoSeconds, DEFAULT_CONFIG.maxVideoSeconds, 1, 3600),
    maxTextChars: Math.floor(num(plain.maxTextChars, DEFAULT_CONFIG.maxTextChars, 50, 5000)),
  };
}

/**
 * 凭据齐不齐（两个都要非空）。
 *
 * 这里只判空：真正的校验会由 QQ 的 token 接口给出（错误码更准确）。
 *
 * @param {ReturnType<typeof readConfig>} cfg
 * @returns {boolean}
 */
export function hasCredentials(cfg) {
  return typeof cfg?.appId === 'string' && cfg.appId !== ''
    && typeof cfg?.appSecret === 'string' && cfg.appSecret !== '';
}
