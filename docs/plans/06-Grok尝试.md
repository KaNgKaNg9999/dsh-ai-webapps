# 06 Grok 尝试：面板内打开/登录可行性（⏸ 放弃 2026-12-11）

> 类型：发现 / 实施尝试 ｜ 状态：⏸ 放弃 ｜ 结论：**Grok 不可作为面板站点**——登录被转到系统浏览器并要求硬件密钥（插入 U 盘）验证，无法跳过，面板内无法完成登录。已回退 V1 发布版。

## 背景

- V1（`v1.0.0`）已收口为 DeepSeek 单站；多站能力保留在归档分支 `archive/v2-multi-site`（P1–P5，2026-12-11 已推送远端），当时只验过 DeepSeek/千问，Grok 未做真机。
- 可行性文档旧结论（`archive/v2-multi-site` 的 `ai-webapps-feasibility.md`）：`grok.com` 对非浏览器客户端 403（Cloudflare 类）；Grok 与 Gemini 的会话「很可能」是 HttpOnly cookie，跨重启快照大概率无效。
- 用户 2026-12-11 提出想试 Grok；决策：临时装归档多站版真机试，测完回退 V1 发布 pin。

## 目标

1. 用归档多站版（本地目录安装）在真机验证：Grok 能在主面板内打开、登录、聊天。
2. 记录 Cloudflare/风控表现与登录票据是否可被快照。
3. 测完回退 `github:KaNgKaNg9999/dsh-ai-webapps#ed3a1df…`，DeepSeek 面板与登录快照不回归。

## 范围

**做**：装/验/测/回退；结论回填本文件与 `docs/memory/process.md`。

**不做**：改 `app.asar`、改 profile 文件、推远端分支、正式发布 V2。

## 步骤清单

- [x] T1 归档分支就绪：`git worktree add D:\test\dsh-ai-webapps-v2 archive/v2-multi-site`；`node --check` 两项通过、`node --test` 81 条全过
- [x] T2 本地安装：`plugin_manager` remove_bundle + install_bundle 指向 `D:\test\dsh-ai-webapps-v2`（`link:`，安装后 `client.js` 与 worktree SHA256 一致）
- [x] T3 用户重启 DSH，V2 多站版生效（用户执行，agent 未擅自重启）
- [x] T4 多站回归：站点段与站点面板可用（用户真机确认）
- [x] T5 加站：新增 `Grok / https://grok.com`，左栏出现 Grok 行
- [x] T6 Grok 面板：页面可打开（未被 Cloudflare 直接拦死）
- [x] T7 Grok 登录：**失败**——登录回弹系统窗口，要求「插入 U 盘验证身份」（硬件安全密钥类二次验证），无法跳过；换账号登录同样无法跳转
- [x] T8 可快照性：未进入登录态，无法采集/回填，判定为「不适用」
- [x] T9 回退：remove_bundle + install_bundle 装回 `git+https://github.com/KaNgKaNg9999/dsh-ai-webapps.git#ed3a1df6769490eb32aaca75eccb9f2b58d082b4`；profile 依赖已还原、安装后 `client.js` 与 V1 发布版 SHA256 一致；worktree 已删除

## 验收判据与实际结果

| 判据 | 计划判定 | 实际 |
|---|---|---|
| Grok 页面可加载、可登录、可聊天，且重启后仍登录 | ✅ 值得做 | ❌ 未达成 |
| 可加载可聊但重启后丢登录，票据为 HttpOnly | ⚠️ 部分可用 | ❌ 未达成（登录本身进不去） |
| Cloudflare 挑战不过 / 登录弹窗断在系统浏览器 | ❌ 不可用 | ✅ 命中此条：页面可开，但登录弹窗落到系统浏览器 + 硬件密钥验证 |
| 回退后 DeepSeek 面板与快照异常 | ❌ 回退失败 | ✅ 回退正常 |

## 结论

1. **面板内登录不可行**，断点不是 Cloudflare 而是账号安全策略：Grok 登录走系统浏览器 + 要求插入 U 盘（硬件安全密钥）验证，且该验证不可跳过、换账号也无法跳转。插件内 webview 无法完成这类 WebAuthn/安全密钥流程。
2. 即使页面能打开，「未登录的 Grok」在面板内没有使用价值；快照/跨重启免登录无从谈起。
3. 因此 **Grok 不进入站点表**，`v1.0.0` 仍是最终形态；与 05 的结论方向一致（外部站点登录态依赖宿主无法提供的持久分区与凭据能力）。

## 如果将来再试

- 若某天能在面板内完成 Grok 登录（例如站点放开硬件密钥以外的登录方式，或 DSH 桥提供可完成 WebAuthn 的 guest 环境），再重新评估；届时仍需解决 HttpOnly 票据的跨重启问题（同 05）。
- 目前可行替代：工具栏「在系统浏览器打开」把 Grok 放到系统浏览器用（V1 已具备），或 DSH 内置右侧栏浏览器手动开 `grok.com`。

## 风险与回退（已执行）

- 安装切换只经插件管理器，未手改 profile 文件；回退 = 重装 GitHub pin。
- V2 曾把 `dsh-ai-webapps.sites.v1` 升到结构 v2；V1 的 `ensureSites()` 会重写为单站，DeepSeek 快照结构不变。测试期间写入的 Grok 快照槽位为孤儿数据，可在设置页清除登录/或随快照整体重写。
- 全程未打印 token/cookie 值，未改 DSH 本体。

## 执行记录

| 时间 | 步骤 | 结果 | 备注 |
|---|---|---|---|
| 2026-12-11 | T1 | ✅ 81 条测试通过 | worktree `D:\test\dsh-ai-webapps-v2` |
| 2026-12-11 | T2 | ✅ 安装为 link | 安装后 hash 与 worktree 一致 |
| 2026-12-11 | T3–T7 | ⚠️ 页面可开，登录失败 | 系统窗 + 插入 U 盘验证，无法跳过 |
| 2026-12-11 | T9 | ✅ 回退 V1 pin `ed3a1df` | 安装后 hash 与 V1 发布版一致；worktree 已删 |
