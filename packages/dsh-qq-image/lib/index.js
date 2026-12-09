/**
 * dsh-qq-image —— 给 QQBot 加发图能力（本地/网络/表情包/云端生图）。
 *
 * 只做四件事：
 *   1. 注册三个工具：
 *      - `image_send`：一张图发到当前 QQ 会话（path / url / sticker / generated 四种来源）；
 *      - `sticker_manage`：表情包库的 list/add/tag/remove/stats；
 *      - `image_generate`：调云端生图（默认火山方舟）并直接发出。
 *   2. 发送走 dsh-qq-core 的 REST 客户端（uploadMedia → sendMedia），不启 WebSocket、
 *      不碰官方插件的连接与会话状态，也不依赖图床。
 *   3. 后台自动收图：每 5 秒扫一次官方插件的媒体落盘目录，新增图片 → 表情包库
 *      （首次只建基线，之后受 cooldown 限频；异常全部吞掉）。
 *   4. 表情包库落在 `stickerDir`：图片是普通文件，索引是 index.json。
 *
 * 一条不能丢的约定：配置**每次现读**（volatile 字段是引用对象），
 * 只在启动时读一次的话，设置页改完不会生效。
 */

import { defineTool } from '@deepseek-ai/dsh-tools';

import {
  Config,
  DEFAULT_CONFIG,
  hasCredentials,
  hasGenKey,
  maxImageBytes,
  readConfig,
} from './config.js';
import { SCAN_INTERVAL_MS, createCollector, isImageFile } from './collect.js';
import { createGenerateTool, TOOL_DESCRIPTION as GENERATE_DESCRIPTION, TOOL_NAME as GENERATE_NAME } from './tools/generate.js';
import { createSendTool, deliverImage, parseSource, TOOL_DESCRIPTION as SEND_DESCRIPTION, TOOL_NAME as SEND_NAME } from './tools/send.js';
import { createStickerTool, TOOL_DESCRIPTION as STICKER_DESCRIPTION, TOOL_NAME as STICKER_NAME } from './tools/sticker.js';
import {
  INDEX_FILE,
  IMAGE_EXTS,
  addImage,
  emptyIndex,
  limitsWarning,
  libraryStats,
  listImages,
  readIndex,
  removeImage,
  resolveSticker,
  tagImage,
  writeIndex,
} from './library.js';
import { generateImage } from './generators/ark.js';

export { Config, DEFAULT_CONFIG, hasCredentials, hasGenKey, maxImageBytes, readConfig };
export { SCAN_INTERVAL_MS, createCollector, isImageFile };
export { createSendTool, deliverImage, parseSource, SEND_DESCRIPTION, SEND_NAME };
export { createStickerTool, STICKER_DESCRIPTION, STICKER_NAME };
export { createGenerateTool, GENERATE_DESCRIPTION, GENERATE_NAME };
export {
  INDEX_FILE,
  IMAGE_EXTS,
  addImage,
  emptyIndex,
  limitsWarning,
  libraryStats,
  listImages,
  readIndex,
  removeImage,
  resolveSticker,
  tagImage,
  writeIndex,
};
export { generateImage };

/** 插件名（cordis.patch.yml 里的 id 必须一致）。 */
export const name = 'dsh-qq-image';

// 工具注册是插件的存在意义，tools 不是可选服务；声明后 apply 在 tools 就绪后运行。
export const inject = ['tools'];

/**
 * 插件入口。
 *
 * @param {any} ctx Cordis 上下文
 * @param {any} rawConfig 插件配置（volatile 字段是引用，运行时会被就地更新）
 */
export function apply(ctx, rawConfig) {
  /** 每次现读，绝不缓存。 */
  const current = () => readConfig(rawConfig);
  const logger = ctx.logger;

  const tools = [
    createSendTool({ getConfig: current, logger }),
    createStickerTool({ getConfig: current, logger }),
    createGenerateTool({ getConfig: current, logger }),
  ];

  /**
   * **同步注册**，不要放到 async IIFE 里。
   *
   * 2026-12-06 真机踩到：异步注册（`void (async () => { await import(...); ctx.effect(...) })()`）
   * 在 bundle 热重载 / HMR 重组时可能落在「已失效的 ctx」上——结果是工具进了模型可见
   * schema，但执行器里查不到，一调就 `unknown tool`。
   * 静态 import + 同步 ctx.effect 把注册和插件生命周期绑死。
   */
  for (const tool of tools) {
    const def = typeof defineTool === 'function' ? defineTool(tool) : tool;
    if (def === null || def === undefined) {
      logger?.warn?.(`[dsh-qq-image] 工具 ${tool?.name} 定义为空，未注册`);
      continue;
    }
    ctx.effect(() => ctx.tools.register(def));
  }

  // 自动收图：定时器生命周期绑在插件上；scan 内部已吞掉所有异常。
  ctx.effect(() => {
    const collector = createCollector({ getConfig: current, logger });
    const timer = setInterval(() => collector.scan(), SCAN_INTERVAL_MS);
    // 别为了一个后台收图任务把进程钉住（Node 专有 API，浏览器端不存在这个插件）。
    if (typeof timer?.unref === 'function') timer.unref();
    logger?.info?.(`[dsh-qq-image] 自动收图已启动（每 ${SCAN_INTERVAL_MS / 1000}s 扫一次；首次只建基线）`);
    return () => clearInterval(timer);
  });

  const cfg = current();
  if (cfg.enabled !== true) {
    logger?.info?.('[dsh-qq-image] 已加载但未启用（enabled=false）；到设置页打开后生效');
    return;
  }
  const bits = [
    `[dsh-qq-image] 已注册 ${SEND_NAME} / ${STICKER_NAME} / ${GENERATE_NAME}`,
    `stickerDir=${cfg.stickerDir}`,
    `maxImageMB=${cfg.maxImageMB}`,
    `collect=${cfg.collect.enabled ? `on(${cfg.collect.sourceDir})` : 'off'}`,
    `gen=${cfg.gen.provider}/${cfg.gen.model}`,
  ];
  if (!hasCredentials(cfg)) bits.push('缺 appId/appSecret → 只能检查配置，发图会返回 missing_credentials');
  if (!hasGenKey(cfg)) bits.push('缺 gen.apiKey → image_generate 返回 missing_credentials');
  logger?.info?.(bits.join('；'));
}
