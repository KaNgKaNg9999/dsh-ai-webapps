// 站点表（V2 数据层）：迁移、校验、增删改移与左栏输入。
// 注意：client.js 跑在 vm 里，数组/对象来自另一个 realm，跨 realm 比较先用 Array.from 摊平。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient } from './loader.mjs';

const SITES_KEY = 'dsh-ai-webapps.sites.v1';
const DEEPSEEK_URL = 'https://chat.deepseek.com/';

function load(storage) {
  return loadClient({ storage: storage || {} });
}

const ids = (sites) => Array.from(sites, (site) => site.id);
const orders = (sites) => Array.from(sites, (site) => site.order);

test('迁移：v1 单站升级到 v2，补齐 builtin / icon / order', () => {
  const v1 = {
    version: 1,
    sites: [{ id: 'deepseek', name: 'DeepSeek', url: DEEPSEEK_URL, order: 0, enabled: true }],
  };
  const { test: T, store } = load({ [SITES_KEY]: JSON.stringify(v1) });
  const table = T.readSites();
  assert.equal(table.version, 2);
  assert.equal(table.sites.length, 1);
  assert.equal(table.sites[0].builtin, true);
  assert.equal(table.sites[0].icon.kind, 'favicon');
  assert.equal(table.sites[0].url, DEEPSEEK_URL);
  assert.equal(JSON.parse(store.get(SITES_KEY)).version, 2);
});

test('迁移：对已经迁移过的表再跑一次是幂等的', () => {
  const { test: T } = load();
  const first = T.readSites();
  const second = T.migrateSites(first);
  assert.equal(second.migrated, false);
  assert.equal(JSON.stringify(second.table), JSON.stringify(first));
});

test('迁移：order 缺失或重复时按数组下标重排', () => {
  const { test: T } = load();
  const result = T.migrateSites({
    version: 1,
    sites: [
      { id: 'deepseek', name: 'DeepSeek', url: DEEPSEEK_URL },
      { id: 'tongyi', name: '千问', url: 'https://tongyi.com', order: 0 },
    ],
  });
  assert.deepEqual(orders(result.table.sites), [0, 1]);
  assert.equal(result.migrated, true);
});

test('迁移：表损坏时回落为只含内置站', () => {
  const { test: T } = load({ [SITES_KEY]: '{not json' });
  const table = T.readSites();
  assert.equal(table.sites.length, 1);
  assert.equal(table.sites[0].id, 'deepseek');
  assert.equal(table.sites[0].builtin, true);
});

test('迁移：内置站被改名换地址后复原', () => {
  const { test: T } = load();
  const result = T.migrateSites({
    version: 2,
    sites: [{ id: 'deepseek', name: 'X', url: 'https://evil.example', order: 0, enabled: true, builtin: true }],
  });
  assert.equal(result.table.sites[0].name, 'DeepSeek');
  assert.equal(result.table.sites[0].url, DEEPSEEK_URL);
});

test('迁移：缺内置站时补在最前', () => {
  const { test: T } = load();
  const result = T.migrateSites({
    version: 2,
    sites: [{ id: 'tongyi', name: '千问', url: 'https://tongyi.com', order: 0, enabled: true }],
  });
  assert.deepEqual(ids(result.table.sites), ['deepseek', 'tongyi']);
});

test('地址：只收 https，可省略协议，去 query/hash 与尾斜杠', () => {
  const { test: T } = load();
  assert.equal(T.normalizeSiteUrl('http://tongyi.com').reason, 'invalidUrl');
  assert.equal(T.normalizeSiteUrl('ftp://tongyi.com').reason, 'invalidUrl');
  assert.equal(T.normalizeSiteUrl('').reason, 'invalidUrl');
  assert.equal(T.normalizeSiteUrl('https://user:pw@tongyi.com').reason, 'invalidUrl');
  assert.equal(T.normalizeSiteUrl('https://Tongyi.COM/chat?from=x#top').url, 'https://tongyi.com/chat');
  assert.equal(T.normalizeSiteUrl('https://tongyi.com/').url, 'https://tongyi.com');
  assert.equal(T.normalizeSiteUrl('tongyi.com').url, 'https://tongyi.com');
  assert.equal(T.normalizeSiteUrl('https://tongyi.com/chat').host, 'tongyi.com');
});

test('名称：1–16 字，重名（含内置站）拒绝', () => {
  const { test: T } = load();
  const table = T.readSites();
  assert.equal(T.validateSiteName('', table, null).reason, 'invalidName');
  assert.equal(T.validateSiteName('一'.repeat(17), table, null).reason, 'invalidName');
  assert.equal(T.validateSiteName('DeepSeek', table, null).reason, 'dupName');
  assert.equal(T.validateSiteName('一'.repeat(16), table, null).ok, true);
  assert.equal(T.validateSiteName('千问', table, null).ok, true);
  assert.equal(T.validateSiteName('DeepSeek', table, 'deepseek').ok, true);
});

test('id：按域名生成、稳定，重复追加序号', () => {
  const { test: T } = load();
  assert.equal(T.slugSiteId('chat.deepseek.com', []), 'deepseek');
  assert.equal(T.slugSiteId('gemini.google.com', []), 'gemini');
  assert.equal(T.slugSiteId('tongyi.com', []), 'tongyi');
  assert.equal(T.slugSiteId('tongyi.com', ['tongyi']), 'tongyi-2');
  assert.equal(T.slugSiteId('tongyi.com', ['tongyi', 'tongyi-2']), 'tongyi-3');
});

test('增站：分配 id 与顺序，默认启用', () => {
  const { test: T } = load();
  const table = T.readSites();
  const added = T.addSite(table, { name: '千问', url: 'https://tongyi.com' });
  assert.equal(added.ok, true);
  assert.equal(added.site.id, 'tongyi');
  assert.equal(added.site.order, 1);
  assert.equal(added.site.enabled, true);
  assert.equal(added.site.builtin, false);
  assert.deepEqual(ids(T.sitesForSidebar(added.table)), ['deepseek', 'tongyi']);
});

test('增站：重复地址、重名、超上限都被拒绝', () => {
  const { test: T } = load();
  let table = T.readSites();
  assert.equal(T.addSite(table, { name: '另一个', url: 'https://chat.deepseek.com' }).reason, 'dupUrl');
  assert.equal(T.addSite(table, { name: 'deepseek', url: 'https://x.com' }).reason, 'dupName');
  assert.equal(T.addSite(table, { name: '坏地址', url: 'http://x.com' }).reason, 'invalidUrl');
  for (let index = 0; index < 11; index += 1) {
    const added = T.addSite(table, { name: '站点' + String(index), url: 'https://s' + String(index) + '.com' });
    assert.equal(added.ok, true, 'unexpected reason: ' + String(added.reason));
    table = added.table;
  }
  assert.equal(table.sites.length, 12);
  assert.equal(T.addSite(table, { name: '再多一个', url: 'https://s99.com' }).reason, 'limit');
});

test('改站：内置站的名称与地址只读，改地址标记需清快照', () => {
  const { test: T } = load();
  const table = T.readSites();
  const builtin = T.updateSite(table, 'deepseek', { name: 'X', url: 'https://x.com' });
  assert.equal(builtin.ok, true);
  assert.equal(builtin.site.name, 'DeepSeek');
  assert.equal(builtin.site.url, DEEPSEEK_URL);
  assert.equal(builtin.snapshotCleared, false);

  const added = T.addSite(table, { name: '千问', url: 'https://tongyi.com' });
  const renamed = T.updateSite(added.table, 'tongyi', { name: '千问网页' });
  assert.equal(renamed.site.name, '千问网页');
  const moved = T.updateSite(renamed.table, 'tongyi', { url: 'https://tongyi.com/chat' });
  assert.equal(moved.snapshotCleared, true);
  assert.equal(moved.site.url, 'https://tongyi.com/chat');
  const same = T.updateSite(moved.table, 'tongyi', { url: 'https://tongyi.com/chat' });
  assert.equal(same.snapshotCleared, false);
});

test('删站：内置站不可删，删除后 order 重排', () => {
  const { test: T } = load();
  let table = T.readSites();
  assert.equal(T.removeSite(table, 'deepseek').reason, 'builtin');
  table = T.addSite(table, { name: '千问', url: 'https://tongyi.com' }).table;
  table = T.addSite(table, { name: 'Kimi', url: 'https://kimi.com' }).table;
  const removed = T.removeSite(table, 'tongyi');
  assert.equal(removed.ok, true);
  assert.deepEqual(ids(removed.table.sites), ['deepseek', 'kimi']);
  assert.deepEqual(orders(removed.table.sites), [0, 1]);
  assert.equal(T.removeSite(removed.table, 'nope').reason, 'missing');
});

test('排序：上移与下移改变顺序，端点幂等', () => {
  const { test: T } = load();
  let table = T.readSites();
  table = T.addSite(table, { name: '千问', url: 'https://tongyi.com' }).table;
  table = T.addSite(table, { name: 'Kimi', url: 'https://kimi.com' }).table;
  const one = T.moveSite(table, 'kimi', -1);
  assert.deepEqual(ids(one.table.sites), ['deepseek', 'kimi', 'tongyi']);
  const top = T.moveSite(one.table, 'kimi', -1);
  assert.deepEqual(ids(top.table.sites), ['kimi', 'deepseek', 'tongyi']);
  const edge = T.moveSite(top.table, 'kimi', -1);
  assert.equal(edge.reason, 'edge');
  assert.deepEqual(ids(edge.table.sites), ['kimi', 'deepseek', 'tongyi']);
});

test('左栏输入：停用的站不出现，按 order 排序', () => {
  const { test: T } = load();
  let table = T.readSites();
  table = T.addSite(table, { name: '千问', url: 'https://tongyi.com' }).table;
  table = T.addSite(table, { name: 'Kimi', url: 'https://kimi.com' }).table;
  table = T.updateSite(table, 'tongyi', { enabled: false }).table;
  assert.deepEqual(ids(T.sitesForSidebar(table)), ['deepseek', 'kimi']);
  const moved = T.moveSite(table, 'kimi', -1).table;
  assert.deepEqual(ids(T.sitesForSidebar(moved)), ['deepseek', 'kimi']);
});

test('登录识别：内置站与自建站拿到不同 hints', () => {
  const { test: T } = load();
  assert.deepEqual(Array.from(T.siteLoginHints({ id: 'deepseek', url: DEEPSEEK_URL }).tokenKeys), ['usertoken', 'token']);
  assert.deepEqual(Array.from(T.siteLoginHints({ id: 'gemini', url: 'https://gemini.google.com' }).tokenKeys), ['token']);
  assert.equal(JSON.stringify(T.siteLoginHints({ id: 'custom-x', url: 'https://example.org' })),
    JSON.stringify(T.LOGIN_HINTS.default));
});
