/**
 * dsh-qq-voice —— 给 QQBot 加语音回复（TTS）。
 *
 * 只做两件事：**合成**、**落盘**。返回文件路径，发送交给官方 QQ 插件。
 *
 * 为什么不再自己发：2026-12-01 起 QQ 通道换成官方 `@tencent-connect/dsh-qqbot`，
 * 它的 `qqbot_send_file` 会按扩展名把 `.wav/.mp3/...` 走 `sendVoice()` 发出去。
 * 于是旧的「自建第二条 OneBot WS + record 段 + 只发不收纪律」整套复杂度**全部作废**。
 *
 * 一条不能丢的约定：配置**每次现读**（volatile 字段是引用对象），
 * 只在启动时读一次的话，设置页改完不会生效。
 */

import fs from 'node:fs';
import path from 'node:path';

import { Config, readConfig, resolveApiKey, resolveSeed, resolveVoice, toolsEnabled } from './config.js';
import { RATE_RANGE, PITCH_RANGE, VOLUME_RANGE, resolveTone } from './config.js';
import { checkOwner, createThrottle, parseSpeaker } from './guard.js';
import { synthesize, loadAudio, truncateText } from './tts.js';

export { Config, readConfig, resolveApiKey, toolsEnabled, resolveVoice, resolveSeed };
export { parseSpeaker, checkOwner, createThrottle };
export { synthesize, loadAudio, truncateText };

export const name = 'dsh-qq-voice';

// 工具注册是插件的存在意义，tools 不是可选服务；声明后 apply 在 tools 就绪后运行
// （下面的 ctx.get/ctx.inject 分支保留作兜底）。
export const inject = ['tools'];

/** 工具名：与 README、whale 白名单、设置页文案必须一致。 */
export const TOOL_NAME = 'qq_voice';

/** 官方插件发送文件时会认的语音扩展名（与 send-media 的 VOICE_EXTS 一致）。 */
export const VOICE_EXTS = ['.wav', '.mp3', '.ogg', '.aac', '.silk', '.amr'];

/**
 * 从会话事件里取最近一条用户消息的文本。
 *
 * 为什么这么取：QQ 入站消息的时间/序号会插在会话里（time-context 会写入一条
 * pseudo-user 消息），所以不能简单取「最后一条 user/message」。判据是事件 id 前缀
 * `qqmsg-`（qq-bot 时代的入站 id），以及正文是否是 QQ 消息头。
 *
 * @param {any} agent 工具执行时拿到的 agent
 * @returns {string} 取不到就返回空串（调用方据此拒绝，而不是猜）
 */
export function lastUserText(agent) {
  try {
    const session = agent?.session;
    if (session === undefined || session === null) return '';
    const events = typeof session.snapshotEvents === 'function'
      ? session.snapshotEvents()
      : (Array.isArray(session.events) ? session.events : []);
    /**
     * 只认「真正的用户消息」——判据是 \`data.source.kind === 'user'\`。
     *
     * DSH 每轮都会往会话里插好几条 user 角色的注入消息（time-context 的
     * "Time sampled while preparing turn N…"、runtime-context、agent-instructions），
     * 它们的 source.kind 分别是 time-context / runtime-context / agent-instructions。
     * 真消息才是 source.kind === 'user'。
     *
     * 2026-12-02 实测：官方协议下消息 id 是普通 UUID（没有 \`qqmsg-\` 前缀），
     * 旧 OneBot 时代按 id 前缀挑消息的判据在这里完全失效——这正是「拿不到当前
     * 消息，无法确认发言人」的根因。
     */
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const event = events[i];
      if (event?.type !== 'user/message') continue;
      if (event.data?.source?.kind !== 'user') continue;
      const content = event.data?.content;
      if (!Array.isArray(content)) return '';
      return content
        .filter((block) => block?.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text)
        .join('');
    }
    return '';
  } catch {
    return '';
  }
}

/**
 * 造工具描述。
 *
 * 为什么是函数而不是常量：音色目录在配置里（volatile），描述里要把**当前**可选音色列给模型看，
 * 否则模型不知道有得挑，只会一直用默认值。工具注册时求值一次；改完配置重载即刷新。
 *
 * @param {ReturnType<typeof readConfig>} cfg
 * @returns {string}
 */
export function buildToolDescription(cfg) {
  const parts = [
    '把一段文字合成语音并**写入文件**，返回文件路径。',
    '**它不会发送**——拿到 path 后必须再调用 `qqbot_send_file`（参数 path 传这个路径）才真的发给用户；'
      + '只调用本工具等于"生成了一段没人听得见的语音"。',
    '有人说「发条语音」「用语音说」「念给我听」时用它，然后紧接着发文件。',
    '**音色与种子由你自己决定**：想换个语气/节奏就传 voice 或 seed；拿不准就都留空用默认，别为了试探反复调用。',
  ];

  const voices = Array.isArray(cfg?.voices) ? cfg.voices : [];
  if (voices.length > 0) {
    const listed = voices
      .map((v) => `${v.label}${v.note === '' ? '' : `（${v.note}）`} = ${v.id}`)
      .join('；');
    parts.push(`可选音色（voice 传 id 或名字都认）：${listed}。`);
  } else if (typeof cfg?.ttsVoice === 'string' && cfg.ttsVoice !== '') {
    parts.push(`当前默认音色：${cfg.ttsVoice}（没有可选目录，你也可以直接传别的 id）。`);
  } else {
    parts.push('当前没有配置音色目录，voice 留空即用服务端默认音色。');
  }

  if (cfg?.seedMode === 'fixed') {
    parts.push('seed 由部署方固定，你传了也会被忽略（想让语气有变化请让部署方改 seedMode）。');
  } else if (cfg?.seedMode === 'random') {
    parts.push('seed 每次随机（你传了会被忽略）：同一个音色每句话的节奏都会略有不同。');
  } else {
    parts.push('seed 是整数（0 ≤ seed < 2^31）：同一个音色换个 seed 会换语气与节奏；留空则随机。');
  }

  parts.push('style 是可选的自然语言语气说明（如「慢一点、压低声音」），仅当端点与请求体模板支持 instruction 时才会生效，否则被忽略。');
  parts.push('还有三个数字参数，用来把「怎么念」具体化：'
    + 'rate 语速 0.5~2.0（1.0 正常；想表现慵懒/犹豫就 <1，想催人或兴奋就 >1）、'
    + 'pitch 音调 0.5~2.0（<1 更低沉，>1 更轻更年轻）、'
    + 'volume 音量 0~100（默认 50）。'
    + '经验值：pitch 往下调到 0.5 会被服务端拖成十几秒的长音频，建议在 0.8~1.2 之间微调。'
    + '越界会自动夹到边界并在返回的 notes 里告诉你。');
  parts.push('文本会被字数上限截断；只给拥有者用；有每小时条数与冷却限制，被拒时会告诉你还差多少秒。');
  return parts.join('');
}

/**
 * 从 WAV 字节里算时长；不是 WAV 就按 24kHz/单声道/16bit 估。
 *
 * @param {Buffer} bytes
 * @returns {number} 秒（保留一位小数）
 */
export function audioSeconds(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
  try {
    if (buf.length > 44 && buf.subarray(0, 4).toString() === 'RIFF') {
      let off = 12;
      let byteRate = 0;
      let dataSize = 0;
      while (off + 8 <= buf.length) {
        const id = buf.subarray(off, off + 4).toString();
        const size = buf.readUInt32LE(off + 4);
        if (id === 'fmt ') byteRate = buf.readUInt32LE(off + 16);
        if (id === 'data') {
          // 有些服务端把 data 的 size 写成占位值（实测拿到过 0x80000000 → 算出 44739 秒）。
          // 用「文件里真实剩余字节」收口，永远给出物理上可能的时长。
          const remain = buf.length - off - 8;
          dataSize = size > 0 && size <= remain ? size : remain;
          break;
        }
        off += 8 + size + (size % 2);
      }
      if (byteRate > 0 && dataSize > 0) return Math.round((dataSize / byteRate) * 10) / 10;
    }
  } catch { /* 落到估算 */ }
  return Math.round((buf.length / (24000 * 2)) * 10) / 10;
}

/**
 * 按修改时间清理旧产物，只保留最新 `keepFiles` 个（0 = 不清理）。
 *
 * 为什么按 mtime 而不是名字：名字里带时间戳，但文件可能被手工改过；
 * mtime 才是「最近用过」的真实信号。
 *
 * @param {string} dir 产物目录
 * @param {number} keepFiles 保留数量（0 = 不清理）
 * @returns {number} 删掉的个数
 */
export function pruneOutputs(dir, keepFiles) {
  if (!Number.isFinite(keepFiles) || keepFiles <= 0) return 0;
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  const stats = [];
  for (const name of names) {
    const full = path.join(dir, name);
    try {
      const st = fs.statSync(full);
      if (st.isFile()) stats.push({ full, mtime: st.mtimeMs });
    } catch { /* 单个文件读不到就跳过 */ }
  }
  if (stats.length <= keepFiles) return 0;
  stats.sort((a, b) => b.mtime - a.mtime); // 新的在前
  let removed = 0;
  for (const item of stats.slice(keepFiles)) {
    try {
      fs.unlinkSync(item.full);
      removed += 1;
    } catch { /* 删不掉就算了，别让主流程失败 */ }
  }
  return removed;
}

/**
 * 造工具定义（不经过 defineTool，纯对象，便于单测直接调 execute）。
 *
 * @param {{
 *   getConfig: () => ReturnType<typeof readConfig>,
 *   throttle: ReturnType<typeof createThrottle>,
 *   synthesizeImpl?: typeof synthesize,
 *   loadAudioImpl?: typeof loadAudio,
 *   now?: () => number,
 *   random?: () => number,
 * }} deps
 * @returns {any} 工具定义（name/description/parameters/output/execute）
 */
export function createVoiceTool(deps) {
  const synth = deps.synthesizeImpl ?? synthesize;
  const load = deps.loadAudioImpl ?? loadAudio;
  const random = typeof deps.random === 'function' ? deps.random : Math.random;
  const now = typeof deps.now === 'function' ? deps.now : Date.now;

  return {
    name: TOOL_NAME,
    // getter：注册时求值拿到最新目录；测试里读 tool.description 也是实时的。
    get description() {
      return buildToolDescription(deps.getConfig());
    },
    parameters: {
      text: { type: 'string', required: true, description: '要念出来的文字（不要带表情符号与 Markdown）' },
      voice: { type: 'string', description: '音色 id 或名字（留空 = 用配置默认；可选值见工具描述）' },
      seed: { type: 'number', description: '随机种子 0 ≤ seed < 2^31，换 seed 会换语气与节奏（留空 = 按部署策略）' },
      style: { type: 'string', description: '可选语气说明，如「慢一点、压低声音」；端点不支持时忽略' },
      rate: { type: 'number', description: '语速 0.5~2.0（1.0 正常，<1 更慢）。表现慵懒/犹豫就调低，催人或兴奋就调高；留空 = 用配置默认' },
      pitch: { type: 'number', description: '音调 0.5~2.0（1.0 正常，<1 更低更沉）。留空 = 用配置默认' },
      volume: { type: 'number', description: '音量 0~100（默认 50）。留空 = 用配置默认' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    /**
     * @param {{text?: string, voice?: string, seed?: number, style?: string, rate?: number, pitch?: number, volume?: number}} args
     * @param {{agent?: any, signal?: AbortSignal}} exec
     */
    async execute(args, exec) {
      const cfg = deps.getConfig();

      // 1) 开关：关着就明确说关着，别让模型以为是它用错了参数。
      if (cfg.enabled !== true) {
        return { ok: false, error: '语音功能未启用：到「插件 → QQ 语音回复」打开总开关（默认关闭）' };
      }

      const rawText = typeof args?.text === 'string' ? args.text.trim() : '';
      if (rawText === '') return { ok: false, error: 'text 不能为空' };

      // 2) 发言人：只在 ownerOnly 开启时校验。
      //    官方协议的消息头（私聊无前缀、群聊只有 [昵称 (openid)]）不含「身份」字段，
      //    所以 ownerOnly=true 时应明确拒绝（而不是猜测放行）；ownerOnly=false 时
      //    准入交给官方插件的 OpenID 白名单（access.c2cAllow / groupAllow）。
      if (cfg.ownerOnly === true) {
        const speaker = parseSpeaker(lastUserText(exec?.agent));
        const allowed = checkOwner({ speaker, ownerOnly: true });
        if (allowed.ok !== true) return { ok: false, error: allowed.error };
      }

      // 3) 节流：放在合成之前——被限流时不该先花掉一次 TTS 调用。
      const gate = deps.throttle.check();
      if (gate.ok !== true) return { ok: false, error: gate.error, retryAfterSec: gate.retryAfterSec };

      // 4) 文本截断（如实告知，模型才知道自己说多了）。
      const { text, truncated, originalChars } = truncateText(rawText, cfg.maxChars);

      // 5) 音色 / 种子 / 语气：这三项**允许模型自己决定**，留空则走配置默认。
      const pickedVoice = resolveVoice(cfg, args?.voice);
      if (pickedVoice.ok !== true) return { ok: false, error: pickedVoice.error };
      const pickedSeed = resolveSeed(cfg, args?.seed, random);
      const instruction = typeof args?.style === 'string' ? args.style.trim() : '';
      const pickedRate = resolveTone('rate', args?.rate, cfg.defaultRate, RATE_RANGE);
      const pickedPitch = resolveTone('pitch', args?.pitch, cfg.defaultPitch, PITCH_RANGE);
      const pickedVolume = resolveTone('volume', args?.volume, cfg.defaultVolume, VOLUME_RANGE);
      /** @type {string[]} */
      const notes = [];
      for (const item of [pickedRate, pickedPitch, pickedVolume]) {
        if (typeof item.note === 'string' && item.note !== '') notes.push(item.note);
      }

      // 6) 合成 → 下载
      const apiKey = resolveApiKey(cfg);
      const audio = await synth({
        baseUrl: cfg.ttsBaseUrl,
        apiKey,
        text,
        model: cfg.ttsModel,
        voice: pickedVoice.voice,
        format: cfg.format,
        template: cfg.requestTemplate,
        seed: pickedSeed.seed,
        instruction,
        rate: pickedRate.value === null ? undefined : pickedRate.value,
        pitch: pickedPitch.value === null ? undefined : pickedPitch.value,
        volume: pickedVolume.value === null ? undefined : pickedVolume.value,
        timeoutMs: cfg.timeoutMs,
        signal: exec?.signal,
      });
      if (audio.ok !== true) return { ok: false, error: audio.error };

      const loaded = await load(audio, { timeoutMs: Math.min(cfg.timeoutMs, 30000), signal: exec?.signal });
      if (loaded.ok !== true) return { ok: false, error: loaded.error };

      // 7) 落盘：目录不存在就建；文件名带时间戳，避免覆盖。
      const bytes = Buffer.from(loaded.bytes);
      const ext = VOICE_EXTS.includes(`.${String(cfg.format).toLowerCase()}`) ? `.${String(cfg.format).toLowerCase()}` : '.wav';
      const outDir = cfg.outDir;
      let file;
      try {
        fs.mkdirSync(outDir, { recursive: true });
        file = path.join(outDir, `qqvoice-${now()}${ext}`);
        fs.writeFileSync(file, bytes);
      } catch (error) {
        return { ok: false, error: `写音频文件失败：${error instanceof Error ? error.message : String(error)}` };
      }

      const removed = pruneOutputs(outDir, cfg.keepFiles);
      deps.throttle.record();
      const stats = deps.throttle.stats();

      return {
        ok: true,
        path: file,
        bytes: bytes.length,
        seconds: audioSeconds(bytes),
        chars: text.length,
        truncated,
        // 把「这次到底用了什么」告诉模型：它下次才知道换哪个参数会有什么效果。
        voice: pickedVoice.voice === '' ? '(服务端默认)' : pickedVoice.voice,
        voiceSource: pickedVoice.source,
        seed: pickedSeed.seed,
        seedSource: pickedSeed.source,
        rate: pickedRate.value === null ? '(服务端默认)' : pickedRate.value,
        pitch: pickedPitch.value === null ? '(服务端默认)' : pickedPitch.value,
        volume: pickedVolume.value === null ? '(服务端默认)' : pickedVolume.value,
        ...(instruction === '' ? {} : { style: instruction }),
        // 被夹取时如实说明：模型下次才知道自己给的值不合法
        ...(notes.length === 0 ? {} : { notes }),
        ...(truncated ? { note: `原文本 ${originalChars} 字，已截断到 ${cfg.maxChars} 字` } : {}),
        ...(removed > 0 ? { pruned: removed } : {}),
        remaining: stats.remaining === Infinity ? '不限' : stats.remaining,
        // 一句话把下一步说死，否则模型会以为已经发出去了。
        next: `调用 qqbot_send_file，path 传 ${file}`,
      };
    },
  };
}

/**
 * 注册工具：宿主 tools 服务的取法在 0.2.x 里有两种形态，这里都覆盖。
 *
 * @param {any} ctx
 * @param {() => any} make 每次调用返回新的工具定义（restrict/registrar 可能重建）
 * @returns {boolean} 是否已同步注册成功
 */
function registerTool(ctx, make) {
  const ready = (typeof ctx.get === 'function') ? ctx.get('tools') : undefined;
  if (ready !== undefined && ready !== null && typeof ready.register === 'function') {
    ctx.effect(() => ready.register(make()));
    return true;
  }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], (child) => {
      child.effect(() => child.get('tools').register(make()));
    });
    return false;
  }
  ctx.effect(() => ctx.tools.register(make()));
  return true;
}

/**
 * 插件入口。
 *
 * @param {any} ctx Cordis 上下文
 * @param {any} rawConfig 插件配置（volatile 字段是引用，运行时会被就地更新）
 */
export function apply(ctx, rawConfig) {
  /** 每次现读，绝不缓存。 */
  const current = () => readConfig(rawConfig);

  // 节流器只造一次（限额每次现取），这样热改配置不会把已用额度清零。
  const throttle = createThrottle({ limits: () => current() });
  const tool = createVoiceTool({ getConfig: current, throttle });

  void (async () => {
    let defineTool;
    try {
      ({ defineTool } = await import('@deepseek-ai/dsh-tools'));
    } catch (error) {
      ctx.logger?.warn?.(`[dsh-qq-voice] 拿不到 @deepseek-ai/dsh-tools，qq_voice 未注册：${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    registerTool(ctx, () => {
      const def = { ...tool, execute: tool.execute };
      return typeof defineTool === 'function' ? defineTool(def) : def;
    });
    const cfg = current();
    ctx.logger?.info?.(cfg.enabled === true
      ? `[dsh-qq-voice] ${TOOL_NAME} 已注册（模型 ${cfg.ttsModel}，产物目录 ${cfg.outDir}，每小时 ${cfg.maxPerHour} 条）`
      : `[dsh-qq-voice] 已加载但未启用（enabled=false）；到设置页打开并填 key 后生效`);
  })();
}
