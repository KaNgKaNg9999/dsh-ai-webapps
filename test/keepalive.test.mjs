// 页面保活策略：上限读取与淘汰决策（纯函数）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient } from './loader.mjs';

const KEEPALIVE_KEY = 'dsh-ai-webapps.keepalive.v1';

test('保活：默认不限；低内存机器默认 2；显式设置优先', () => {
  const plain = loadClient();
  assert.equal(plain.test.readKeepAliveLimit(), 0);
  plain.sandbox.navigator.deviceMemory = 4;
  assert.equal(plain.test.readKeepAliveLimit(), 2);
  plain.sandbox.navigator.deviceMemory = 16;
  assert.equal(plain.test.readKeepAliveLimit(), 0);

  const two = loadClient({ storage: { [KEEPALIVE_KEY]: '2' } });
  assert.equal(two.test.readKeepAliveLimit(), 2);
  const one = loadClient({ storage: { [KEEPALIVE_KEY]: '1' } });
  assert.equal(one.test.readKeepAliveLimit(), 1);
  const all = loadClient({ storage: { [KEEPALIVE_KEY]: 'all' } });
  all.sandbox.navigator.deviceMemory = 4;
  assert.equal(all.test.readKeepAliveLimit(), 0);
});

test('淘汰：上限 2 时释放最久未用的非当前会话', () => {
  const { test: T } = loadClient();
  assert.deepEqual(Array.from(T.decideEvictions(['a', 'b', 'c'], 'c', 2)), ['a']);
  assert.deepEqual(Array.from(T.decideEvictions(['a', 'b', 'c'], 'b', 2)), ['a']);
  assert.deepEqual(Array.from(T.decideEvictions(['a', 'b'], 'b', 1)), ['a']);
});

test('淘汰：不限上限、空列表与当前会话都安全', () => {
  const { test: T } = loadClient();
  assert.deepEqual(Array.from(T.decideEvictions(['a', 'b'], 'b', 0)), []);
  assert.deepEqual(Array.from(T.decideEvictions([], 'a', 2)), []);
  assert.deepEqual(Array.from(T.decideEvictions(['a'], 'a', 1)), []);
});
