/**
 * dsh-qq-image 的配置契约。
 *
 * 三条贯穿全包的规矩（与同仓 share/voice 一致）：
 *   1. **全部字段 volatile**：设置页改完立刻生效，不用重载插件。所以调用方必须
 *      「每次用时现读」，不能把 readConfig 的结果缓存到模块作用域。
 *   2. **读到的值一律做类型校验 / 越界回落默认**：一个错字不该让插件装不上，
 *      也不该把 `undefined` 当成「关闭」或「不限」。
 *   3. **凭据与密钥不写死**：appId/appSecret 与 gen.apiKey 都留空，由部署方显式填写。
 *      appId/appSecret 与官方 QQ 插件是同一个 bot，这里只读、只用来换 access_token。
 *
 * 注意：schemastery 不允许「volatile 字段套在 volatile 字段里」，所以只有叶子字段标
 * `.volatile()`，`collect` / `gen` 两个对象本身不标；plainConfig 会递归把叶子引用解开。
 */

import SchemaModule from '@deepseek-ai/schemastery';

// schemastery 是 CJS 包：ESM 侧只有 default 导出，直接 `import { Schema }` 拿到的是
// undefined（同仓踩过）。两种形态都兼容。
const Schema = SchemaModule?.default ?? SchemaModule;

/** 1 MB 的字节数（配置里的 MB 一律按 MiB 解释）。 */
export const MB = 1024 * 1024;

/** 出厂默认值：readConfig 在字段缺失/类型不对时回落到这里。 */
export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  appId: '',
  appSecret: '',
  timeoutMs: 25000,
  maxImageMB: 10,
  stickerDir: '/data/dsh/home/Documents/deepseek-harness/QQ_msg/stickers',
  stickerMaxFiles: 500,
  stickerMaxMB: 200,
  send: Object.freeze({
    // 模型可自主发图；这两个数是防刷屏的上限，不是"用量配额"
    maxPerHour: 12,
    cooldownSec: 15,
  }),
  collect: Object.freeze({
    enabled: false,
    sourceDir: '/data/dsh/home/.dsh-qqbot/media',
    cooldownSec: 10,
  }),
  gen: Object.freeze({
    provider: 'ark',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'doubao-seedream-4-0-20260415',
    apiKey: '',
    size: '1024x1024',
    // 出图比普通请求慢得多（实测 40–70s），必须单独给预算，否则会被全局 timeoutMs(25s) 掐断
    timeoutMs: 120000,
  }),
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
    .description('总开关。默认开：装上即可用；关掉后三个工具都直接返回 disabled，自动收图也停'),
  appId: Schema.string().default(DEFAULT_CONFIG.appId).volatile()
    .description('QQ 机器人 AppID（QQ 开放平台 → 机器人 → 开发设置）。留空 = 发图返回 missing_credentials'),
  appSecret: secretString('QQ 机器人 AppSecret（只写字段，与 appId 一起换 access_token）。留空 = missing_credentials'),
  timeoutMs: Schema.number().default(DEFAULT_CONFIG.timeoutMs).volatile()
    .description('单次网络请求超时（毫秒）。图片下载、生图、QQ 接口都受它约束'),
  maxImageMB: Schema.number().default(DEFAULT_CONFIG.maxImageMB).volatile()
    .description('单张图片体积上限（MB）。本地读文件/网络下载/生图字节都按它拦，超了返回 too_large'),
  stickerDir: Schema.string().default(DEFAULT_CONFIG.stickerDir).volatile()
    .description('表情包库目录：图片文件按 <name>.<ext> 存放，索引是其中的 index.json'),
  stickerMaxFiles: Schema.number().default(DEFAULT_CONFIG.stickerMaxFiles).volatile()
    .description('表情包数量软上限。超了只在 list/stats 返回 warning，绝不静默删文件'),
  stickerMaxMB: Schema.number().default(DEFAULT_CONFIG.stickerMaxMB).volatile()
    .description('表情包总体积软上限（MB）。同样只 warning，不删'),
  send: Schema.object({
    maxPerHour: Schema.number().default(DEFAULT_CONFIG.send.maxPerHour).volatile()
      .description('每个会话每小时最多发多少张图（防刷屏）。默认 12；0 或负数表示不限'),
    cooldownSec: Schema.number().default(DEFAULT_CONFIG.send.cooldownSec).volatile()
      .description('同一会话两条图片的最小间隔（秒）。默认 15；0 表示不限'),
  }),
  collect: Schema.object({
    enabled: Schema.boolean().default(DEFAULT_CONFIG.collect.enabled).volatile()
      .description('自动收图开关：定时扫描 sourceDir，把新增图片收进表情包库（tag 含 auto）'),
    sourceDir: Schema.string().default(DEFAULT_CONFIG.collect.sourceDir).volatile()
      .description('自动收图的扫描目录。官方 QQ 插件把收到的媒体落在这里；首次启动只记录、不导入历史图'),
    cooldownSec: Schema.number().default(DEFAULT_CONFIG.collect.cooldownSec).volatile()
      .description('自动收图限频（秒）：两次入库之间至少隔这么久，避免一口气吞掉整屏图'),
  }),
  gen: Schema.object({
    provider: Schema.string().default(DEFAULT_CONFIG.gen.provider).volatile()
      .description('生图供应商。目前只实现 ark（火山方舟；任何 OpenAI 兼容的 /images/generations 也能用）'),
    baseUrl: Schema.string().default(DEFAULT_CONFIG.gen.baseUrl).volatile()
      .description('生图接口根地址，实际请求 {baseUrl}/images/generations'),
    model: Schema.string().default(DEFAULT_CONFIG.gen.model).volatile()
      .description('生图模型 id，如 doubao-seedream-4-0-20260415'),
    apiKey: secretString('生图 API Key（火山方舟 Bearer token）。留空 = image_generate 返回 missing_credentials'),
    size: Schema.string().default(DEFAULT_CONFIG.gen.size).volatile()
      .description('默认生成尺寸，如 1024x1024；工具参数里的 size 可覆盖'),
    timeoutMs: Schema.number().default(DEFAULT_CONFIG.gen.timeoutMs).volatile()
      .description('生图超时（毫秒），默认 120000。出图是慢请求，别用全局 timeoutMs 掐它'),
  }),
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

/** @param {unknown} value @param {string} fallback @returns {string} */
export function str(value, fallback) {
  return typeof value === 'string' ? value : fallback;
}

/** @param {unknown} value @param {boolean} fallback @returns {boolean} */
export function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * 数字归一：非数字回落默认，越界夹到边界（而不是当成"关闭"）。
 *
 * @param {unknown} value
 * @param {number} fallback
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function num(value, fallback, min, max) {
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
  const collect = plain.collect !== null && typeof plain.collect === 'object' ? plain.collect : {};
  const gen = plain.gen !== null && typeof plain.gen === 'object' ? plain.gen : {};
  return {
    enabled: bool(plain.enabled, DEFAULT_CONFIG.enabled),
    appId: str(plain.appId, '').trim(),
    appSecret: str(plain.appSecret, '').trim(),
    timeoutMs: Math.floor(num(plain.timeoutMs, DEFAULT_CONFIG.timeoutMs, 1000, 300000)),
    maxImageMB: num(plain.maxImageMB, DEFAULT_CONFIG.maxImageMB, 0.001, 50),
    stickerDir: str(plain.stickerDir, DEFAULT_CONFIG.stickerDir).trim() || DEFAULT_CONFIG.stickerDir,
    stickerMaxFiles: Math.floor(num(plain.stickerMaxFiles, DEFAULT_CONFIG.stickerMaxFiles, 1, 100000)),
    stickerMaxMB: num(plain.stickerMaxMB, DEFAULT_CONFIG.stickerMaxMB, 1, 10000),
    send: {
      maxPerHour: Math.floor(num(plain.send?.maxPerHour, DEFAULT_CONFIG.send.maxPerHour, 0, 1000)),
      cooldownSec: Math.floor(num(plain.send?.cooldownSec, DEFAULT_CONFIG.send.cooldownSec, 0, 3600)),
    },
    collect: {
      enabled: bool(collect.enabled, DEFAULT_CONFIG.collect.enabled),
      sourceDir: str(collect.sourceDir, DEFAULT_CONFIG.collect.sourceDir).trim() || DEFAULT_CONFIG.collect.sourceDir,
      cooldownSec: Math.floor(num(collect.cooldownSec, DEFAULT_CONFIG.collect.cooldownSec, 0, 3600)),
    },
    gen: {
      provider: (str(gen.provider, DEFAULT_CONFIG.gen.provider).trim() || DEFAULT_CONFIG.gen.provider).toLowerCase(),
      baseUrl: str(gen.baseUrl, DEFAULT_CONFIG.gen.baseUrl).trim() || DEFAULT_CONFIG.gen.baseUrl,
      model: str(gen.model, DEFAULT_CONFIG.gen.model).trim() || DEFAULT_CONFIG.gen.model,
      apiKey: str(gen.apiKey, '').trim(),
      size: str(gen.size, DEFAULT_CONFIG.gen.size).trim() || DEFAULT_CONFIG.gen.size,
      // 出图预算：默认 120s；允许用 gen.timeoutMs 覆盖，但下限 5s 防止被填成 0 后立刻超时
      timeoutMs: Math.floor(num(gen.timeoutMs, DEFAULT_CONFIG.gen.timeoutMs, 5000, 600000)),
    },
  };
}

/**
 * QQ 凭据齐不齐（两个都要非空）。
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

/**
 * 生图密钥填没填。
 *
 * @param {ReturnType<typeof readConfig>} cfg
 * @returns {boolean}
 */
export function hasGenKey(cfg) {
  return typeof cfg?.gen?.apiKey === 'string' && cfg.gen.apiKey !== '';
}

/**
 * 配置里的体积上限（字节）。
 *
 * @param {ReturnType<typeof readConfig>} cfg
 * @returns {number}
 */
export function maxImageBytes(cfg) {
  return Math.max(1, Math.floor(cfg.maxImageMB * MB));
}
