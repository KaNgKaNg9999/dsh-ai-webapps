// apply() 冒烟：用最小 ctx 桩跑一遍注册流程，防止改数据层后插件加载即崩。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClient } from './loader.mjs';

function makeCtx() {
  const registered = [];
  const effects = [];
  const disposers = [];
  const ctx = {
    effect(callback) {
      const disposer = callback();
      effects.push(disposer);
      return () => {
        if (typeof disposer === 'function') disposer();
      };
    },
    locale: {
      register() { return () => {}; },
      bind: () => (key) => String(key),
    },
    slots: {
      inject(name, callback) {
        if (typeof callback === 'function') callback();
        return () => {};
      },
      register(spec) {
        registered.push(spec);
        const disposer = () => {};
        disposers.push(disposer);
        return disposer;
      },
    },
    layout: {
      selectPanel() {},
      panelInfo: null,
    },
  };
  return { ctx, registered, effects };
}

test('apply：注册左栏行 / 主面板 / 宿主浮层 / 设置分区，不抛错', () => {
  const { mod } = loadClient();
  const { ctx, registered } = makeCtx();
  assert.doesNotThrow(() => mod.apply(ctx));
  const names = registered.map((spec) => spec.name);
  assert.ok(names.includes('sidebar.panellist'));
  assert.ok(names.includes('main'));
  assert.ok(names.includes('shell.overlay'));
  assert.ok(names.includes('settings.section'));
  assert.ok(names.includes('settings.section.icon'));
  assert.ok(names.includes('sidebar.panellist.actions'));
  const panel = registered.find((spec) => spec.name === 'sidebar.panellist' && spec.id === 'ai-webapps:deepseek');
  assert.equal(panel.order, 50);
  const main = registered.find((spec) => spec.name === 'main' && spec.key === 'ai-webapps:deepseek');
  assert.equal(main.key, 'ai-webapps:deepseek');
  // 管理面板与「更多」菜单入口各自注册一次。
  assert.ok(registered.some((spec) => spec.name === 'main' && spec.key === 'ai-webapps:manage'));
  assert.ok(registered.some((spec) => spec.name === 'sidebar.panellist.actions' && spec.id === 'ai-webapps:manage'));
});

test('apply：启动守卫只在页面首次运行时生效一次', () => {
  const { mod, sandbox } = loadClient();
  const { ctx } = makeCtx();
  const calls = [];
  ctx.layout.selectPanel = (id) => calls.push(id);
  // 第一次：activePanelId 命中本插件则应回会话（桩里 panelInfo 为 null，不触发）。
  mod.apply(ctx);
  assert.equal(sandbox.__aiwaStartupGuarded, true);
  // 第二次（模拟 HMR 重载）：守卫已被标记，不再重复注册。
  const second = makeCtx();
  mod.apply(second.ctx);
  assert.deepEqual(calls, []);
});
