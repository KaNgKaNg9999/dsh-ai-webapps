# dsh-ai-webapps — AI Site Router

把多个 AI 网页版聊天（DeepSeek、千问、Kimi 或任意 https 站点）嵌进 DSH 桌面端的主面板：**左栏一站一行**，切面板不重载，每站独立登录快照、同一台机器重启自动恢复，排障不用开发者工具（设置页有「诊断」卡）。最多 12 个站点；站点可增删、改名、改地址、排序、启停、换图标。

## 安装

- **本地目录**：插件管理器 **Add plugin** 选本目录，或 `plugin_manager` 的 `install_bundle` 指向绝对路径。
- **GitHub 仓库**（无需发 npm）：
  - 插件页 **Add plugin** 填 `git+https://github.com/<owner>/dsh-ai-webapps.git#<40 位 commit>`
  - 或 `plugin_manager install_bundle` 传同一 spec
  - 固定完整 commit 才支持插件页的 git 更新；装 branch/tag 只能卸载重装
- 前置：DSH 桌面端 0.2.2-rc.5（本版验证版本）；pnpm 由桌面端提供，GitHub 安装另需本机 `git`。

## 使用

1. 左栏出现内置站 **DeepSeek** 行 → 主面板；首次在面板内登录。
2. 加站：**设置 → AI Site Router → 站点 → 添加站点**（或左栏「··· 更多 → 站点管理」），名称 1–16 字、网址只收 https；站点 id 由域名生成后固定。
3. 工具栏（每站一套）：状态点 + 站名，刷新 / 在系统浏览器打开 / 复制链接 / 清除登录，最右 **关闭页面**（释放页面、回会话、登录保留）。
4. 管理面板（左栏「··· 更多 → AI Site Router · 站点管理…」）：启用开关、↑↓ 排序、图标、编辑、两步删除、行内详情、登录快照块与页面保活块。
5. **四个动作别混**：关闭页面（释放页面、留登录）｜停用站点（释放页面、留登录、行消失）｜删除站点（释放页面、删登录、行消失）｜清除登录（留页面、删登录、行保留）。
6. **设置 → AI Site Router**：面板位置、站点卡、分站登录快照、桌面桥、诊断（当前站点/已加载/日志）、已知限制。
7. 排障：**设置 → AI Site Router → 诊断**，看最近 100 条日志（带 `[site:<id>]` 前缀，已脱敏）并可复制。
8. 保活：默认全部保活；可在管理面板降为「最近 2 个 / 仅当前」或手动释放；低内存机器（≤4 GB）默认最近 2 个。

## 限制

- 仅 DSH 桌面端；每台机器各自登录一次（站点有设备校验）。
- 免登录能力因站而异（2026-11-27 冷启动实测）：DeepSeek 可恢复；**千问**的登录票据疑似在 HttpOnly cookie / IndexedDB，冷启动未恢复，正在插件内尝试增强（见 `docs/plans/05` P6.5，当前标注「未知」）；**Gemini** 同类，明确不承诺。
- 总分区 key `ai-webapps:shared`：同域多站共享 cookie 罐。
- 同时使用多个站点时，较早使用的站点可能在切回时重新加载（登录态保留）；保活只影响本次运行。
- 下载、麦克风/摄像头、通知、剪贴板读取不可用；站点弹窗改在系统浏览器打开。
- 快照以明文存于本机 DSH 页面 localStorage，可在设置页清除。
- 依赖 DSH 内部接口（桌面桥 `protocolVersion: 1`、Slot 契约），DSH 升级后可能需跟随适配。

## 回滚（V2 → V1）

V2 把站点表升到 `version:2` 并新增 `dsh-ai-webapps.keepalive.v1`。要退回 V1（`v1.0.0`）：

1. 卸载当前插件；
2. 删除 DSH 页面 localStorage 的 `dsh-ai-webapps.sites.v1`（V1 的 `ensureSites()` 会重建只含内置 DeepSeek 的表）与 `dsh-ai-webapps.keepalive.v1`；
3. 按 `v1.0.0` 的 commit pin 重新安装；V1 只认 `dsh-ai-webapps.snapshot.v1` 里的 `deepseek` 槽位。

## 开发

- 纯 JS 无构建；profile 开 HMR 时改 `client.js` 会自动重载 Client 半区。
- 门禁：`node --check client.js`、`node --check index.js`、`node --test`（78 条断言，零依赖）。
- 真机取证需要 `--remote-debugging-port=9222` 启动 DSH，工具见 `tools/cdp-eval.mjs`（`list/eval/listen/net/watch/crash`）。
- 文档：`docs/plugin/DETAIL.md`（插件详情页）、`docs/reference/`（设计与事实源，V2 看 `v2-multi-site.md`）、`docs/plans/`（批次计划）。

## 版本

见 [CHANGELOG.md](CHANGELOG.md)。卸载：插件页移除即可，残留仅 localStorage 三个键（站点表 / 登录快照 / 保活设置），可在设置页清除。
