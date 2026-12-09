/**
 * 自动收图：定时扫描「官方 QQ 插件落盘媒体的目录」，把新增图片收进表情包库。
 *
 * 为什么是「扫目录」而不是「监听入站事件」：官方 QQ 插件不暴露收图回调（我们也不去改
 * 上游），但收到的图片会落到 `<home>/.dsh-qqbot/media`。于是用一个 5 秒的心跳去看
 * 目录里有没有新文件——简单、零耦合、上游升级也不影响。
 *
 * 三条不能破的规矩：
 *   1. **首次启动只记录、不导入**：进程刚起来时目录里可能躺着几百张历史图，
 *      全部收进来既吵又慢，所以第一次 scan 只建立基线集合。
 *   2. **sha256 去重 + cooldown 限频**：同一张图转发多次只入一份；两次入库之间
 *      至少隔 `collect.cooldownSec` 秒，避免一口气吞掉整屏。
 *   3. **异常全部吞掉并记日志**：收图是后台锦上添花，任何 IO/索引错误都不能
 *      影响主流程（发消息、工具调用）。
 *
 * 本模块不注册定时器：`setInterval` 由 index.js 用 `ctx.effect` 管理生命周期，
 * 这里只提供可单测的 `scan()`。
 */

import fs from 'node:fs';
import path from 'node:path';

import { maxImageBytes } from './config.js';
import { IMAGE_EXTS, addImage, formatBytes, mimeOfExt } from './library.js';

/** 扫描间隔（毫秒）。 */
export const SCAN_INTERVAL_MS = 5000;

/**
 * 扩展名是不是图片。
 *
 * @param {string} fileName
 * @returns {boolean}
 */
export function isImageFile(fileName) {
  const ext = path.extname(String(fileName)).slice(1).toLowerCase();
  return IMAGE_EXTS.includes(ext);
}

/** @param {unknown} error @returns {string} */
function describe(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * 造一个采集器（纯逻辑，便于单测注入 fs / 时钟 / 配置）。
 *
 * @param {{
 *   getConfig: () => ReturnType<typeof import('./config.js').readConfig>,
 *   logger?: {warn?: (message: string) => void, info?: (message: string) => void},
 *   now?: () => number,
 *   fsImpl?: typeof fs,
 * }} deps
 * @returns {{
 *   scan: () => {ok: true, imported: number, [key: string]: any},
 *   tick: () => {ok: true, imported: number, [key: string]: any},
 *   stats: {imported: number, duplicates: number, skipped: number, errors: number},
 *   reset: () => void,
 * }}
 */
export function createCollector(deps) {
  const getConfig = deps.getConfig;
  const logger = deps.logger;
  const now = typeof deps.now === 'function' ? deps.now : Date.now;
  const fsImpl = deps.fsImpl ?? fs;

  /** @type {Set<string> | null} 首次 scan 后才有值：基线集合。 */
  let seen = null;
  let lastImportAt = -Infinity;

  const stats = { imported: 0, duplicates: 0, skipped: 0, errors: 0 };

  /**
   * 收一个文件（内部用；所有异常在这里吞掉）。
   *
   * @param {string} filePath
   * @param {ReturnType<typeof import('./config.js').readConfig>} cfg
   * @returns {{imported: boolean, reason?: string, name?: string, duplicate?: boolean}}
   */
  function importFile(filePath, cfg) {
    try {
      const timestamp = now();
      const cooldownMs = Math.max(0, (cfg.collect.cooldownSec ?? 0) * 1000);
      if (timestamp - lastImportAt < cooldownMs) {
        stats.skipped += 1;
        return { imported: false, reason: 'cooldown' };
      }

      const bytes = fsImpl.readFileSync(filePath);
      const maxBytes = maxImageBytes(cfg);
      if (bytes.length > maxBytes) {
        stats.skipped += 1;
        logger?.warn?.(`[dsh-qq-image] 自动收图跳过 ${path.basename(filePath)}：${formatBytes(bytes.length)} 超过上限 ${cfg.maxImageMB}MB`);
        return { imported: false, reason: 'too_large' };
      }

      const ext = path.extname(filePath).slice(1).toLowerCase();
      const added = addImage({
        dir: cfg.stickerDir,
        bytes,
        mime: mimeOfExt(ext),
        tags: ['auto'],
        maxBytes,
        now,
      });
      if (added.ok !== true) {
        stats.errors += 1;
        logger?.warn?.(`[dsh-qq-image] 自动收图入库失败 ${path.basename(filePath)}：${added.message}`);
        return { imported: false, reason: added.reason };
      }

      lastImportAt = timestamp;
      if (added.duplicate === true) {
        stats.duplicates += 1;
        return { imported: false, duplicate: true, name: added.name };
      }

      stats.imported += 1;
      logger?.info?.(`[dsh-qq-image] 自动收图入库：${added.name}（${formatBytes(added.bytes)}）`);
      return { imported: true, name: added.name };
    } catch (error) {
      stats.errors += 1;
      logger?.warn?.(`[dsh-qq-image] 自动收图出错 ${path.basename(String(filePath))}：${describe(error)}`);
      return { imported: false, reason: 'error' };
    }
  }

  /**
   * 扫一次目录。
   *
   * 第一次调用只建基线（`baseline` 是当时已有的图片数），不导入任何东西。
   *
   * @returns {{ok: true, imported: number, [key: string]: any}}
   */
  function scan() {
    try {
      const cfg = getConfig();
      if (cfg.enabled !== true || cfg.collect?.enabled !== true) {
        return { ok: true, imported: 0, enabled: false };
      }

      const dir = cfg.collect.sourceDir;
      let names;
      try {
        names = fsImpl.readdirSync(dir);
      } catch {
        // 目录还没建（官方插件还没收到过图）是正常状态，不是错误。
        return { ok: true, imported: 0, missingDir: true };
      }

      const current = new Set(
        names
          .filter((name) => typeof name === 'string' && isImageFile(name))
          .map((name) => path.join(dir, name)),
      );

      if (seen === null) {
        seen = current;
        return { ok: true, imported: 0, baseline: current.size };
      }

      const fresh = [...current].filter((filePath) => !seen.has(filePath)).sort();
      const nextSeen = new Set(current);

      /** @type {{file: string, imported: boolean, reason?: string, name?: string}[]} */
      const results = [];
      let imported = 0;
      for (const filePath of fresh) {
        const result = importFile(filePath, cfg);
        // 被 cooldown 挡掉的留给下一轮重试：不能直接记成「已见」，否则这张图就永远丢了。
        if (result.reason === 'cooldown') nextSeen.delete(filePath);
        results.push({ file: path.basename(filePath), ...result });
        if (result.imported === true) imported += 1;
      }
      seen = nextSeen;

      return { ok: true, imported, scanned: fresh.length, results };
    } catch (error) {
      // 兜底：scan 自身也不许把异常漏给 setInterval。
      logger?.warn?.(`[dsh-qq-image] 自动收图扫描失败：${describe(error)}`);
      return { ok: true, imported: 0, error: describe(error) };
    }
  }

  return {
    scan,
    tick: scan,
    stats,
    reset() {
      seen = null;
      lastImportAt = -Infinity;
      stats.imported = 0;
      stats.duplicates = 0;
      stats.skipped = 0;
      stats.errors = 0;
    },
  };
}
