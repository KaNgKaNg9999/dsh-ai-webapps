# 架构（Architecture）

> 状态：定稿（2026-11-26）｜最后更新：2026-11-27（V2 多站点 P1–P4：站点表 v2、会话工厂、槽位与左栏、界面）
> 只记录已确认的决策；被否方案与原因一并记录。V2 的设计细节见 `v2-multi-site.md`，本文只写架构与已落地事实。

## 技术栈

- 纯 JavaScript（无构建、无第三方依赖）的 DSH bundle：Client 半区全部逻辑在 `client.js`，Host 半区是空壳 `index.js`（`export function apply() {}`）。
- React 由宿主 `window.__ModuleLoader__` 提供（`require('react')`），禁止 `require` 任何 `@deepseek-ai/*` Client 包。
- 依赖 DSH `0.2.2-rc.5` 的公开 Slot 契约：
  - `sidebar.panellist`（每站一行；注册只有 `id/order/label`，图标组件只收 `{size, active}`）；
  - `sidebar.panellist.actions`（「··· 更多」菜单里的一行；`onOpen(id)` 只认左栏条目，管理面板改走 `ctx.layout.selectPanel`）；
  - `main`（每站一个 keyed 面板 + 一个 `ai-webapps:manage` 管理面板）；
  - `settings.section` + `settings.section.icon`（设置分区与导航图标，后者是 0.2.2 新增的独立图标位）；
  - `shell.overlay`（frame 级常驻浮层，承载全部 guest）。
- 依赖 Desktop 内部桥：`globalThis.dshDesktop`（`protocolVersion: 1`）的 `browser` 子 API——`acquire(workspace) → {lease, partition}` / `release(lease) → Promise` / `onOpenRequested(lease, cb) → 取消订阅`；协议版本看 `dshDesktop.protocolVersion`。
- 引导约束：`<webview>` 首次挂载必须带 `src="about:blank#<lease>"` + `partition="<partition>"`（`name=<lease>`），`dom-ready` 后才 `loadURL`；窗口打开经 `onOpenRequested` 交给系统浏览器。

## 模块与数据流

```
[站点表] dsh-ai-webapps.sites.v1  {version:2, sites:[{id,name,url,order,enabled,builtin,icon}]}
   │ readSites()（首次读取就地迁移 v1 → v2）/ addSite / updateSite / removeSite / moveSite
   │ sitesForSidebar() = 启用项按 order
   ▼
[apply] syncSites()  ← controller.createSite / patchSite / setSiteIcon / dropSite / shiftSite
   ├─ 每站 1 份注册：sidebar.panellist(id='ai-webapps:<id>', 图标+状态点)
   │                  main(key='ai-webapps:<id>')
   ├─ 零启用：sidebar.panellist(id='ai-webapps:setup', '+') + main(空态卡)
   └─ 固定注册：main('ai-webapps:manage') / sidebar.panellist.actions / settings.section(+icon) / shell.overlay
   ▼
[左栏行] 点击 → 宿主 selectPanel('ai-webapps:<id>')
   ▼
[主面板] 每站一个组件：工具栏（状态点 / 站名插值 / 刷新 / 系统浏览器 / 复制 / 清除登录 / ┊ 关闭页面）
   └─ 占位 div（只提供几何）
                 │ getBoundingClientRect + ResizeObserver
                 ▼
[会话管理器] createHostManager()
   ├─ Map<siteId, session>；容器仍是 shell.overlay 唯一节点
   ├─ activateSite()：懒创建会话、按最近使用淘汰（keepalive）、容器几何与显隐统一算
   ├─ 每站 session = createHost({site, onFavicon})
   │    └─ <webview name=lease partition=… allowpopups src=about:blank#lease>
   │         ├─ 首次可见：bridge.acquire → attach → loadURL
   │         ├─ dom-ready：快照探测 → 需要则注入 + reload（每 lease 仅一次）
   │         ├─ 事件：console-message / did-fail-load / render-process-gone / page-title-updated / page-favicon-updated
   │         └─ 崩溃：release 旧 lease → 重新 acquire → 重建 webview（背景站只释放，切回时重建并回填）
   └─ release(siteId) / releaseAll()：删元素、释放 lease、清最近使用；登录快照保留
[设置] settings.section(id='ai-webapps')：面板位置、站点卡（compact 编辑器）、分站登录快照、桌面桥、诊断（当前站点/已加载/摘要/日志/复制/清空）、已知限制
```

关键约束（已从 DSH 源码与真机确认）：

- 主进程 `will-attach-webview` 校验 lease 与 partition，**每个 lease 只允许 attach 一次**；webview 一旦创建就不能移动/脱离 document，宿主容器必须常驻，显隐只改 `visibility`/`pointer-events`（多站时逐元素设置）。
- 引导文档 `about:blank#<lease>` 先 attach，`dom-ready` 后主进程才认领 lease，之后才允许 `loadURL`。
- `dom-ready` 对引导文档与站点文档各触发一次：目标导航每 guest 只发一次；`ERR_ABORTED (-3)` 视为旧导航被重定向取代。
- `shell.overlay` 是 frame 内 `.overlayLayer`（`absolute; inset:0; z-index:20; pointer-events:none`）；其直接子元素被全局 CSS 设为 `pointer-events:auto`，容器显隐必须用**内联**样式覆盖。
- 宿主对 `sidebar.panellist` 的注册没有 badge/菜单字段；行是宿主渲染的按钮，我们只有 16px 图标格 → 状态点自己画在图标上，整行右键菜单做不到（图标右键不弹宿主菜单，自制菜单需扩展 target family，属 V2.1）。

## 数据与存储

- `dsh-ai-webapps.sites.v1`（DSH 页面 localStorage）：站点表 `{version:2, sites:[{id,name,url,order,enabled,builtin,icon}]}`。**不换键**，v1 表首次读取就地迁移并写回；内置 `deepseek` 恒存在且排第一，名称与 URL 复原为官方值；无效条目丢弃并计 `dropped`。
- 图标 `icon = {kind:'favicon'|'preset'|'text'|'upload', value?, color?}`：`favicon` 存官方图标地址（站点加载时抓，失败退回首字）；`preset` 存简笔 id；`text` 存 1–2 字。图标只进站点表，不进登录快照。
- `dsh-ai-webapps.snapshot.v1`（DSH 页面 localStorage）：按站点 id 存的登录快照 `{version:1, sites:{<id>:{savedAt,url,stale,truncated,skipped,cookie,localStorage:{…}}}}`；采集时单值 >64KB 跳过、总量 >512KB 截断；**不含 IndexedDB**。
- `dsh-ai-webapps.keepalive.v1`：页面保活设置（`all` / `4` / `2` / `1`，缺省走机器内存默认；≤4 GB 默认 2）。
- 采集时机：`did-finish-load` 后 1.5s、`visibilitychange→hidden`、面板切走、每 20s 轮询、面板/管理面板「立即保存」。
- 回填：每个 guest 生命周期内只回填一次；回填后仍落在登录路径或 token 键消失 → 快照标 `stale`，停止回填并在面板提示重登。**宽松快照例外**：快照里本来就没有该站 token 键时（自定义站的通用采集），恢复后不按「token 丢失」判失效，否则每次打开都误报。
- 分区：统一 workspace key `ai-webapps:shared`（T12 保持）；默认内存分区（退出即丢），持久化完全由快照承担。同域多站共享 cookie 罐。

## 可观测性（诊断）

打包版宿主 DevTools 打不开（`应用 → 开发者工具` 可点但无窗口，`Ctrl+Shift+I` 无反应），`[aiwa]` 转发日志因此「正确但没人看得到」。补救是页面内诊断，不引入任何 Host 能力。

- **缓冲**：内存环形队列 200 条，`{ ts, level, scope, text, site? }`；站点来源的日志带 `site` 字段与前缀 `[aiwa][site:<id>]`；超限丢最旧，不落盘、不跨刷新保留。
- **唯一入口**：`log()` / `logAt(siteId, …)` 同时写 console 与缓冲；guest 的 `console-message` 也经它（`scope='guest'`）。
- **脱敏（出口前执行）**：URL query 值 → `***`；`token` / `userToken` / `password` / `secret` / `api_key` 等键值 → `***`；`Authorization:` / `Cookie:` 头整行值 → `***`；`user_unique_id` / `web_id` / 设备 id 与任何 UUID → `***`；单行超 240 字符截断。
- **展示**：设置页「诊断」卡——当前站点、已加载站数、活动会话摘要（阶段 / lease 前 8 位 / 主机名 / 崩溃次数 / 回填状态 / 快照状态与键数）+ 最近 100 条日志（等宽、可滚动、按级别着色、显示站点前缀）+「复制诊断信息」「清空」。
- **复制内容**：`active=<id> loaded=<n>` + 活动摘要 + 每个已创建会话一行（site/phase/backfill/crashes/snapshot/keys）+ 脱敏日志；不含任何凭据值。
- **明确不做**：写日志文件；常开 guest DevTools；过滤站点自身日志。
- **生命周期**：随 controller 创建、随插件卸载丢弃；清空只清内存。

## 集成与部署

- 集成：作为 bundle 安装进 profile（`install_bundle` / **Plugins → Add plugin**）；随 profile 启动加载 Client 半区。
- 部署：本地目录（`link:`）或 GitHub 仓库（`git+https://…#<commit>`）；后者不需要 npm 发布，但插件页没有 registry 的版本列表与更新角标，升级靠重新安装或索引里的 git 条目。
- 兼容：非 Desktop profile / 桥缺失 / `protocolVersion` 不符时，所有站点面板显示降级提示，不白屏、不抛错。

## 关键决策（含被否方案）

| 决策 | 理由 | 被否方案 |
|---|---|---|
| 主面板自建 `<webview>`（B 路线） | 满宽、每站独立、切走不重载 | 复用内置右侧栏 Browser（非满宽、入口受限）；iframe（站点 `frame-ancestors 'none'`） |
| 左栏**一站一行**（`sidebar.panellist` 每站一个注册） | 与 DSH 原生面板行一致；点击即切换 | 面板内 tabs（多一层隐藏态，且不能跨站并存） |
| 每站面板 key `ai-webapps:<siteId>`，管理面板 `ai-webapps:manage` | 宿主 `main` 按 key 寻址；内置站 id 保持 `deepseek` 兼容 V1 快照 | 单一面板内部切换站点（选中态与卸载行为不可控） |
| 登录态用"会话快照"（localStorage + 可读 cookie），**按站点分槽** | 不改应用即可跨重启保持；每站独立互不覆盖 | 改 `app.asar` 的 `persist:` 分区（v1 事故）；单槽覆盖写 |
| 宿主常驻 `shell.overlay` 单例，容器内 N 个 webview 逐元素显隐 | webview 不能移动（每 lease 只 attach 一次） | 面板内常驻容器；卸载前搬 DOM（二次 attach 被拒） |
| 会话工厂 `createHost(site)` + 管理器 `Map<siteId, session>` | 崩溃/回填/采集/timer 全按站隔离；背景站只释放不重建 | 单例宿主内切换站点（状态互相污染） |
| **默认全部保活**，可降为最近 2 / 仅当前；≤4 GB 默认 2 | 切回瞬时、草稿与滚动都在；内存兜底 | 固定只保活当前站（切回总重载，体感差） |
| 图标：显式简笔/文字/颜色 > 官方 favicon > 首字兜底；内置站用自带鲸鱼 | 零配置也能看；用户可个性化；绝不破图 | 只做首字（辨识度低）；引入第三方图标服务（隐私与可用性） |
| favicon 只认站点自己给的地址（事件/link），**不猜 `/favicon.ico`** | DeepSeek 的 `/favicon.ico` 返回 200 + HTML；千问/Gemini 默认路径 404 | 猜默认路径（会把 HTML 当图标） |
| 分区用总 key `ai-webapps:shared`（**T12 保持**） | 少进程、规则简单；同域共享 cookie 写进限制 | 每站一个 key（进程数膨胀） |
| 启动时若停在站点面板则强制回会话 | 避免"DSH 好像坏了"的观感 | 恢复上次面板（用户已确认不要） |
| 每台机器各自登录一次 | 数美环境指纹 + `check_device` 使 token 迁移可能被要求重验 | 登录态导出/导入（V2.1 候选） |
| 不改 DSH 本体 | 换机可移植、升级不失效 | 打补丁改 `app.asar`（已还原为官方原版） |

## 风险与约束

- 桥是内部 API（`protocolVersion: 1`），DSH 升级可能变化 → 必须 try/catch + 降级提示，并在升级后回归。
- Turnstile / 站点风控可能拒绝 Electron 环境 → 备选 `webview.setUserAgent(纯 Chrome UA)`（有 client hints 等副作用，仅失败时启用）。
- 回填可能因 token 失效导致连环 reload → 每 lease 只回填一次 + stale 标记 + 宽松快照例外。
- 多 guest 常驻内存（P6 实测）：冷启动 0 页面 1.60 GB → 两站常驻 2.28 GB（增量约 0.34 GB/站；重站更高）→ 保活降档 / 手动释放 / ≥6 站灰字提示；4 站未实测（线性估算约 2.9 GB）。
- 免登录不成立是站点属性、不是缺陷：千问与 Gemini 冷启动后仍需登录（缺的状态疑似在 HttpOnly cookie / IndexedDB）；按站点标注「未知/不可用」，不写成统一承诺。插件内的解决尝试（cookie 属性保真、IndexedDB 快照、登录态探测）见 `plans/05` P6.5；**受浏览器安全模型限制，HttpOnly cookie 在插件内不可读写**。
- 动态注册/注销左栏行与主面板：运行时增删已真机验证干净，但宿主将来改投影时机可能引入残留 → `syncSites()` 是唯一收敛点，新增/移除/改名/换序都走它。
- guest 权限全拒：下载、麦克风/摄像头、通知、`navigator.clipboard.readText`、站点 `alert/confirm` 不可用。
- 快照为明文 token，存于本机页面 localStorage；同域其他插件理论上可读 → 设置页提供清除。
- 同一分区下同域多站会共享 cookie 罐（不同域互不影响）。
- favicon 依赖站点网络；只向站点自己请求，断网退回首字。
- 单文件已约 4.3k 行（`CODING §4` 上限 4600），继续叠加需先解决宿主是否支持相对导入（D12）。
- 打包版 guest 的 DevTools 关闭 → 排障依赖 `console-message` 转发与设置页诊断卡。

## 未决问题

- 千问/Gemini 这类站点能否在插件内免登录 → P6.5（cookie 保真 / IndexedDB 快照 / 登录态探测；不改 DSH、不依赖外部操作）。
- 4 站常驻内存实测（P6 只测到 2 站；避免往用户站点表塞测试站）。
- 崩溃重建 / 登录回填的单站回归复跑（P6 窗口无调试端口，无法注入 `Page.crash`）。
- 单文件拆分能力（宿主 `exports["./client"]` 单入口）→ D12。
- 图标右键菜单（需要扩展宿主 `contextMenu` 的 target family）→ V2.1 候选。
