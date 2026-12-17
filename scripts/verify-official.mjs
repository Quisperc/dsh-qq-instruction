#!/usr/bin/env node
/**
 * verify-official.mjs —— 官方 QQ Bot 协议栈一键自检。
 *
 * 为什么需要它：2026-12-02 的迁移里，多数问题都是「看起来在工作」——
 * 会话建了、消息回了，但工具面没收窄、语音发不出、密钥被填成包名。
 * 这些都是**静默失败**，靠肉眼看不出来。本脚本把它们变成可判定的断言。
 *
 * 用法：
 *   node scripts/verify-official.mjs            # 全量检查
 *   node scripts/verify-official.mjs --json     # 机器可读
 *   node scripts/verify-official.mjs --quiet    # 只打印失败项
 *
 * 只读：不改配置、不动会话，安全可反复运行。
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { zstdDecompressSync } from 'node:zlib';

const DSH_HOME = process.env.DSH_HOME ?? join(homedir(), '.dsh');
const PROFILE = process.env.DSH_PROFILE ?? 'web';
const PROFILE_DIR = join(DSH_HOME, 'profiles', PROFILE);
const QQ_WORKSPACE = '/data/dsh/home/Documents/deepseek-harness/QQ_msg';
const WANT_PLUGINS = ['im-qqbot', 'dsh-qq-whale', 'dsh-qq-voice', 'dsh-qq-vault', 'dsh-qq-share', 'dsh-qq-image'];
const LEGACY_PATTERNS = [/dsh-qq-bot/, /qapi\.civer/, /allowGroups/, /ownerOnly/];
const CORE_TOOLS = [
  'qqbot_send_file', 'read', 'write', 'edit', 'read_image',
  'ask_user_question', 'todo_write', 'memory_search', 'memory_read',
  'memory_remember', 'memory_project',
];
// `apply_patch`：DSH 0.2.3-alpha.2 起 tool-fs.applyPatch 默认跟随 edit，不显式关掉就会
// 多出这一个工具；whale 白名单里没有它，放出来只会「看得见、一调就被拒」。
const FORBIDDEN_TOOLS = ['terminal_open', 'gh_repo', 'ralph', 'create_worktree', 'workspace_gate', 'apply_patch'];
/** 默认工具面 = CORE_ALLOW(15) + OPTIONAL_ALLOW(7)，见 whale lib/config.js。 */
const EXPECTED_TOOL_COUNT = 22;

const args = new Set(process.argv.slice(2));
const asJson = args.has('--json');
const quiet = args.has('--quiet');

/** @type {{name: string, ok: boolean, detail: string, hint?: string}[]} */
const results = [];
const check = (name, ok, detail, hint) => results.push({ name, ok, detail, hint });
/** 跳过（条件还不满足，不算失败）：例如还没有跑过回合的会话。 */
const skip = (name, detail, hint) => results.push({ name, ok: true, skipped: true, detail, hint });

/** 跑 dsh --dump-config，返回合并后的 YAML 文本（失败则 null）。 */
function dumpConfig() {
  try {
    return execFileSync('dsh', ['--profile', PROFILE, '--dump-config'], {
      encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 90_000, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return null;
  }
}

/** 解压会话日志（zstd），返回事件数组；读不到返回空数组。 */
function readSessionEvents(file) {
  try {
    const buf = readFileSync(file);
    const text = zstdDecompressSync(buf).toString('utf8');
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- 1) 配置可组合
const composed = dumpConfig();
check('配置可组合', composed !== null && composed.length > 0,
  composed === null ? 'dsh --dump-config 失败（看 stderr）' : `${composed.length} 字节`,
  '先修组合错误再谈其它：dsh --profile web --dump-config');

// ---------------------------------------------------------------- 2) 插件条目在位
if (composed !== null) {
  const missing = WANT_PLUGINS.filter((id) => !composed.includes(`- id: ${id}`));
  check('插件条目齐全', missing.length === 0,
    missing.length === 0 ? WANT_PLUGINS.join(' / ') : `缺：${missing.join(', ')}`,
    '确认 profile 的 cordis.patch.yml 与 package.json 的 bundles');

  // 3) 旧协议残留
  const hits = LEGACY_PATTERNS.filter((re) => re.test(composed)).map((re) => String(re));
  check('无旧协议残留', hits.length === 0,
    hits.length === 0 ? '干净' : `命中：${hits.join(', ')}`,
    '按「不考虑兼容旧版」原则删掉旧配置键');
}

// ---------------------------------------------------------------- 4) 版本
const versions = {};
for (const [label, pkg] of [
  ['官方插件', '@tencent-connect/dsh-qqbot'],
  ['whale', 'dsh-qq-whale'],
  ['voice', 'dsh-qq-voice'],
  ['vault', 'dsh-qq-vault'],
]) {
  const file = join(PROFILE_DIR, 'node_modules', pkg, 'package.json');
  try {
    versions[label] = JSON.parse(readFileSync(file, 'utf8')).version;
  } catch {
    versions[label] = null;
  }
}
check('插件版本可读', Object.values(versions).every(Boolean),
  Object.entries(versions).map(([k, v]) => `${k}=${v ?? '缺失'}`).join(' · '));

// ---------------------------------------------------------------- 5) 软链（改仓库代码能否生效）
const copyWarn = [];
for (const pkg of ['dsh-qq-whale', 'dsh-qq-voice', 'dsh-qq-vault']) {
  const dir = join(PROFILE_DIR, 'node_modules', pkg);
  try {
    // 真实目录 = pnpm 复制安装 → 仓库改动不会生效（2026-12-02 踩过）
    const stat = execFileSync('readlink', ['-f', dir], { encoding: 'utf8' }).trim();
    if (stat === dir) copyWarn.push(pkg);
  } catch {
    copyWarn.push(pkg);
  }
}
check('插件是软链（改代码即生效）', copyWarn.length === 0,
  copyWarn.length === 0 ? 'whale / voice / vault 均指向仓库' : `${copyWarn.join(', ')} 是复制目录`,
  '删掉目录并 ln -s 到仓库包，否则改了代码运行时读不到');

// ---------------------------------------------------------------- 6) 最新 QQ 会话
// DSH 的会话目录名 = "--" + 工作区绝对路径（去掉开头 /，其余 / 换 -）+ "--"
const sessionsRoot = join(DSH_HOME, 'sessions', `--${QQ_WORKSPACE.replace(/^\//, '').replace(/\//g, '-')}--`);
let latest = null;
try {
  // 只挑真正走 QQ 通道的会话：header.agentPreset === 'qq'，且没有被切到别的 preset。
  // 不能只按工作区挑最新的——在 QQ_msg 里开的 Web 开发会话 header 也可能带 qq，
  // 但随后会记录 agent-preset/selected=cordis，工具面是全量（2026-12-17 踩到误报）。
  const candidates = readdirSync(sessionsRoot)
    .filter((n) => n.startsWith('session-'))
    .map((n) => ({ n, file: join(sessionsRoot, n, 'session.v4.jsonl.zstd') }))
    .filter((x) => existsSync(x.file))
    .map((x) => ({ ...x, events: readSessionEvents(x.file) }))
    .filter((x) => x.events.length > 0)
    .filter(({ events }) => {
      const header = events.find((e) => e.type === 'session');
      if (header?.agentPreset !== 'qq') return false;
      return !events.some((e) => e.type === 'agent-preset/selected' && e.data?.agentPreset !== 'qq');
    });
  // 先按 mtime 倒序；再优先选「跑过回合」的会话（空会话没有 request/header，会误导断言）
  candidates.sort((a, b) => statSync(b.file).mtimeMs - statSync(a.file).mtimeMs);
  const withTurns = candidates.filter((x) => x.events.some((e) => e.type === 'turn/start'));
  const ordered = [...withTurns, ...candidates.filter((x) => !withTurns.includes(x))];
  // 断言要用「真有 request/header 的会话」：空会话或旧格式会话会把断言误判成失败
  latest = ordered.find((x) => x.events.some((e) => e.type === 'request/header')) ?? ordered[0] ?? null;
} catch {
  latest = null;
}
if (latest === null) {
  check('QQ 会话存在', false, 'QQ_msg 工作区还没有走 QQ 通道的 session-* 会话', '让机器人收到一条消息后再跑');
} else {
  const events = latest.events;
  const header = events.find((e) => e.type === 'session');
  check('QQ 会话 preset 正确', header?.agentPreset === 'qq',
    `session=${latest.n.slice(0, 20)}… preset=${header?.agentPreset ?? '未知'}`,
    '会话若锁死旧 preset，删会话重建（先备份）');

  const headers = events.filter((e) => e.type === 'request/header');
  const last = headers[headers.length - 1];
  const names = (last?.data?.header?.tools ?? []).map((t) => t.name);
  if (names.length === 0) {
    // 还没有跑过回合的会话：工具面无从判断，跳过而不是误报失败
    skip('工具面包含核心工具', '该会话还没有 request/header（发一条消息后重新运行）');
    skip('工具面已收窄', '同上');
  } else {
    const missingCore = CORE_TOOLS.filter((n) => !names.includes(n));
    check('工具面包含核心工具', missingCore.length === 0,
      `${names.length} 个工具${missingCore.length ? `，缺 ${missingCore.join(',')}` : ''}`,
      '缺核心 = preset 的 plugins 配错（见 ADR-015）');

    const leaked = FORBIDDEN_TOOLS.filter((n) => names.includes(n));
    check('工具面已收窄', leaked.length === 0,
      leaked.length === 0 ? `未暴露重型工具（共 ${names.length} 项）` : `仍暴露：${leaked.join(', ')}`,
      '看 whale 的 deny 是否生效、assistant 是否用旧 agent（重载 whale 触发 hideNow）');

    check('工具面为 22 项', names.length === EXPECTED_TOOL_COUNT,
      `${names.length} 项${names.length === EXPECTED_TOOL_COUNT ? '' : '（与白名单不一致）'}`,
      '多出 apply_patch → preset 的 tool-fs 要写 applyPatch: false；其余确认 whale deny 与 preset 行');

    const hasWeb = names.includes('web_search') && names.includes('web_fetch');
    check('联网工具在位', hasWeb, hasWeb ? 'web_search / web_fetch' : '缺 web_search/web_fetch',
      'ADR-016：preset 的 tool-web 行 + 重建会话');
  }
}

// ---------------------------------------------------------------- 6.9) 分享解析（ADR-017）
{
  const sharePkg = join(PROFILE_DIR, 'node_modules', 'dsh-qq-share', 'package.json');
  let shareOk = false;
  try { shareOk = JSON.parse(readFileSync(sharePkg, 'utf8')).name === 'dsh-qq-share'; } catch { /* 未安装 */ }
  const allowSrc = readFileSync(join(PROFILE_DIR, 'node_modules', 'dsh-qq-whale', 'lib', 'config.js'), 'utf8');
  const allowListed = /\bshare_post\b/.test(allowSrc);
  const imageOk = ['image_send', 'sticker_manage', 'image_generate'].every((n) => allowSrc.includes(`'${n}'`));
  check('发图工具在位', imageOk && existsSync(join(PROFILE_DIR, 'node_modules', 'dsh-qq-image', 'package.json')),
    imageOk ? 'dsh-qq-image 已安装且三条工具在白名单' : '缺 image_send/sticker_manage/image_generate 之一',
    '装 dsh-qq-image → 软链进 profile → 加 bundle → 白名单加三条工具');

  check('分享解析在位', shareOk && allowListed,
    shareOk ? (allowListed ? 'dsh-qq-share 已安装且 share_post 在白名单' : '插件在，但 whale 白名单没放行 share_post')
      : 'dsh-qq-share 未安装（可选插件，未装可忽略）',
    '装包 → 软链进 profile node_modules → 加 dsh.profile.bundles → 白名单加 share_post');
}

// ---------------------------------------------------------------- 7) 配置耦合约束
if (composed !== null) {
  const patchPath = join(PROFILE_DIR, 'cordis.patch.yml');
  let patch = '';
  try { patch = readFileSync(patchPath, 'utf8'); } catch { /* 读不到就跳过 */ }

  // 7.1 voice.outDir 必须在官方 sendFile.extraRoots 内，否则合成成功也发不出去
  const outDir = /^\s*outDir:\s*(\S+)/m.exec(patch)?.[1];
  const roots = [...patch.matchAll(/^-?\s*-\s*(\/\S+)\s*$/gm)].map((m) => m[1]);
  const covered = outDir !== undefined && roots.some((r) => outDir.startsWith(r));
  check('语音产物目录在白名单内', outDir === undefined || covered,
    outDir === undefined ? 'profile 未设置 outDir（用默认）' : `${outDir} ⊆ ${roots.join(',') || '(空)'}`,
    '把 voice.outDir 加进 im-qqbot.sendFile.extraRoots，否则 qqbot_send_file 会被路径白名单拒发');

  // 7.2 官方 preset 必须指向 whale 提供的 id
  const preset = /^\s*preset:\s*(\S+)/m.exec(patch)?.[1];
  const whalePatch = join(PROFILE_DIR, 'node_modules', 'dsh-qq-whale', 'cordis.patch.yml');
  let whaleYml = '';
  try { whaleYml = readFileSync(whalePatch, 'utf8'); } catch { /* 未安装 */ }
  const presetDefined = preset !== undefined && whaleYml.includes(`id: ${preset}`);
  check('官方 preset 指向 whale 内置 preset', preset === undefined || presetDefined,
    preset === undefined ? 'profile 未设置 preset' : `preset=${preset}`,
    '卸 whale 前先把 im-qqbot.preset 改成 standard，否则会话创建失败');
}

// ---------------------------------------------------------------- 8) 语音产物
const voiceOut = join(QQ_WORKSPACE, 'voice-out');
let voiceFiles = [];
try {
  voiceFiles = readdirSync(voiceOut).filter((n) => /\.(wav|mp3|ogg|aac|silk|amr)$/.test(n));
} catch { /* 目录不存在也无妨 */ }
check('语音产物目录可读', true, `${voiceFiles.length} 个音频文件`, undefined);

// ---------------------------------------------------------------- 输出
const failed = results.filter((r) => !r.ok);
if (asJson) {
  process.stdout.write(`${JSON.stringify({ ok: failed.length === 0, results, versions }, null, 2)}\n`);
} else {
  for (const r of results) {
    if (quiet && r.ok) continue;
    const mark = r.skipped ? '—' : (r.ok ? '✓' : '✗');
    process.stdout.write(`${mark} ${r.name}：${r.detail}\n`);
    if (!r.ok && r.hint) process.stdout.write(`   ↳ ${r.hint}\n`);
  }
  process.stdout.write(`\n${failed.length === 0 ? '全部通过' : `${failed.length} 项未通过`}（${results.length} 项检查）\n`);
}

process.exit(failed.length === 0 ? 0 : 1);
