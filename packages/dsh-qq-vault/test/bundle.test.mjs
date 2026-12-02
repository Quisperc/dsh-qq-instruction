import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  ENTRY,
  SKIPPED,
  collectItems,
  extractEntryBlock,
  findEntryBlock,
  majorMinor,
  parseItemIds,
  planExport,
  resolvePaths,
} from '../lib/bundle.js';
import { readEntryItems, readItemBlock, writeItemBlock, findEntryRange, findContainer, scanItems, maskSecrets } from '../lib/items.js';
import { previewImport, runExport } from '../lib/bundle.js';
import { execFileSync } from 'node:child_process';

/**
 * 官方 QQ Bot 协议的 profile 形状（2026-12-02 实地抄下来的结构）。
 * 刻意保留：映射型一级键（access / sendFile）→ 它们要拆成二级项；
 * 列表值（extraRoots）→ 整个键算一项，不拆到列表元素。
 */
const PATCH = [
  '- id: ui-settings-general',
  '  config:',
  '    welcomeNoticeVersion: 1',
  '- id: im-qqbot',
  "  name: '@tencent-connect/dsh-qqbot'",
  '  config:',
  "    appId: '102049577'",
  "    appSecret: 'SK-SECRET-0123456789abcdef'",
  '    preset: qq',
  '    cwd: /data/dsh/home/Documents/deepseek-harness/QQ_msg',
  '    requireMention: false',
  '    # 这是一条要保住的注释',
  '    access:',
  '      c2cMode: open',
  '      c2cAllow: []',
  '      groupMode: open',
  '      groupAllow: []',
  '    sendFile:',
  '      restrictPaths: true',
  '      extraRoots:',
  '        - /data/dsh/home/Documents/deepseek-harness/QQ_msg/voice-out',
  '- id: dsh-qq-whale',
  "  name: 'dsh-qq-whale'",
  '  config:',
  '    enabled: true',
  '    mode: hide',
  '- id: dsh-qq-voice',
  "  name: 'dsh-qq-voice'",
  '  config:',
  '    enabled: true',
  '    ttsModel: qwen-audio-3.0-tts-flash',
  "    apiKey: 'sk-test-0000000000'",
  '- id: dsh-github',
  "  name: '@perrylink/dsh-github'",
].join('\n');

const IM = ENTRY.imQqbot;

/** 脱敏用例专用：源/目标各一份 patch，密钥值不同。 */
function makePairForMask() {
  const make = (secret) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-mask-'));
    const profileDir = path.join(root, 'profiles', 'web');
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(path.join(profileDir, 'cordis.patch.yml'), PATCH.replace('SK-SECRET-0123456789abcdef', secret), 'utf8');
    const workspace = path.join(root, 'QQ_msg');
    fs.mkdirSync(path.join(workspace, '.dsh-meow'), { recursive: true });
    fs.writeFileSync(path.join(workspace, '.dsh-meow', 'memory.db'), 'db');
    const repoRoot = path.join(root, 'repo');
    fs.mkdirSync(path.join(repoRoot, 'persona'), { recursive: true });
    fs.writeFileSync(path.join(repoRoot, 'persona', 'whale.md'), '# 卡\n');
    return { root, paths: resolvePaths({ home: root, profile: 'web', workspace, repoRoot }) };
  };
  return { src: make('SOURCE-SECRET'), dst: make('TARGET-SECRET') };
}

test('findEntryBlock 切出中间段，且不吞掉上下条目', () => {
  const { block, startLine } = findEntryBlock(PATCH, IM);
  assert.equal(startLine, 3);
  assert.ok(block.startsWith(IM));
  assert.ok(block.includes('appId'));
  assert.ok(!block.includes('dsh-qq-whale'), '不能把下一条目带进来');
});

test('extractEntryBlock 找不到时回空串', () => {
  assert.equal(extractEntryBlock(PATCH, '- id: nope'), '');
  assert.equal(extractEntryBlock('', IM), '');
});

test('majorMinor 取主次版本（含 rc 后缀）', () => {
  assert.equal(majorMinor('0.2.2-rc.3'), '0.2');
  assert.equal(majorMinor('0.3.0'), '0.3');
  assert.equal(majorMinor('unknown'), undefined);
  assert.equal(majorMinor(undefined), undefined);
});

test('SKIPPED 说明 sessions 不实现且给理由', () => {
  assert.ok(SKIPPED.sessions.reason.length > 20);
  assert.equal(SKIPPED.sessions.supported, false);
});

// ── 块定位 ───────────────────────────────────────────────────────────────

test('块定位：一级键缩进 4；映射型一级键（access/sendFile）拆成二级项', () => {
  const lines = PATCH.split('\n');
  const range = findEntryRange(lines, IM);
  const container = findContainer(lines, range);
  assert.equal(container.itemIndent, 4, '一级配置键缩进 4');
  const scanned = scanItems(lines, container.containerLine + 1, range.end, container.itemIndent);
  assert.deepEqual(scanned.map((s) => s.path), [
    'appId',
    'appSecret',
    'preset',
    'cwd',
    'requireMention',
    'access.c2cMode',
    'access.c2cAllow',
    'access.groupMode',
    'access.groupAllow',
    'sendFile.restrictPaths',
    'sendFile.extraRoots',
  ]);
});

test('块定位：注释行归属下一项，不会被上一项吞掉', () => {
  const result = readEntryItems(PATCH, IM);
  const requireMention = result.items.find((item) => item.path === 'requireMention');
  assert.ok(!requireMention.block.includes('这是一条要保住的注释'), '注释不能算进上一项');
  assert.ok(result.items.find((item) => item.path === 'access.c2cMode').block.includes('c2cMode: open'));
});

test('块定位：列表值是「一项」，列表元素不会被拆成独立项', () => {
  const result = readEntryItems(PATCH, IM);
  const extraRoots = result.items.find((item) => item.path === 'sendFile.extraRoots');
  assert.ok(extraRoots.block.includes('voice-out'), '列表内容属于 extraRoots 这一项');
  assert.ok(!result.items.some((item) => item.path.startsWith('sendFile.extraRoots.')));
});

test('块定位：嵌套同名键不误伤（二级项不会变成一级项）', () => {
  const result = readEntryItems(PATCH, IM);
  const paths = result.items.map((item) => item.path);
  assert.ok(!paths.includes('c2cMode'), 'c2cMode 在 access 里面，不是一级键');
  assert.ok(!paths.includes('c2cMode'), 'c2cMode 在 access 里面，不是一级键');
});

test('敏感识别：appSecret / apiKey 标敏感', () => {
  const result = readEntryItems(PATCH, IM);
  assert.equal(result.items.find((item) => item.path === 'appSecret').sensitive, true);
  const voice = readEntryItems(PATCH, ENTRY.voice);
  assert.equal(voice.items.find((item) => item.path === 'apiKey').sensitive, true);
  assert.equal(result.items.find((item) => item.path === 'preset').sensitive, false);
});

test('条目段不存在时 present=false；存在但没 config 时 items 为空', () => {
  assert.equal(readEntryItems(PATCH, '- id: nope').present, false);
  const github = readEntryItems(PATCH, '- id: dsh-github');
  assert.equal(github.present, true);
  assert.deepEqual(github.items, []);
});

test('动态发现：插件新增一级键与二级键都会自动出现', () => {
  const withNewKeys = PATCH
    .replace('    requireMention: false', '    requireMention: false\n    streaming: true')
    .replace('      restrictPaths: true', '      restrictPaths: true\n      maxFiles: 4');
  const im = readEntryItems(withNewKeys, IM);
  assert.ok(im.items.some((item) => item.path === 'streaming'));
  assert.ok(im.items.some((item) => item.path === 'sendFile.maxFiles'));
});

// ── planExport（逐项）────────────────────────────────────────────────────

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-test-'));
  const profileDir = path.join(root, 'profiles', 'web');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(path.join(profileDir, 'cordis.patch.yml'), `${PATCH}\n`, 'utf8');
  const workspace = path.join(root, 'QQ_msg');
  fs.mkdirSync(path.join(workspace, '.dsh-meow'), { recursive: true });
  fs.writeFileSync(path.join(workspace, '.dsh-meow', 'memory.db'), 'fake-db');
  const repoRoot = path.join(root, 'repo');
  fs.mkdirSync(path.join(repoRoot, 'persona'), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, 'persona', 'whale.md'), '# 人格卡\n');
  const paths = resolvePaths({ home: root, profile: 'web', workspace, repoRoot });
  return { root, paths };
}

test('collectItems：三个插件组都能发现，敏感项带标记', () => {
  const { root, paths } = makeSandbox();
  try {
    const all = collectItems(paths);
    const ids = all.items.map((item) => item.id);
    assert.ok(ids.includes('im-qqbot.appId'));
    assert.ok(ids.includes('im-qqbot.access.c2cMode'));
    assert.ok(ids.includes('im-qqbot.sendFile.extraRoots'));
    assert.ok(ids.includes('whale.mode'));
    assert.ok(ids.includes('voice.apiKey'));
    assert.ok(ids.includes('persona.source'));
    assert.ok(ids.includes('memory.db'));
    assert.equal(all.items.find((item) => item.id === 'im-qqbot.appSecret').sensitive, true);
    assert.ok(all.groups.some((group) => group.group === 'im-qqbot' && group.present === true));
    assert.ok(all.groups.some((group) => group.group === 'whale' && group.present === true));
    assert.ok(all.groups.some((group) => group.group === 'voice' && group.present === true));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('planExport：只统计勾选项，不写任何文件', () => {
  const { root, paths } = makeSandbox();
  try {
    const plan = planExport({ items: ['im-qqbot.access.c2cMode', 'memory.db'], paths });
    assert.equal(plan.ok, true);
    assert.deepEqual(plan.files.map((file) => file.id), ['im-qqbot.access.c2cMode', 'memory.db']);
    assert.equal(plan.files[0].path, 'items/im-qqbot.access.c2cMode.yml');
    assert.equal(plan.files[1].path, 'memory/memory.db');
    assert.ok(plan.totalBytes > 0);
    assert.equal(fs.existsSync(paths.backupDir), false, '只算不写：备份目录不该被创建');
    assert.ok(plan.skipped.some((entry) => entry.key === 'sessions' && entry.notImplemented === true));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('planExport：勾了本机不存在的项 → 列入 warning 并跳过，不报错', () => {
  const { root, paths } = makeSandbox();
  try {
    const plan = planExport({ items: ['im-qqbot.appId', 'voice.ttsBaseUrl'], paths });
    assert.equal(plan.ok, true);
    assert.deepEqual(plan.files.map((file) => file.id), ['im-qqbot.appId']);
    assert.ok(plan.warnings.some((w) => w.includes('voice.ttsBaseUrl')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parseItemIds：去空去重；空输入 = 全部（undefined）', () => {
  assert.deepEqual(
    parseItemIds('im-qqbot.appId, im-qqbot.access.c2cMode ,im-qqbot.appId'),
    ['im-qqbot.appId', 'im-qqbot.access.c2cMode'],
  );
  assert.equal(parseItemIds(''), undefined);
  assert.equal(parseItemIds([]), undefined);
  assert.equal(parseItemIds(undefined), undefined);
});

// ── 写回：只动一项 ───────────────────────────────────────────────────────

function changedLines(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  const diff = [];
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) if (a[i] !== b[i]) diff.push(i);
  return { diff, after: b };
}

test('writeItemBlock：替换一级项，其余行逐字不变', () => {
  const result = writeItemBlock(PATCH, IM, 'preset', 'preset: standard');
  assert.equal(result.action, 'replace');
  const { diff, after } = changedLines(PATCH, result.text);
  assert.equal(diff.length, 1, '只有被替换的那一行不同');
  assert.equal(after[diff[0]], '    preset: standard');
  assert.ok(result.text.includes('# 这是一条要保住的注释'));
});

test('writeItemBlock：替换二级项只动那一行，父块与兄弟键保持不变', () => {
  const result = writeItemBlock(PATCH, IM, 'access.c2cMode', 'c2cMode: allowlist');
  assert.equal(result.action, 'replace');
  const { diff, after } = changedLines(PATCH, result.text);
  assert.equal(diff.length, 1, '只有 c2cMode 这一行变化');
  assert.equal(after[diff[0]], '      c2cMode: allowlist');
  assert.ok(result.text.includes('      groupMode: open'), '兄弟键不能被覆盖');
  assert.ok(result.text.includes('      c2cAllow: []'));
});

test('writeItemBlock：目标没有该项时插入到容器末尾，不覆盖别人的键', () => {
  const result = writeItemBlock(PATCH, IM, 'streaming', 'streaming: true');
  assert.equal(result.action, 'insert');
  const after = readEntryItems(result.text, IM);
  assert.ok(after.items.some((item) => item.path === 'streaming'));
  assert.ok(result.text.includes('- id: dsh-qq-whale'), '后面的条目要原样保留');
  assert.ok(result.text.includes('appId'), '前面的键要原样保留');
});

test('writeItemBlock：二级项插入到已有父块内部（不新建重复的 access）', () => {
  const result = writeItemBlock(PATCH, IM, 'access.c2cAllow', "c2cAllow:\n  - C0D9D9A15245E12A4FC80A49B889BF57");
  assert.equal(result.action, 'replace');
  assert.equal((result.text.match(/^    access:$/gm) ?? []).length, 1, '不能出现两个 access 块');
  const block = readItemBlock(result.text, IM, 'access.c2cAllow');
  assert.ok(block.includes('C0D9D9A15245E12A4FC80A49B889BF57'));
});

test('writeItemBlock：父块不存在时新建父块并写入子键', () => {
  const result = writeItemBlock(PATCH, IM, 'media.maxMB', 'maxMB: 20');
  assert.equal(result.action, 'insert');
  assert.equal((result.text.match(/^    media:$/gm) ?? []).length, 1);
  const block = readItemBlock(result.text, IM, 'media.maxMB');
  assert.equal(block, 'maxMB: 20');
});

test('writeItemBlock：条目段不存在时创建最小段（一级项）', () => {
  const result = writeItemBlock('- id: other\n  x: 1\n', ENTRY.voice, 'enabled', 'enabled: true');
  assert.equal(result.action, 'create-section');
  assert.ok(result.text.includes(ENTRY.voice));
  const scanned = readEntryItems(result.text, ENTRY.voice);
  assert.deepEqual(scanned.items.map((item) => item.path), ['enabled']);
  assert.ok(result.text.startsWith('- id: other'), '原有内容保留');
});

test('writeItemBlock：条目段不存在时创建最小段（二级项会把父块写出来）', () => {
  const result = writeItemBlock('- id: other\n  x: 1\n', ENTRY.imQqbot, 'access.c2cMode', 'c2cMode: allowlist');
  assert.equal(result.action, 'create-section');
  const scanned = readEntryItems(result.text, ENTRY.imQqbot);
  assert.deepEqual(scanned.items.map((item) => item.path), ['access.c2cMode']);
});

test('writeItemBlock：路径超过两层直接拒绝，不猜', () => {
  const result = writeItemBlock(PATCH, IM, 'a.b.c', 'c: 1');
  assert.equal(result.ok, false);
  assert.match(result.error, /超过 2 层/);
});

// ── 脱敏（导出预览默认不显示密钥）────────────────────────────────────────

test('maskSecrets：标量密钥打码，块标量/折行整段打码，非敏感项原样', () => {
  assert.equal(maskSecrets("appSecret: 'SK-123'", 'im-qqbot.appSecret'), 'appSecret: ***');
  assert.equal(
    maskSecrets('apiKey: >-\n  sk-line-1\n  sk-line-2', 'voice.apiKey'),
    'apiKey: >-\n  ***\n  ***',
  );
  assert.equal(maskSecrets('extraRoots:\n  - /a/b', 'im-qqbot.sendFile.extraRoots'), 'extraRoots:\n  - /a/b');
  assert.equal(maskSecrets('preset: qq\ncwd: /x', 'im-qqbot.preset'), 'preset: qq\ncwd: /x');
});

test('预览默认脱敏：incoming/current 里都不出现密钥原文', () => {
  const { src, dst } = makePairForMask();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-mask-out-'));
  try {
    const exported = runExport({ items: ['im-qqbot.appSecret'], paths: src.paths, outDir });
    assert.equal(exported.ok, true, exported.error);
    // 包内必须是完整值（否则导入无法还原）
    const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-mask-x-'));
    try {
      execFileSync('tar', ['xzf', exported.path, '-C', staging], { stdio: 'ignore' });
      const raw = fs.readFileSync(path.join(staging, 'items', 'im-qqbot.appSecret.yml'), 'utf8');
      assert.match(raw, /SOURCE-SECRET/, '包内要保留原值，导入才能还原');
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }

    const preview = previewImport({ bundlePath: exported.path, paths: dst.paths });
    assert.equal(preview.ok, true, preview.error);
    const item = preview.items.find((entry) => entry.id === 'im-qqbot.appSecret');
    assert.equal(item.sensitive, true);
    assert.doesNotMatch(item.current.preview, /TARGET-SECRET/, '当前值预览必须脱敏');
    assert.doesNotMatch(item.incoming.preview, /SOURCE-SECRET/, '包内值预览也必须脱敏');
    assert.match(item.current.preview, /\*\*\*/);
    assert.match(item.incoming.preview, /\*\*\*/);
  } finally {
    fs.rmSync(src.root, { recursive: true, force: true });
    fs.rmSync(dst.root, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

// ── 未知条目 id 必须报错，不猜归属 ───────────────────────────────────────

test('previewImport：包内出现未知前缀的项 → 明确警告并跳过（不猜它属于哪个段）', () => {
  const { dst } = makePairForMask();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-unknown-'));
  try {
    fs.mkdirSync(path.join(work, 'items'), { recursive: true });
    fs.writeFileSync(path.join(work, 'items', 'nope.foo.yml'), 'foo: 1\n', 'utf8');
    fs.writeFileSync(path.join(work, 'manifest.json'), JSON.stringify({
      schemaVersion: 2,
      kind: 'qqbot-vault-bundle',
      granular: true,
      exportedAt: new Date().toISOString(),
      dsh: { version: '0.2.2-rc.5', home: '/tmp', profile: 'web' },
      items: [{ id: 'nope.foo', kind: 'section', path: 'items/nope.foo.yml', bytes: 7 }],
      files: [{ path: 'items/nope.foo.yml', bytes: 7 }],
    }, null, 2), 'utf8');
    const bundlePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vault-unknown-out-')), 'unknown.tar.gz');
    execFileSync('tar', ['czf', bundlePath, '-C', work, '.'], { stdio: 'ignore' });

    const preview = previewImport({ bundlePath, paths: dst.paths, force: true });
    assert.equal(preview.ok, true, preview.error);
    assert.ok(
      preview.warnings.some((w) => w.includes('无法识别') || w.includes('nope.foo')),
      `应明确警告未知项，实际：${preview.warnings.join(' | ')}`,
    );
    assert.equal(preview.items.length, 0, '未知前缀不猜归属，因此没有可应用项');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
    fs.rmSync(dst.root, { recursive: true, force: true });
  }
});
