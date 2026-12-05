/**
 * 把归一化后的 post 渲染成 QQ markdown 文本块。
 *
 * QQ 的 markdown 只认基础语法（标题 / 加粗 / 链接 / 列表），所以这里只用 `**粗体**`
 * 与纯文本的链接行，不写表格、不写 HTML。
 *
 * 「视频没发」的提示必须和正文在**同一条** markdown 里：QQ 的主动消息不能补发文字，
 * 分两条发既多花一条配额，也让模型/用户对不上。
 */

/** 视频被跳过（超时长/超大）时补在末尾的一行。 */
export const VIDEO_SKIP_NOTE = '🎬 视频较长/较大，点链接看原推';

/**
 * 数字格式化：大于 10000 用 `1.2万`。
 *
 * 缺失（null/undefined）返回空串，调用方据此省略整段——线上「❤ 0」和「没有点赞数」
 * 是两种情况，不能混。
 *
 * @param {unknown} value
 * @returns {string} 空串表示缺字段
 */
export function formatCount(value) {
  if (value === null || value === undefined || value === '') return '';
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 10000) return String(Math.floor(n));
  const wan = n / 10000;
  // 上万后一位小数足够：1.2万 / 12.3万 / 123万（再大就不要小数了）
  const text = wan >= 100 ? wan.toFixed(0) : wan.toFixed(1);
  return `${text.replace(/\.0$/, '')}万`;
}

/**
 * 截断正文到 `maxChars` 字（含省略号，结果长度不超过上限）。
 *
 * @param {unknown} text
 * @param {number} maxChars
 * @returns {string}
 */
export function truncateText(text, maxChars) {
  const source = typeof text === 'string' ? text.trim() : '';
  if (!Number.isFinite(maxChars) || maxChars <= 0) return source;
  if (source.length <= maxChars) return source;
  if (maxChars === 1) return '…';
  return `${source.slice(0, maxChars - 1)}…`;
}

/**
 * 互动数据行：`❤ 1.2万 · 🔁 34 · 💬 5 · 👁 8.8万`。
 *
 * @param {any} post
 * @returns {string} 一项都没有时返回空串
 */
export function buildStatsLine(post) {
  const stats = post?.stats ?? {};
  /** @type {string[]} */
  const parts = [];
  for (const [icon, key] of [['❤', 'likes'], ['🔁', 'reposts'], ['💬', 'replies'], ['👁', 'views']]) {
    const text = formatCount(stats[key]);
    if (text !== '') parts.push(`${icon} ${text}`);
  }
  return parts.join(' · ');
}

/**
 * 渲染正文块。
 *
 * @param {any} post normalizePost 的结果
 * @param {ReturnType<typeof import('./config.js').readConfig>} cfg
 * @param {{ videoSkipped?: boolean }} [extra]
 * @returns {string}
 */
export function buildMarkdown(post, cfg, extra = {}) {
  const author = post?.author ?? {};
  const name = (typeof author.name === 'string' && author.name.trim() !== '')
    ? author.name.trim()
    : (typeof author.screen_name === 'string' && author.screen_name.trim() !== '' ? author.screen_name.trim() : '未知作者');
  const handle = typeof author.screen_name === 'string' && author.screen_name.trim() !== ''
    ? ` @${author.screen_name.trim()}`
    : '';

  /** @type {string[]} */
  const lines = [`**${name}**${handle}`];

  const text = truncateText(post?.text, cfg?.maxTextChars ?? 1000);
  if (text !== '') lines.push(text);

  const stats = buildStatsLine(post);
  if (stats !== '') lines.push(stats);

  if (typeof post?.url === 'string' && post.url.trim() !== '') lines.push(`🔗 ${post.url.trim()}`);
  if (extra.videoSkipped === true) lines.push(VIDEO_SKIP_NOTE);

  return lines.join('\n');
}

/**
 * 给模型看的一句话标题。
 *
 * @param {any} post
 * @returns {string}
 */
export function buildTitle(post) {
  const name = typeof post?.author?.name === 'string' && post.author.name.trim() !== ''
    ? post.author.name.trim()
    : (typeof post?.author?.screen_name === 'string' && post.author.screen_name.trim() !== ''
      ? post.author.screen_name.trim()
      : '未知作者');
  return `${name} 的推文`;
}
