/**
 * 工具契约测试：走完整的 execute 路径，但把 TTS / 下载 全部替换成假的。
 *
 * 覆盖的每一条都是"用户会真的遇到"的分支：
 *   未启用 / text 为空 / 非 QQ 会话 / 访客 / 被节流 / 合成失败 / 下载失败 /
 *   成功（落盘返回路径、时长、截断）/ keepFiles 清理 / outDir 自动创建。
 *
 * 换官方协议后**没有发送**这一步了：工具只负责落盘并返回路径，
 * 所以这里也断言「返回值里必须带 next 提示」——否则模型会以为已经发出去了。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createThrottle } from '../lib/guard.js';
import { createVoiceTool, lastUserText } from '../lib/index.js';
import { readConfig } from '../lib/config.js';

const OWNER_TEXT = '[QQ群 778916943 · Quisper(507678128) · 身份:拥有者｜拥有者+本群群主] 说句话';
const GUEST_TEXT = '[QQ群 778916943 · 路人(50671596) · 身份:访客] 说句话';

/** 造一个 1 秒的合法 WAV（24kHz / 单声道 / 16bit），用来测时长解析。 */
function wavOneSecond() {
  const data = Buffer.alloc(24000 * 2, 0);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(24000 * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** 造一个 agent，其最近一条 user/message 是指定文本。 */
function agentWith(text) {
  return {
    session: {
      snapshotEvents: () => [
        { type: 'turn/start' },
        { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } },
        { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '好' }] } } },
      ],
    },
  };
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'qqvoice-'));
}

/**
 * 造被测工具。
 * @param {{config?: any, synth?: any, loadAudio?: any, throttle?: any, synthSpy?: (n:number)=>void}} [options]
 */
function makeTool(options = {}) {
  const outDir = options.config?.outDir ?? tmpDir();
  let synthCalls = 0;
  const tool = createVoiceTool({
    getConfig: () => readConfig({
      enabled: true,
      apiKey: 'sk-test',
      maxChars: 300,
      maxPerHour: 6,
      cooldownSec: 0,
      ...options.config,
      outDir,
    }),
    throttle: options.throttle ?? createThrottle({ maxPerHour: 6, cooldownSec: 0 }),
    synthesizeImpl: options.synth ?? (async () => {
      synthCalls += 1;
      return { ok: true, kind: 'b64', data: wavOneSecond().toString('base64') };
    }),
    loadAudioImpl: options.loadAudio ?? (async () => ({ ok: true, bytes: wavOneSecond() })),
    random: options.random ?? (() => 0.5),
    now: options.now ?? (() => 1796000000000),
  });
  return { tool, outDir, synthCalls: () => synthCalls };
}

test('工具 schema：名字、必填参数、描述里说清「必须再调 qqbot_send_file」', () => {
  const { tool } = makeTool();
  assert.equal(tool.name, 'qq_voice');
  assert.equal(tool.parameters.text.required, true);
  // 换协议后不再有目标参数（发送由官方插件决定发到哪）
  assert.equal('message_type' in tool.parameters, false);
  assert.equal('target_id' in tool.parameters, false);
  assert.match(tool.description, /qqbot_send_file/);
  assert.match(tool.description, /不会发送/);
  assert.match(tool.description, /拥有者/);
  assert.equal(typeof tool.execute, 'function');
  assert.equal(typeof tool.output.render, 'function');
});

test('拒绝：未启用 / text 为空', async () => {
  const disabled = makeTool({ config: { enabled: false } });
  const r1 = await disabled.tool.execute({ text: 'hi' }, { agent: agentWith(OWNER_TEXT) });
  assert.equal(r1.ok, false);
  assert.match(r1.error, /未启用/);

  const empty = makeTool();
  const r2 = await empty.tool.execute({ text: '   ' }, { agent: agentWith(OWNER_TEXT) });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /text 不能为空/);
});

test('拒绝：非 QQ 会话（解析不到发言人）', async () => {
  const { tool } = makeTool();
  const r = await tool.execute({ text: 'hi' }, { agent: agentWith('Web UI 里的一句话') });
  assert.equal(r.ok, false);
  assert.match(r.error, /不是 QQ 会话|无法确认/);
});

test('拒绝：访客用不了（ownerOnly 默认 true）', async () => {
  const { tool } = makeTool();
  const r = await tool.execute({ text: 'hi' }, { agent: agentWith(GUEST_TEXT) });
  assert.equal(r.ok, false);
  assert.match(r.error, /拥有者/);
});

test('节流在合成之前生效：被限流时一次 TTS 都不调', async () => {
  const throttle = createThrottle({ maxPerHour: 1, cooldownSec: 0 });
  throttle.record();
  let called = 0;
  const { tool } = makeTool({
    throttle,
    synth: async () => { called += 1; return { ok: true, kind: 'b64', data: wavOneSecond().toString('base64') }; },
  });
  const r = await tool.execute({ text: 'hi' }, { agent: agentWith(OWNER_TEXT) });
  assert.equal(r.ok, false);
  assert.match(r.error, /每小时上限|冷却/);
  assert.equal(called, 0, '被限流时不该先烧钱');
});

test('失败：合成失败转成可读错误，且不写文件', async () => {
  const { tool, outDir } = makeTool({ synth: async () => ({ ok: false, error: 'TTS 请求出错：boom' }) });
  const r = await tool.execute({ text: 'hi' }, { agent: agentWith(OWNER_TEXT) });
  assert.equal(r.ok, false);
  assert.match(r.error, /boom/);
  assert.equal(fs.readdirSync(outDir).length, 0);
});

test('失败：下载失败转成可读错误', async () => {
  const { tool } = makeTool({ loadAudio: async () => ({ ok: false, error: '下载失败：404' }) });
  const r = await tool.execute({ text: 'hi' }, { agent: agentWith(OWNER_TEXT) });
  assert.equal(r.ok, false);
  assert.match(r.error, /404/);
});

test('成功：落盘并返回路径/字节/时长，且带 next 提示', async () => {
  const { tool, outDir } = makeTool();
  const r = await tool.execute({ text: '你好呀', rate: 0.85, style: '懒懒的' }, { agent: agentWith(OWNER_TEXT) });
  assert.equal(r.ok, true);
  assert.equal(typeof r.path, 'string');
  assert.ok(r.path.startsWith(outDir), '产物必须写在 outDir 里');
  assert.ok(fs.existsSync(r.path), '文件必须真的存在');
  assert.equal(r.bytes, wavOneSecond().length);
  assert.equal(r.seconds, 1, '1 秒 WAV 应解析出 1.0');
  assert.equal(r.chars, 3);
  assert.equal(r.truncated, false);
  assert.equal(r.rate, 0.85);
  assert.equal(r.style, '懒懒的');
  assert.match(r.next, /qqbot_send_file/);
  assert.ok(r.next.includes(r.path), 'next 里要带路径，省得模型自己拼');
});

test('成功：outDir 不存在时自动创建（含多级）', async () => {
  const base = tmpDir();
  const outDir = path.join(base, 'a', 'b', 'c');
  const { tool } = makeTool({ config: { outDir } });
  const r = await tool.execute({ text: 'hi' }, { agent: agentWith(OWNER_TEXT) });
  assert.equal(r.ok, true);
  assert.ok(fs.existsSync(outDir));
  assert.equal(fs.readdirSync(outDir).length, 1);
});

test('keepFiles：超出数量按 mtime 删最旧的', async () => {
  const outDir = tmpDir();
  const old1 = path.join(outDir, 'qqvoice-old1.wav');
  const old2 = path.join(outDir, 'qqvoice-old2.wav');
  const old3 = path.join(outDir, 'qqvoice-old3.wav');
  for (const [i, f] of [old1, old2, old3].entries()) {
    fs.writeFileSync(f, 'x');
    const t = new Date(Date.now() - (10 - i) * 1000);
    fs.utimesSync(f, t, t);
  }
  const { tool } = makeTool({ config: { outDir, keepFiles: 2 } });
  const r = await tool.execute({ text: 'hi' }, { agent: agentWith(OWNER_TEXT) });
  assert.equal(r.ok, true);
  assert.equal(r.pruned, 2, '3 个旧文件 + 1 个新文件，保留 2 个 → 删 2 个');
  const left = fs.readdirSync(outDir);
  assert.equal(left.length, 2);
  assert.equal(fs.existsSync(old1), false, '最旧的应被删');
  assert.ok(left.includes(path.basename(r.path)), '新产物必须留下');
});

test('keepFiles=0 表示不清理', async () => {
  const outDir = tmpDir();
  for (let i = 0; i < 5; i += 1) fs.writeFileSync(path.join(outDir, `old${i}.wav`), 'x');
  const { tool } = makeTool({ config: { outDir, keepFiles: 0 } });
  const r = await tool.execute({ text: 'hi' }, { agent: agentWith(OWNER_TEXT) });
  assert.equal(r.ok, true);
  assert.equal(r.pruned, undefined);
  assert.equal(fs.readdirSync(outDir).length, 6);
});

test('截断：如实返回 truncated 与提示', async () => {
  const { tool } = makeTool({ config: { maxChars: 5 } });
  const r = await tool.execute({ text: '一二三四五六七八' }, { agent: agentWith(OWNER_TEXT) });
  assert.equal(r.ok, true);
  assert.equal(r.truncated, true);
  assert.equal(r.chars, 5);
  assert.match(r.note, /已截断到 5 字/);
});

test('越界语气参数被夹取并写进 notes', async () => {
  const { tool } = makeTool();
  const r = await tool.execute({ text: 'hi', rate: 3, volume: 500 }, { agent: agentWith(OWNER_TEXT) });
  assert.equal(r.ok, true);
  assert.equal(r.rate, 2);
  assert.equal(r.volume, 100);
  assert.ok(Array.isArray(r.notes) && r.notes.length === 2);
});

test('音色不在目录里时拒绝，并列出可选项', async () => {
  const { tool } = makeTool({
    config: { voices: [{ id: 'voice-a', label: '甲', note: '' }] },
  });
  const r = await tool.execute({ text: 'hi', voice: '不存在' }, { agent: agentWith(OWNER_TEXT) });
  assert.equal(r.ok, false);
  assert.match(r.error, /不在可选目录/);
  assert.match(r.error, /甲/);
});

test('lastUserText：从事件里取最近一条 QQ 用户消息；取不到返回空串', () => {
  assert.equal(lastUserText(agentWith(OWNER_TEXT)), OWNER_TEXT);
  assert.equal(lastUserText({ session: { snapshotEvents: () => [] } }), '');
  assert.equal(lastUserText(undefined), '');
  assert.equal(lastUserText({ session: null }), '');
});

test('lastUserText：跳过 time-context 的 pseudo-user 消息', () => {
  const agent = {
    session: {
      snapshotEvents: () => [
        { type: 'user/message', data: { id: '2bceb74f-dfbb', source: { kind: 'user' }, content: [{ type: 'text', text: OWNER_TEXT }] } },
        { type: 'assistant/message', data: { message: { content: [] } } },
        { type: 'user/message', data: { id: '68524bf3-2826', source: { kind: 'time-context' }, content: [{ type: 'text', text: 'Time sampled while preparing turn 20, step 1: 2026-11-15T03:00:00+08:00[Asia/Shanghai]' }] } },
      ],
    },
  };
  assert.equal(lastUserText(agent), OWNER_TEXT, '应回看并取到真正的 QQ 消息');

  const onlyTime = {
    session: { snapshotEvents: () => [{ type: 'user/message', data: { source: { kind: 'time-context' }, content: [{ type: 'text', text: 'Time sampled while preparing turn 1' }] } }] },
  };
  assert.equal(lastUserText(onlyTime), '');
});
