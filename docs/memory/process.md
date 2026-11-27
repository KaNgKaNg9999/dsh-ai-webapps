# 进程快照

> 格式：倒序，最新在最上；新条目插到本说明块紧下方。每条 ≤5 行：日期 ｜ 批次 ｜ 主题，加 2–3 条要点（完成/文件/设计变更/下一步）。
> 会话结束协议追加，跨会话续接的唯一进度源。条数 >25 时，第 26 条及更早的整段剪切至 `process-archive.md` 顶部。

## 2026-11-27 ｜ 计划05 ｜ P6 收口 + P6.5 立项（免登录增强，下会话开工）
- 用户口径：需求全部收在插件内、**可安装即用**——不改 DSH、不改桥协议、不用调试端口/外部程序/外部浏览器/OS 存储/手工配置；唯一人工动作是「站点面板里登录一次」。据此撤回所有改 DSH 的方案。
- 千问标注按用户要求**不用「不可用」**：`LOGIN_PERSISTENCE.tongyi` 保持 `unknown`；冷启动现象（21 cookie + 30 键已回填、仍要求登录）写成「缺的状态疑似 HttpOnly cookie / IndexedDB」。
- 新增 `plans/05` **P6.5** 清单：A 落点对照实验 → B cookie 属性保真（Cookie Store API）→ C IndexedDB 快照/回填（仅 A 证明有效才做）→ D 回填时序 → E 登录态探测 → F 容量清理 UI → G 兜底文案
- 只读排查结论：DSH 分区是 `dsh-sidebar-browser-${randomUUID()}`（无 persist、Partitions 空目录）、桥无 cookie API、插件 Host 在独立 Node 进程无 Electron session → HttpOnly 在插件内不可读写
- 下一步：下个会话从 P6.5-A 开始；P7 发布 `1.1.0` 排在其后

## 2026-11-27 ｜ 计划05 ｜ P6 冷启动验收（◐）
- 环境：用户正常启动（无 9222），全程桌面+诊断卡取证；数据保持（DeepSeek→千问、均启用、图标在、保活默认），启动停会话不抢占面板
- 免登录：DeepSeek ✅（欢迎回来 + 回填 validated）；千问 ◐（可读存储已回填，仍显示登录，缺的状态疑似 HttpOnly/IDB）→ 标注保持「未知」，转入 P6.5
- 切走再切回不重载；诊断多站（当前站点/已加载站数/`[site:]` 日志）正常；内存 0 页 1.60 GB → 两站 2.28 GB（≈0.34 GB/站）
- 未做：4 站 RSS（估算 ≈2.9 GB）、崩溃重建复跑（无端口注入）；门禁 81 全绿

## 2026-11-27 ｜ 计划05 ｜ P5 文案与文档完成
- 字典 148→130 键（全部被引用，V1 单站遗留键清干净）；单复数走 `countText/loadedText`（English「1 key · 1 cookie」「Loaded 1 site」）；快照行补大小、共用 `snapshotMetaText`
- 文档：DETAIL 重写多站版、architecture 数据流/决策/风险重写、overview/product-brief/v1-spec（T1/T8/T10 标被取代、T12 保持）/CODING §4+§4.1/project.md/README（含回滚）/CHANGELOG 1.1.0 未发布段/locale meta 全部同步
- 门禁：`node --test` 81 全绿（locale 新增 3 条：无未用键、单复数键、meta 名称）；client.js 4237→4222 行；中英界面真机各走一遍无溢出
- 下一步：P6 冷启动验收（需用户正常启动 DSH，不带 9222）→ P7 发布 1.1.0

## 2026-11-27 ｜ 计划05 ｜ P4 界面完成
- 面板工具栏：`panelTitle` 站名插值 + 四色状态点 + 最右「关闭页面」（窄屏 `✕`、idle 禁用；先出 toast 再 800ms 回会话）；`SitesEditor` 宽版挂管理面板、compact 版挂设置页；图标选择器（简笔/文字/8 色/恢复）+ favicon 抓取、设置页分站快照与诊断「当前站点」、保活 UI
- 真机：§17 第 2/3/4/5/7/10/11/12 条通过（第 6 条重启保持留 P6）；验证 4/5/6/7 全部 ✅（千问已由用户登录：快照 30 键含 `tfstk__` + 21 cookie）；修 3 个真机缺陷（宽松快照误判失效、删站后幽灵当前站、换图标不刷新）
- 门禁：`node --test` 76 全绿；`client.js` 3133→4237 行（CODING 上限 900–4600）；`__aiwaDev` 与 useContextMenu 探针已删；数据 = DeepSeek + 千问（Kimi 测试站已删）
- 下一步：P5 文案/文档；P6 前请用户正常启动一次（无 9222）做冷启动验收，并在千问面板亲手登录一次复验验证 7

## 2026-11-27 ｜ 计划05 ｜ 会话交接（P4 未开工）
- 状态：P1 数据层 / P2 会话工厂 / P3 槽位与左栏均完成并提交（`a9120b1`、`97e1a93`、`26e90bd` 及 docs 提交）；`node --test` 68 全绿；client.js 3133 行；`__aiwaDev` 已删、用户数据已复原（仅 deepseek 站/快照）
- 环境：profile 为 `link:D:\test\dsh-ai-webapps`（P2 临时切，P7 前须切回 GitHub pin `722fbe5`）；DSH 带 9222 运行中
- P4 起点：①工具栏「关闭页面」+ 站名插值 ②站点管理面板升级为编辑器（`SitesEditor` 两处挂载）③设置页站点卡/分站快照/诊断当前站 ④图标选择器 + favicon 抓取 ⑤保活设置 UI；待验证 4/5/6/7（7 需用户亲手登录千问/Gemini）
- 提醒：`sidebar.panellist.actions` 的 `onOpen(id)` 只认左栏条目，管理入口已改走 `layout.selectPanel`

## 2026-11-27 ｜ 计划05 ｜ P3 槽位与左栏完成
- 结构：`panelIdOf(siteId)` 每站一行/一面板，`syncSites()` 收敛增删改名换序；零启用注册 `ai-webapps:setup` 占位行 + 空态面板；每站图标带四色状态点
- 关键发现（验证 3）：宿主 `sidebar.panellist.actions` 给的 `onOpen(id)` 只认左栏条目，对 `ai-webapps:manage` 是 no-op → 管理面板改走 `ctx.layout.selectPanel`；「更多」菜单入口本身可用
- 真机（验证 1）：增站/停用/启用/排序/删除后左栏与面板干净；删除当前站先回会话；零启用空态正确；修复「先清快照后释放会话」导致面板卸载时快照被写回的顺序问题
- 控制器补站点变更 API：createSite/patchSite/dropSite/shiftSite/listSites/syncSites/selectConversation（P4 表单直接用）；停用/删除同时释放页面
- 门禁：`node --test` 68 全绿；client.js 3133 行（CODING 上限 900–3600）；`__aiwaDev` 临时出口已删；用户数据已复原（仅 deepseek 站与快照）

## 2026-11-27 ｜ 计划05 ｜ P2 会话工厂完成（多实例）
- 结构：`createHost(site)` 工厂 + `createHostManager()`（Map 会话、单例容器、逐元素显隐、几何/inert 收归管理器）；日志 `[aiwa][site:<id>]` 入缓冲带 site 字段；诊断 `{activeSite, loaded, sites[]}`
- 保活：`keepalive.v1`（默认 all、≤4GB 默认 2）+ `decideEvictions` 淘汰；release 回收元素与 lease
- 真机：单站不重载回归通过；双站并发 ready、增量内存约 0.40 GB/站（2.30→2.70 GB）；后台站崩溃不影响当前站、切回新 lease 重建并 backfill=validated；修复 dispose 先清 webview 导致泄漏的缺陷
- 环境：profile 临时切 `link:D:\test\dsh-ai-webapps`（原 github pin 722fbe5，P7 切回）；验证用 `__aiwaDev` 调试出口已删除；`node --test` 68 条全绿，client.js 2705 行
- 下一步：P3 槽位与左栏（动态注册注销 + 状态点 + 零启用占位行 + 更多菜单入口）；验证项 1/3/4/5 在 P3 做

## 2026-11-27 ｜ 计划05 ｜ P1 数据层完成（行为等价）
- 代码：站点表 v2（migrate/read/write/add/update/remove/move/sitesForSidebar）+ URL/名称/id 校验；快照按站点 id 读写（旧三函数降为 deepseek 薄包装）；LOGIN_HINTS 与 buildProbeScript/buildCollectScript
- 存储：站点表不换键（`sites.v1` 内 `version:2`），首次读取就地迁移；内置 DeepSeek 恒在、名称地址复原；无效条目丢弃计数
- 测试：新增 sites(16)/snapshot-sites(4)/apply(2) 与 guest-scripts 追加 2 → `node --test` 65 条全绿（V1 41 无回归）；`client.js` 1905→2310 行，CODING §4 上限改 900–2600
- 计划外补强：`apply()` 最小 ctx 桩冒烟，防数据层改坏后插件加载即崩
- 下一步：P2 会话工厂（开工前用户执行一次带 9222 重启）；真机 7 项验证按 plans/05「验证与重启协作方式」执行

## 2026-11-27 ｜ 计划05 ｜ V2 多站点设计定稿（代码未开工）
- 形态：左栏一站一行（`sidebar.panellist` 每站一个注册）+ 每站一个主面板；排序/启停由设置决定；产品名 **AI Site Router**
- 关键结论：宿主面板行无 badge/菜单字段（状态点自己画在图标上，四色）、宿主右键菜单只覆盖 session/tab（整行右键做不到，关闭入口放工具栏最右）、`sidebar.panellist.actions` 可加「更多」菜单行并顺带引出内存态「取消固定」
- 图标：默认取站点官方图标（favicon 自动缓存）+ 简笔/文字/颜色覆盖 + 首字兜底；内置 DeepSeek 不可删、名称/URL 只读
- 保活：默认全部保活；手动释放、停用即释放、≤4GB 自动降为最近 2 个、≥6 站软提示；口径是「只影响本次运行」
- 产出：新增 `docs/reference/v2-multi-site.md`、`docs/plans/05-V2-多站点.md`；plans/README 加 05 行；project.md 文档地图加指针；未改代码/tag
- 下一步：P1 数据层（站点表 v2 + 快照参数化 + 单测）；真机 7 项待验证（需用户带 9222 重启一次）

## 2026-11-27 ｜ 计划04 ｜ V1 残留收口（已收口）
- 计划03：勾 A1（9222 实测关闭）、A3（stale 按单测+M1 证据等效覆盖）、A2（用户通读 DETAIL 六点全通）、删重复验收行
- 文档：project/CODING/overview/architecture/spec 去掉「无远端/待施工/初稿/1820 行」；plans/README 回填 03 提交并加 04 ✅
- 环境：删 .dsh-pilot 截图、撤销 git 全局 GitHub 代理；`node --test` 41 条、`node --check` 通过；未改 client.js、tag 不动
- 状态：04 ✅（提交见 git log）；仓库比 origin 多 1 个 docs 提交，未 push；V2 待另立计划

## 2026-11-27 ｜ 计划03 ｜ V1 收尾完成并发布 v1.0.0
- T1–T7 全过：设置页诊断（环形 200 条、脱敏含 UUID、复制/清空）、check_device 200 code 0、选中态不持久（ui-layout「resets on reload」）、DETAIL/README/CHANGELOG 定稿、中英文案、失败 3.5s/成功 2.2s toast、`node --test` 41 条。
- 发布：GitHub `KaNgKaNg9999/dsh-ai-webapps`，commit `5f42ffe`/`722fbe5`/`7702fbd`，tag `v1.0.0`（指向 722fbe5）；profile 由 `link:` 切到 `github:…#722fbe5`，正常重启后诊断 `登录回填 validated`、面板直接进聊天页。
- 环境：profile 开 HMR（改 `client.js` 自动重载 Client 半区）；本机 GitHub 需代理 `127.0.0.1:6234`（已设 global git proxy，撤销用 `git config --global --unset http.https://github.com.proxy`）；9222 已关。
- 下一步：V2（多站/千问）或按 plans/03「不在范围」另立计划。

## 2026-11-27 ｜ 计划02 ｜ M1 五项验收全部通过（含 2 处修复）
- 手段：`--remote-debugging-port=9222` + 新增 `tools/cdp-eval.mjs`（CDP 执行 JS/抓 console）；崩溃注入改用「外部杀 guest 渲染进程」，用 CPU 时间增量精确认进程
- 结论：V5 通过（口径修正：只有设置弹窗与右键菜单能与 guest 同屏）；V1 通过（warn/error/前缀/站点日志全中）；V3 通过；V4 通过；V2 登录成功放行（无 Cloudflare Turnstile，仅站点自带的图片选择验证码），R5 不实现
- 修复：`validateBackfill` 补 `login` 判据（坏 token 键仍存在会误判成功）；`maybeStart` 放行 `crashed`（面板切走时崩溃后永久卡死）+ 重建用尽的 `stopped` 文案与按钮
- 副作用：`.dsh-pilot/` 截图会落进工作区，已加 `.gitignore`；清掉遗留键 `debug.v1`/`snapshot.backup.v1`；`cookie=209` 实为字符串长度非条数
- 状态：已提交 `348aa0c`（修复+工具）、`1eab427`（文档回填）；`CODING §2.1` 与 `agent/project.md` 已固化「真机取证须带 `--remote-debugging-port=9222`、由用户重启、勿自行重启」；下一步 M1 余项（`node --test`、DETAIL 定稿）

## 2026-11-26 ｜ 计划02 ｜ M1 缺口验收清单落地（会话结束）
- 新增 `docs/plans/02-M1-缺口验收清单.md`：执行序 V5 弹窗层级 → V1 console 转发 → V3 stale 降级 → V4 崩溃重建 → V2 Turnstile，每项含操作/通过判据/失败处置与结果记录表；README、spec §10 已交叉引用
- 口径：下一会话按清单执行，有问题当场修并重验；崩溃注入首选 `chrome://crash`，被拦则转 `node --test` 合成状态机测试
- 状态：本轮只落文档、未改代码；最近提交 `a3a2216`（M0-E）；本计划相关文档未提交

## 2026-11-26 ｜ 计划01 ｜ M0-E 设置页完成（真机验收通过）
- 实现：`settings.section(id='ai-webapps')` 五张卡（面板位置/打开面板、URL+复制、登录快照状态+立即保存+清除、桌面桥、已知限制）；另注册 `settings.section.icon`（0.2.2 图标位）
- 控制器新增 `snapshotInfo()`（键数/cookie 条数/大小/stale）与带原因的 `saveSnapshot()`；删掉两个死文案键 `bridgeReady`/`settingsStatus`
- 校验：`node --check` 通过；离线冒烟通过（模块加载 / 5 个槽位形状 / zh-en 文案键齐全，脚本为临时件未入库）
- 真机：用户验收通过（设置项与鲸鱼图标、立即保存、清除均正常）；M0 全部任务完成，plans/01 标 ✅

## 2026-11-26 ｜ 收尾 ｜ V 验收基本通过，停在 E 前
- 真机：切面板不重载（V4）与再次退出→重启→打开自动登录（V6）均通过；回填无未登录闪
- V 汇总：1/2(加载)/3/4/5/6 通过；2 的 console 转发、3 的 Turnstile 细节、崩溃重建未目视
- 状态：A/B/C/D 完成，E（`settings.section`）未做；最近提交 c662242；工作区干净
- 下次：E 设置页（URL/快照状态/立即保存/清除）→ M1 余项

## 2026-11-26 ｜ 计划01 ｜ 加载卡视觉打磨（M1 提前）
- UI：品牌光晕 + 细点阵氛围、三步状态条（连接/恢复登录/加载界面）、底部流光、卡片入场与 guest 淡入；`prefers-reduced-motion` 降级
- 状态：新增 `restoring` / `hasSnapshot`；清除登录改走 `controller.clearLogin()` 并同步；不再显示「桌面桥：可用」噪声
- 真机：用户确认「可以，保留这版」；D + 视觉改动仍未提交

## 2026-11-26 ｜ 计划01 ｜ 回填验证 + 消除未登录闪
- 真机：彻底退出→重启自动登录成功（D 回填生效，V 验收 6 通过）；现象是先露 `/sign_in` 再跳到聊天页
- 修复：guest 首次加载完成且回填落定（probing/injecting/injected）前保持隐藏、显示加载卡片；首次显示后整页导航保持可见
- 设计：T6 由「接受一次未登录闪」修订为「不出现未登录闪」（spec §0/§4 已回填）
- 待确认：再重启一次确认无闪；D 改动仍未提交

## 2026-11-26 ｜ 计划01 ｜ M0-D 登录快照（采集真机通过）
- 新增：`client.js` ~1150 行——`sites.v1`/`snapshot.v1` 结构、guest 探针/采集/注入脚本、采集时机（ready+1.5s/切走/隐藏/20s/手动）、每 lease 一次回填 + 校验 + stale 通知
- 真机：快照 37KB、25 键（`userToken` 等）、cookie 209，20s 轮询更新；日志只打键名，不打印值
- 未验：回填注入待重启（V 验收 6）；`sites.v1` 落盘未直接取证（LevelDB 压缩块），E 设置页会读它
- 下一步：E 设置页（URL/快照状态/立即保存/清除），再跑 V 3/4/6

## 2026-11-26 ｜ 计划01 ｜ M0-B 完成（真机打通）
- 回填：spec §2.A/§4/R1/R14 + architecture 记录桥契约、overlay 内联 pointer-events、`dom-ready` 只发一次目标导航
- 实现：`client.js` 742 行——`shell.overlay` 宿主、占位几何跟随、acquire→attach→loadURL、`[aiwa][guest]` console 转发、崩溃重建（3 次上限）、`[inert]` 隐藏、卸载释放 lease
- 真机：`acquire→attach(about:blank#lease)→dom-ready→loadURL→302 /sign_in→ready`，无闪烁；修复 `protocolVersion` 层级（在 `dshDesktop` 上）与 `dom-ready` 重入自中断循环
- 取证方式：临时诊断写 localStorage + 读 LevelDB（含 UTF-16 值）；诊断已移除；V 部分回填（1/2 通过）；下一步 D 登录快照

## 2026-11-26 ｜ 收尾 ｜ M0-A/C 完成，暂停在 B 前
- 验证：用户确认左栏 DeepSeek 行可见（C 真机通过）；主面板工具栏、插件页图标、页面 console 的 `[aiwa]` 日志未逐项核对
- 状态：A/C 完成；F 安装 applied（`include:ai-webapps` active）；B/D/E/V 未做；计划 01 仍 🟡；最近提交 `cf437f9`
- 下次开工顺序：B（`shell.overlay` 单例 + 占位几何跟随 + acquire/attach/loadURL + `render-process-gone` 重建 + `[inert]` blur/隐藏 + 卸载清理），随后 D 快照、E 设置页、V 六项验收

## 2026-11-26 ｜ 计划01 ｜ M0-C 左栏入口与主面板
- 新增：`client.js` 246 行——`sidebar.panellist`（`ai-webapps:deepseek`，order 50，`label: () => t('panel')`）、`main` keyed 面板（工具栏四项 + 占位区 + 桥状态行）、`ctx.locale.register` zh/en、启动 `selectPanel(null)` 兜底（T13）
- 取舍：`[inert]` blur/隐藏移到 B（C 阶段没有 guest）；刷新/系统浏览器动作留 `controller.onRefresh/onOpenExternal` 钩子给 B 覆盖
- 校验：`node --check` 通过；未提交；**未真机验**（需刷新页面后看左栏 DeepSeek 行与主面板占位区）

## 2026-11-26 ｜ 计划01 ｜ M0-A bundle 骨架
- 新增：`package.json`（`dsh.bundle.patch` + `dsh.client{platform:web,immediately,inject:[locale,ui-layout,ui-sidebar]}` + exports/files）、`cordis.patch.yml`（insert `ai-webapps`）、`index.js`（Host 空壳）、`client.js`（仅 `[aiwa]` 桥探测）、`locale/{zh,en}.json`、`icon.svg`（#4D6BFE 圆角底 + 白鲸）
- 校验：`node --check client.js/index.js` 通过；package/locale JSON 与 icon SVG 可解析；exports 与 files 路径全部存在；未安装、未提交
- 契约核对：`sidebar.panellist`（root list，owner {size,active,only}）、`main` keyed slot + `ctx.layout.selectPanel(null)`、`shell.overlay` 覆盖整帧、`settings.section` 由 dsh-client-ui-settings 声明
- 下一步：刷新 DSH 页面确认 `[aiwa] bridge=present protocol=1` 与插件页行/图标；随后开工 C（左栏行 + 主面板工具栏）

## 2026-11-26 ｜ 初始化 ｜ 版本控制落地（git init）
- 建仓：`git init -b main`（无远端）；新增 `.gitignore`（忽略 `node_modules/`、`*.log`、`package-lock.json`、本机残留）与 `.gitattributes`（统一 LF，避免 Windows 检出噪声）
- 同步：`docs/agent/project.md`（分支/红线）、`docs/CODING.md`（§2 命令表 + §3 分支与提交 + 红线3）改为「已建仓，提交仍需确认」
- 提交：首个提交 `chore: 初始化仓库与项目文档基线`（16 文件，基线可回滚）→ 下一步开工计划 01 任务 A

## 2026-11-26 ｜ 初始化 ｜ 项目开发结构落地
- 生成：`AGENTS.md` 指针、`docs/agent/project.md`、`docs/CODING.md`、`docs/memory/`、`docs/reference/{product-brief,architecture,overview,v1-deepseek-spec,ai-webapps-feasibility,ai-webapps-review}.md`、`docs/plans/{README,00,01}`
- 事实：纯 JS 无构建 client bundle；命令见 `docs/CODING.md`；无 git；红线=不改 DSH 本体 / 不写明文凭据
- 设计：V1 只做 DeepSeek；主面板 webview + `shell.overlay` 单例宿主（永不 reparent）；登录态用 localStorage/cookie 快照（每 lease 回填一次、失败标 stale）
- 下一步：按 `docs/plans/01-M0-DeepSeek面板.md` 生成 bundle 并跑 M0 六项验收
