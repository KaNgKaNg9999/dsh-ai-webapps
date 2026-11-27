/**
 * Client 半区（M0-B）：左栏入口 + 主面板工具栏 + 常驻宿主 webview。
 * - 宿主：`shell.overlay` 单例容器，`position:fixed`，永不 reparent（每个 lease 只能 attach 一次）。
 * - 占位 div 只提供几何；隐藏只改 visibility/pointer-events 并移出视口，guest 不重建。
 * - 快照采集/回填在 M0-D，设置页在 M0-E（`settings.section` + `settings.section.icon`）。
 */
window.__ModuleLoader__.load({
  id: 'dsh-ai-webapps',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useMemo, useRef, useState } = React;

    const NS = 'ai-webapps';
    const PANEL_ID = 'ai-webapps:deepseek';
    const MANAGE_PANEL_ID = 'ai-webapps:manage';

    /** 站点面板 id：`ai-webapps:<siteId>`，与左栏行 id 一致，宿主据此配对。 */
    function panelIdOf(siteId) {
      return 'ai-webapps:' + String(siteId);
    }
    const SITE_URL = 'https://chat.deepseek.com/';
    const WORKSPACE_KEY = 'ai-webapps:shared';
    const SNAPSHOT_KEY = 'dsh-ai-webapps.snapshot.v1';
    const SITES_KEY = 'dsh-ai-webapps.sites.v1';
    const SITE_ID = 'deepseek';
    const SITE_TABLE_VERSION = 2;
    const SITE_NAME_MAX = 16;
    const SITES_LIMIT = 12;
    const SNAPSHOT_SINGLE_LIMIT = 64 * 1024;
    const SNAPSHOT_TOTAL_LIMIT = 512 * 1024;
    const COLLECT_DELAY_MS = 1500;
    const POLL_INTERVAL_MS = 20000;
    const HIDDEN_TRANSFORM = 'translateX(-200vw)';
    const CRASH_RESTART_DELAY_MS = 600;
    const MAX_CRASH_RESTARTS = 3;
    const LOG_LIMIT = 200;
    const LOG_SHOW = 100;
    const LOG_LINE_MAX = 240;
    const LOG_HEADER_SECRET = /(^|\n)([ \t]*(?:authorization|proxy-authorization|set-cookie|cookie)[ \t]*:[ \t]*)[^\n]*/gi;
    const LOG_SENSITIVE = /\b(token|userToken|access[_-]?token|refresh[_-]?token|password|secret|api[_-]?key|session[_-]?id|user[_-]?unique[_-]?id|web[_-]?id|device[_-]?id)\b(["']?\s*[=:]\s*["']?)([^"'\s,;&]+)/gi;
    const LOG_QUERY_PAIR = /([?&][\w.-]+=)[^&\s]+/g;
    const LOG_UUID = /(?<![0-9a-f])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-f])/gi;

    /**
     * 诊断用的脱敏：URL query 值、敏感键值与 Authorization/Cookie 头打码；UUID（含嵌在键名里的用户标识）打码；过长行截断。
     * 只作用于内存缓冲与复制出口，console 输出保持原样。
     */
    function redactLog(value) {
      const text = typeof value === 'string' ? value : String(value);
      const masked = text
        .replace(LOG_HEADER_SECRET, (match, lead, prefix) => lead + prefix + '***')
        .replace(LOG_QUERY_PAIR, '$1***')
        .replace(LOG_SENSITIVE, (match, key, separator) => key + separator + '***')
        .replace(LOG_UUID, '***');
      return masked.length > LOG_LINE_MAX ? masked.slice(0, LOG_LINE_MAX) + '…' : masked;
    }

    /** 环形日志缓冲：内存态，随插件卸载丢弃；条数上限之外丢最旧。 */
    function createLogRing(limit) {
      const items = [];
      return {
        push(level, scope, text, site) {
          const entry = { ts: Date.now(), level, scope, text: redactLog(text) };
          if (site) entry.site = site;
          items.push(entry);
          if (items.length > limit) items.splice(0, items.length - limit);
        },
        list(count) {
          const from = typeof count === 'number' && count > 0 ? Math.max(0, items.length - count) : 0;
          return items.slice(from);
        },
        clear() {
          items.length = 0;
        },
      };
    }

    const logRing = createLogRing(LOG_LIMIT);

    /** 把 fmt + args 拼成一行；支持 %s/%d/%i/%f/%o/%O/%% 与 Error/对象。 */
    function stringifyLogArg(value) {
      if (typeof value === 'string') return value;
      if (value instanceof Error) return value.message;
      if (value === undefined) return 'undefined';
      if (value === null) return 'null';
      try {
        return typeof value === 'object' ? JSON.stringify(value) : String(value);
      } catch (error) {
        return String(value);
      }
    }

    function formatLog(fmt, args) {
      if (typeof fmt !== 'string') return [fmt].concat(args).map(stringifyLogArg).join(' ');
      if (!args.length) return fmt;
      let index = 0;
      const text = fmt.replace(/%[sdifOo%]/g, (token) => {
        if (token === '%%') return '%';
        if (index >= args.length) return token;
        return stringifyLogArg(args[index++]);
      });
      if (index >= args.length) return text;
      return text + ' ' + args.slice(index).map(stringifyLogArg).join(' ');
    }

    /** 写 console 并返回归一后的级别；console 不可用时只留缓冲。 */
    function writeConsole(level, text) {
      const method = level === 'warn' ? 'warn' : level === 'error' ? 'error' : 'log';
      try {
        const write = console[method];
        if (typeof write === 'function') write.call(console, text);
      } catch (error) {
        /* console 不可用时只留缓冲 */
      }
      return method;
    }

    /**
     * 插件内唯一日志入口：同时写 console 与环形缓冲。
     * 传入的文案已带 `[aiwa]` 前缀时不再重复添加；`[aiwa][guest]` 记为 guest 来源。
     */
    function log(level, fmt, ...args) {
      let text = formatLog(fmt, args);
      if (text.indexOf('[aiwa]') !== 0) text = '[aiwa] ' + text;
      const scope = text.indexOf('[aiwa][guest]') === 0 ? 'guest' : 'host';
      logRing.push(writeConsole(level, text), scope, text);
    }

    /**
     * 带站点标记的日志：`[aiwa][site:<id>] …`，多站诊断据此区分来源。
     * scope 先按原始文案判定，再插入站点标记，避免破坏 `[aiwa][guest]` 前缀判定。
     */
    function logAt(siteId, level, fmt, ...args) {
      let text = formatLog(fmt, args);
      if (text.indexOf('[aiwa]') !== 0) text = '[aiwa] ' + text;
      const scope = text.indexOf('[aiwa][guest]') === 0 ? 'guest' : 'host';
      const tagged = '[aiwa][site:' + String(siteId) + ']' + text.slice('[aiwa]'.length);
      logRing.push(writeConsole(level, tagged), scope, tagged, String(siteId));
    }

    function formatClock(ts) {
      const date = new Date(ts);
      const pad = (value) => String(value).padStart(2, '0');
      return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
    }

    /** 快照里 cookie 的条数（按 `;` 分段，空段不算）。 */
    function countCookies(cookie) {
      if (typeof cookie !== 'string' || cookie === '') return 0;
      return cookie.split(';').filter((part) => part.trim() !== '').length;
    }

    // ── 站点表（V2 数据层，纯函数）──────────────────────────────────────
    // 结构 {version:2, sites:[{id,name,url,order,enabled,builtin,icon}]}；存储键沿用
    // sites.v1，读时兼容 v1 表并就地迁移（不新建 v2 键，避免孤儿键）。

    /** 内置站（不可删除、名称与地址只读）。每次返回新对象，避免被调用方改到常量。 */
    function builtinSite() {
      return {
        id: SITE_ID,
        name: 'DeepSeek',
        url: SITE_URL,
        order: 0,
        enabled: true,
        builtin: true,
        icon: { kind: 'favicon' },
      };
    }

    function normalizeIcon(icon) {
      if (!icon || typeof icon !== 'object') return { kind: 'favicon' };
      const kinds = ['favicon', 'preset', 'text', 'upload'];
      const kind = kinds.indexOf(icon.kind) >= 0 ? icon.kind : 'favicon';
      const result = { kind };
      if (typeof icon.value === 'string' && icon.value) result.value = icon.value.slice(0, 2048);
      if (typeof icon.color === 'string' && icon.color) result.color = icon.color.slice(0, 32);
      return result;
    }

    // ── 图标（P4）：内置简笔 / 文字 + 8 色 / 官方图标三档 ───────────────
    // 存储只进站点表（icon.kind / value / color），不进登录快照；图片上传留给 V2.1。

    const ICON_PRESETS = ['globe', 'chat', 'spark', 'bolt', 'leaf', 'orbit', 'layers', 'book'];
    const ICON_COLORS = [
      { id: 'indigo', value: '#4D6BFE' },
      { id: 'violet', value: '#8B5CF6' },
      { id: 'rose', value: '#E5484D' },
      { id: 'amber', value: '#F5A524' },
      { id: 'green', value: '#17A34A' },
      { id: 'teal', value: '#0EA5A5' },
      { id: 'slate', value: '#64748B' },
      { id: 'pink', value: '#DB2777' },
    ];

    /** 站点名的首字（图标兜底）：空名回落 `?`。 */
    function siteInitial(name) {
      const text = String(name || '').trim();
      return text ? text.slice(0, 1) : '?';
    }

    /** 域名哈希出稳定色相，保证自建站图标彼此有区分度。 */
    function siteHue(id) {
      const text = String(id || '');
      let hash = 0;
      for (let index = 0; index < text.length; index += 1) {
        hash = (hash * 31 + text.charCodeAt(index)) % 360;
      }
      return hash;
    }

    function defaultIconColor(site) {
      return 'hsl(' + String(siteHue(site && site.id)) + ', 62%, 46%)';
    }

    /**
     * 图标解析（纯函数）：显式简笔/文字 > 官方图标 > 首字兜底。
     * 内置站的「官方图标」是自带鲸鱼标记（离线可用），显式设置仍然优先。
     */
    function resolveSiteIcon(site) {
      const icon = normalizeIcon(site && site.icon);
      if (icon.kind === 'preset' && ICON_PRESETS.indexOf(icon.value) >= 0) {
        return { mode: 'preset', preset: icon.value, color: icon.color || defaultIconColor(site) };
      }
      if (icon.kind === 'text') {
        const text = String(icon.value || '').trim().slice(0, 2);
        return {
          mode: 'text',
          text: text || siteInitial(site && site.name),
          color: icon.color || defaultIconColor(site),
        };
      }
      if (site && site.builtin) return { mode: 'builtin' };
      if (icon.kind === 'favicon' && icon.value) return { mode: 'image', src: icon.value };
      return { mode: 'text', text: siteInitial(site && site.name), color: icon.color || defaultIconColor(site) };
    }

    /**
     * 从 webview 的 `page-favicon-updated` 或 guest 内的 link 抓取里挑一个可用图标地址。
     * 只接受站点自己给的 http(s) 或小体积 data:image；不猜默认路径（DeepSeek 的
     * `/favicon.ico` 会返回 200 + HTML，猜路径反而更差）。
     */
    function pickFavicon(list) {
      const items = Array.isArray(list) ? list : (typeof list === 'string' ? [list] : []);
      for (const item of items) {
        if (typeof item !== 'string') continue;
        const text = item.trim();
        if (!text) continue;
        if (/^https?:\/\//i.test(text)) return text.slice(0, 2048);
        if (/^data:image\//i.test(text) && text.length <= 2048) return text;
      }
      return '';
    }

    /** 登录识别方式：命中预设 hints 记 `preset`，否则 `generic`。 */
    function loginHintKindOf(site) {
      return siteLoginHints(site) === LOGIN_HINTS.default ? 'generic' : 'preset';
    }

    /**
     * 「免登录」能力标注：`ok` 有把握、`unknown` 未知、`no` 明确不承诺。
     * 依据是登录态落点（localStorage / cookie 可读 vs HttpOnly + IndexedDB），
     * 待验证 7 完成后只改这张表，不改 UI。
     */
    const LOGIN_PERSISTENCE = {
      deepseek: 'ok',
      tongyi: 'unknown',
      kimi: 'unknown',
      gemini: 'no',
    };

    function loginPersistenceOf(site) {
      const id = site && site.id ? String(site.id).toLowerCase() : '';
      if (id && LOGIN_PERSISTENCE[id]) return LOGIN_PERSISTENCE[id];
      const host = site && site.url ? (normalizeSiteUrl(site.url).host || '') : '';
      const label = host ? registrableLabel(host.split('.')) : '';
      if (label && LOGIN_PERSISTENCE[label]) return LOGIN_PERSISTENCE[label];
      return 'unknown';
    }

    /** 文案插值：宿主 `t` 的签名不保证带参，统一自己替换 `%s` / `%d`。 */
    function formatText(text, ...args) {
      let index = 0;
      return String(text).replace(/%[sd]/g, (token) => {
        if (index >= args.length) return token;
        return String(args[index++]);
      });
    }

    /** 域名里"注册域"那一段（处理 co.uk / com.cn 这类两段后缀）。 */
    function registrableLabel(labels) {
      const parts = Array.isArray(labels) ? labels.filter(Boolean) : [];
      if (!parts.length) return '';
      const second = parts.length >= 2 ? parts[parts.length - 2] : '';
      if (parts.length >= 3 && ['co', 'com', 'net', 'org', 'gov', 'edu'].indexOf(second) >= 0) {
        return parts[parts.length - 3];
      }
      return second || parts[0];
    }

    /** 站点 id：取最能区分站点的域名标签（chat.deepseek.com → deepseek，gemini.google.com → gemini）；生成即固定。 */
    function slugSiteId(host, taken) {
      const labels = String(host || '').toLowerCase().split('.').filter(Boolean);
      const generic = ['www', 'm', 'chat', 'app', 'web'];
      let base = '';
      if (labels.length >= 3 && generic.indexOf(labels[0]) < 0) base = labels[0];
      if (!base) base = registrableLabel(labels);
      base = String(base || 'site').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '') || 'site';
      const used = Array.isArray(taken) ? taken : [];
      let id = base;
      let suffix = 2;
      while (used.indexOf(id) >= 0) {
        id = base + '-' + suffix;
        suffix += 1;
      }
      return id;
    }

    /** 站点地址：只收 https；允许省略协议（自动补 https://）；去 query/hash 与尾斜杠。 */
    function normalizeSiteUrl(input) {
      const text = typeof input === 'string' ? input.trim() : '';
      if (!text) return { ok: false, url: '', host: '', reason: 'invalidUrl' };
      let parsed = null;
      try {
        parsed = new URL(text);
      } catch (error) {
        try {
          parsed = new URL('https://' + text);
        } catch (nested) {
          return { ok: false, url: '', host: '', reason: 'invalidUrl' };
        }
      }
      if (!parsed || parsed.protocol !== 'https:') return { ok: false, url: '', host: '', reason: 'invalidUrl' };
      if (parsed.hostname.indexOf('.') < 0) return { ok: false, url: '', host: '', reason: 'invalidUrl' };
      if (parsed.username || parsed.password) return { ok: false, url: '', host: '', reason: 'invalidUrl' };
      const host = parsed.hostname.toLowerCase();
      const origin = 'https://' + parsed.host.toLowerCase();
      const pathname = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '';
      return { ok: true, url: origin + pathname, host, reason: null };
    }

    /** 站点名：1–16 字，与其它站（含内置站）重名拒绝；selfId 用于改名时排除自己。 */
    function validateSiteName(name, table, selfId) {
      const text = typeof name === 'string' ? name.trim() : '';
      if (text.length < 1 || text.length > SITE_NAME_MAX) return { ok: false, reason: 'invalidName' };
      const sites = table && Array.isArray(table.sites) ? table.sites : [];
      const lower = text.toLowerCase();
      const duplicate = sites.some((site) => site && site.id !== selfId
        && String(site.name || '').trim().toLowerCase() === lower);
      return duplicate ? { ok: false, reason: 'dupName' } : { ok: true, reason: null };
    }

    function sameIcon(left, right) {
      return JSON.stringify(normalizeIcon(left)) === JSON.stringify(normalizeIcon(right));
    }

    /**
     * v1 → v2 迁移（纯函数）：补齐字段、复原内置站、按数组下标重排 order、丢掉无效条目。
     * 返回 `{table, migrated, dropped}`；`migrated` 为真表示调用方需要写回。
     */
    function migrateSites(raw) {
      let parsed = raw;
      if (typeof raw === 'string') {
        try {
          parsed = JSON.parse(raw);
        } catch (error) {
          parsed = null;
        }
      }
      const fallback = { table: { version: SITE_TABLE_VERSION, sites: [builtinSite()] }, migrated: true, dropped: 0 };
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sites)) return fallback;

      let changed = parsed.version !== SITE_TABLE_VERSION;
      let dropped = 0;
      const sites = [];
      const usedIds = [];
      for (const entry of parsed.sites) {
        if (!entry || typeof entry !== 'object') {
          dropped += 1;
          continue;
        }
        const rawId = typeof entry.id === 'string' ? entry.id.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-') : '';
        const urlInfo = normalizeSiteUrl(entry.url);
        if (!rawId || usedIds.indexOf(rawId) >= 0 || !urlInfo.ok) {
          dropped += 1;
          continue;
        }
        usedIds.push(rawId);
        const builtin = rawId === SITE_ID;
        const name = builtin
          ? 'DeepSeek'
          : (typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim().slice(0, SITE_NAME_MAX) : rawId);
        const url = builtin ? SITE_URL : urlInfo.url;
        const enabled = entry.enabled !== false;
        const icon = normalizeIcon(entry.icon);
        const order = sites.length;
        if (entry.builtin !== builtin || entry.name !== name || entry.url !== url
          || entry.enabled !== enabled || entry.order !== order || !sameIcon(entry.icon, icon)) {
          changed = true;
        }
        sites.push({ id: rawId, name, url, order, enabled, builtin, icon });
      }
      if (!sites.some((site) => site.id === SITE_ID)) {
        sites.unshift(builtinSite());
        sites.forEach((site, index) => { site.order = index; });
        changed = true;
      }
      return { table: { version: SITE_TABLE_VERSION, sites }, migrated: changed || dropped > 0, dropped };
    }

    function normalizeSiteTable(table) {
      return migrateSites(table).table;
    }

    /** 读站点表：v1 表在首次读取时就地迁移并写回。 */
    function readSites() {
      let raw = null;
      try {
        raw = localStorage.getItem(SITES_KEY);
      } catch (error) {
        raw = null;
      }
      const result = migrateSites(raw);
      if (result.migrated) writeSites(result.table);
      return result.table;
    }

    function writeSites(table) {
      try {
        localStorage.setItem(SITES_KEY, JSON.stringify(normalizeSiteTable(table)));
        return true;
      } catch (error) {
        log('warn', '[aiwa] sites table write failed', error && error.message);
        return false;
      }
    }

    /** 增站：校验 → 生成稳定 id → 追加到末尾（默认启用）。 */
    function addSite(table, input) {
      const base = normalizeSiteTable(table);
      if (base.sites.length >= SITES_LIMIT) return { ok: false, reason: 'limit', table: base };
      const urlInfo = normalizeSiteUrl(input && input.url);
      if (!urlInfo.ok) return { ok: false, reason: 'invalidUrl', table: base };
      const duplicateUrl = base.sites.some((site) => normalizeSiteUrl(site.url).url === urlInfo.url);
      if (duplicateUrl) return { ok: false, reason: 'dupUrl', table: base };
      const nameCheck = validateSiteName(input && input.name, base, null);
      if (!nameCheck.ok) return { ok: false, reason: nameCheck.reason, table: base };
      const site = {
        id: slugSiteId(urlInfo.host, base.sites.map((entry) => entry.id)),
        name: String(input.name).trim(),
        url: urlInfo.url,
        order: base.sites.length,
        enabled: true,
        builtin: false,
        icon: normalizeIcon(input && input.icon),
      };
      return { ok: true, reason: null, site, table: { version: SITE_TABLE_VERSION, sites: base.sites.concat([site]) } };
    }

    /** 改站：内置站忽略 name/url；改地址时由调用方清该站快照（snapshotCleared）。 */
    function updateSite(table, id, patch) {
      const base = normalizeSiteTable(table);
      const index = base.sites.findIndex((site) => site.id === id);
      if (index < 0) return { ok: false, reason: 'missing', table: base, snapshotCleared: false };
      const current = base.sites[index];
      const next = Object.assign({}, current);
      let snapshotCleared = false;
      if (!current.builtin) {
        if (patch && patch.url !== undefined) {
          const urlInfo = normalizeSiteUrl(patch.url);
          if (!urlInfo.ok) return { ok: false, reason: 'invalidUrl', table: base, snapshotCleared: false };
          const duplicateUrl = base.sites.some((site) => site.id !== id && normalizeSiteUrl(site.url).url === urlInfo.url);
          if (duplicateUrl) return { ok: false, reason: 'dupUrl', table: base, snapshotCleared: false };
          if (urlInfo.url !== normalizeSiteUrl(current.url).url) {
            next.url = urlInfo.url;
            snapshotCleared = true;
          }
        }
        if (patch && patch.name !== undefined) {
          const nameCheck = validateSiteName(patch.name, base, id);
          if (!nameCheck.ok) return { ok: false, reason: nameCheck.reason, table: base, snapshotCleared: false };
          next.name = String(patch.name).trim();
        }
      }
      if (patch && patch.icon !== undefined) next.icon = normalizeIcon(patch.icon);
      if (patch && patch.enabled !== undefined) next.enabled = patch.enabled !== false;
      if (patch && typeof patch.order === 'number' && !Number.isNaN(patch.order)) next.order = patch.order;
      const sites = base.sites.slice();
      sites[index] = next;
      const ordered = sites.slice().sort((left, right) => left.order - right.order);
      return {
        ok: true,
        reason: null,
        site: next,
        snapshotCleared,
        table: { version: SITE_TABLE_VERSION, sites: ordered },
      };
    }

    /** 删站：内置站拒绝；剩下的站按新下标重排 order。 */
    function removeSite(table, id) {
      const base = normalizeSiteTable(table);
      const target = base.sites.find((site) => site.id === id);
      if (!target) return { ok: false, reason: 'missing', table: base };
      if (target.builtin) return { ok: false, reason: 'builtin', table: base };
      const sites = base.sites
        .filter((site) => site.id !== id)
        .map((site, index) => Object.assign({}, site, { order: index }));
      return { ok: true, reason: null, site: target, table: { version: SITE_TABLE_VERSION, sites } };
    }

    /** 排序：delta<0 上移、>0 下移；到端返回 edge 且表不变。 */
    function moveSite(table, id, delta) {
      const base = normalizeSiteTable(table);
      const index = base.sites.findIndex((site) => site.id === id);
      if (index < 0) return { ok: false, reason: 'missing', table: base };
      const target = index + (delta < 0 ? -1 : 1);
      if (target < 0 || target >= base.sites.length) return { ok: true, reason: 'edge', table: base };
      const sites = base.sites.slice();
      const moved = sites.splice(index, 1)[0];
      sites.splice(target, 0, moved);
      return {
        ok: true,
        reason: null,
        table: {
          version: SITE_TABLE_VERSION,
          sites: sites.map((site, position) => Object.assign({}, site, { order: position })),
        },
      };
    }

    /** 左栏注册的唯一输入：启用的站点，按 order 升序。 */
    function sitesForSidebar(table) {
      return normalizeSiteTable(table)
        .sites.filter((site) => site.enabled !== false)
        .slice()
        .sort((left, right) => left.order - right.order);
    }

    // ── 页面保活策略 ─────────────────────────────────────────────────
    // 默认全部保活；设置项可取 all / 4 / 2 / 1；内存 ≤4GB 的机器默认降为 2。
    const KEEPALIVE_KEY = 'dsh-ai-webapps.keepalive.v1';

    /** 保活设置的归一值：'' 表示没设过（走机器内存默认），其余为 all / 4 / 2 / 1。 */
    function normalizeKeepAliveSetting(value) {
      const text = String(value === null || value === undefined ? '' : value).trim().toLowerCase();
      if (text === 'all' || text === '0') return 'all';
      if (text === '1' || text === '2' || text === '4') return text;
      return '';
    }

    /** 读取显式保活设置（没设过返回 ''）；设置页下拉框据此回显。 */
    function readKeepAliveSetting() {
      try {
        return normalizeKeepAliveSetting(localStorage.getItem(KEEPALIVE_KEY));
      } catch (error) {
        return '';
      }
    }

    /** 写入保活设置：'' 清除（回到默认），非法值不落库。 */
    function writeKeepAliveSetting(value) {
      const normalized = normalizeKeepAliveSetting(value);
      if (value !== '' && value !== null && value !== undefined && !normalized) return false;
      try {
        if (!normalized) localStorage.removeItem(KEEPALIVE_KEY);
        else localStorage.setItem(KEEPALIVE_KEY, normalized);
        return true;
      } catch (error) {
        log('warn', '[aiwa] keep-alive setting write failed', error && error.message);
        return false;
      }
    }

    /** 返回保活上限；0 表示不限制。 */
    function readKeepAliveLimit() {
      const stored = readKeepAliveSetting();
      if (stored === 'all') return 0;
      if (stored === '1' || stored === '2' || stored === '4') return Number(stored);
      let memory = 0;
      try {
        memory = Number(globalThis.navigator && globalThis.navigator.deviceMemory) || 0;
      } catch (error) {
        memory = 0;
      }
      return memory > 0 && memory <= 4 ? 2 : 0;
    }

    /**
     * 按最近激活顺序（旧→新）决定要释放哪些非当前会话；activeId 永不被释放。
     * limit 为 0/缺省表示不限制，返回空数组。
     */
    function decideEvictions(order, activeId, limit) {
      if (!limit || limit <= 0) return [];
      const list = Array.isArray(order) ? order : [];
      const keep = new Set(list.slice(-limit));
      return list.filter((id) => id !== activeId && !keep.has(id));
    }

    /** 回填校验判定：有 token 且不在登录路径才算恢复成功。 */
    function probeVerdict(probe) {
      return probe && probe.token && !probe.login ? 'valid' : 'stale';
    }

    /**
     * 快照里是否本来就有 token 键（按站点 hints 判定）。
     * 匹配口径与 guest 探针一致（键名小写后包含 hint 子串），否则同一份快照
     * 会出现「探针说有 token、这里说没有」的不一致。
     * 自定义站的快照可能只是"宽松采集"（localStorage 非空但无 token），
     * 这种快照回填后不应因为"没有 token"被判失效，否则每次打开都误报登录失效。
     */
    function snapshotHasTokenKey(snapshot, hints) {
      if (!snapshot || typeof snapshot !== 'object') return false;
      const resolved = resolveHints(hints);
      const stored = snapshot.localStorage && typeof snapshot.localStorage === 'object'
        ? snapshot.localStorage : {};
      const keys = Object.keys(stored).filter((key) => String(stored[key] || '').length > 0)
        .map((key) => String(key).toLowerCase());
      return resolved.tokenKeys.some((token) => {
        const needle = String(token).toLowerCase();
        return keys.some((key) => key.indexOf(needle) >= 0);
      });
    }

    /** 有 token 却仍在登录路径：站点可能还在跳转，给一次复核机会。 */
    function needsProbeRetry(probe) {
      return !!(probe && probe.token && probe.login);
    }

    /** 崩溃后是否重建：不可见/已释放时跳过，超过上限则停手。 */
    function decideCrashRestart({ disposed, active, suspended, crashes, max }) {
      if (disposed || !active || suspended) return 'skip';
      return crashes > max ? 'stop' : 'restart';
    }

    /** maybeStart 的门（M1 修复的 `crashed` 放行与重建上限都在这里）。 */
    function shouldStart({ disposed, starting, webview, phase, active, suspended, hasRect, bridgeReady, crashes, max }) {
      if (disposed || starting || webview) return 'skip';
      if (phase !== 'idle' && phase !== 'crashed') return 'skip';
      if (!active || suspended || !hasRect) return 'skip';
      if (!bridgeReady) return 'unavailable';
      if (phase === 'crashed' && crashes > max) return 'stop';
      return 'start';
    }

    /** 复制诊断信息：只含状态、键数与已脱敏日志，不含任何凭据值。 */
    function buildDiagnosticReport(diag, entries) {
      const lines = ['[aiwa] diagnostics'];
      if (diag && diag.activeSite) {
        lines.push('active=' + diag.activeSite + ' loaded=' + String(diag.loaded || 0)
          + ' bridge=' + diag.bridge);
      }
      lines.push('phase=' + diag.phase + ' lease=' + (diag.lease || '-') + ' host=' + (diag.host || '-')
        + ' crashes=' + String(diag.crashes) + ' backfill=' + diag.backfill + ' bridge=' + diag.bridge);
      lines.push('snapshot=' + (diag.hasSnapshot ? (diag.stale ? 'stale' : 'valid') : 'none')
        + ' keys=' + String(diag.keys) + ' savedAt='
        + (diag.savedAt ? new Date(diag.savedAt).toISOString() : '-'));
      if (Array.isArray(diag.sites)) {
        for (const item of diag.sites) {
          lines.push('site=' + item.site + ' phase=' + item.phase + ' backfill=' + item.backfill
            + ' crashes=' + String(item.crashes)
            + ' snapshot=' + (item.hasSnapshot ? (item.stale ? 'stale' : 'valid') : 'none')
            + ' keys=' + String(item.keys));
        }
      }
      lines.push('--- logs (last ' + String(entries.length) + ') ---');
      for (const entry of entries) lines.push(formatClock(entry.ts) + ' [' + entry.level + '] ' + entry.text);
      return lines.join('\n');
    }

    const zh = {
      panel: 'DeepSeek',
      title: 'DeepSeek 网页',
      refresh: '刷新',
      openExternal: '在系统浏览器打开',
      copyLink: '复制链接',
      clearLogin: '清除登录',
      copied: '链接已复制',
      copiedFailed: '复制失败，请手动复制地址',
      cleared: '已清除本机保存的登录',
      placeholderTitle: 'DeepSeek 网页面板',
      placeholderHint: '内容区由常驻宿主承载；切换面板不会重载。',
      starting: '正在准备网页容器…',
      loading: '正在加载 DeepSeek…',
      restoring: '正在恢复登录…',
      stepConnect: '连接网页容器',
      stepRestore: '恢复登录',
      stepLoad: '加载页面',
      failed: '页面加载失败',
      crashed: '页面已崩溃，正在重建…',
      crashedStopped: '自动重建已停止，请手动刷新',
      retry: '刷新重试',
      loginStale: '登录已失效，请重新登录',
      bridgeMissing: '桌面桥：不可用（需要 DSH 桌面端）',
      bridgeMismatch: '桌面桥：协议版本不符',
      protocol: '协议',
      settingsNav: 'DeepSeek 网页',
      settingsTitle: 'DeepSeek 网页面板',
      settingsDesc: '把 DeepSeek 网页版放进主面板：切面板不重载，登录一次后本机重启保持登录。',
      settingsOpen: '打开面板',
      settingsTarget: '面板位置',
      settingsTargetValue: '左栏站点行 → 主面板（每站一个）',
      settingsSite: '站点',
      settingsUrl: '地址',
      settingsCopy: '复制地址',
      settingsSnapshot: '登录快照',
      settingsLoginPersist: '免登录',
      settingsStatusSaved: '已保存',
      settingsStatusMissing: '未保存',
      settingsStatusStale: '已失效',
      settingsSavedAt: '保存时间',
      settingsKeys: 'localStorage 键',
      settingsCookie: 'cookie 条数',
      settingsSize: '快照大小',
      settingsSkipped: '跳过的大值',
      settingsTruncated: '总量截断',
      settingsSaveNow: '立即保存',
      settingsClear: '清除已保存登录',
      settingsSavedOk: '已保存新的登录快照',
      settingsNeedSignin: '未能保存：先在面板里完成登录',
      settingsPanelClosed: '未能保存：先打开 DeepSeek 面板加载一次',
      settingsPanelHint: '打开 DeepSeek 面板加载一次后即可立即保存。',
      settingsCleared: '已清除本机保存的登录',
      settingsBridge: '桌面桥',
      settingsBridgeOk: '可用',
      settingsBridgeDown: '不可用',
      settingsLimits: '已知限制',
      settingsLimit1: '仅 DSH 桌面端可用；每台机器各自登录一次。',
      settingsLimit2: '下载、麦克风/摄像头、通知、剪贴板读取不可用；站点弹窗改在系统浏览器打开。',
      settingsLimit3: '快照以明文存于本机页面存储（等同浏览器 Cookie 文件），可在此清除。',
      settingsLimit4: '内嵌页面的开发者工具在打包版关闭；「诊断」卡可看最近日志与状态。',
      settingsDiagnostics: '诊断',
      diagLease: '容器 lease',
      diagHost: '站点主机',
      diagBackfill: '登录回填',
      diagCrashes: '崩溃次数',
      diagSnapshotState: '快照状态',
      diagCopy: '复制诊断信息',
      diagCopied: '诊断信息已复制',
      diagClear: '清空日志',
      diagCleared: '日志已清空',
      diagEmpty: '还没有日志；打开 DeepSeek 面板后会记录加载、回填与崩溃事件。',
      emptyTitle: '站点未配置',
      emptyHint: '还没有启用任何站点。到 设置 → AI Site Router → 站点 打开一个。',
      manageTitle: '站点管理',
      menuManage: 'AI Site Router · 站点管理…',
      siteOn: '已启用',
      siteOff: '已停用',
      close: '完成',
      yes: '是',
      no: '否',
      // ── V2 多站文案（P4，对应设计 §12）────────────────────────────
      appName: 'AI Site Router',
      appDesc: '把多个 AI 网页放进主面板：左栏一站一行，切换不重载，登录一次后本机重启保持登录。',
      panelTitle: '%s 网页',
      panelClose: '关闭页面',
      panelCloseHint: '关闭页面（登录保留）',
      panelCloseDisabled: '没有已打开的页面',
      panelClosed: '已关闭 %s 页面，登录已保留',
      siteLoading: '正在加载 %s…',
      sites: '站点',
      sitesAdd: '添加站点',
      sitesManage: '站点管理',
      sitesOpenManager: '打开站点管理',
      sitesDone: '完成',
      sitesBuiltin: '内置',
      sitesEnabled: '已启用',
      sitesDisabled: '已停用',
      sitesMoveUp: '上移',
      sitesMoveDown: '下移',
      sitesEdit: '编辑',
      sitesDelete: '删除',
      sitesDeleteConfirm: '确认删除（含登录）',
      sitesName: '名称',
      sitesUrl: '网址',
      sitesIcon: '图标',
      sitesIconDefault: '官方图标',
      sitesIconReset: '恢复默认',
      sitesIconPreset: '简笔图标',
      sitesIconText: '文字图标',
      sitesIconTextHint: '1–2 个字',
      sitesIconColor: '颜色',
      sitesCancel: '取消',
      sitesSave: '保存',
      sitesDetails: '详情',
      sitesHint: '登录识别',
      sitesSnapshotMeta: '%d 键 · %d cookie',
      sitesRelease: '释放页面',
      sitesReleaseAll: '释放全部页面',
      sitesLoaded: '已加载 %d 个站点',
      sitesLoadedHint: '已加载 %d 个站点，内存占用可能偏高',
      sitesKeepAlive: '页面保活',
      sitesKeepAliveAll: '全部（默认）',
      sitesKeepAliveTwo: '最近 2 个',
      sitesKeepAliveOne: '仅当前',
      sitesKeepAliveAllNow: '当前：全部保活',
      sitesKeepAliveLimited: '当前实际保留最近 %d 个',
      sitesKeepAliveNote: '保活只影响本次运行；重启后页面重新加载，登录态靠快照恢复。',
      sitesNameInvalid: '名称需 1–16 个字',
      sitesNameDup: '已有同名站点',
      sitesUrlInvalid: '需要 https 开头的网址',
      sitesUrlDup: '这个网址已经添加过',
      sitesLimit: '最多 12 个站点',
      sitesUrlChange: '修改网址会清除本站已保存的登录',
      sitesDeleted: '已删除 %s',
      sitesAdded: '已添加 %s',
      sitesSaved: '已保存站点修改',
      sitesEmpty: '还没有站点。添加一个即可开始。',
      sitesHintPreset: '预设',
      sitesHintGeneric: '通用',
      sitesSnapshotEmpty: '本站还没有保存的登录。',
      sitesHintNeedsPanel: '打开一次该站面板后才可立即保存。',
      snapNeedsSignin: '在面板里登录一次后即可保存',
      loginPersistOk: '免登录：可用',
      loginPersistUnknown: '免登录：未知',
      loginPersistNo: '免登录：不可用',
      diagSite: '当前站点',
      diagLoaded: '已加载站点',
      settingsLimitMulti1: '同时使用多个站点时，较早使用的站点可能在切回时重新加载（登录态保留）。',
      settingsLimitMulti2: '部分站点（如 Gemini）的登录态主要存在 HttpOnly cookie 与 IndexedDB 中，重启后免登录可能不成立。',
    };

    const en = {
      panel: 'DeepSeek',
      title: 'DeepSeek web',
      refresh: 'Refresh',
      openExternal: 'Open in system browser',
      copyLink: 'Copy link',
      clearLogin: 'Clear sign-in',
      copied: 'Link copied',
      copiedFailed: 'Copy failed; copy the address manually',
      cleared: 'Saved sign-in cleared',
      placeholderTitle: 'DeepSeek web panel',
      placeholderHint: 'The live page is hosted outside the panel, so switching panels never reloads it.',
      starting: 'Preparing the web container…',
      loading: 'Loading DeepSeek…',
      restoring: 'Restoring sign-in…',
      stepConnect: 'Connecting',
      stepRestore: 'Restore sign-in',
      stepLoad: 'Load page',
      failed: 'The page failed to load',
      crashed: 'The page crashed; rebuilding…',
      crashedStopped: 'Automatic rebuild stopped; reload manually',
      retry: 'Reload',
      loginStale: 'Saved sign-in expired; sign in again',
      bridgeMissing: 'Desktop bridge: unavailable (DSH Desktop required)',
      bridgeMismatch: 'Desktop bridge: protocol mismatch',
      protocol: 'protocol',
      settingsNav: 'DeepSeek web',
      settingsTitle: 'DeepSeek web panel',
      settingsDesc: 'Embeds the DeepSeek web app in the main panel: switching panels never reloads it, and one sign-in survives restarts on this machine.',
      settingsOpen: 'Open panel',
      settingsTarget: 'Panel location',
      settingsTargetValue: 'Sidebar site row → main panel (one per site)',
      settingsSite: 'Site',
      settingsUrl: 'URL',
      settingsCopy: 'Copy address',
      settingsSnapshot: 'Saved sign-in',
      settingsLoginPersist: 'Sign-in persistence',
      settingsStatusSaved: 'Saved',
      settingsStatusMissing: 'Not saved',
      settingsStatusStale: 'Expired',
      settingsSavedAt: 'Saved at',
      settingsKeys: 'localStorage keys',
      settingsCookie: 'Cookie count',
      settingsSize: 'Snapshot size',
      settingsSkipped: 'Skipped large values',
      settingsTruncated: 'Truncated',
      settingsSaveNow: 'Save now',
      settingsClear: 'Clear saved sign-in',
      settingsSavedOk: 'Saved a fresh sign-in snapshot',
      settingsNeedSignin: 'Not saved: sign in inside the panel first',
      settingsPanelClosed: 'Not saved: open the DeepSeek panel once to load it',
      settingsPanelHint: 'Open the DeepSeek panel once; Save now becomes available after it loads.',
      settingsCleared: 'Saved sign-in cleared on this machine',
      settingsBridge: 'Desktop bridge',
      settingsBridgeOk: 'available',
      settingsBridgeDown: 'unavailable',
      settingsLimits: 'Known limits',
      settingsLimit1: 'Desktop only; sign in once per machine.',
      settingsLimit2: 'Downloads, mic/camera, notifications and clipboard reads are unavailable; site popups open in the system browser.',
      settingsLimit3: 'The snapshot is plain text in this machine\'s page storage (like a browser cookie file); clear it here.',
      settingsLimit4: 'The embedded page has no devTools in packaged builds; the Diagnostics card shows recent logs and state.',
      settingsDiagnostics: 'Diagnostics',
      diagLease: 'Lease',
      diagHost: 'Site host',
      diagBackfill: 'Backfill',
      diagCrashes: 'Crashes',
      diagSnapshotState: 'Snapshot',
      diagCopy: 'Copy diagnostics',
      diagCopied: 'Diagnostics copied',
      diagClear: 'Clear logs',
      diagCleared: 'Logs cleared',
      diagEmpty: 'No logs yet. Opening the DeepSeek panel records load, backfill, and crash events.',
      emptyTitle: 'No sites configured',
      emptyHint: 'No site is enabled. Open one in Settings → AI Site Router → Sites.',
      manageTitle: 'Site manager',
      menuManage: 'AI Site Router · Site manager…',
      siteOn: 'Enabled',
      siteOff: 'Disabled',
      close: 'Done',
      yes: 'yes',
      no: 'no',
      // ── V2 multi-site copy (P4, design §12)─────────────────────────
      appName: 'AI Site Router',
      appDesc: 'Puts several AI web apps in the main panel: one sidebar row per site, switching never reloads, and one sign-in survives restarts on this machine.',
      panelTitle: '%s web',
      panelClose: 'Close page',
      panelCloseHint: 'Close page (sign-in kept)',
      panelCloseDisabled: 'No open page',
      panelClosed: 'Closed the %s page; sign-in kept',
      siteLoading: 'Loading %s…',
      sites: 'Sites',
      sitesAdd: 'Add site',
      sitesManage: 'Site manager',
      sitesOpenManager: 'Open site manager',
      sitesDone: 'Done',
      sitesBuiltin: 'Built-in',
      sitesEnabled: 'Enabled',
      sitesDisabled: 'Disabled',
      sitesMoveUp: 'Move up',
      sitesMoveDown: 'Move down',
      sitesEdit: 'Edit',
      sitesDelete: 'Delete',
      sitesDeleteConfirm: 'Confirm delete (with sign-in)',
      sitesName: 'Name',
      sitesUrl: 'URL',
      sitesIcon: 'Icon',
      sitesIconDefault: 'Official icon',
      sitesIconReset: 'Use official icon',
      sitesIconPreset: 'Simple icon',
      sitesIconText: 'Letter icon',
      sitesIconTextHint: '1–2 characters',
      sitesIconColor: 'Color',
      sitesCancel: 'Cancel',
      sitesSave: 'Save',
      sitesDetails: 'Details',
      sitesHint: 'Sign-in detection',
      sitesSnapshotMeta: '%d keys · %d cookies',
      sitesRelease: 'Release page',
      sitesReleaseAll: 'Release all pages',
      sitesLoaded: 'Loaded %d sites',
      sitesLoadedHint: '%d sites loaded; memory use may be high',
      sitesKeepAlive: 'Page keep-alive',
      sitesKeepAliveAll: 'All (default)',
      sitesKeepAliveTwo: 'Most recent 2',
      sitesKeepAliveOne: 'Current only',
      sitesKeepAliveAllNow: 'Now: all kept alive',
      sitesKeepAliveLimited: 'Now keeping the most recent %d',
      sitesKeepAliveNote: 'Keep-alive only lasts this run; pages reload after a restart and sign-in is restored from the snapshot.',
      sitesNameInvalid: 'Name must be 1–16 characters',
      sitesNameDup: 'A site with this name already exists',
      sitesUrlInvalid: 'An https URL is required',
      sitesUrlDup: 'This URL is already added',
      sitesLimit: 'Up to 12 sites',
      sitesUrlChange: 'Changing the URL clears this site saved sign-in',
      sitesDeleted: 'Deleted %s',
      sitesAdded: 'Added %s',
      sitesSaved: 'Site changes saved',
      sitesEmpty: 'No sites yet. Add one to get started.',
      sitesHintPreset: 'Preset',
      sitesHintGeneric: 'Generic',
      sitesSnapshotEmpty: 'No saved sign-in for this site yet.',
      sitesHintNeedsPanel: 'Open its panel once before saving now.',
      snapNeedsSignin: 'Sign in inside its panel once to save it',
      loginPersistOk: 'Sign-in persistence: available',
      loginPersistUnknown: 'Sign-in persistence: unknown',
      loginPersistNo: 'Sign-in persistence: unavailable',
      diagSite: 'Active site',
      diagLoaded: 'Loaded sites',
      settingsLimitMulti1: 'When several sites are in use, an earlier one may reload when you switch back (its sign-in is kept).',
      settingsLimitMulti2: 'Some sites (like Gemini) keep sign-in in HttpOnly cookies and IndexedDB, so staying signed in after a restart may not work.',
    };

    const CSS = [
      '.aiwa-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}',
      '.aiwa-toolbar{display:flex;align-items:center;gap:8px;flex:none;height:44px;padding:0 12px;box-sizing:border-box;border-bottom:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base)}',
      '.aiwa-brand{display:flex;align-items:center;gap:8px;min-width:0}',
      '.aiwa-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--dsw-alias-state-warn-primary)}',
      '.aiwa-dot[data-state="ok"]{background:var(--dsw-alias-state-success-primary)}',
      '.aiwa-title{font-size:13px;font-weight:500;color:var(--dsw-alias-label-primary);white-space:nowrap}',
      '.aiwa-spacer{flex:1}',
      '.aiwa-toast{font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
      '.aiwa-toast[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}',
      '.aiwa-notice{font-size:12px;line-height:20px;color:var(--dsw-alias-state-warn-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:360px}',
      '.aiwa-btn{font:inherit;font-size:12px;line-height:20px;padding:3px 10px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap}',
      '.aiwa-btn:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);color:var(--dsw-alias-label-primary)}',
      '.aiwa-btn:active{background:color-mix(in srgb,var(--dsw-alias-label-primary) 10%,transparent)}',
      '.aiwa-btn-danger:hover{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,var(--dsw-alias-border-l2))}',
      '.aiwa-btn-primary{background:var(--dsw-alias-brand-primary);border-color:transparent;color:#fff}',
      '.aiwa-btn-primary:hover{background:var(--dsw-alias-brand-primary);border-color:transparent;color:#fff;filter:brightness(1.06)}',
      '.aiwa-viewport{position:relative;flex:1;min-height:0;overflow:hidden}',
      '.aiwa-stage{position:absolute;inset:0}',
      '.aiwa-card{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;pointer-events:none}',
      '.aiwa-card::before{content:"";position:absolute;left:50%;top:50%;width:520px;height:520px;transform:translate(-50%,-52%);border-radius:50%;background:radial-gradient(circle,color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent),transparent 62%);filter:blur(6px);pointer-events:none;z-index:0;animation:aiwa-ambient 9s ease-in-out infinite alternate}',
      '.aiwa-card::after{content:"";position:absolute;left:50%;top:50%;width:560px;height:420px;transform:translate(-50%,-52%);pointer-events:none;z-index:0;opacity:.5;background-image:radial-gradient(color-mix(in srgb,var(--dsw-alias-label-primary) 9%,transparent) 1px,transparent 1px);background-size:18px 18px;mask-image:radial-gradient(closest-side,#000,transparent);-webkit-mask-image:radial-gradient(closest-side,#000,transparent)}',
      '@keyframes aiwa-ambient{0%{transform:translate(-50%,-52%) scale(.96);opacity:.7}100%{transform:translate(-50%,-50%) scale(1.04);opacity:1}}',
      '@keyframes aiwa-card-in{0%{opacity:0;transform:translateY(6px) scale(.97)}100%{opacity:1;transform:none}}',
      '.aiwa-placeholder{position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;gap:10px;width:min(420px,100%);padding:34px 32px 28px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);border-radius:18px;text-align:center;pointer-events:auto;overflow:hidden;background:linear-gradient(180deg,var(--dsw-alias-bg-layer-1),var(--dsw-alias-bg-base));box-shadow:0 28px 60px -34px rgba(0,0,0,.5);animation:aiwa-card-in .3s cubic-bezier(.2,.8,.2,1) both}',
      '.aiwa-placeholder[data-state="failed"]{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,var(--dsw-alias-border-l1))}',
      '.aiwa-mark{position:relative;display:flex;align-items:center;justify-content:center;width:64px;height:64px;margin-bottom:2px;border-radius:18px;background:linear-gradient(155deg,rgba(77,107,254,.18),rgba(77,107,254,.03));box-shadow:inset 0 0 0 1px rgba(77,107,254,.18)}',
      '.aiwa-mark::after{content:"";position:absolute;inset:-9px;border:1px solid rgba(77,107,254,.35);border-radius:24px;opacity:.2;animation:aiwa-halo 2.6s ease-in-out infinite}',
      '@keyframes aiwa-halo{0%,100%{transform:scale(.94);opacity:.12}50%{transform:scale(1.05);opacity:.4}}',
      '.aiwa-placeholder-title{font-size:15px;font-weight:600;letter-spacing:.01em}',
      '.aiwa-phase{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.aiwa-phase::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,transparent);animation:aiwa-pulse 1.5s ease-in-out infinite}',
      '.aiwa-phase[data-tone="error"]::before{background:var(--dsw-alias-state-error-primary);box-shadow:none;animation:none}',
      '@keyframes aiwa-pulse{0%,100%{transform:scale(.9);opacity:.5}50%{transform:scale(1.08);opacity:1}}',
      '.aiwa-hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.aiwa-hint-dim{color:var(--dsw-alias-label-tertiary)}',
      '.aiwa-error{color:var(--dsw-alias-state-error-primary)}',
      '.aiwa-steps{list-style:none;margin:8px 0 2px;padding:0;width:100%;display:flex;flex-direction:column;gap:8px;text-align:left}',
      '.aiwa-step{display:flex;align-items:center;gap:9px;font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary);transition:color .2s ease}',
      '.aiwa-step-dot{position:relative;flex:none;width:12px;height:12px;border-radius:50%;border:1px solid var(--dsw-alias-border-l2);box-sizing:border-box;transition:background .2s ease,border-color .2s ease}',
      '.aiwa-step[data-state="current"]{color:var(--dsw-alias-label-secondary)}',
      '.aiwa-step[data-state="current"] .aiwa-step-dot{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 20%,transparent);animation:aiwa-step-pulse 1.5s ease-in-out infinite}',
      '.aiwa-step[data-state="done"]{color:var(--dsw-alias-label-secondary)}',
      '.aiwa-step[data-state="done"] .aiwa-step-dot{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary)}',
      '.aiwa-step[data-state="done"] .aiwa-step-dot::after{content:"";position:absolute;left:3.5px;top:1.5px;width:3px;height:6px;border:solid #fff;border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}',
      '@keyframes aiwa-step-pulse{0%,100%{box-shadow:0 0 0 0 rgba(77,107,254,.28)}50%{box-shadow:0 0 0 4px rgba(77,107,254,0)}}',
      '.aiwa-progress{position:absolute;left:0;right:0;bottom:0;height:2px;overflow:hidden;background:color-mix(in srgb,var(--dsw-alias-border-l1) 70%,transparent)}',
      '.aiwa-progress::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,transparent,var(--dsw-alias-brand-primary),transparent);transform:translateX(-100%);animation:aiwa-progress 1.6s cubic-bezier(.4,0,.2,1) infinite}',
      '@keyframes aiwa-progress{0%{transform:translateX(-100%)}100%{transform:translateX(100%)}}',
      '@media (prefers-reduced-motion:reduce){.aiwa-mark::after,.aiwa-phase::before,.aiwa-progress::after,.aiwa-card::before,.aiwa-card::after,.aiwa-placeholder,.aiwa-step-dot{animation:none}.aiwa-host,.aiwa-step{transition:none}}',
      '.aiwa-host{position:fixed;left:0;top:0;width:0;height:0;z-index:1;overflow:hidden;visibility:hidden;pointer-events:none;background:var(--dsw-alias-bg-base);opacity:0;transition:opacity .2s ease}',
      '.aiwa-guest{position:absolute;inset:0;width:100%;height:100%;border:0;background:var(--dsw-alias-bg-base)}',
      // 设置页（settings.section）：自带样式，不依赖宿主 CSS Module 类名。
      '.aiwa-sec{display:flex;flex-direction:column;gap:14px;padding:2px 2px 28px;max-width:620px;box-sizing:border-box;color:var(--dsw-alias-label-primary)}',
      '.aiwa-sec-head{display:flex;flex-direction:column;gap:6px}',
      '.aiwa-sec-title{font-size:15px;font-weight:600;line-height:22px}',
      '.aiwa-sec-desc{font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-secondary)}',
      '.aiwa-sec-card{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1)}',
      '.aiwa-sec-card-head{display:flex;align-items:center;gap:8px;min-height:22px}',
      '.aiwa-sec-card-title{font-size:13px;font-weight:600}',
      '.aiwa-sec-row{display:flex;align-items:baseline;gap:10px;font-size:12.5px;line-height:19px;min-width:0}',
      '.aiwa-sec-key{flex:none;min-width:92px;color:var(--dsw-alias-label-tertiary)}',
      '.aiwa-sec-val{min-width:0;color:var(--dsw-alias-label-primary);word-break:break-all;user-select:text}',
      '.aiwa-sec-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}',
      '.aiwa-sec-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.aiwa-sec-note{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.aiwa-sec-note[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}',
      '.aiwa-pill{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;line-height:18px;padding:1px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}',
      '.aiwa-pill[data-tone="ok"]{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 40%,var(--dsw-alias-border-l2))}',
      '.aiwa-pill[data-tone="warn"]{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 40%,var(--dsw-alias-border-l2))}',
      '.aiwa-pill[data-tone="error"]{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,var(--dsw-alias-border-l2))}',
      '.aiwa-sec-list{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-secondary)}',
      '.aiwa-btn[disabled]{opacity:.5;cursor:default}',
      '.aiwa-btn[disabled]:hover{background:transparent;color:var(--dsw-alias-label-secondary)}',
      // 诊断卡（plans/03 T1）：只读日志视图。
      '.aiwa-diag-logs{margin-top:2px;max-height:220px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 70%,transparent);padding:6px 8px;display:flex;flex-direction:column;gap:2px}',
      '.aiwa-diag-line{display:flex;gap:8px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-word}',
      '.aiwa-diag-line[data-level="warn"]{color:var(--dsw-alias-state-warn-primary)}',
      '.aiwa-diag-line[data-level="error"]{color:var(--dsw-alias-state-error-primary)}',
      '.aiwa-diag-time{flex:none;color:var(--dsw-alias-label-tertiary)}',
      '.aiwa-diag-text{min-width:0}',
      // 左栏站点图标与状态点（P3）。
      '.aiwa-site-icon{position:relative;display:inline-flex;align-items:center;justify-content:center;line-height:0}',
      '.aiwa-site-dot{position:absolute;right:-2px;bottom:-2px;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary);box-shadow:0 0 0 1.5px var(--dsw-alias-bg-base)}',
      '.aiwa-site-dot[data-state="ready"]{background:var(--dsw-alias-state-success-primary)}',
      '.aiwa-site-dot[data-state="busy"]{background:var(--dsw-alias-state-warn-primary);animation:aiwa-pulse 1.5s ease-in-out infinite}',
      '.aiwa-site-dot[data-state="error"]{background:var(--dsw-alias-state-error-primary)}',
      '.aiwa-site-letter{display:inline-flex;align-items:center;justify-content:center;border-radius:5px;color:#fff;font-weight:600;line-height:1;box-sizing:border-box;overflow:hidden}',
      '.aiwa-site-img{display:block;border-radius:4px;object-fit:contain}',
      // 「更多」菜单里的入口行（P3）。
      '.aiwa-menu-row{display:flex;align-items:center;gap:8px;width:100%;padding:6px 10px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:18px;text-align:left;cursor:pointer}',
      '.aiwa-menu-row:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent)}',
      '.aiwa-menu-icon{display:inline-flex;flex:none}',
      // 站点管理面板 / 设置页共用的编辑器（P4）。
      '.aiwa-manage{flex:1;min-height:0;overflow:auto;padding:16px 20px;box-sizing:border-box}',
      '.aiwa-editor{display:flex;flex-direction:column;gap:12px;width:100%;max-width:720px;margin:0 auto;box-sizing:border-box}',
      '.aiwa-editor[data-compact="true"]{gap:8px;max-width:none}',
      '.aiwa-editor-head{display:flex;align-items:center;gap:8px;min-height:24px}',
      '.aiwa-editor-title{font-size:13px;font-weight:600}',
      '.aiwa-editor-empty{font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-secondary)}',
      '.aiwa-site-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}',
      '.aiwa-site-row{display:flex;flex-direction:column;padding:8px 10px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}',
      '.aiwa-site-row[data-enabled="false"]{opacity:.62}',
      '.aiwa-site-main{display:flex;align-items:center;gap:8px;min-width:0}',
      '.aiwa-site-order{flex:none;width:14px;font-size:11.5px;color:var(--dsw-alias-label-tertiary);text-align:right}',
      '.aiwa-site-icon-btn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:1px solid transparent;border-radius:7px;background:transparent;cursor:pointer}',
      '.aiwa-site-icon-btn:hover{border-color:var(--dsw-alias-border-l2);background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent)}',
      '.aiwa-site-id{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}',
      '.aiwa-site-name{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:500;min-width:0}',
      '.aiwa-site-name-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.aiwa-site-host{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.aiwa-mini-btn{flex:none;font:inherit;font-size:11.5px;line-height:18px;min-width:22px;padding:2px 6px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '.aiwa-mini-btn:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);color:var(--dsw-alias-label-primary)}',
      '.aiwa-mini-btn[disabled]{opacity:.4;cursor:default}',
      '.aiwa-mini-danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,var(--dsw-alias-border-l2))}',
      '.aiwa-toggle{flex:none;position:relative;width:32px;height:18px;padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:transparent;cursor:pointer;transition:background .15s ease,border-color .15s ease}',
      '.aiwa-toggle::after{content:"";position:absolute;left:2px;top:2px;width:12px;height:12px;border-radius:50%;background:var(--dsw-alias-label-tertiary);transition:transform .15s ease,background .15s ease}',
      '.aiwa-toggle[aria-checked="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,var(--dsw-alias-border-l2))}',
      '.aiwa-toggle[aria-checked="true"]::after{transform:translateX(14px);background:var(--dsw-alias-brand-primary)}',
      '.aiwa-site-detail{display:grid;grid-template-columns:auto 1fr;gap:4px 10px;margin-top:8px;padding-top:8px;border-top:1px dashed var(--dsw-alias-border-l1);font-size:12px;line-height:18px}',
      '.aiwa-site-detail-key{color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
      '.aiwa-site-detail-val{color:var(--dsw-alias-label-secondary);word-break:break-all;min-width:0;user-select:text}',
      '.aiwa-site-detail-actions{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:8px;margin-top:4px}',
      '.aiwa-site-form{display:flex;flex-direction:column;gap:8px;margin-top:8px;padding-top:8px;border-top:1px dashed var(--dsw-alias-border-l1)}',
      '.aiwa-field{display:flex;align-items:center;gap:8px;font-size:12px;line-height:18px}',
      '.aiwa-field-key{flex:none;width:44px;color:var(--dsw-alias-label-tertiary)}',
      '.aiwa-input{flex:1;min-width:0;font:inherit;font-size:12.5px;line-height:18px;padding:4px 8px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);outline:none}',
      '.aiwa-input:focus{border-color:var(--dsw-alias-brand-primary)}',
      '.aiwa-form-actions{display:flex;justify-content:flex-end;gap:8px}',
      '.aiwa-picker{margin-top:8px;padding-top:8px;border-top:1px dashed var(--dsw-alias-border-l1);display:flex;flex-direction:column;gap:8px}',
      '.aiwa-picker-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px}',
      '.aiwa-picker-key{flex:none;font-size:11.5px;color:var(--dsw-alias-label-tertiary);min-width:52px}',
      '.aiwa-swatch{flex:none;width:20px;height:20px;padding:0;border-radius:6px;border:1px solid transparent;cursor:pointer}',
      '.aiwa-swatch[aria-pressed="true"]{box-shadow:0 0 0 2px var(--dsw-alias-bg-base),0 0 0 3px var(--dsw-alias-brand-primary)}',
      '.aiwa-picker-tile{flex:none;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:7px;background:transparent;cursor:pointer}',
      '.aiwa-picker-tile[aria-pressed="true"]{border-color:var(--dsw-alias-brand-primary);box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}',
      '.aiwa-icon-preview{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;color:var(--dsw-alias-label-tertiary)}',
      '.aiwa-block{display:flex;flex-direction:column;gap:8px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}',
      '.aiwa-block-head{display:flex;align-items:center;gap:8px;min-height:22px}',
      '.aiwa-block-title{font-size:12.5px;font-weight:600}',
      '.aiwa-snap-row{display:flex;align-items:center;gap:8px;font-size:12px;line-height:18px;flex-wrap:wrap}',
      '.aiwa-snap-name{flex:none;width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary)}',
      '.aiwa-snap-meta{flex:1;min-width:120px;color:var(--dsw-alias-label-tertiary);font-size:11.5px}',
      '.aiwa-select{font:inherit;font-size:12px;line-height:20px;padding:2px 6px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}',
      '.aiwa-empty-hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      // 面板工具栏：四色状态点、分隔线与「关闭页面」（窄屏收成 ✕）。
      '.aiwa-dot[data-state="ready"]{background:var(--dsw-alias-state-success-primary)}',
      '.aiwa-dot[data-state="busy"]{background:var(--dsw-alias-state-warn-primary);animation:aiwa-pulse 1.5s ease-in-out infinite}',
      '.aiwa-dot[data-state="error"]{background:var(--dsw-alias-state-error-primary)}',
      '.aiwa-dot[data-state="idle"]{background:var(--dsw-alias-label-tertiary)}',
      '.aiwa-toolbar-div{flex:none;width:1px;height:18px;margin:0 4px;background:var(--dsw-alias-border-l2)}',
      '.aiwa-close-x{display:none}',
      '@media (max-width:720px){.aiwa-close-text{display:none}.aiwa-close-x{display:inline}.aiwa-toolbar{padding:0 8px;gap:6px}.aiwa-toolbar-div{margin:0 2px}.aiwa-notice{max-width:180px}}',
    ].join('');

    /**
     * 读取桌面桥：`protocolVersion` 在 `dshDesktop` 上，`browser` 只是它的子 API。
     * 只报告存在性与协议版本，不触碰任何凭据。
     */
    function readBridge() {
      const desktop = globalThis.dshDesktop;
      const bridge = desktop && desktop.browser ? desktop.browser : null;
      const protocol = desktop && desktop.protocolVersion !== undefined ? desktop.protocolVersion : null;
      const ready = !!bridge && protocol === 1 && typeof bridge.acquire === 'function';
      const status = ready ? 'ready' : desktop && protocol !== null && protocol !== 1 ? 'mismatch' : 'missing';
      return { desktop, bridge, protocol, ready, status };
    }

    /** ERR_ABORTED 表示旧导航被新导航取代（含站点重定向），不是加载失败。 */
    function isAbortedNavigation(error) {
      if (!error) return false;
      if (error.code === -3 || error.code === 'ERR_ABORTED') return true;
      const text = String(error.message || error);
      return text.indexOf('ERR_ABORTED') !== -1 || text.indexOf('(-3)') !== -1;
    }

    /**
     * 登录识别预设：每个站点在「登录路径」与「token 键」上的形态不同，
     * 探针与采集脚本按站点取 hints；未命中的自建站走保守的 default。
     */
    const LOGIN_HINTS = {
      deepseek: { loginPaths: ['sign_in', 'signin', 'login'], tokenKeys: ['usertoken', 'token'] },
      tongyi: { loginPaths: ['login', 'signin', 'sign_in'], tokenKeys: ['token', 'ticket'] },
      kimi: { loginPaths: ['login', 'signin', 'sign_in'], tokenKeys: ['token'] },
      gemini: { loginPaths: ['signin', 'login', 'auth'], tokenKeys: ['token'] },
      default: { loginPaths: ['sign_in', 'signin', 'login', 'auth'], tokenKeys: ['token'] },
    };

    /** 按站点选登录识别 hints：先看 id，再看域名注册段，最后走 default。 */
    function siteLoginHints(site) {
      const id = site && site.id ? String(site.id).toLowerCase() : '';
      if (id && LOGIN_HINTS[id]) return LOGIN_HINTS[id];
      const host = site && site.url ? (normalizeSiteUrl(site.url).host || '') : '';
      if (host) {
        const label = registrableLabel(host.split('.'));
        if (label && LOGIN_HINTS[label]) return LOGIN_HINTS[label];
      }
      return LOGIN_HINTS.default;
    }

    function resolveHints(hints) {
      if (hints && Array.isArray(hints.loginPaths) && Array.isArray(hints.tokenKeys)) return hints;
      return LOGIN_HINTS.default;
    }

    /**
     * guest 内探针：只返回键名、是否带 token 键、是否在登录路径。
     * 不把值写进日志；执行结果由宿主决定是否落盘。
     */
    function buildProbeScript(hints) {
      const spec = resolveHints(hints);
      return [
        '(function () {',
        '  var loginPaths = ' + JSON.stringify(spec.loginPaths) + ';',
        '  var tokenKeys = ' + JSON.stringify(spec.tokenKeys) + ';',
        '  var keys = [], token = false;',
        '  try {',
        '    for (var i = 0; i < localStorage.length && keys.length < 60; i++) {',
        '      var key = localStorage.key(i);',
        '      if (key === null) continue;',
        '      keys.push(key);',
        '      var value = localStorage.getItem(key) || "";',
        '      var lower = String(key).toLowerCase();',
        '      for (var t = 0; t < tokenKeys.length; t++) {',
        '        if (lower.indexOf(tokenKeys[t]) >= 0 && value.length > 0) { token = true; break; }',
        '      }',
        '    }',
        '  } catch (error) {}',
        '  var path = String(location.pathname || "").toLowerCase();',
        '  var login = false;',
        '  for (var p = 0; p < loginPaths.length; p++) {',
        '    if (path.indexOf(loginPaths[p]) >= 0) { login = true; break; }',
        '  }',
        '  return JSON.stringify({ url: location.href, path: location.pathname, login: login, token: token, keys: keys });',
        '})()',
      ].join('\n');
    }

    /**
     * guest 内采集：单值 >64KB 跳过、总量 >512KB 截断；含可读 cookie。
     * 返回 JSON 字符串，由宿主解析并写入本机快照。
     */
    function buildCollectScript(hints) {
      const spec = resolveHints(hints);
      return [
        '(function () {',
        '  var singleLimit = 65536, totalLimit = 524288;',
        '  var loginPaths = ' + JSON.stringify(spec.loginPaths) + ';',
        '  var tokenKeys = ' + JSON.stringify(spec.tokenKeys) + ';',
        '  var entries = {}, used = 0, skipped = 0, truncated = false;',
        '  try {',
        '    for (var i = 0; i < localStorage.length; i++) {',
        '      var key = localStorage.key(i);',
        '      if (key === null) continue;',
        '      var value = localStorage.getItem(key) || "";',
        '      if (value.length === 0) continue;',
        '      if (value.length > singleLimit) { skipped += 1; continue; }',
        '      if (used + key.length + value.length > totalLimit) { truncated = true; break; }',
        '      entries[key] = value;',
        '      used += key.length + value.length;',
        '    }',
        '  } catch (error) {}',
        '  var cookie = "";',
        '  try { cookie = document.cookie || ""; } catch (error) {}',
        '  var path = String(location.pathname || "").toLowerCase();',
        '  var login = false;',
        '  for (var p = 0; p < loginPaths.length; p++) {',
        '    if (path.indexOf(loginPaths[p]) >= 0) { login = true; break; }',
        '  }',
        '  var keys = Object.keys(entries), token = false;',
        '  for (var j = 0; j < keys.length; j++) {',
        '    var lower = String(keys[j]).toLowerCase();',
        '    for (var t = 0; t < tokenKeys.length; t++) {',
        '      if (lower.indexOf(tokenKeys[t]) >= 0 && entries[keys[j]].length > 0) { token = true; break; }',
        '    }',
        '  }',
        '  return JSON.stringify({ url: location.href, login: login, token: token, keys: keys, entries: entries, cookie: cookie, skipped: skipped, truncated: truncated });',
        '})()',
      ].join('\n');
    }

    // 内置站（deepseek）的脚本由同一组构造器生成，V1 行为保持不变。
    const GUEST_PROBE_SCRIPT = buildProbeScript(LOGIN_HINTS.deepseek);
    const GUEST_COLLECT_SCRIPT = buildCollectScript(LOGIN_HINTS.deepseek);

    /** 回填脚本：写 localStorage + 可读 cookie（属性不可还原，用默认 path）。 */
    function buildInjectScript(site) {
      const payload = JSON.stringify(JSON.stringify(site));
      return [
        '(function (payloadJson) {',
        '  var snap;',
        '  try { snap = JSON.parse(payloadJson); } catch (error) { return JSON.stringify({ ok: false, error: "payload" }); }',
        '  var written = 0;',
        '  try {',
        '    var data = snap.localStorage || {};',
        '    for (var key in data) {',
        '      if (!Object.prototype.hasOwnProperty.call(data, key)) continue;',
        '      localStorage.setItem(key, data[key]);',
        '      written += 1;',
        '    }',
        '  } catch (error) { return JSON.stringify({ ok: false, error: "storage", written: written }); }',
        '  var cookies = 0;',
        '  try {',
        '    var parts = String(snap.cookie || "").split(";");',
        '    for (var i = 0; i < parts.length; i++) {',
        '      var pair = parts[i].trim();',
        '      if (!pair) continue;',
        '      var eq = pair.indexOf("=");',
        '      if (eq <= 0) continue;',
        '      var name = pair.slice(0, eq);',
        '      var value = pair.slice(eq + 1);',
        '      if (!value) continue;',
        '      document.cookie = name + "=" + value + "; path=/; SameSite=Lax";',
        '      cookies += 1;',
        '    }',
        '  } catch (error) { return JSON.stringify({ ok: false, error: "cookie", written: written, cookies: cookies }); }',
        '  return JSON.stringify({ ok: true, written: written, cookies: cookies });',
        '})(' + payload + ')',
      ].join('\n');
    }

    const FAVICON_SCRIPT = [
      '(function () {',
      '  var links = document.querySelectorAll(\'link[rel~="icon"],link[rel="shortcut icon"],link[rel="apple-touch-icon"]\');',
      '  for (var i = 0; i < links.length; i++) {',
      '    var node = links[i];',
      '    if (!node) continue;',
      '    var raw = node.getAttribute("href");',
      '    if (!raw) continue;',
      '    var href = raw;',
      '    try { href = new URL(raw, location.href).href; } catch (error) { continue; }',
      '    if (!/^https?:/i.test(href)) continue;',
      '    return JSON.stringify({ href: href, rel: node.getAttribute("rel") || "" });',
      '  }',
      '  return JSON.stringify({ href: "" });',
      '})()',
    ].join('\n');

    /** 站点表：首次启动或从 v1 升级时落一次迁移结果（内置站恒在）。 */
    function ensureSites() {
      const table = readSites();
      if (!table.sites.length) writeSites({ version: SITE_TABLE_VERSION, sites: [builtinSite()] });
    }

    // ── 登录快照（按站点分槽）────────────────────────────────────────

    function readSnapshotRoot() {
      try {
        const raw = localStorage.getItem(SNAPSHOT_KEY);
        if (!raw) return { version: 1, sites: {} };
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || !parsed.sites || typeof parsed.sites !== 'object') {
          return { version: 1, sites: {} };
        }
        return { version: 1, sites: parsed.sites };
      } catch (error) {
        log('warn', '[aiwa] snapshot unreadable', error && error.message);
        return { version: 1, sites: {} };
      }
    }

    function readSnapshotOf(siteId) {
      if (!siteId) return null;
      const site = readSnapshotRoot().sites[siteId];
      return site && typeof site === 'object' ? site : null;
    }

    function writeSnapshotOf(siteId, site) {
      if (!siteId) return false;
      try {
        const root = readSnapshotRoot();
        root.version = 1;
        root.sites[siteId] = site;
        localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(root));
        return true;
      } catch (error) {
        log('warn', '[aiwa] snapshot write failed', error && error.message);
        return false;
      }
    }

    /** 只清指定站点；清空后移除整个键（与 V1 的清理口径一致）。 */
    function clearSnapshotOf(siteId) {
      if (!siteId) return false;
      try {
        const root = readSnapshotRoot();
        delete root.sites[siteId];
        if (Object.keys(root.sites).length === 0) localStorage.removeItem(SNAPSHOT_KEY);
        else localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(root));
        return true;
      } catch (error) {
        log('warn', '[aiwa] clear snapshot failed', error && error.message);
        return false;
      }
    }

    function markStaleOf(siteId) {
      const site = readSnapshotOf(siteId);
      if (!site) return false;
      if (site.stale === true) return true;
      const ok = writeSnapshotOf(siteId, Object.assign({}, site, { stale: true }));
      if (ok) log('warn', '[aiwa] snapshot marked stale; sign-in required again');
      return ok;
    }

    /** 设置页 / 管理面板用的摘要：只有计数、时间与标记，不含任何值。 */
    function snapshotSummaryOf(siteId) {
      const site = readSnapshotOf(siteId);
      if (!site) return null;
      const stored = site.localStorage && typeof site.localStorage === 'object' ? site.localStorage : {};
      const cookie = typeof site.cookie === 'string' ? site.cookie : '';
      let size = 0;
      try {
        size = JSON.stringify(site).length;
      } catch (error) {
        size = 0;
      }
      return {
        savedAt: typeof site.savedAt === 'number' ? site.savedAt : 0,
        url: typeof site.url === 'string' && site.url ? site.url : SITE_URL,
        stale: site.stale === true,
        keys: Object.keys(stored).length,
        cookies: countCookies(cookie),
        size,
        skipped: typeof site.skipped === 'number' ? site.skipped : 0,
        truncated: site.truncated === true,
      };
    }

    /** 内置站（deepseek）的薄包装：P1 保持调用点不变，P2 再逐站替换。 */
    function readSnapshotSite() {
      return readSnapshotOf(SITE_ID);
    }

    function writeSnapshotSite(site) {
      return writeSnapshotOf(SITE_ID, site);
    }

    function markSnapshotStale() {
      return markStaleOf(SITE_ID);
    }

    /**
     * 会话控制器：一个站点 = 一个 lease + 一个 webview，永不 reparent。
     * 几何、容器显隐与 inert 暂停由会话管理器统一驱动（多站共用同一个 overlay 容器），
     * 这里只负责本站的状态机：加载、回填、采集、崩溃重建。
     */
    function createHost(options) {
      const site = options && options.site ? options.site : builtinSite();
      const siteId = String(site.id);
      const siteUrl = String(site.url);
      const hints = siteLoginHints(site);
      const probeScript = buildProbeScript(hints);
      const collectScript = buildCollectScript(hints);
      const onChange = options && typeof options.onChange === 'function' ? options.onChange : null;
      const onFavicon = options && typeof options.onFavicon === 'function' ? options.onFavicon : null;
      const listeners = new Set();
      const bridgeInfo = readBridge();
      let state = {
        phase: bridgeInfo.ready ? 'idle' : 'unavailable',
        error: null,
        title: '',
        notice: null,
        restoring: false,
        hasSnapshot: !!readSnapshotOf(siteId),
        stopped: false,
      };
      let container = null;
      let webview = null;
      let lease = null;
      let partition = null;
      let unsubscribeOpen = null;
      let listenerCleanup = [];
      let restartTimer = null;
      let stageRect = null;
      let visible = false;
      let suspended = false;
      let starting = false;
      let crashes = 0;
      let disposed = false;
      let shownOnce = false;
      let shownNow = false;
      let loadFinished = false;
      let collectTimer = null;
      let pollTimer = null;
      let validateTimer = null;
      let collecting = false;
      let faviconAsked = false;
      // none → 本 guest 未回填；injecting/injected → 已注入待校验；validated → 已在用；invalid → 快照失效
      let backfill = 'none';
      document.addEventListener('visibilitychange', onDocumentVisibility);

      function logSite(level, fmt, ...args) {
        logAt(siteId, level, fmt, ...args);
      }

      /** 当前会话是否"在屏且被选中"：只有这种状态才允许新建 guest 或崩溃重建。 */
      function isActive() {
        return !!stageRect && visible;
      }

      function emit(patch) {
        state = Object.assign({}, state, patch);
        for (const listener of [...listeners]) {
          try {
            listener();
          } catch (error) {
            log('warn', '[aiwa] host listener failed', error && error.message);
          }
        }
        // 阶段变化会改变显隐（starting→loading→ready），几何必须跟着状态走。
        applyGeometry();
        if (onChange) {
          try {
            onChange();
          } catch (error) {
            log('warn', '[aiwa] host change hook failed', error && error.message);
          }
        }
      }

      function subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      }

      function getState() {
        return state;
      }

      /** 诊断摘要：只有状态、主机名、计数与键名数量，不含任何值。 */
      function diagnostics() {
        const snapshot = readSnapshotOf(siteId);
        const stored = snapshot && snapshot.localStorage && typeof snapshot.localStorage === 'object'
          ? snapshot.localStorage : {};
        let host = '';
        try {
          if (webview && typeof webview.getURL === 'function') host = new URL(webview.getURL()).host;
        } catch (error) {
          host = '';
        }
        if (!host && snapshot && typeof snapshot.url === 'string') {
          try {
            host = new URL(snapshot.url).host;
          } catch (error) {
            host = '';
          }
        }
        return {
          site: siteId,
          name: site.name,
          phase: state.phase,
          notice: state.notice,
          stopped: state.stopped === true,
          crashes,
          suspended: suspended === true,
          lease: lease ? String(lease).slice(0, 8) : '',
          host,
          backfill,
          hasSnapshot: !!snapshot,
          stale: !!(snapshot && snapshot.stale === true),
          keys: Object.keys(stored).length,
          savedAt: snapshot && typeof snapshot.savedAt === 'number' ? snapshot.savedAt : 0,
          bridge: bridgeInfo.status,
        };
      }

      /** 最近日志（默认全部，最多 LOG_LIMIT 条）；entries 已脱敏。 */
      function logEntries(count) {
        return logRing.list(count);
      }

      function clearLogs() {
        logRing.clear();
      }

      async function runInGuest(script) {
        const element = webview;
        if (!element) return null;
        try {
          const raw = await element.executeJavaScript(script);
          if (typeof raw !== 'string') return null;
          return JSON.parse(raw);
        } catch (error) {
          logSite('warn', '[aiwa] guest script failed', error && error.message);
          return null;
        }
      }

      /**
       * 图标补充手段：站点没派发 `page-favicon-updated` 时，在 guest 内读 `<link rel=icon>`。
       * 每个 guest 生命周期只问一次；用户显式设置过图标的判断在控制器里。
       */
      async function harvestFavicon() {
        if (faviconAsked || !onFavicon || !webview || disposed) return;
        faviconAsked = true;
        const data = await runInGuest(FAVICON_SCRIPT);
        const url = pickFavicon(data && data.href);
        if (url) onFavicon(url);
      }

      function scheduleCollect() {
        if (disposed || !webview) return;
        if (collectTimer) clearTimeout(collectTimer);
        collectTimer = setTimeout(() => {
          collectTimer = null;
          void collectSnapshot();
        }, COLLECT_DELAY_MS);
        if (!pollTimer) {
          pollTimer = setInterval(() => {
            if (state.phase === 'ready') void collectSnapshot();
          }, POLL_INTERVAL_MS);
        }
      }

      /**
       * 采集并写本机快照。只在 guest 已登录（有 token 键或首次宽松判定）时写，
       * 避免坏快照覆盖好快照；日志只打键名与计数。
       */
      async function collectSnapshot() {
        if (disposed || !webview || collecting) return null;
        if (backfill === 'injecting' || backfill === 'injected') return null;
        if (state.phase !== 'ready') return null;
        const element = webview;
        collecting = true;
        try {
          const data = await runInGuest(collectScript);
          if (!data || webview !== element) return null;
          if (data.login) {
            logSite('log', '[aiwa] snapshot skipped; guest is on the sign-in path');
            return null;
          }
          const existing = readSnapshotOf(siteId);
          if (!data.token && existing) {
            logSite('log', '[aiwa] snapshot skipped; no token key in the guest');
            return null;
          }
          if (!data.token && (!data.keys || data.keys.length === 0)) return null;
          const record = {
            savedAt: Date.now(),
            url: data.url || siteUrl,
            stale: false,
            truncated: !!data.truncated,
            skipped: data.skipped || 0,
            cookie: data.cookie || '',
            localStorage: data.entries || {},
          };
          if (!writeSnapshotOf(siteId, record)) return null;
          logSite('log', '[aiwa] snapshot saved; keys=%s cookie=%d truncated=%s skipped=%d',
            Object.keys(record.localStorage).join(','), record.cookie.length, record.truncated, record.skipped);
          if (state.notice || !state.hasSnapshot) emit({ notice: null, hasSnapshot: true });
          return record;
        } finally {
          collecting = false;
        }
      }

      function clearSnapshot() {
        if (clearSnapshotOf(siteId)) {
          logSite('log', '[aiwa] snapshot cleared');
        } else {
          logSite('warn', '[aiwa] clear snapshot failed');
        }
        emit({ hasSnapshot: false, notice: null });
      }

      function scheduleValidation() {
        if (backfill !== 'injected') return;
        if (validateTimer) clearTimeout(validateTimer);
        validateTimer = setTimeout(() => {
          validateTimer = null;
          void validateBackfill();
        }, 1200);
      }

      function backfillBusy() {
        return backfill === 'probing' || backfill === 'injecting' || backfill === 'injected';
      }

      /** 页面已加载完且回填已落定后才发 ready；提前发 ready 会把未登录页露出来。 */
      function finishBackfill() {
        if (!loadFinished) return;
        void harvestFavicon();
        if (state.phase === 'ready') {
          scheduleCollect();
          return;
        }
        emit({ phase: 'ready', error: null, restoring: false });
        scheduleCollect();
      }

      async function validateBackfill() {
        if (backfill !== 'injected' || !webview) return;
        const element = webview;
        let probe = await runInGuest(probeScript);
        if (!probe || webview !== element) return;
        if (needsProbeRetry(probe)) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          if (webview !== element) return;
          probe = await runInGuest(probeScript);
          if (!probe || webview !== element) return;
        }
        if (probeVerdict(probe) === 'stale') {
          if (!snapshotHasTokenKey(readSnapshotOf(siteId), hints)) {
            // 宽松快照（采集时就没有 token 键）：恢复成功即可，不按"token 丢失"判失效。
            backfill = 'validated';
            logSite('log', '[aiwa] loose snapshot restored; no token key to validate');
            finishBackfill();
            void collectSnapshot();
            return;
          }
          backfill = 'invalid';
          markStaleOf(siteId);
          emit({ notice: 'loginStale', restoring: false });
          logSite('warn', '[aiwa] backfill did not restore the sign-in (%s); snapshot marked stale',
            probe.token ? 'still on ' + (probe.path || 'the sign-in path') : 'token key missing');
          finishBackfill();
          return;
        }
        backfill = 'validated';
        logSite('log', '[aiwa] backfill restored sign-in; keys=%s', (probe.keys || []).join(','));
        finishBackfill();
        void collectSnapshot();
      }

      /**
       * 每个 lease 最多回填一次：未登录且有快照时注入并回首页；
       * 注入后由 validateBackfill 判定快照是否仍有效（R2/R12）。
       */
      async function maybeBackfill() {
        if (backfill !== 'none' || !webview) return;
        const element = webview;
        const snapshot = readSnapshotOf(siteId);
        if (!snapshot) return;
        if (snapshot.stale === true) {
          backfill = 'invalid';
          if (state.notice !== 'loginStale') emit({ notice: 'loginStale', restoring: false });
          finishBackfill();
          return;
        }
        backfill = 'probing';
        emit({ restoring: true });
        const probe = await runInGuest(probeScript);
        if (!probe || webview !== element) {
          backfill = 'failed';
          finishBackfill();
          return;
        }
        if (!probe.login && probe.token) {
          backfill = 'validated';
          logSite('log', '[aiwa] sign-in already present; skip backfill');
          finishBackfill();
          return;
        }
        backfill = 'injecting';
        const result = await runInGuest(buildInjectScript(snapshot));
        if (!result) {
          backfill = 'failed';
          logSite('warn', '[aiwa] snapshot injection failed; keeping the guest as-is');
          finishBackfill();
          return;
        }
        if (webview !== element) return;
        if (result.ok !== true) {
          backfill = 'failed';
          logSite('warn', '[aiwa] snapshot injection failed (%s); keeping the guest as-is',
            result && result.error ? result.error : 'unknown');
          finishBackfill();
          return;
        }
        backfill = 'injected';
        logSite('log', '[aiwa] snapshot injected; localStorage=%d cookie=%d', result.written, result.cookies);
        if (webview !== element) return;
        try {
          const loading = webview.loadURL(siteUrl);
          if (loading && typeof loading.catch === 'function') {
            loading.catch((error) => {
              if (isAbortedNavigation(error)) return;
              logSite('warn', '[aiwa] post-inject navigation failed', error && error.message);
            });
          }
        } catch (error) {
          logSite('warn', '[aiwa] post-inject navigation failed', error && error.message);
        }
      }

      function onDocumentVisibility() {
        if (document.visibilityState === 'hidden') void collectSnapshot();
      }

      /**
       * 只负责本站 webview 的显隐：容器几何与容器显隐归会话管理器。
       * pointer-events 必须内联（`.overlayLayer > *` 会把它设成 auto）。
       */
      function applyGeometry() {
        const element = webview;
        const ready = state.phase === 'ready' || (shownOnce && state.phase === 'loading');
        const show = !!element && !!stageRect && visible && !suspended && ready;
        if (show) shownOnce = true;
        shownNow = show;
        if (element) {
          try {
            element.style.visibility = show ? 'visible' : 'hidden';
            element.style.opacity = show ? '1' : '0';
            element.style.pointerEvents = show ? 'auto' : 'none';
          } catch (error) {
            // 元素已销毁时忽略。
          }
        }
        maybeStart();
      }

      function maybeStart() {
        const decision = shouldStart({
          disposed,
          starting,
          webview,
          phase: state.phase,
          active: isActive(),
          suspended,
          hasRect: !!stageRect,
          bridgeReady: bridgeInfo.ready,
          crashes,
          max: MAX_CRASH_RESTARTS,
        });
        if (decision === 'unavailable') {
          if (state.phase !== 'unavailable') emit({ phase: 'unavailable' });
          return;
        }
        // 重建次数已用尽：停在卡片上等手动刷新，避免崩溃 → 重建 → 再崩溃的死循环。
        if (decision === 'stop') {
          if (!state.stopped) emit({ stopped: true });
          return;
        }
        if (decision !== 'start') return;
        void start();
      }

      function blurGuest() {
        if (!webview) return;
        try {
          webview.blur();
        } catch (error) {
          // 焦点不在 guest 时 blur 可能抛错，忽略。
        }
      }

      function setSuspended(next) {
        if (suspended === next) return;
        suspended = next;
        if (suspended) blurGuest();
        applyGeometry();
      }

      function isVisibleNow() {
        return shownNow;
      }

      /** 几何由管理器推来（占位 div 的 rect，或 null 表示面板已卸载）。 */
      function setStageRect(rect) {
        stageRect = rect || null;
        applyGeometry();
      }

      /** 是否是当前显示的那个站点；背景会话保持存活但不可见。 */
      function setVisible(next) {
        const value = next === true;
        if (visible === value) return;
        visible = value;
        if (!visible) blurGuest();
        applyGeometry();
      }

      function createGuest(reservation) {
        const element = document.createElement('webview');
        element.className = 'aiwa-guest';
        element.setAttribute('name', reservation.lease);
        element.setAttribute('partition', reservation.partition);
        element.setAttribute('allowpopups', '');
        // 引导文档必须原样保留到 dom-ready，主进程据此认领 lease。
        element.setAttribute('src', 'about:blank#' + reservation.lease);
        return element;
      }

      function forwardConsole(event) {
        const message = event && typeof event.message === 'string' ? event.message : '';
        if (!message) return;
        const level = event.level;
        const kind = level === 3 || level === 'error' ? 'error'
          : level === 2 || level === 'warning' ? 'warn' : 'log';
        logSite(kind, '[aiwa][guest] %s', message);
      }

      function wireGuest(element) {
        const on = (name, handler) => {
          const wrapped = (event) => {
            if (webview === element) handler(event);
          };
          element.addEventListener(name, wrapped);
          listenerCleanup.push(() => element.removeEventListener(name, wrapped));
        };
        const committedUrl = () => {
          try {
            return element.getURL() || '';
          } catch (error) {
            return '';
          }
        };
        // 引导文档是 about:blank#lease；只有真实站点才算加载完成，避免提前显示空白页。
        const committed = () => /^https?:/i.test(committedUrl());

        let loadAttempts = 0;
        let loadTimer = null;
        let firstCommit = true;
        // dom-ready 会为引导文档和站点文档各触发一次；目标导航只能发一次，
        // 否则站点文档的 dom-ready 又会 loadURL，形成自中断循环。
        let siteLoadStarted = false;
        listenerCleanup.push(() => {
          if (loadTimer) {
            clearTimeout(loadTimer);
            loadTimer = null;
          }
        });

        function loadSite() {
          if (webview !== element) return;
          loadAttempts += 1;
          logSite('log', '[aiwa] guest load attempt %d: %s', loadAttempts, siteUrl);
          const loading = element.loadURL(siteUrl);
          if (!loading || typeof loading.catch !== 'function') return;
          loading.catch((error) => {
            if (webview !== element) return;
            if (isAbortedNavigation(error)) {
              logSite('warn', '[aiwa] guest load aborted (redirect or superseded); waiting for navigation events');
              if (loadAttempts < 2) {
                loadTimer = setTimeout(() => {
                  loadTimer = null;
                  if (disposed || webview !== element || state.phase === 'failed') return;
                  if (committed()) return;
                  loadSite();
                }, 2000);
              }
              return;
            }
            fail('loadURL: ' + ((error && error.message) || String(error)));
          });
        }

        on('dom-ready', () => {
          if (siteLoadStarted) {
            // 站点文档就绪后才有同源 localStorage：在这里尝试快照回填。
            void maybeBackfill();
            return;
          }
          siteLoadStarted = true;
          emit({ phase: 'loading', error: null });
          logSite('log', '[aiwa] guest dom-ready; loading %s', siteUrl);
          // 让主进程先完成 dom-ready 的 lease 认领，再发目标导航，避免引导文档归属校验被打断。
          if (loadTimer) clearTimeout(loadTimer);
          loadTimer = setTimeout(() => {
            loadTimer = null;
            loadSite();
          }, 30);
        });

        on('did-navigate', () => {
          if (!firstCommit || !committed()) return;
          firstCommit = false;
          try {
            // 首次真实提交后清掉引导文档，避免 about:blank 成为可后退项。
            element.clearHistory();
          } catch (error) {
            // 清历史失败不影响使用。
          }
        });

        on('did-start-loading', () => {
          loadFinished = false;
          if (state.phase !== 'failed' && state.phase !== 'crashed') emit({ phase: 'loading' });
        });
        on('did-stop-loading', () => {
          if (!committed()) return;
          crashes = 0;
          loadFinished = true;
          if (backfillBusy()) {
            scheduleValidation();
            return;
          }
          finishBackfill();
        });
        on('did-finish-load', () => {
          if (!committed()) return;
          crashes = 0;
          loadFinished = true;
          if (backfillBusy()) {
            scheduleValidation();
            return;
          }
          finishBackfill();
        });
        on('did-fail-load', (event) => {
          if (!event || event.isMainFrame === false) return;
          if (event.errorCode === -3) return;
          const code = event.errorCode === undefined ? '' : ' [' + event.errorCode + ']';
          fail('did-fail-load' + code + ' ' + (event.errorDescription || ''));
        });
        on('render-process-gone', (event) => {
          crash('render-process-gone: ' + ((event && event.reason) || 'unknown'));
        });
        on('destroyed', () => {
          crash('destroyed');
        });
        on('page-favicon-updated', (event) => {
          if (!onFavicon) return;
          const url = pickFavicon(event && event.favicons);
          if (url) onFavicon(url);
          else void harvestFavicon();
        });
        on('console-message', forwardConsole);
        on('page-title-updated', (event) => {
          const title = event && typeof event.title === 'string' ? event.title : '';
          try {
            element.setAttribute('aria-label', title);
          } catch (error) {
            // 仅用于可访问名称。
          }
          emit({ title });
        });
      }

      async function releaseLease(id) {
        if (!id || !bridgeInfo.bridge) return;
        try {
          await bridgeInfo.bridge.release(id);
        } catch (error) {
          logSite('warn', '[aiwa] guest release failed', error && error.message);
        }
      }

      async function teardown() {
        if (collectTimer) {
          clearTimeout(collectTimer);
          collectTimer = null;
        }
        if (validateTimer) {
          clearTimeout(validateTimer);
          validateTimer = null;
        }
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        backfill = 'none';
        collecting = false;
        faviconAsked = false;
        shownOnce = false;
        shownNow = false;
        loadFinished = false;
        if (restartTimer) {
          clearTimeout(restartTimer);
          restartTimer = null;
        }
        const element = webview;
        webview = null;
        if (unsubscribeOpen) {
          try {
            unsubscribeOpen();
          } catch (error) {
            // 取消订阅失败不影响释放。
          }
          unsubscribeOpen = null;
        }
        for (const cleanup of listenerCleanup.splice(0)) {
          try {
            cleanup();
          } catch (error) {
            // 元素已被移除时 removeEventListener 不会抛错，忽略即可。
          }
        }
        if (element) {
          try {
            element.remove();
          } catch (error) {
            // 元素已脱离文档时忽略。
          }
        }
        const id = lease;
        lease = null;
        partition = null;
        if (id) await releaseLease(id);
        applyGeometry();
      }

      function fail(message) {
        logSite('warn', '[aiwa] guest failed: %s', message);
        emit({ phase: 'failed', error: message || null });
        void teardown();
      }

      function crash(reason) {
        logSite('warn', '[aiwa] guest gone: %s', reason);
        crashes += 1;
        emit({ phase: 'crashed', error: reason });
        void teardown().then(() => {
          const decision = decideCrashRestart({
            disposed,
            active: isActive(),
            suspended,
            crashes,
            max: MAX_CRASH_RESTARTS,
          });
          if (decision === 'stop') {
            logSite('warn', '[aiwa] guest crash limit reached; waiting for a manual refresh');
            emit({ stopped: true });
            return;
          }
          if (decision !== 'restart') return;
          restartTimer = setTimeout(() => {
            restartTimer = null;
            if (disposed) return;
            emit({ phase: 'idle', error: null });
            maybeStart();
          }, CRASH_RESTART_DELAY_MS);
        });
      }

      async function start() {
        if (disposed || starting || webview !== null) return;
        if (!bridgeInfo.ready || !container) return;
        starting = true;
        emit({ phase: 'starting', error: null, restoring: false, stopped: false });
        try {
          const reservation = await bridgeInfo.bridge.acquire(WORKSPACE_KEY);
          if (disposed || !container) {
            await releaseLease(reservation && reservation.lease);
            starting = false;
            emit({ phase: 'idle' });
            return;
          }
          lease = reservation.lease;
          partition = reservation.partition;
          const element = createGuest(reservation);
          webview = element;
          wireGuest(element);
          container.appendChild(element);
          unsubscribeOpen = bridgeInfo.bridge.onOpenRequested(lease, (url) => openExternal(url));
          logSite('log', '[aiwa] guest attached; lease=%s partition=%s', lease, partition);
          applyGeometry();
        } catch (error) {
          logSite('warn', '[aiwa] guest attach failed', error && error.message);
          emit({ phase: 'failed', error: (error && error.message) || 'attach failed' });
          await teardown();
        } finally {
          starting = false;
        }
      }

      function reload() {
        if (disposed) return;
        if (starting) {
          logSite('log', '[aiwa] reload ignored while the guest is starting');
          return;
        }
        crashes = 0;
        if (webview) {
          try {
            webview.reload();
            logSite('log', '[aiwa] guest reload requested');
            return;
          } catch (error) {
            logSite('warn', '[aiwa] guest reload failed', error && error.message);
          }
        }
        emit({ phase: 'idle', error: null, stopped: false });
        void teardown();
      }

      function openExternal(url) {
        let target = siteUrl;
        try {
          const parsed = new URL(String(url));
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') target = parsed.href;
        } catch (error) {
          target = siteUrl;
        }
        try {
          logSite('log', '[aiwa] open in system browser: %s', target);
          // 主进程的主窗口 setWindowOpenHandler 会把 http(s) 交给系统浏览器并 deny 新窗口。
          window.open(target, '_blank', 'noopener,noreferrer');
        } catch (error) {
          logSite('warn', '[aiwa] open in system browser failed', error && error.message);
        }
      }

      /** 容器由管理器持有；这里只记录并开始几何同步，不做 reparent。 */
      function attachContainer(element) {
        container = element;
        if (webview && !webview.parentElement) {
          try {
            container.appendChild(webview);
          } catch (error) {
            // 容器暂不可用时忽略，后续状态变化会重试。
          }
        }
        applyGeometry();
      }

      function detachContainer(element) {
        if (container !== element) return;
        // 容器卸载只断开引用；真正的 lease 释放在管理器 dispose 或 release 里。
        container = null;
      }

      function dispose() {
        if (disposed) return;
        disposed = true;
        listeners.clear();
        document.removeEventListener('visibilitychange', onDocumentVisibility);
        // 不能先清 webview：teardown 需要靠它移除元素并释放 lease。
        void teardown();
        container = null;
        stageRect = null;
        visible = false;
        shownNow = false;
      }

      return {
        siteId,
        attachContainer,
        detachContainer,
        setStageRect,
        setVisible,
        setSuspended,
        isVisibleNow,
        blur: blurGuest,
        subscribe,
        getState,
        diagnostics,
        logEntries,
        clearLogs,
        collectSnapshot,
        clearSnapshot,
        reload,
        openExternal,
        dispose,
        bridgeInfo,
      };
    }

    /**
     * 会话管理器：一个 overlay 容器托管 N 个站点会话。
     * - 容器单例、永不 reparent；每站一个 webview，只有"当前站"可见。
     * - 保活：已创建的会话切走不销毁；release() 显式释放；崩溃只影响本站。
     * - 对 UI 暴露与 V1 单宿主同形的方法，避免面板/设置页改代码。
     */
    function createHostManager(options) {
      const opts = options && typeof options === 'object' ? options : {};
      const sessions = new Map();
      const listeners = new Set();
      const recent = [];
      const bridgeInfo = readBridge();
      ensureSites();
      let container = null;
      let stage = null;
      let stageRect = null;
      let rectObserver = null;
      let inertObserver = null;
      let suspended = false;
      let activeSiteId = SITE_ID;
      let disposed = false;

      function broadcast() {
        for (const listener of [...listeners]) {
          try {
            listener();
          } catch (error) {
            log('warn', '[aiwa] session listener failed', error && error.message);
          }
        }
      }

      /** 容器几何跟随占位 div；显隐 = 是否有任一站点正在显示。 */
      function syncContainer() {
        if (!container) return;
        if (stageRect) {
          container.style.left = stageRect.left + 'px';
          container.style.top = stageRect.top + 'px';
          container.style.width = stageRect.width + 'px';
          container.style.height = stageRect.height + 'px';
        }
        let visible = false;
        for (const session of sessions.values()) {
          if (session.isVisibleNow()) {
            visible = true;
            break;
          }
        }
        container.style.visibility = visible ? 'visible' : 'hidden';
        container.style.opacity = visible ? '1' : '0';
        container.style.pointerEvents = visible ? 'auto' : 'none';
        container.style.transform = visible ? 'none' : HIDDEN_TRANSFORM;
      }

      function measure() {
        if (!stage || !stage.isConnected) {
          stageRect = null;
          return;
        }
        const rect = stage.getBoundingClientRect();
        stageRect = rect.width >= 1 && rect.height >= 1
          ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
          : null;
      }

      function pushGeometry() {
        measure();
        for (const session of sessions.values()) session.setStageRect(stageRect);
        syncContainer();
      }

      function findSite(siteId) {
        return readSites().sites.find((site) => site.id === siteId) || null;
      }

      function ensureSession(site) {
        const existing = sessions.get(site.id);
        if (existing) return existing;
        const session = createHost({
          site,
          onChange: () => {
            syncContainer();
            broadcast();
          },
          // favicon 只写站点表（图标不进登录快照）；用户显式设置的图标优先，由控制器判定。
          onFavicon: typeof opts.onFavicon === 'function' ? (url) => opts.onFavicon(site, url) : null,
        });
        if (container) session.attachContainer(container);
        session.setSuspended(suspended);
        session.setStageRect(stageRect);
        session.setVisible(site.id === activeSiteId);
        sessions.set(site.id, session);
        return session;
      }

      /** 直接激活一个站点定义（P3 的每站面板与验证钩子都走这条路径）。 */
      function activateSite(site) {
        if (disposed) return null;
        if (!site || !site.id || !site.url) return null;
        activeSiteId = String(site.id);
        const index = recent.indexOf(activeSiteId);
        if (index >= 0) recent.splice(index, 1);
        recent.push(activeSiteId);
        const session = ensureSession(site);
        for (const [id, other] of sessions) other.setVisible(id === activeSiteId);
        // 保活上限（默认不限）：超出时释放最久未用的非当前会话。
        for (const id of decideEvictions(recent.slice(), activeSiteId, readKeepAliveLimit())) {
          log('[aiwa] keep-alive limit reached; releasing %s', id);
          release(id);
        }
        syncContainer();
        broadcast();
        return session;
      }

      /** 切到某个站点：懒创建会话，其余会话保留但隐藏。 */
      function activate(siteId) {
        if (disposed) return null;
        const site = findSite(siteId);
        if (!site) {
          log('warn', '[aiwa] activate unknown site: %s', siteId);
          return null;
        }
        return activateSite(site);
      }

      /** 释放一个站点的页面（登录快照保留）；不存在时返回 false。 */
      function release(siteId) {
        const session = sessions.get(siteId);
        if (!session) return false;
        sessions.delete(siteId);
        const index = recent.indexOf(siteId);
        if (index >= 0) recent.splice(index, 1);
        session.dispose();
        if (activeSiteId === siteId) {
          // 删站后不要把"当前站点"停在已不存在的 id 上（诊断卡会显示幽灵站点）；
          // 关页（站还在）保留 activeSiteId，诊断仍指回该站的未加载状态。
          const table = readSites().sites;
          if (!table.some((site) => site.id === siteId)) {
            const next = table.find((site) => site.enabled !== false);
            activeSiteId = next ? next.id : SITE_ID;
          }
        }
        syncContainer();
        broadcast();
        return true;
      }

      function releaseAll() {
        for (const id of [...sessions.keys()]) release(id);
      }

      /** 按当前保活上限立刻淘汰（设置页改完立即生效，不必等下次切站）。 */
      function enforceKeepAlive() {
        const limit = readKeepAliveLimit();
        if (!limit) return;
        for (const id of decideEvictions(recent.slice(), activeSiteId, limit)) {
          log('[aiwa] keep-alive limit reached; releasing %s', id);
          release(id);
        }
      }

      /** 写保活设置并立即收敛：失败返回 false（存储满/隐私模式）。 */
      function setKeepAlive(value) {
        const ok = writeKeepAliveSetting(value);
        if (ok) {
          log('[aiwa] keep-alive setting saved: %s', normalizeKeepAliveSetting(value) || 'default');
          enforceKeepAlive();
          broadcast();
        }
        return ok;
      }

      function isLoaded(siteId) {
        return sessions.has(siteId);
      }

      function loadedCount() {
        return sessions.size;
      }

      function activeSite() {
        return activeSiteId;
      }

      function attachContainer(element) {
        container = element;
        for (const session of sessions.values()) session.attachContainer(element);
        installInertObserver();
        pushGeometry();
      }

      function detachContainer(element) {
        if (container !== element) return;
        container = null;
        for (const session of sessions.values()) session.detachContainer(element);
        if (inertObserver) {
          inertObserver.disconnect();
          inertObserver = null;
        }
      }

      /** 只有容器自身处在 inert 子树（设置弹窗打开）时暂停，避免误伤。 */
      function checkInert() {
        if (!container) return;
        let blocked = false;
        for (let node = container; node; node = node.parentElement) {
          if (node.hasAttribute('inert')) {
            blocked = true;
            break;
          }
        }
        if (suspended === blocked) return;
        suspended = blocked;
        for (const session of sessions.values()) session.setSuspended(blocked);
        syncContainer();
      }

      function installInertObserver() {
        if (inertObserver || !container) return;
        inertObserver = new MutationObserver(checkInert);
        inertObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['inert'], subtree: true });
        checkInert();
      }

      function observePlaceholder(element) {
        stage = element;
        if (!rectObserver) rectObserver = new ResizeObserver(() => pushGeometry());
        rectObserver.observe(element);
        window.addEventListener('resize', pushGeometry);
        window.addEventListener('scroll', pushGeometry, true);
        pushGeometry();
        activate(activeSiteId);
        return () => {
          stage = null;
          if (rectObserver) rectObserver.disconnect();
          window.removeEventListener('resize', pushGeometry);
          window.removeEventListener('scroll', pushGeometry, true);
          pushGeometry();
          // 面板切走：各会话把登录态落一次快照（切面板不应丢登录）。
          for (const session of sessions.values()) {
            session.blur();
            void session.collectSnapshot();
          }
        };
      }

      function subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      }

      function getState() {
        const session = sessions.get(activeSiteId);
        if (session) return session.getState();
        return fallbackState(activeSiteId);
      }

      function fallbackState(siteId) {
        const snapshot = readSnapshotOf(siteId);
        return {
          phase: bridgeInfo.ready ? 'idle' : 'unavailable',
          error: null,
          title: '',
          notice: null,
          restoring: false,
          hasSnapshot: !!snapshot,
          stopped: false,
        };
      }

      /** 任一站点会话的状态（左栏图标与每站面板都按 siteId 取，不依赖"当前激活站"）。 */
      function stateOf(siteId) {
        const session = sessions.get(siteId);
        return session ? session.getState() : fallbackState(siteId);
      }

      /** 左栏状态点的四态：idle（灰）/ busy（黄）/ ready（绿）/ error（红）。 */
      function statusOf(siteId) {
        const session = sessions.get(siteId);
        const snapshot = readSnapshotOf(siteId);
        if (!session) return snapshot && snapshot.stale === true ? 'error' : 'idle';
        const state = session.getState();
        if (state.notice === 'loginStale' || state.phase === 'failed' || state.stopped) return 'error';
        if (state.phase === 'ready') return 'ready';
        if (state.phase === 'starting' || state.phase === 'loading' || state.phase === 'crashed') return 'busy';
        return 'idle';
      }

      /** 多站诊断：当前站摘要 + 每个已创建会话一行。 */
      function diagnostics() {
        const session = sessions.get(activeSiteId);
        const snapshot = readSnapshotOf(activeSiteId);
        const base = session ? session.diagnostics() : {
          site: activeSiteId,
          name: '',
          phase: bridgeInfo.ready ? 'idle' : 'unavailable',
          notice: null,
          stopped: false,
          crashes: 0,
          suspended: suspended === true,
          lease: '',
          host: '',
          backfill: 'none',
          hasSnapshot: !!snapshot,
          stale: !!(snapshot && snapshot.stale === true),
          keys: 0,
          savedAt: snapshot && typeof snapshot.savedAt === 'number' ? snapshot.savedAt : 0,
          bridge: bridgeInfo.status,
        };
        const sites = [];
        for (const item of sessions.values()) sites.push(item.diagnostics());
        return Object.assign({}, base, {
          activeSite: activeSiteId,
          loaded: sessions.size,
          sites,
        });
      }

      function logEntries(count) {
        return logRing.list(count);
      }

      function clearLogs() {
        logRing.clear();
      }

      function collectSnapshot() {
        const session = sessions.get(activeSiteId);
        return session ? session.collectSnapshot() : Promise.resolve(null);
      }

      /** 指定站点的「立即保存」：面板没打开/未登录时返回 null（原因由调用方按状态判定）。 */
      function collectSnapshotOf(siteId) {
        const session = sessions.get(siteId);
        return session ? session.collectSnapshot() : Promise.resolve(null);
      }

      /** 只清指定站点的快照；该站会话还在时由会话自己清（顺带更新状态）。 */
      function clearSiteSnapshot(siteId) {
        const session = sessions.get(siteId);
        if (session) {
          session.clearSnapshot();
          return;
        }
        if (clearSnapshotOf(siteId)) log('[aiwa] snapshot cleared; site=%s', siteId);
        broadcast();
      }

      function clearSnapshot() {
        const session = sessions.get(activeSiteId);
        if (session) {
          session.clearSnapshot();
          return;
        }
        if (clearSnapshotOf(activeSiteId)) log('[aiwa] snapshot cleared; site=%s', activeSiteId);
        broadcast();
      }

      function reload() {
        const session = sessions.get(activeSiteId);
        if (session) session.reload();
      }

      function openExternal(url) {
        const session = sessions.get(activeSiteId);
        if (session) session.openExternal(url);
      }

      function dispose() {
        if (disposed) return;
        disposed = true;
        listeners.clear();
        if (rectObserver) {
          rectObserver.disconnect();
          rectObserver = null;
        }
        if (inertObserver) {
          inertObserver.disconnect();
          inertObserver = null;
        }
        window.removeEventListener('resize', pushGeometry);
        window.removeEventListener('scroll', pushGeometry, true);
        for (const session of sessions.values()) session.dispose();
        sessions.clear();
        container = null;
        stage = null;
        stageRect = null;
      }

      return {
        attachContainer,
        detachContainer,
        observePlaceholder,
        subscribe,
        getState,
        stateOf,
        statusOf,
        diagnostics,
        logEntries,
        clearLogs,
        collectSnapshot,
        collectSnapshotOf,
        clearSiteSnapshot,
        clearSnapshot,
        reload,
        openExternal,
        activate,
        activateSite,
        release,
        releaseAll,
        enforceKeepAlive,
        setKeepAlive,
        isLoaded,
        loadedCount,
        notify: broadcast,
        activeSite,
        dispose,
        bridgeInfo,
      };
    }

    function DeepSeekGlyph({ size }) {
      const edge = typeof size === 'number' && size > 0 ? size : 18;
      return h('svg', {
        width: edge,
        height: edge,
        viewBox: '0 0 36 36',
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block' },
      },
        h('rect', { x: 2, y: 2, width: 32, height: 32, rx: 8, fill: '#4D6BFE' }),
        h('path', {
          d: 'M7.2 18C7.2 14 10.9 10.8 15.7 10.8C19.9 10.8 22.9 12.7 24.5 15.6L29.3 12.3C28.9 14.6 28.7 16.3 28.7 18C28.7 19.7 28.9 21.4 29.3 23.7L24.5 20.4C22.9 23.3 19.9 25.2 15.7 25.2C10.9 25.2 7.2 22 7.2 18Z',
          fill: '#FFFFFF',
        }),
        h('circle', { cx: 13.2, cy: 16.6, r: 1.15, fill: '#4D6BFE' }),
      );
    }

    function fallbackCopy(text) {
      try {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.top = '-1000px';
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(area);
        return ok;
      } catch (error) {
        log('warn', '[aiwa] copy fallback failed', error && error.message);
        return false;
      }
    }

    function copyText(text) {
      const clipboard = globalThis.navigator ? globalThis.navigator.clipboard : null;
      if (clipboard && typeof clipboard.writeText === 'function') {
        return clipboard.writeText(text).then(
          () => true,
          () => fallbackCopy(text),
        );
      }
      return Promise.resolve(fallbackCopy(text));
    }

    /** 设置页用的两个格式化：时间按本机时区，大小按 KB/MB。 */
    function formatTime(ts) {
      if (!ts) return '';
      try {
        return new Date(ts).toLocaleString();
      } catch (error) {
        return String(ts);
      }
    }

    /** 设置页/管理面板用的短时间戳：月/日 时:分（省掉年份与秒，避免窄卡换行）。 */
    function formatStamp(ts) {
      if (!ts) return '';
      try {
        const date = new Date(ts);
        const pad = (value) => String(value).padStart(2, '0');
        return pad(date.getMonth() + 1) + '/' + pad(date.getDate()) + ' '
          + pad(date.getHours()) + ':' + pad(date.getMinutes());
      } catch (error) {
        return String(ts);
      }
    }

    function formatSize(size) {
      if (!size) return '0 KB';
      if (size < 1024) return size + ' B';
      if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
      return (size / 1024 / 1024).toFixed(1) + ' MB';
    }

    /** 宿主容器：由 shell.overlay 常驻渲染，React 只负责提供这一个稳定节点。 */
    function HostOverlay({ controller }) {
      const ref = useRef(null);
      useEffect(() => {
        const element = ref.current;
        if (!element) return undefined;
        controller.host.attachContainer(element);
        return () => {
          controller.host.detachContainer(element);
        };
      }, [controller]);
      return h('div', { ref, className: 'aiwa-host' });
    }

    // ── 站点图标 / 面板 / 空态 / 管理面板 / 「更多」菜单行 ────────────────

    /** 内置简笔图标（白色描边/填充，放在着色圆角块上）。 */
    function PresetGlyph({ name, size }) {
      const edge = typeof size === 'number' && size > 0 ? size : 16;
      const stroke = { fill: 'none', stroke: '#fff', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };
      const solid = { fill: '#fff', stroke: 'none' };
      let children = [];
      if (name === 'globe') {
        children = [
          h('circle', { key: 'c', cx: 12, cy: 12, r: 8.5, ...stroke }),
          h('path', { key: 'p', d: 'M3.5 12h17M12 3.5c3.4 3.6 3.4 13.4 0 17M12 3.5c-3.4 3.6-3.4 13.4 0 17', ...stroke }),
        ];
      } else if (name === 'chat') {
        children = [h('path', { key: 'p', d: 'M4 6.5A2.5 2.5 0 016.5 4h11A2.5 2.5 0 0120 6.5v7A2.5 2.5 0 0117.5 16H10l-4.5 4v-4H6.5A2.5 2.5 0 014 13.5z', ...stroke })];
      } else if (name === 'spark') {
        children = [h('path', { key: 'p', d: 'M12 2.8l2.4 6.8 6.8 2.4-6.8 2.4L12 21.2l-2.4-6.8L2.8 12l6.8-2.4z', ...solid })];
      } else if (name === 'bolt') {
        children = [h('path', { key: 'p', d: 'M13.5 2.5L5 13.5h5.2L9.5 21.5 19 10.2h-5.6z', ...solid })];
      } else if (name === 'leaf') {
        children = [
          h('path', { key: 'p', d: 'M20 4c0 9.4-6.1 14.6-15 14.6C5 9.2 11.1 4 20 4z', ...stroke }),
          h('path', { key: 'q', d: 'M4 20c4.2-5 8.6-9 15-14', ...stroke }),
        ];
      } else if (name === 'orbit') {
        children = [
          h('circle', { key: 'c', cx: 12, cy: 12, r: 3.6, ...solid }),
          h('path', { key: 'p', d: 'M20.4 8.6c1.4 2.4-.8 6-4.9 8.4-4.1 2.4-8.4 2.4-9.9 0-1.4-2.4.8-6 4.9-8.4 4.1-2.4 8.4-2.4 9.9 0z', ...stroke }),
        ];
      } else if (name === 'layers') {
        children = [
          h('path', { key: 'a', d: 'M12 3.4l8.4 4.7L12 12.8 3.6 8.1z', ...stroke }),
          h('path', { key: 'b', d: 'M4.2 12.2L12 16.6l7.8-4.4M4.2 16.2L12 20.6l7.8-4.4', ...stroke }),
        ];
      } else if (name === 'book') {
        children = [
          h('path', { key: 'a', d: 'M5 4.5h10.5A2.5 2.5 0 0118 7v12.5H7.5A2.5 2.5 0 005 22z', ...stroke }),
          h('path', { key: 'b', d: 'M5 4.5V18M9 8.5h5', ...stroke }),
        ];
      } else {
        children = [h('circle', { key: 'c', cx: 12, cy: 12, r: 7.5, ...stroke })];
      }
      return h('svg', {
        width: edge,
        height: edge,
        viewBox: '0 0 24 24',
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block' },
      }, children);
    }

    /** 站点图标：显式简笔/文字 > 内置站鲸鱼或官方 favicon > 首字兜底（绝不破图）。 */
    function SiteMark({ site, size }) {
      const edge = typeof size === 'number' && size > 0 ? size : 16;
      const view = resolveSiteIcon(site);
      const [broken, setBroken] = useState(false);
      useEffect(() => {
        setBroken(false);
      }, [view.mode, view.src, view.preset, view.text, view.color]);
      if (view.mode === 'builtin') return h(DeepSeekGlyph, { size: edge });
      if (view.mode === 'image' && !broken) {
        return h('img', {
          className: 'aiwa-site-img',
          src: view.src,
          width: edge,
          height: edge,
          alt: '',
          onError: () => setBroken(true),
        });
      }
      const color = view.color || defaultIconColor(site);
      return h('span', {
        className: 'aiwa-site-letter',
        style: {
          width: edge + 'px',
          height: edge + 'px',
          background: color,
          fontSize: Math.max(9, Math.round(edge * 0.52)) + 'px',
        },
        'aria-hidden': 'true',
      }, view.mode === 'preset'
        ? h(PresetGlyph, { name: view.preset, size: Math.round(edge * 0.66) })
        : (view.text || siteInitial(site && site.name)));
    }

    /** 左栏图标：站点标记 + 右下角状态点（灰=未加载 / 黄=进行中 / 绿=就绪 / 红=异常）。 */
    function makeSiteIcon(controller, site) {
      return function SiteIcon(owner) {
        // 版本号驱动重渲染：换图标时状态点字符串可能不变（同为 ready），
        // 直接 setStatus 会被 React 判等跳过，图标就停在旧值。
        const [, setVersion] = useState(0);
        useEffect(
          () => controller.host.subscribe(() => setVersion((value) => value + 1)),
          [controller, site.id],
        );
        const status = controller.host.statusOf(site.id);
        const edge = owner && typeof owner.size === 'number' && owner.size > 0 ? owner.size : 16;
        return h('span', { className: 'aiwa-site-icon' },
          h(SiteMark, { site, size: edge }),
          h('span', { className: 'aiwa-site-dot', 'data-state': status, 'aria-hidden': 'true' }),
        );
      };
    }

    function SetupGlyph({ size }) {
      const edge = typeof size === 'number' && size > 0 ? size : 16;
      return h('span', {
        className: 'aiwa-site-letter',
        style: {
          width: edge + 'px',
          height: edge + 'px',
          background: 'transparent',
          border: '1px dashed var(--dsw-alias-border-l2)',
          color: 'var(--dsw-alias-label-tertiary)',
          fontSize: Math.max(10, Math.round(edge * 0.6)) + 'px',
        },
        'aria-hidden': 'true',
      }, '+');
    }

    /** 站点面板：每站一个 key/组件；挂载时激活本站会话并开始几何同步。 */
    function makeSitePanel(controller, site) {
      return function SitePanel({ t }) {
        const host = controller.host;
        const [snapshot, setSnapshot] = useState(() => host.stateOf(site.id));
        const [note, setNote] = useState(null);
        const stageRef = useRef(null);
        const closeTimer = useRef(null);
        const bridge = useMemo(readBridge, []);
        const title = formatText(t('panelTitle'), site.name);

        useEffect(() => host.subscribe(() => setSnapshot(host.stateOf(site.id))), [host, site.id]);

        useEffect(() => {
          // 传站点对象而不是 id：会话闭包与左栏图标共用同一个对象，favicon 到达时原地更新即可。
          host.activateSite(site);
          const element = stageRef.current;
          if (!element) return undefined;
          return host.observePlaceholder(element);
        }, [host, site.id]);

        // 「关闭页面」要回会话：宿主导航会立刻卸载本面板，toast 必须先留在屏幕上再走。
        useEffect(() => () => {
          if (closeTimer.current) {
            clearTimeout(closeTimer.current);
            closeTimer.current = null;
          }
        }, []);

        useEffect(() => {
          if (!note) return undefined;
          const timer = setTimeout(() => setNote(null), note.tone === 'error' ? 3500 : 2200);
          return () => clearTimeout(timer);
        }, [note]);

        const showNote = (text, tone) => setNote({ text, tone });

        const onCopy = () => {
          copyText(site.url).then((ok) => showNote(ok ? t('copied') : t('copiedFailed'), ok ? 'ok' : 'error'));
        };
        const onClear = () => {
          controller.clearLogin();
          showNote(t('cleared'), 'ok');
        };

        const failed = snapshot.phase === 'failed';
        const manualRetry = failed || (snapshot.phase === 'crashed' && !!snapshot.stopped);
        const busy = snapshot.phase === 'starting' || snapshot.phase === 'loading';
        // 四色状态点：灰（未加载）/ 黄（进行中）/ 绿（就绪）/ 红（异常）。
        const status = host.statusOf(site.id);
        const closeDisabled = status === 'idle';
        const onClose = () => {
          if (closeDisabled) return;
          showNote(formatText(t('panelClosed'), site.name), 'ok');
          controller.releaseSite(site.id);
          if (closeTimer.current) clearTimeout(closeTimer.current);
          closeTimer.current = setTimeout(() => {
            closeTimer.current = null;
            controller.selectConversation();
          }, 800);
        };
        const protocol = bridge.protocol === null ? '' : ' · ' + t('protocol') + ' ' + String(bridge.protocol);
        const bridgeHint = bridge.status === 'ready' ? null
          : (bridge.status === 'mismatch' ? t('bridgeMismatch') : t('bridgeMissing')) + protocol;

        const phaseLine = snapshot.phase === 'starting'
          ? t('starting')
          : snapshot.phase === 'loading'
            ? (snapshot.restoring ? t('restoring') : formatText(t('siteLoading'), site.name))
            : snapshot.phase === 'crashed'
              ? (snapshot.stopped ? t('crashedStopped') : t('crashed'))
              : failed
                ? t('failed')
                : t('placeholderHint');
        const showCard = snapshot.phase !== 'ready';

        const steps = [];
        if (snapshot.phase === 'idle' || snapshot.phase === 'starting') {
          steps.push({ key: 'connect', state: 'current', label: t('stepConnect') });
          if (snapshot.hasSnapshot) steps.push({ key: 'restore', state: 'pending', label: t('stepRestore') });
          steps.push({ key: 'load', state: 'pending', label: t('stepLoad') });
        } else if (snapshot.phase === 'loading') {
          steps.push({ key: 'connect', state: 'done', label: t('stepConnect') });
          if (snapshot.hasSnapshot || snapshot.restoring) {
            steps.push({ key: 'restore', state: snapshot.restoring ? 'current' : 'done', label: t('stepRestore') });
          }
          steps.push({ key: 'load', state: snapshot.restoring ? 'pending' : 'current', label: t('stepLoad') });
        }

        return h('div', { className: 'aiwa-root' },
          h('style', null, CSS),
          h('div', { className: 'aiwa-toolbar' },
            h('span', { className: 'aiwa-brand' },
              h('span', { className: 'aiwa-dot', 'data-state': status, 'aria-hidden': 'true' }),
              h('span', { className: 'aiwa-title' }, title),
            ),
            snapshot.notice ? h('span', { className: 'aiwa-notice' }, t(snapshot.notice)) : null,
            h('span', { className: 'aiwa-toast', 'data-tone': note ? note.tone : 'ok', role: 'status', 'aria-live': 'polite' },
              note ? note.text : ''),
            h('span', { className: 'aiwa-spacer' }),
            h('button', { className: 'aiwa-btn', type: 'button', onClick: () => controller.refresh() }, t('refresh')),
            h('button', { className: 'aiwa-btn', type: 'button', onClick: () => controller.openExternal() }, t('openExternal')),
            h('button', { className: 'aiwa-btn', type: 'button', onClick: onCopy }, t('copyLink')),
            h('button', { className: 'aiwa-btn aiwa-btn-danger', type: 'button', onClick: onClear }, t('clearLogin')),
            h('span', { className: 'aiwa-toolbar-div', 'aria-hidden': 'true' }),
            h('button', {
              className: 'aiwa-btn',
              type: 'button',
              disabled: closeDisabled,
              title: closeDisabled ? t('panelCloseDisabled') : t('panelCloseHint'),
              'aria-label': closeDisabled ? t('panelCloseDisabled') : t('panelCloseHint'),
              onClick: onClose,
            },
              h('span', { className: 'aiwa-close-text' }, t('panelClose')),
              h('span', { className: 'aiwa-close-x', 'aria-hidden': 'true' }, '✕'),
            ),
          ),
          h('div', { className: 'aiwa-viewport' },
            h('div', { className: 'aiwa-stage', ref: stageRef, 'aria-hidden': 'true' }),
            showCard
              ? h('div', { className: 'aiwa-card' },
                h('div', {
                  className: 'aiwa-placeholder',
                  'data-state': failed ? 'failed' : 'loading',
                  role: 'status',
                  'aria-live': 'polite',
                },
                  h('div', { className: 'aiwa-mark' }, h(SiteMark, { site, size: 34 })),
                  h('div', { className: 'aiwa-placeholder-title' }, title),
                  h('div', { className: 'aiwa-phase', 'data-tone': failed ? 'error' : 'busy' }, phaseLine),
                  steps.length
                    ? h('ol', { className: 'aiwa-steps' },
                      steps.map((step) => h('li', { key: step.key, className: 'aiwa-step', 'data-state': step.state },
                        h('span', { className: 'aiwa-step-dot', 'aria-hidden': 'true' }),
                        h('span', null, step.label),
                      )),
                    )
                    : null,
                  failed && snapshot.error
                    ? h('div', { className: 'aiwa-hint aiwa-error' }, snapshot.error)
                    : null,
                  bridgeHint ? h('div', { className: 'aiwa-hint aiwa-hint-dim' }, bridgeHint) : null,
                  manualRetry
                    ? h('button', { className: 'aiwa-btn aiwa-btn-primary', type: 'button', onClick: () => controller.refresh() }, t('retry'))
                    : null,
                  busy ? h('div', { className: 'aiwa-progress', 'aria-hidden': 'true' }) : null,
                ),
              )
              : null,
          ),
        );
      };
    }

    /** 零启用时的空态面板。 */
    function SetupPanel({ t }) {
      return h('div', { className: 'aiwa-root' },
        h('style', null, CSS),
        h('div', { className: 'aiwa-toolbar' },
          h('span', { className: 'aiwa-brand' },
            h('span', { className: 'aiwa-dot', 'data-state': 'warn' }),
            h('span', { className: 'aiwa-title' }, t('emptyTitle')),
          ),
        ),
        h('div', { className: 'aiwa-viewport' },
          h('div', { className: 'aiwa-card' },
            h('div', { className: 'aiwa-placeholder', 'data-state': 'loading', role: 'status', 'aria-live': 'polite' },
              h('div', { className: 'aiwa-mark' }, h(SetupGlyph, { size: 34 })),
              h('div', { className: 'aiwa-placeholder-title' }, t('emptyTitle')),
              h('div', { className: 'aiwa-hint' }, t('emptyHint')),
            ),
          ),
        ),
      );
    }

    /** 图标选择器：简笔 8 个 / 文字 1–2 字 / 8 色 / 恢复官方图标。只在管理面板与设置页用（浮层安全）。 */
    function IconPicker({ t, site, onPick, onClose }) {
      const current = normalizeIcon(site && site.icon);
      const view = resolveSiteIcon(site);
      const [text, setText] = useState(current.kind === 'text' ? String(current.value || '') : '');
      const color = current.color || view.color || ICON_COLORS[0].value;
      const pickPreset = (preset) => onPick({ kind: 'preset', value: preset, color });
      const pickColor = (value) => {
        if (current.kind === 'preset' && ICON_PRESETS.indexOf(current.value) >= 0) {
          onPick({ kind: 'preset', value: current.value, color: value });
          return;
        }
        const chars = current.kind === 'text' && current.value
          ? String(current.value).slice(0, 2)
          : siteInitial(site && site.name);
        onPick({ kind: 'text', value: chars, color: value });
      };
      const applyText = () => {
        const value = String(text || '').trim().slice(0, 2);
        if (!value) return;
        onPick({ kind: 'text', value, color });
      };
      return h('div', { className: 'aiwa-picker' },
        h('div', { className: 'aiwa-picker-row' },
          h('span', { className: 'aiwa-picker-key' }, t('sitesIconPreset')),
          ICON_PRESETS.map((preset) => h('button', {
            key: preset,
            className: 'aiwa-picker-tile',
            type: 'button',
            title: preset,
            'aria-pressed': current.kind === 'preset' && current.value === preset ? 'true' : 'false',
            onClick: () => pickPreset(preset),
          }, h('span', {
            className: 'aiwa-site-letter',
            style: { width: '20px', height: '20px', background: color },
          }, h(PresetGlyph, { name: preset, size: 13 })))),
        ),
        h('div', { className: 'aiwa-picker-row' },
          h('span', { className: 'aiwa-picker-key' }, t('sitesIconText')),
          h('input', {
            className: 'aiwa-input',
            style: { maxWidth: '80px' },
            value: text,
            maxLength: 2,
            placeholder: siteInitial(site && site.name),
            onChange: (event) => setText(event.target.value),
            onBlur: applyText,
            onKeyDown: (event) => {
              if (event.key === 'Enter') applyText();
            },
          }),
          h('span', { className: 'aiwa-empty-hint' }, t('sitesIconTextHint')),
        ),
        h('div', { className: 'aiwa-picker-row' },
          h('span', { className: 'aiwa-picker-key' }, t('sitesIconColor')),
          ICON_COLORS.map((item) => h('button', {
            key: item.id,
            className: 'aiwa-swatch',
            type: 'button',
            style: { background: item.value },
            title: item.id,
            'aria-label': item.id,
            'aria-pressed': String(item.value).toLowerCase() === String(color).toLowerCase() ? 'true' : 'false',
            onClick: () => pickColor(item.value),
          })),
        ),
        h('div', { className: 'aiwa-picker-row' },
          h('span', { className: 'aiwa-icon-preview' }, h(SiteMark, { site, size: 20 }), t('sitesIcon')),
          h('span', { className: 'aiwa-spacer' }),
          h('button', {
            className: 'aiwa-btn',
            type: 'button',
            onClick: () => onPick({ kind: 'favicon' }),
          }, t('sitesIconReset')),
          h('button', { className: 'aiwa-btn', type: 'button', onClick: onClose }, t('close')),
        ),
      );
    }

    /** 站点编辑器：管理面板（wide）与设置页（compact）共用，只写一份增删改逻辑。 */
    function SitesEditor({ t, controller, compact }) {
      const [rows, setRows] = useState(() => controller.siteRows());
      const [form, setForm] = useState(null);
      const [expanded, setExpanded] = useState(null);
      const [iconFor, setIconFor] = useState(null);
      const [confirmId, setConfirmId] = useState(null);
      const [note, setNote] = useState(null);
      const [busyId, setBusyId] = useState('');
      const [keepAlive, setKeepAlive] = useState(() => readKeepAliveSetting() || 'all');
      const [limit, setLimit] = useState(() => readKeepAliveLimit());
      const confirmTimer = useRef(null);
      const refresh = () => {
        setRows(controller.siteRows());
        setLimit(readKeepAliveLimit());
      };

      useEffect(() => {
        const unsubscribe = controller.host.subscribe(refresh);
        // 快照时间/键数不进宿主状态，靠定时器补齐；1.5s 一次足够。
        const timer = setInterval(refresh, 1500);
        refresh();
        return () => {
          unsubscribe();
          clearInterval(timer);
          if (confirmTimer.current) clearTimeout(confirmTimer.current);
        };
      }, [controller]);

      useEffect(() => {
        if (!note) return undefined;
        const timer = setTimeout(() => setNote(null), note.tone === 'error' ? 3500 : 2600);
        return () => clearTimeout(timer);
      }, [note]);

      const showNote = (text, tone) => setNote({ text, tone });
      const reasonText = (reason) => {
        const keys = {
          invalidUrl: 'sitesUrlInvalid',
          dupUrl: 'sitesUrlDup',
          invalidName: 'sitesNameInvalid',
          dupName: 'sitesNameDup',
          limit: 'sitesLimit',
          builtin: 'sitesBuiltin',
          missing: 'sitesEmpty',
        };
        return t(keys[reason] || 'sitesUrlInvalid');
      };

      /** 两步删除：第一次点变红字，3 秒内再点才真删。 */
      const askDelete = (row) => {
        if (confirmId === row.site.id) {
          if (confirmTimer.current) clearTimeout(confirmTimer.current);
          confirmTimer.current = null;
          setConfirmId(null);
          const result = controller.dropSite(row.site.id);
          if (result.ok) showNote(formatText(t('sitesDeleted'), row.site.name), 'ok');
          else showNote(reasonText(result.reason), 'error');
          refresh();
          return;
        }
        setConfirmId(row.site.id);
        if (confirmTimer.current) clearTimeout(confirmTimer.current);
        confirmTimer.current = setTimeout(() => {
          confirmTimer.current = null;
          setConfirmId(null);
        }, 3000);
      };

      const startAdd = () => {
        if (rows.length >= SITES_LIMIT) {
          showNote(t('sitesLimit'), 'error');
          return;
        }
        setExpanded(null);
        setIconFor(null);
        setForm({ mode: 'add', id: '', name: '', url: '', error: null });
      };

      const startEdit = (row) => {
        if (row.site.builtin) return;
        setExpanded(null);
        setIconFor(null);
        setForm({ mode: 'edit', id: row.site.id, name: row.site.name, url: row.site.url, error: null });
      };

      const submitForm = () => {
        if (!form) return;
        const name = String(form.name || '').trim();
        const url = String(form.url || '').trim();
        const result = form.mode === 'add'
          ? controller.createSite({ name, url })
          : controller.patchSite(form.id, { name, url });
        if (!result.ok) {
          setForm(Object.assign({}, form, { error: reasonText(result.reason) }));
          return;
        }
        setForm(null);
        refresh();
        if (result.snapshotCleared) showNote(t('sitesUrlChange'), 'ok');
        else showNote(form.mode === 'add' ? formatText(t('sitesAdded'), name) : t('sitesSaved'), 'ok');
      };

      const toggleEnabled = (row) => {
        const result = controller.patchSite(row.site.id, { enabled: row.site.enabled === false });
        if (!result.ok) showNote(reasonText(result.reason), 'error');
        refresh();
      };

      const move = (row, delta) => {
        const result = controller.shiftSite(row.site.id, delta);
        if (!result.ok) showNote(reasonText(result.reason), 'error');
        refresh();
      };

      const pickIcon = (row, icon) => {
        const result = controller.setSiteIcon(row.site.id, icon);
        if (!result.ok) showNote(reasonText(result.reason), 'error');
        refresh();
      };

      const saveSnapshot = async (row) => {
        if (busyId) return;
        setBusyId(row.site.id);
        try {
          const snapshot = await controller.saveSnapshotOf(row.site.id);
          if (snapshot) showNote(t('settingsSavedOk'), 'ok');
          else showNote(row.loaded ? t('settingsNeedSignin') : t('sitesHintNeedsPanel'), 'error');
        } finally {
          setBusyId('');
          refresh();
        }
      };

      const clearSnapshot = (row) => {
        controller.clearSnapshotOf(row.site.id);
        showNote(t('settingsCleared'), 'ok');
        refresh();
      };

      const releasePage = (row) => {
        controller.releaseSite(row.site.id);
        refresh();
      };

      const changeKeepAlive = (value) => {
        controller.setKeepAlive(value);
        setKeepAlive(value);
        refresh();
      };

      const snapshotText = (row) => snapshotLineText(t, row.snapshot);
      const persistenceText = (row) => {
        if (row.persistence === 'ok') return t('loginPersistOk');
        if (row.persistence === 'no') return t('loginPersistNo');
        return t('loginPersistUnknown');
      };

      const loadedCount = rows.filter((row) => row.loaded).length;
      const atLimit = rows.length >= SITES_LIMIT;

      const formNode = () => {
        if (!form) return null;
        return h('div', { className: 'aiwa-site-form' },
          h('div', { className: 'aiwa-field' },
            h('span', { className: 'aiwa-field-key' }, t('sitesName')),
            h('input', {
              className: 'aiwa-input',
              value: form.name,
              maxLength: SITE_NAME_MAX,
              onChange: (event) => setForm(Object.assign({}, form, { name: event.target.value, error: null })),
            }),
          ),
          h('div', { className: 'aiwa-field' },
            h('span', { className: 'aiwa-field-key' }, t('sitesUrl')),
            h('input', {
              className: 'aiwa-input',
              value: form.url,
              placeholder: 'https://',
              onChange: (event) => setForm(Object.assign({}, form, { url: event.target.value, error: null })),
              onKeyDown: (event) => {
                if (event.key === 'Enter') submitForm();
              },
            }),
          ),
          form.mode === 'edit' ? h('div', { className: 'aiwa-empty-hint' }, t('sitesUrlChange')) : null,
          form.error ? h('div', { className: 'aiwa-sec-note', 'data-tone': 'error' }, form.error) : null,
          h('div', { className: 'aiwa-form-actions' },
            h('button', { className: 'aiwa-btn', type: 'button', onClick: () => setForm(null) }, t('sitesCancel')),
            h('button', { className: 'aiwa-btn aiwa-btn-primary', type: 'button', onClick: submitForm }, t('sitesSave')),
          ),
        );
      };

      const detailNode = (row) => {
        const site = row.site;
        const tone = row.persistence === 'ok' ? 'ok' : row.persistence === 'no' ? 'warn' : undefined;
        return h('div', { className: 'aiwa-site-detail' },
          h('span', { className: 'aiwa-site-detail-key' }, t('sitesUrl')),
          h('span', { className: 'aiwa-site-detail-val' }, site.url),
          h('span', { className: 'aiwa-site-detail-key' }, t('sitesHint')),
          h('span', { className: 'aiwa-site-detail-val' }, t(row.hints === 'preset' ? 'sitesHintPreset' : 'sitesHintGeneric')),
          h('span', { className: 'aiwa-site-detail-key' }, t('settingsSnapshot')),
          h('span', { className: 'aiwa-site-detail-val' }, snapshotText(row)),
          h('span', { className: 'aiwa-site-detail-key' }, t('settingsLoginPersist')),
          h('span', { className: 'aiwa-site-detail-val' }, h('span', { className: 'aiwa-pill', 'data-tone': tone }, persistenceText(row))),
          h('div', { className: 'aiwa-site-detail-actions' },
            h('button', {
              className: 'aiwa-btn',
              type: 'button',
              onClick: () => copyText(site.url).then((ok) => showNote(ok ? t('copied') : t('copiedFailed'), ok ? 'ok' : 'error')),
            }, t('settingsCopy')),
            h('button', {
              className: 'aiwa-btn aiwa-btn-primary',
              type: 'button',
              disabled: !row.loaded || busyId === site.id,
              title: row.loaded ? '' : t('sitesHintNeedsPanel'),
              onClick: () => saveSnapshot(row),
            }, t('settingsSaveNow')),
            h('button', {
              className: 'aiwa-btn aiwa-btn-danger',
              type: 'button',
              disabled: !row.snapshot,
              onClick: () => clearSnapshot(row),
            }, t('settingsClear')),
            h('button', {
              className: 'aiwa-btn',
              type: 'button',
              disabled: !row.loaded,
              onClick: () => releasePage(row),
            }, t('sitesRelease')),
          ),
        );
      };

      const snapshotBlock = h('div', { className: 'aiwa-block' },
        h('div', { className: 'aiwa-block-head' },
          h('span', { className: 'aiwa-block-title' }, t('settingsSnapshot')),
        ),
        rows.map((row) => h('div', { className: 'aiwa-snap-row', key: row.site.id },
          h('span', { className: 'aiwa-snap-name' }, row.site.name),
          h('span', {
            className: 'aiwa-pill',
            'data-tone': !row.snapshot ? 'warn' : row.snapshot.stale ? 'error' : 'ok',
          }, !row.snapshot ? t('settingsStatusMissing') : row.snapshot.stale ? t('settingsStatusStale') : t('settingsStatusSaved')),
          h('span', { className: 'aiwa-snap-meta' }, snapshotMetaText(t, row.snapshot)),
          h('button', {
            className: 'aiwa-mini-btn',
            type: 'button',
            disabled: !row.loaded || busyId === row.site.id,
            title: row.loaded ? '' : t('sitesHintNeedsPanel'),
            onClick: () => saveSnapshot(row),
          }, t('settingsSaveNow')),
          h('button', {
            className: 'aiwa-mini-btn',
            type: 'button',
            disabled: !row.snapshot,
            onClick: () => clearSnapshot(row),
          }, t('settingsClear')),
          h('button', {
            className: 'aiwa-mini-btn',
            type: 'button',
            disabled: !row.loaded,
            onClick: () => releasePage(row),
          }, t('sitesRelease')),
        )),
      );

      const keepAliveBlock = h('div', { className: 'aiwa-block' },
        h('div', { className: 'aiwa-block-head' },
          h('span', { className: 'aiwa-block-title' }, t('sitesKeepAlive')),
          h('select', {
            className: 'aiwa-select',
            value: keepAlive,
            onChange: (event) => changeKeepAlive(event.target.value),
          },
            h('option', { value: 'all' }, t('sitesKeepAliveAll')),
            h('option', { value: '2' }, t('sitesKeepAliveTwo')),
            h('option', { value: '1' }, t('sitesKeepAliveOne')),
          ),
          h('span', { className: 'aiwa-spacer' }),
          h('button', {
            className: 'aiwa-btn',
            type: 'button',
            disabled: !loadedCount,
            onClick: () => {
              controller.releaseAllSites();
              refresh();
            },
          }, t('sitesReleaseAll')),
        ),
        h('div', { className: 'aiwa-empty-hint' }, formatText(t('sitesLoaded'), loadedCount)),
        h('div', { className: 'aiwa-empty-hint' }, limit ? formatText(t('sitesKeepAliveLimited'), limit) : t('sitesKeepAliveAllNow')),
        loadedCount >= 6 ? h('div', { className: 'aiwa-empty-hint' }, formatText(t('sitesLoadedHint'), loadedCount)) : null,
        h('div', { className: 'aiwa-empty-hint' }, t('sitesKeepAliveNote')),
      );

      return h('div', { className: 'aiwa-editor', 'data-compact': compact ? 'true' : 'false' },
        h('div', { className: 'aiwa-editor-head' },
          compact ? null : h('span', { className: 'aiwa-editor-title' }, t('sites')),
          h('span', { className: 'aiwa-spacer' }),
          h('button', {
            className: 'aiwa-btn',
            type: 'button',
            disabled: atLimit,
            title: atLimit ? t('sitesLimit') : t('sitesAdd'),
            onClick: startAdd,
          }, t('sitesAdd')),
        ),
        note
          ? h('div', { className: 'aiwa-sec-note', 'data-tone': note.tone, role: 'status', 'aria-live': 'polite' }, note.text)
          : null,
        rows.length
          ? h('ul', { className: 'aiwa-site-list' },
            rows.map((row, index) => {
              const site = row.site;
              const builtin = site.builtin === true;
              const enabled = site.enabled !== false;
              const isConfirm = confirmId === site.id;
              return h('li', {
                key: site.id,
                className: 'aiwa-site-row',
                'data-enabled': enabled ? 'true' : 'false',
              },
                h('div', { className: 'aiwa-site-main' },
                  h('span', { className: 'aiwa-site-order' }, String(index + 1)),
                  h('button', {
                    className: 'aiwa-site-icon-btn',
                    type: 'button',
                    title: t('sitesIcon'),
                    'aria-label': t('sitesIcon'),
                    onClick: () => {
                      setIconFor(iconFor === site.id ? null : site.id);
                      setForm(null);
                    },
                  }, h(SiteMark, { site, size: 20 })),
                  h('div', { className: 'aiwa-site-id' },
                    h('span', { className: 'aiwa-site-name' },
                      h('span', { className: 'aiwa-site-name-text' }, site.name),
                      builtin ? h('span', { className: 'aiwa-pill' }, t('sitesBuiltin')) : null,
                    ),
                    h('span', { className: 'aiwa-site-host' }, row.host || site.url),
                  ),
                  h('button', {
                    className: 'aiwa-toggle',
                    type: 'button',
                    role: 'switch',
                    'aria-checked': enabled ? 'true' : 'false',
                    'aria-label': t(enabled ? 'sitesEnabled' : 'sitesDisabled'),
                    title: t(enabled ? 'sitesEnabled' : 'sitesDisabled'),
                    onClick: () => toggleEnabled(row),
                  }),
                  h('button', {
                    className: 'aiwa-mini-btn',
                    type: 'button',
                    disabled: index === 0,
                    title: t('sitesMoveUp'),
                    'aria-label': t('sitesMoveUp'),
                    onClick: () => move(row, -1),
                  }, '↑'),
                  h('button', {
                    className: 'aiwa-mini-btn',
                    type: 'button',
                    disabled: index === rows.length - 1,
                    title: t('sitesMoveDown'),
                    'aria-label': t('sitesMoveDown'),
                    onClick: () => move(row, 1),
                  }, '↓'),
                  builtin ? null : h('button', {
                    className: 'aiwa-mini-btn',
                    type: 'button',
                    onClick: () => startEdit(row),
                  }, t('sitesEdit')),
                  builtin ? null : h('button', {
                    className: isConfirm ? 'aiwa-mini-btn aiwa-mini-danger' : 'aiwa-mini-btn',
                    type: 'button',
                    onClick: () => askDelete(row),
                  }, isConfirm ? t('sitesDeleteConfirm') : t('sitesDelete')),
                  h('button', {
                    className: 'aiwa-mini-btn',
                    type: 'button',
                    'aria-expanded': expanded === site.id ? 'true' : 'false',
                    title: t('sitesDetails'),
                    'aria-label': t('sitesDetails'),
                    onClick: () => setExpanded(expanded === site.id ? null : site.id),
                  }, expanded === site.id ? '⌃' : '⌄'),
                ),
                expanded === site.id ? detailNode(row) : null,
                iconFor === site.id
                  ? h(IconPicker, {
                    t,
                    site,
                    onPick: (icon) => pickIcon(row, icon),
                    onClose: () => setIconFor(null),
                  })
                  : null,
                form && form.mode === 'edit' && form.id === site.id ? formNode() : null,
              );
            }),
          )
          : h('div', { className: 'aiwa-editor-empty' }, t('sitesEmpty')),
        form && form.mode === 'add' ? formNode() : null,
        compact ? null : snapshotBlock,
        compact ? null : keepAliveBlock,
      );
    }

    /** 站点管理面板：编辑器 + 登录快照块 + 保活块；「完成」回会话。 */
    function ManagePanel({ t, controller }) {
      return h('div', { className: 'aiwa-root' },
        h('style', null, CSS),
        h('div', { className: 'aiwa-toolbar' },
          h('span', { className: 'aiwa-brand' },
            h('span', { className: 'aiwa-dot', 'data-state': 'idle' }),
            h('span', { className: 'aiwa-title' }, t('manageTitle')),
          ),
          h('span', { className: 'aiwa-spacer' }),
          h('button', {
            className: 'aiwa-btn',
            type: 'button',
            onClick: () => controller.selectConversation(),
          }, t('sitesDone')),
        ),
        h('div', { className: 'aiwa-manage' },
          h(SitesEditor, { t, controller }),
        ),
      );
    }

    /**
     * 面板列表「更多」菜单里的入口行：打开站点管理面板。
     * 宿主给的 `onOpen(id)` 只对"可定制面板条目"生效（站点管理不在条目里），
     * 所以这里用 apply 提供的 openManage 直接走 layout.selectPanel。
     */
    function makeMoreMenuRow(t, openManage) {
      return function MoreMenuRow(props) {
        const onDismiss = props && typeof props.onDismiss === 'function' ? props.onDismiss : null;
        return h('button', {
          className: 'aiwa-menu-row',
          type: 'button',
          onClick: () => {
            if (openManage) openManage();
            if (onDismiss) onDismiss();
          },
        },
          h('span', { className: 'aiwa-menu-icon' }, h(SetupGlyph, { size: 16 })),
          h('span', null, t('menuManage')),
        );
      };
    }

    /** 快照 meta 文案：时间 · 键数 · cookie 数（状态由旁边的 pill 表达）。 */
    function snapshotMetaText(t, snapshot) {
      if (!snapshot) return t('sitesSnapshotEmpty');
      return (snapshot.savedAt ? formatStamp(snapshot.savedAt) : '—') + ' · '
        + formatText(t('sitesSnapshotMeta'), snapshot.keys, snapshot.cookies);
    }

    /** 快照一行的文案：状态 · 时间 · 键数 · cookie 数（只有计数，不含任何值）。 */
    function snapshotLineText(t, snapshot) {
      if (!snapshot) return t('sitesSnapshotEmpty');
      const status = snapshot.stale ? t('settingsStatusStale') : t('settingsStatusSaved');
      return status + ' · ' + snapshotMetaText(t, snapshot);
    }

    /**
     * 设置页（`settings.section`）：站点卡（compact 编辑器）、分站登录快照、桌面桥、诊断。
     * 只读 localStorage 与宿主状态；「立即保存」按站进行，不碰其它站的 lease。
     */
    function SettingsSection({ t, controller, openPanel, openManager, close }) {
      const [rows, setRows] = useState(() => controller.siteRows());
      const [diag, setDiag] = useState(() => controller.diagnostics());
      const [entries, setEntries] = useState(() => controller.logs(LOG_SHOW));
      const [busyId, setBusyId] = useState('');
      const [note, setNote] = useState(null);
      const bridge = useMemo(readBridge, []);

      useEffect(() => {
        const refresh = () => {
          setRows(controller.siteRows());
          setDiag(controller.diagnostics());
          setEntries(controller.logs(LOG_SHOW));
        };
        const unsubscribe = controller.host.subscribe(refresh);
        // 快照时间/键数不进宿主状态，靠定时器刷新；设置页打开时 1.5s 一次足够。
        const timer = setInterval(refresh, 1500);
        window.addEventListener('focus', refresh);
        refresh();
        return () => {
          unsubscribe();
          clearInterval(timer);
          window.removeEventListener('focus', refresh);
        };
      }, [controller]);

      useEffect(() => {
        if (!note) return undefined;
        const timer = setTimeout(() => setNote(null), note.tone === 'error' ? 3500 : 2600);
        return () => clearTimeout(timer);
      }, [note]);

      const showNote = (text, tone) => setNote({ text, tone });

      const onOpen = () => {
        if (typeof openPanel === 'function') openPanel();
        if (typeof close === 'function') close();
      };
      const onOpenManager = () => {
        if (typeof openManager === 'function') openManager();
        if (typeof close === 'function') close();
      };
      const onSaveOf = async (row) => {
        if (busyId) return;
        setBusyId(row.site.id);
        try {
          const snapshot = await controller.saveSnapshotOf(row.site.id);
          if (snapshot) showNote(t('settingsSavedOk'), 'ok');
          else showNote(row.loaded ? t('settingsNeedSignin') : t('sitesHintNeedsPanel'), 'error');
        } finally {
          setBusyId('');
          setRows(controller.siteRows());
        }
      };
      const onClearOf = (row) => {
        controller.clearSnapshotOf(row.site.id);
        setRows(controller.siteRows());
        showNote(t('settingsCleared'), 'ok');
      };
      const onCopyDiag = () => {
        copyText(buildDiagnosticReport(diag, entries)).then((ok) => showNote(ok ? t('diagCopied') : t('copiedFailed'), ok ? 'ok' : 'error'));
      };
      const onClearLogs = () => {
        controller.clearLogs();
        setEntries(controller.logs(LOG_SHOW));
        showNote(t('diagCleared'), 'ok');
      };

      const diagTone = diag.phase === 'ready' && !diag.stale && !diag.stopped ? 'ok'
        : (diag.stopped || diag.phase === 'failed' || diag.phase === 'unavailable') ? 'error' : 'warn';
      const diagSnapshotText = (!diag.hasSnapshot ? t('settingsStatusMissing')
        : (diag.stale ? t('settingsStatusStale') : t('settingsStatusSaved')) + ' · ' + String(diag.keys));
      const bridgeText = (bridge.status === 'ready' ? t('settingsBridgeOk')
        : bridge.status === 'mismatch' ? t('bridgeMismatch') : t('settingsBridgeDown'))
        + (bridge.protocol === null ? '' : ' · ' + t('protocol') + ' ' + String(bridge.protocol));
      const activeRow = rows.find((row) => row.site.id === diag.activeSite) || null;
      const activeText = diag.activeSite
        ? (activeRow ? activeRow.site.name + ' · ' + diag.activeSite : diag.activeSite)
        : '—';

      const row = (key, value, mono) => h('div', { className: 'aiwa-sec-row', key },
        h('span', { className: 'aiwa-sec-key' }, key),
        h('span', { className: mono ? 'aiwa-sec-val aiwa-sec-mono' : 'aiwa-sec-val' }, value),
      );

      return h('div', { className: 'aiwa-sec' },
        h('style', null, CSS),
        h('div', { className: 'aiwa-sec-head' },
          h('div', { className: 'aiwa-sec-title' }, t('appName')),
          h('div', { className: 'aiwa-sec-desc' }, t('appDesc')),
        ),
        h('div', {
          className: 'aiwa-sec-note',
          'data-tone': note ? note.tone : 'ok',
          role: 'status',
          'aria-live': 'polite',
          style: { minHeight: '18px' },
        }, note ? note.text : ''),
        h('div', { className: 'aiwa-sec-card' },
          h('div', { className: 'aiwa-sec-card-head' },
            h('span', { className: 'aiwa-sec-card-title' }, t('settingsTarget')),
            h('span', { className: 'aiwa-spacer' }),
            h('button', { className: 'aiwa-btn aiwa-btn-primary', type: 'button', onClick: onOpen }, t('settingsOpen')),
          ),
          h('div', { className: 'aiwa-sec-note' }, t('settingsTargetValue')),
        ),
        h('div', { className: 'aiwa-sec-card' },
          h('div', { className: 'aiwa-sec-card-head' },
            h('span', { className: 'aiwa-sec-card-title' }, t('sites')),
            h('span', { className: 'aiwa-spacer' }),
            h('button', { className: 'aiwa-btn', type: 'button', onClick: onOpenManager }, t('sitesOpenManager')),
          ),
          h(SitesEditor, { t, controller, compact: true }),
        ),
        h('div', { className: 'aiwa-sec-card' },
          h('div', { className: 'aiwa-sec-card-head' },
            h('span', { className: 'aiwa-sec-card-title' }, t('settingsSnapshot')),
          ),
          rows.length
            ? rows.map((item) => h('div', { className: 'aiwa-snap-row', key: item.site.id },
              h('span', { className: 'aiwa-snap-name' }, item.site.name),
              h('span', {
                className: 'aiwa-pill',
                'data-tone': !item.snapshot ? 'warn' : item.snapshot.stale ? 'error' : 'ok',
              }, !item.snapshot ? t('settingsStatusMissing')
                : item.snapshot.stale ? t('settingsStatusStale') : t('settingsStatusSaved')),
              h('span', { className: 'aiwa-snap-meta' }, snapshotMetaText(t, item.snapshot)),
              h('button', {
                className: 'aiwa-mini-btn',
                type: 'button',
                disabled: !item.loaded || busyId === item.site.id,
                title: item.loaded ? '' : t('sitesHintNeedsPanel'),
                onClick: () => onSaveOf(item),
              }, t('settingsSaveNow')),
              h('button', {
                className: 'aiwa-mini-btn',
                type: 'button',
                disabled: !item.snapshot,
                onClick: () => onClearOf(item),
              }, t('settingsClear')),
            ))
            : h('div', { className: 'aiwa-sec-note' }, t('sitesEmpty')),
        ),
        h('div', { className: 'aiwa-sec-card' },
          h('div', { className: 'aiwa-sec-card-head' },
            h('span', { className: 'aiwa-sec-card-title' }, t('settingsBridge')),
            h('span', { className: 'aiwa-spacer' }),
            h('span', { className: 'aiwa-pill', 'data-tone': bridge.status === 'ready' ? 'ok' : 'warn' }, bridgeText),
          ),
        ),
        h('div', { className: 'aiwa-sec-card' },
          h('div', { className: 'aiwa-sec-card-head' },
            h('span', { className: 'aiwa-sec-card-title' }, t('settingsDiagnostics')),
            h('span', { className: 'aiwa-spacer' }),
            h('span', { className: 'aiwa-pill', 'data-tone': diagTone }, diag.phase),
          ),
          row(t('diagSite'), activeText),
          row(t('diagLoaded'), String(diag.loaded || 0)),
          row(t('diagLease'), diag.lease || '—', true),
          row(t('diagHost'), diag.host || '—', true),
          row(t('diagBackfill'), diag.backfill + (diag.stopped ? ' · stopped' : '')),
          row(t('diagCrashes'), String(diag.crashes) + (diag.suspended ? ' · suspended' : '')),
          row(t('diagSnapshotState'), diagSnapshotText),
          h('div', { className: 'aiwa-sec-actions' },
            h('button', { className: 'aiwa-btn', type: 'button', onClick: onCopyDiag }, t('diagCopy')),
            h('button', {
              className: 'aiwa-btn',
              type: 'button',
              disabled: !entries.length,
              onClick: onClearLogs,
            }, t('diagClear')),
          ),
          h('div', { className: 'aiwa-diag-logs', role: 'log' },
            entries.length
              ? entries.map((entry, index) => h('div', {
                key: index,
                className: 'aiwa-diag-line',
                'data-level': entry.level,
              },
                h('span', { className: 'aiwa-diag-time' }, formatClock(entry.ts)),
                h('span', { className: 'aiwa-diag-text' }, entry.text),
              ))
              : h('div', { className: 'aiwa-sec-note' }, t('diagEmpty')),
          ),
        ),
        h('div', { className: 'aiwa-sec-card' },
          h('div', { className: 'aiwa-sec-card-head' },
            h('span', { className: 'aiwa-sec-card-title' }, t('settingsLimits')),
          ),
          h('ul', { className: 'aiwa-sec-list' },
            h('li', null, t('settingsLimit1')),
            h('li', null, t('settingsLimit2')),
            h('li', null, t('settingsLimit3')),
            h('li', null, t('settingsLimit4')),
            h('li', null, t('settingsLimitMulti1')),
            h('li', null, t('settingsLimitMulti2')),
          ),
        ),
      );
    }

    /** 工具栏与宿主共用的控制器：会话管理器在 apply 时创建一次，随插件生命周期释放。 */
    function createController() {
      let host = null;
      const controller = {
        host: null,
        /** 当前站点 id（面板与设置页都按它取状态与快照）。 */
        activeSite() {
          return host.activeSite();
        },
        /** 站点表（设置页与管理面板共用）。 */
        listSites() {
          return readSites().sites;
        },
        /** 编辑器一行：站点定义 + 主机 + 状态点 + 是否已加载 + 快照摘要 + 登录能力。 */
        siteRows() {
          return readSites().sites.map((site) => ({
            site,
            host: normalizeSiteUrl(site.url).host || '',
            status: host.statusOf(site.id),
            loaded: host.isLoaded(site.id),
            snapshot: snapshotSummaryOf(site.id),
            persistence: loginPersistenceOf(site),
            hints: loginHintKindOf(site),
          }));
        },
        /** 增站：写表并同步左栏/面板注册。 */
        createSite(input) {
          const result = addSite(readSites(), input);
          if (result.ok) {
            writeSites(result.table);
            this.syncSites();
          }
          return result;
        },
        /** 改站：写表并同步；改了地址就清该站快照；停用则顺手释放页面。 */
        patchSite(siteId, patch) {
          const result = updateSite(readSites(), siteId, patch);
          if (result.ok) {
            writeSites(result.table);
            if (result.snapshotCleared) clearSnapshotOf(siteId);
            if (result.site && result.site.enabled === false) host.release(siteId);
            this.syncSites();
          }
          return result;
        },
        /** 改图标：写表并重注册左栏/面板，让新图标立即生效。 */
        setSiteIcon(siteId, icon) {
          const result = updateSite(readSites(), siteId, { icon });
          if (result.ok) {
            writeSites(result.table);
            this.syncSites();
          }
          return result;
        },
        /**
         * favicon 到达：只写站点表；用户显式设置的图标优先（不覆盖 preset/text）。
         * 同时原地更新闭包里的站点对象，避免为一个图标重注册左栏行。
         */
        rememberFavicon(siteRef, url) {
          const href = pickFavicon(url);
          if (!href || !siteRef || !siteRef.id) return false;
          const current = readSites().sites.find((site) => site.id === siteRef.id);
          if (!current) return false;
          const icon = normalizeIcon(current.icon);
          if (icon.kind !== 'favicon') return false;
          if (icon.value === href) return false;
          const result = updateSite(readSites(), current.id, { icon: { kind: 'favicon', value: href } });
          if (!result.ok) return false;
          writeSites(result.table);
          const saved = result.table.sites.find((site) => site.id === current.id);
          siteRef.icon = saved ? saved.icon : { kind: 'favicon', value: href };
          log('log', '[aiwa] favicon captured; site=%s', current.id);
          return true;
        },
        /** 删站：写表、释放页面、清快照并同步（顺序保证面板卸载时不会再把快照写回来）。 */
        dropSite(siteId) {
          const result = removeSite(readSites(), siteId);
          if (result.ok) {
            writeSites(result.table);
            host.release(siteId);
            clearSnapshotOf(siteId);
            this.syncSites();
          }
          return result;
        },
        /** 排序：改 order 后同步左栏。 */
        shiftSite(siteId, delta) {
          const result = moveSite(readSites(), siteId, delta);
          if (result.ok) {
            writeSites(result.table);
            this.syncSites();
          }
          return result;
        },
        /** 保活设置（显式值或 ''）与生效上限（0 不限）。 */
        keepAliveSetting() {
          return readKeepAliveSetting();
        },
        keepAliveLimit() {
          return readKeepAliveLimit();
        },
        setKeepAlive(value) {
          return host.setKeepAlive(value);
        },
        /** 释放单个/全部站点的页面（登录快照保留）。 */
        releaseSite(siteId) {
          return host.release(siteId);
        },
        releaseAllSites() {
          host.releaseAll();
        },
        /** 指定站点的立即保存；未加载/未登录时返回 null，原因由调用方按 loaded 判定。 */
        saveSnapshotOf(siteId) {
          return host.collectSnapshotOf(siteId);
        },
        clearSnapshotOf(siteId) {
          host.clearSiteSnapshot(siteId);
        },
        /** 由 apply 注入：重建左栏行与每站面板注册。 */
        syncSites() {},
        /** 由 apply 注入：切回会话面板。 */
        selectConversation() {},
        /** 设置页诊断卡：状态摘要 + 最近日志；两者都只读。 */
        diagnostics() {
          return host.diagnostics();
        },
        logs(count) {
          return host.logEntries(count);
        },
        clearLogs() {
          host.clearLogs();
        },
        clearLogin() {
          host.clearSnapshot();
        },
        refresh() {
          host.reload();
        },
        openExternal() {
          // 管理器按当前站点选目标；不传 URL，避免把内置站地址硬塞给其它站。
          host.openExternal();
        },
      };
      host = createHostManager({ onFavicon: (site, url) => controller.rememberFavicon(site, url) });
      controller.host = host;
      return controller;
    }

    return {
      inject: ['slots', 'layout', 'locale'],
      // 纯函数出口，供 `node --test` 使用；宿主只读 inject/apply，忽略未知字段。
      __test: {
        zh,
        en,
        GUEST_PROBE_SCRIPT,
        GUEST_COLLECT_SCRIPT,
        buildProbeScript,
        buildCollectScript,
        buildInjectScript,
        LOGIN_HINTS,
        siteLoginHints,
        loginHintKindOf,
        loginPersistenceOf,
        LOGIN_PERSISTENCE,
        ICON_PRESETS,
        ICON_COLORS,
        normalizeIcon,
        resolveSiteIcon,
        pickFavicon,
        formatText,
        siteInitial,
        siteHue,
        normalizeKeepAliveSetting,
        readKeepAliveSetting,
        writeKeepAliveSetting,
        SITE_TABLE_VERSION,
        SITE_NAME_MAX,
        SITES_LIMIT,
        builtinSite,
        migrateSites,
        readSites,
        writeSites,
        addSite,
        updateSite,
        removeSite,
        moveSite,
        sitesForSidebar,
        readKeepAliveLimit,
        decideEvictions,
        normalizeSiteUrl,
        validateSiteName,
        slugSiteId,
        readSnapshotOf,
        writeSnapshotOf,
        clearSnapshotOf,
        markStaleOf,
        snapshotSummaryOf,
        readSnapshotSite,
        writeSnapshotSite,
        markSnapshotStale,
        redactLog,
        formatLog,
        formatClock,
        formatTime,
        formatStamp,
        formatSize,
        countCookies,
        probeVerdict,
        snapshotHasTokenKey,
        needsProbeRetry,
        decideCrashRestart,
        shouldStart,
        isAbortedNavigation,
        readBridge,
        buildDiagnosticReport,
        createLogRing,
      },
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'aiwa: dictionaries');
        const t = ctx.locale.bind(NS);
        const controller = createController();
        const bridgeInfo = readBridge();
        const registered = new Map();
        let setupEntry = null;

        controller.selectConversation = () => {
          try {
            ctx.layout.selectPanel(null);
          } catch (error) {
            log('warn', '[aiwa] select conversation failed', error && error.message);
          }
        };

        /** 直接选中某个主面板（宿主 `onOpen` 只认左栏条目，管理面板要用这条路径）。 */
        const openPanelById = (panelId) => {
          try {
            ctx.layout.selectPanel(panelId);
            return true;
          } catch (error) {
            log('warn', '[aiwa] select panel failed: %s', error && error.message);
            return false;
          }
        };

        // TEMP(dev) 调试出口已在 P3 验证后移除：宿主 onOpen 只认左栏条目，
        // 管理面板改由 openPanelById 直接 selectPanel（见上方 More 菜单注册）。

        const currentPanelId = () => {
          try {
            const info = ctx.layout.panelInfo;
            if (info && typeof info.getSnapshot === 'function') return info.getSnapshot().activePanelId;
          } catch (error) {
            return null;
          }
          return null;
        };

        /** 每站一份注册：左栏行 + 主面板；disposer 存起来供停用/删除时注销。 */
        function registerSite(site) {
          const panelId = panelIdOf(site.id);
          const entry = {
            panelId,
            site,
            name: site.name,
            order: site.order,
            icon: JSON.stringify(normalizeIcon(site.icon)),
          };
          entry.sidebar = ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist',
            id: panelId,
            order: 50 + site.order,
            label: () => site.name,
            locale: NS,
          }, makeSiteIcon(controller, site))), 'aiwa: sidebar ' + site.id);
          entry.main = ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main',
            key: panelId,
            locale: NS,
            inject: () => ({ controller, site }),
          }, makeSitePanel(controller, site))), 'aiwa: panel ' + site.id);
          return entry;
        }

        function unregisterSite(siteId, switchAway) {
          const entry = registered.get(siteId);
          if (!entry) return;
          registered.delete(siteId);
          // 选中态指向即将消失的面板时先切回会话，避免宿主选中不存在的 key。
          if (switchAway && currentPanelId() === entry.panelId) controller.selectConversation();
          try {
            entry.sidebar();
          } catch (error) {
            // 已由 ctx 注销。
          }
          try {
            entry.main();
          } catch (error) {
            // 已由 ctx 注销。
          }
        }

        /** 零启用时的一行空态入口 + 空态面板。 */
        function registerSetup() {
          if (setupEntry) return;
          const panelId = panelIdOf('setup');
          const entry = { panelId };
          entry.sidebar = ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist',
            id: panelId,
            order: 50,
            label: () => t('emptyTitle'),
            locale: NS,
          }, SetupGlyph)), 'aiwa: setup row');
          entry.main = ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main',
            key: panelId,
            locale: NS,
          }, SetupPanel)), 'aiwa: setup panel');
          setupEntry = entry;
        }

        function unregisterSetup() {
          if (!setupEntry) return;
          const entry = setupEntry;
          setupEntry = null;
          if (currentPanelId() === entry.panelId) controller.selectConversation();
          try {
            entry.sidebar();
          } catch (error) {
            // 已由 ctx 注销。
          }
          try {
            entry.main();
          } catch (error) {
            // 已由 ctx 注销。
          }
        }

        /** 站点表变更后重建注册：新增、移除、改名、改顺序都由它收敛。 */
        function syncSites() {
          let sites = [];
          try {
            sites = sitesForSidebar(readSites());
          } catch (error) {
            log('warn', '[aiwa] read sites failed', error && error.message);
            return;
          }
          const wanted = new Set(sites.map((site) => site.id));
          for (const id of [...registered.keys()]) {
            if (!wanted.has(id)) unregisterSite(id, true);
          }
          for (const site of sites) {
            const entry = registered.get(site.id);
            const icon = JSON.stringify(normalizeIcon(site.icon));
            if (entry && (entry.name !== site.name || entry.order !== site.order)) {
              // 改名/换序需要重注册（标签与排序由宿主投影）；换图标不需要。
              unregisterSite(site.id, false);
            }
            const current = registered.get(site.id);
            if (current && current.icon !== icon) {
              // 只换图标：原地更新闭包里的站点对象，避免重注册正在查看的面板。
              current.icon = icon;
              current.site.icon = normalizeIcon(site.icon);
              controller.host.notify();
            }
            if (!registered.has(site.id)) registered.set(site.id, registerSite(site));
          }
          if (sites.length === 0) registerSetup();
          else unregisterSetup();
        }
        controller.syncSites = syncSites;

        // 站点管理面板：P3 只读列表，P4 接编辑/排序/图标。
        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: MANAGE_PANEL_ID,
          locale: NS,
          inject: () => ({ controller }),
        }, ManagePanel)), 'aiwa: manage panel');

        // 面板列表的「更多」菜单：入口行打开站点管理面板。
        ctx.effect(() => ctx.slots.inject('sidebar.panellist.actions', () => ctx.slots.register({
          name: 'sidebar.panellist.actions',
          id: MANAGE_PANEL_ID,
          order: 10,
          locale: NS,
        }, makeMoreMenuRow(t, () => openPanelById(MANAGE_PANEL_ID)))), 'aiwa: more menu row');

        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'ai-webapps-host',
          order: 60,
          locale: NS,
          inject: () => ({ controller }),
        }, HostOverlay)), 'aiwa: guest host');

        const openPanel = () => {
          try {
            const sites = sitesForSidebar(readSites());
            ctx.layout.selectPanel(sites.length ? panelIdOf(sites[0].id) : panelIdOf('setup'));
          } catch (error) {
            log('warn', '[aiwa] open panel from settings failed', error && error.message);
          }
        };

        const openManager = () => openPanelById(MANAGE_PANEL_ID);

        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: NS,
          order: 55,
          label: () => t('appName'),
          locale: NS,
          inject: () => ({ controller, openPanel, openManager }),
        }, SettingsSection)), 'aiwa: settings section');

        // dsh 0.2.2 起有独立的导航图标位；宿主不声明该槽时 inject 只是等待，不报错。
        ctx.effect(() => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: NS,
        }, (owner = {}) => h(DeepSeekGlyph, { size: owner.size ?? 16 }))), 'aiwa: settings nav icon');

        // 插件卸载 / HMR：释放 lease、移除容器、断开观察者。
        ctx.effect(() => () => controller.host.dispose(), 'aiwa: guest lifetime');

        // 动态注册的收尾：插件卸载时把每站的左栏行与面板一起注销（不动选中态）。
        ctx.effect(() => () => {
          for (const id of [...registered.keys()]) unregisterSite(id, false);
          unregisterSetup();
        }, 'aiwa: dynamic slots');

        // T13：只在页面本次运行的首次 apply 生效；插件 HMR 重载不应把正在看面板的用户踢回会话。
        if (!globalThis.__aiwaStartupGuarded) {
          globalThis.__aiwaStartupGuarded = true;
          ctx.effect(() => {
            try {
              const active = currentPanelId();
              if (typeof active === 'string' && active.indexOf(NS + ':') === 0) {
                log('log', '[aiwa] active panel was ours (%s); back to conversation', active);
                ctx.layout.selectPanel(null);
              }
            } catch (error) {
              log('warn', '[aiwa] startup panel guard failed', error && error.message);
            }
          }, 'aiwa: startup panel guard');
        }

        syncSites();
        log('log', '[aiwa] client ready; bridge=%s protocol=%s sites=%d',
          bridgeInfo.ready ? 'ok' : 'unavailable',
          bridgeInfo.protocol === null ? 'n/a' : String(bridgeInfo.protocol),
          registered.size);
      },
    };
  },
});
