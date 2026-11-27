// P4 UI 辅助纯函数：文案插值、图标解析、favicon 挑选、登录能力标注、保活写入、多站诊断报告。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient } from './loader.mjs';

const { test: T, sandbox } = loadClient();

test('formatText：%s / %d 依次替换，缺参保留占位符', () => {
  assert.equal(T.formatText('%s 网页', 'DeepSeek'), 'DeepSeek 网页');
  assert.equal(T.formatText('%d 键 · %d cookie', 3, 1), '3 键 · 1 cookie');
  assert.equal(T.formatText('已加载 %d 个站点'), '已加载 %d 个站点');
  assert.equal(T.formatText('no placeholder', 'x'), 'no placeholder');
  assert.equal(T.formatText(null), 'null');
});

test('图标解析：内置站鲸鱼、简笔、文字、favicon、首字兜底', () => {
  const builtin = { id: 'deepseek', name: 'DeepSeek', builtin: true, icon: { kind: 'favicon' } };
  assert.equal(T.resolveSiteIcon(builtin).mode, 'builtin');

  const preset = T.resolveSiteIcon({ id: 'kimi', name: 'Kimi', icon: { kind: 'preset', value: 'bolt', color: '#123456' } });
  assert.deepEqual({ mode: preset.mode, preset: preset.preset, color: preset.color }, { mode: 'preset', preset: 'bolt', color: '#123456' });
  assert.equal(T.resolveSiteIcon({ id: 'kimi', name: 'Kimi', icon: { kind: 'preset', value: 'nope' } }).mode, 'text');

  const text = T.resolveSiteIcon({ id: 'q', name: '千问', icon: { kind: 'text', value: '千', color: '#E5484D' } });
  assert.deepEqual({ mode: text.mode, text: text.text, color: text.color }, { mode: 'text', text: '千', color: '#E5484D' });

  const image = T.resolveSiteIcon({ id: 'x', name: 'X', icon: { kind: 'favicon', value: 'https://x.test/i.png' } });
  assert.equal(image.mode, 'image');
  assert.equal(image.src, 'https://x.test/i.png');

  // 内置站也尊重显式简笔/文字；未设置时是鲸鱼而不是 favicon。
  const builtinPreset = T.resolveSiteIcon({ id: 'deepseek', name: 'DeepSeek', builtin: true, icon: { kind: 'preset', value: 'spark' } });
  assert.equal(builtinPreset.mode, 'preset');

  const fallback = T.resolveSiteIcon({ id: 'abc', name: '自我', icon: { kind: 'favicon' } });
  assert.equal(fallback.mode, 'text');
  assert.equal(fallback.text, '自');
  assert.match(fallback.color, /^hsl\(\d+, 62%, 46%\)$/);
  assert.equal(T.resolveSiteIcon({ id: 'a', name: '' }).text, '?');
});

test('pickFavicon：只收站点给的 http(s) 或小体积 data:image', () => {
  assert.equal(T.pickFavicon(['https://a.test/i.png']), 'https://a.test/i.png');
  assert.equal(T.pickFavicon(['', 'ftp://a.test/i.png', 'https://b.test/i.ico']), 'https://b.test/i.ico');
  assert.equal(T.pickFavicon('https://c.test/favicon.svg'), 'https://c.test/favicon.svg');
  assert.equal(T.pickFavicon({}), '');
  assert.equal(T.pickFavicon(null), '');
  assert.equal(T.pickFavicon(['data:text/html;base64,AAA']), '');
  assert.equal(T.pickFavicon(['data:image/png;base64,AAA']), 'data:image/png;base64,AAA');
  assert.equal(T.pickFavicon(['https://a.test/' + 'x'.repeat(4096)]).length, 2048);
});

test('登录能力：预设识别 vs 通用识别；免登录标注按预设表', () => {
  assert.equal(T.loginHintKindOf({ id: 'deepseek', url: 'https://chat.deepseek.com/' }), 'preset');
  assert.equal(T.loginHintKindOf({ id: 'mine', url: 'https://example.com/' }), 'generic');
  assert.equal(T.loginPersistenceOf({ id: 'deepseek', url: 'https://chat.deepseek.com/' }), 'ok');
  assert.equal(T.loginPersistenceOf({ id: 'gemini', url: 'https://gemini.google.com/' }), 'no');
  assert.equal(T.loginPersistenceOf({ id: 'mine', url: 'https://example.com/' }), 'unknown');
  // 自定义 id 不再按宿主域名猜 gemini（google.com 下的其它站点不共享结论）；只按 id 命中。
  const custom = T.loginPersistenceOf({ id: 'custom-1', url: 'https://gemini.google.com/app' });
  assert.equal(custom, 'unknown');
  // 域名注册段命中预设时按域名判（如自建 id 指向 chat.deepseek.com）。
  assert.equal(T.loginPersistenceOf({ id: 'custom-2', url: 'https://chat.deepseek.com/' }), 'ok');
});

test('保活设置：归一、写入、清除、非法值拒绝', () => {
  const scoped = loadClient();
  const { test: K } = scoped;
  assert.equal(K.normalizeKeepAliveSetting(''), '');
  assert.equal(K.normalizeKeepAliveSetting(' ALL '), 'all');
  assert.equal(K.normalizeKeepAliveSetting('0'), 'all');
  assert.equal(K.normalizeKeepAliveSetting('2'), '2');
  assert.equal(K.normalizeKeepAliveSetting('3'), '');
  assert.equal(K.normalizeKeepAliveSetting(null), '');

  assert.equal(K.readKeepAliveSetting(), '');
  assert.equal(K.writeKeepAliveSetting('2'), true);
  assert.equal(K.readKeepAliveSetting(), '2');
  assert.equal(K.readKeepAliveLimit(), 2);
  // 低内存机器上显式 all 仍然不限制。
  scoped.sandbox.navigator.deviceMemory = 4;
  assert.equal(K.writeKeepAliveSetting('all'), true);
  assert.equal(K.readKeepAliveLimit(), 0);
  // 清除后回到机器默认。
  assert.equal(K.writeKeepAliveSetting(''), true);
  assert.equal(K.readKeepAliveSetting(), '');
  assert.equal(K.readKeepAliveLimit(), 2);
  // 非法值不落库、不抛。
  assert.equal(K.writeKeepAliveSetting('7'), false);
  assert.equal(K.readKeepAliveSetting(), '');
  // 删除键与 localStorage 一致（不写 '' 字符串）。
  assert.equal(scoped.store.has('dsh-ai-webapps.keepalive.v1'), false);
});

test('formatStamp：月/日 时:分，空值返回空串', () => {
  assert.equal(T.formatStamp(0), '');
  assert.equal(T.formatStamp(null), '');
  assert.match(T.formatStamp(1700000000000), /^\d{2}\/\d{2} \d{2}:\d{2}$/);
});

test('数量文案：英文单复数与中文同文案', () => {
  const zh = (key) => T.zh[key];
  const en = (key) => T.en[key];
  assert.equal(T.countText(zh, 1, 'sitesKeysOne', 'sitesKeys'), '1 键');
  assert.equal(T.countText(zh, 3, 'sitesKeysOne', 'sitesKeys'), '3 键');
  assert.equal(T.countText(en, 1, 'sitesKeysOne', 'sitesKeys'), '1 key');
  assert.equal(T.countText(en, 3, 'sitesKeysOne', 'sitesKeys'), '3 keys');
  assert.equal(T.countText(en, 1, 'sitesCookiesOne', 'sitesCookies'), '1 cookie');
  assert.equal(T.countText(en, 2, 'sitesCookiesOne', 'sitesCookies'), '2 cookies');
  assert.equal(T.countText(en, 0, 'sitesCookiesOne', 'sitesCookies'), '0 cookies');
  assert.equal(T.loadedText(en, 0), 'Loaded 0 sites');
  assert.equal(T.loadedText(en, 1), 'Loaded 1 site');
  assert.equal(T.loadedText(en, 2), 'Loaded 2 sites');
  assert.equal(T.loadedText(zh, 1), '已加载 1 个站点');
});

test('快照文案：状态 + 时间 + 计数 + 大小，英文单数正确', () => {
  const en = (key) => T.en[key];
  const snapshot = { savedAt: 1700000000000, stale: false, keys: 1, cookies: 1, size: 2048 };
  const line = T.snapshotLineText(en, snapshot);
  assert.match(line, /^Saved · \d{2}\/\d{2} \d{2}:\d{2} · 1 key · 1 cookie · 2\.0 KB$/);
  assert.ok(T.snapshotLineText(en, null).length > 0);
  const stale = T.snapshotLineText(en, { savedAt: 0, stale: true, keys: 2, cookies: 0, size: 0 });
  assert.match(stale, /^Expired · — · 2 keys · 0 cookies · 0 KB$/);
});

test('宽松快照判定：没有 token 键的快照不按 token 丢失判失效', () => {
  const deepseek = T.LOGIN_HINTS.deepseek;
  assert.equal(T.snapshotHasTokenKey({ localStorage: { userToken: 'x' } }, deepseek), true);
  assert.equal(T.snapshotHasTokenKey({ localStorage: { UserToken: 'x' } }, deepseek), true);
  // 与探针一致：键名包含 hint 子串即命中（如 my-app-token）。
  assert.equal(T.snapshotHasTokenKey({ localStorage: { 'my-app-token': 'x' } }, deepseek), true);
  // 空值不算 token。
  assert.equal(T.snapshotHasTokenKey({ localStorage: { userToken: '' } }, deepseek), false);
  assert.equal(T.snapshotHasTokenKey({ localStorage: { theme: 'dark', foo: '1' } }, deepseek), false);
  assert.equal(T.snapshotHasTokenKey({ localStorage: {} }, deepseek), false);
  assert.equal(T.snapshotHasTokenKey({}, deepseek), false);
  assert.equal(T.snapshotHasTokenKey(null, deepseek), false);
  // 自定义站走 default hints：token 命中，ticket 不算。
  assert.equal(T.snapshotHasTokenKey({ localStorage: { token: 'x' } }, null), true);
  assert.equal(T.snapshotHasTokenKey({ localStorage: { ticket: 'x' } }, null), false);
  // 千问实测快照（键名为真实形态）：tongyi hints 不含这些键，按宽松快照处理。
  const tongyi = T.LOGIN_HINTS.tongyi;
  const qianwen = { localStorage: { tfstk__: 'x', isg__: 'x', '_qk_busc_info_v1qwen_web': 'x' } };
  assert.equal(T.snapshotHasTokenKey(qianwen, tongyi), false);
});

test('多站诊断报告：带当前站与每站摘要，仍无凭据', () => {
  const diag = {
    activeSite: 'deepseek',
    loaded: 2,
    phase: 'ready',
    lease: 'abcd1234',
    host: 'chat.deepseek.com',
    crashes: 0,
    backfill: 'validated',
    bridge: 'ready',
    hasSnapshot: true,
    stale: false,
    keys: 30,
    savedAt: 1700000000000,
    sites: [
      { site: 'deepseek', phase: 'ready', backfill: 'validated', crashes: 0, hasSnapshot: true, stale: false, keys: 30 },
      { site: 'kimi', phase: 'loading', backfill: 'none', crashes: 1, hasSnapshot: false, stale: false, keys: 0 },
    ],
  };
  const entries = [{ ts: 1700000000000, level: 'log', scope: 'host', text: T.redactLog('token=secret') }];
  const report = T.buildDiagnosticReport(diag, entries);
  assert.ok(report.includes('active=deepseek loaded=2'));
  assert.ok(report.includes('site=deepseek phase=ready'));
  assert.ok(report.includes('site=kimi phase=loading backfill=none crashes=1 snapshot=none keys=0'));
  assert.ok(!report.includes('secret'));
  assert.ok(report.includes('token=***'));
  // 旧调用形态（单站 diag）不崩、不加多站行。
  const legacy = T.buildDiagnosticReport({ phase: 'idle', crashs: 0, crashes: 0, backfill: 'none', bridge: 'missing', hasSnapshot: false, keys: 0, savedAt: 0 }, []);
  assert.ok(legacy.includes('phase=idle'));
  assert.ok(!legacy.includes('active='));
});
