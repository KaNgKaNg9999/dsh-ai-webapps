// 按站点分槽的登录快照：互不影响、旧包装等价、摘要不含任何值。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient } from './loader.mjs';

const SNAPSHOT_KEY = 'dsh-ai-webapps.snapshot.v1';

const deepseekSnap = {
  savedAt: 1700000000000,
  url: 'https://chat.deepseek.com/',
  stale: false,
  truncated: false,
  skipped: 0,
  cookie: 'smidV2=abc; thumb=def',
  localStorage: { userToken: 'secret-token', settingsJwt: 'jwt-value' },
};

test('快照：按站点独立读写，删一站不影响另一站', () => {
  const { test: T } = loadClient();
  assert.equal(T.writeSnapshotOf('deepseek', deepseekSnap), true);
  assert.equal(T.writeSnapshotOf('tongyi', Object.assign({}, deepseekSnap, { url: 'https://tongyi.com' })), true);
  assert.equal(T.readSnapshotOf('deepseek').localStorage.userToken, 'secret-token');
  assert.equal(T.readSnapshotOf('tongyi').url, 'https://tongyi.com');
  assert.equal(T.clearSnapshotOf('deepseek'), true);
  assert.equal(T.readSnapshotOf('deepseek'), null);
  assert.equal(T.readSnapshotOf('tongyi').url, 'https://tongyi.com');
});

test('快照：旧包装等价于内置站槽位', () => {
  const { test: T } = loadClient();
  assert.equal(T.writeSnapshotSite(deepseekSnap), true);
  assert.deepEqual(T.readSnapshotSite(), T.readSnapshotOf('deepseek'));
  assert.equal(T.markSnapshotStale(), true);
  assert.equal(T.readSnapshotOf('deepseek').stale, true);
  assert.equal(T.readSnapshotOf('tongyi'), null);
});

test('快照：清掉最后一个站点会移除整个键', () => {
  const { test: T, store } = loadClient();
  T.writeSnapshotOf('deepseek', deepseekSnap);
  assert.equal(store.has(SNAPSHOT_KEY), true);
  T.clearSnapshotOf('deepseek');
  assert.equal(store.has(SNAPSHOT_KEY), false);
});

test('快照：摘要只有计数与状态，不含任何值', () => {
  const { test: T } = loadClient();
  T.writeSnapshotOf('deepseek', deepseekSnap);
  const summary = T.snapshotSummaryOf('deepseek');
  assert.equal(summary.keys, 2);
  assert.equal(summary.cookies, 2);
  assert.equal(summary.stale, false);
  assert.equal(summary.savedAt, deepseekSnap.savedAt);
  assert.ok(summary.size > 0);
  const text = JSON.stringify(summary);
  assert.equal(text.includes('secret-token'), false);
  assert.equal(text.includes('jwt-value'), false);
  assert.equal(T.snapshotSummaryOf('missing-site'), null);
});
