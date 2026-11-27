# dsh-ai-webapps — 总览（设计事实源）

> 状态：定稿（V2 多站点，2026-11-27）｜最后更新：2026-11-27｜适用版本：DSH Desktop 0.2.2-rc.5
> 本文件是设计索引；代码偏离时先改 `docs/reference/` 对应文档，再改代码。

## 相关文档

- 产品简报：`product-brief.md`（定位仍适用，V2 范围见下）
- 架构：`architecture.md`（定稿，含多站数据流与决策表）
- **V2 设计事实源**：`v2-multi-site.md`（多站点，当前；P1–P4 已落地）
- V1 设计事实源：`v1-deepseek-spec.md`（历史；T1/T8/T10 与「范围」段已被 V2 取代，T2/T12 等其它决策仍有效）
- 可行性评估：`ai-webapps-feasibility.md`（历史，结论已被 spec 取代）
- 第一轮严格评审：`ai-webapps-review.md`（历史，D1–D6/R1–R13 的出处）

## 定位

- 是什么：**AI Site Router** —— DSH Desktop 插件；左栏一站一行，每站一个主面板，全宽内嵌该站点的网页版 AI 聊天；切面板不重载；每站独立登录快照，同机重启保持登录；站点可增删、改名、改地址、排序、启停、换图标。
- 不是什么：通用浏览器、模型/API 接入替代、登录态跨机迁移工具、DSH 本体修改方案、站点内消息角标/多窗口分屏（V2.1 候选）。

## 技术栈与目录

纯 JS 无构建 DSH bundle（React 由宿主提供），依赖公开 Slot 契约与 `globalThis.dshDesktop.browser`（`protocolVersion: 1`）。

```
dsh-ai-webapps/
├─ package.json          # name=dsh-ai-webapps；dsh.bundle.patch + dsh.client
├─ cordis.patch.yml      # 插入本包一行
├─ index.js              # Host 空壳：export function apply() {}
├─ client.js             # Client 全部实现（站点表 / 会话工厂 / 槽位 / 编辑器 / 图标 / 快照 / 诊断）
├─ test/                 # node --test：数据层、保活、UI 辅助函数、guest 脚本
├─ tools/cdp-eval.mjs    # 真机取证（需 --remote-debugging-port=9222）
├─ locale/{zh,en}.json   # meta.title / meta.description（指向 DETAIL）
├─ icon.svg              # 自绘图标
├─ docs/plugin/DETAIL.md # 插件详情页正文
└─ docs/…                # 本目录（工程文档）
```

## 关键决策（含被否方案）

| 决策 | 理由 | 被否方案 |
|---|---|---|
| 主面板 `<webview>`（B 路线） | 满宽、站点化、切走不重载 | 右侧栏 Browser；iframe（站点禁 frame） |
| 会话快照持久化（按站分槽） | 零应用改动、跨重启保持、每站独立 | 改 `app.asar` 的 `persist:` 分区（v1 事故）；单槽覆盖 |
| `shell.overlay` 常驻宿主 + 会话工厂 | 每 lease 只 attach 一次；webview 不能移动；崩溃/回填按站隔离 | 面板内常驻 / 搬 DOM（会被拒）；单例宿主内切换站点 |
| 左栏一站一行（`sidebar.panellist` 每站注册） | 与宿主面板行一致、点击即切 | 面板内 tabs |
| 默认全部保活（可降档，≤4 GB 默认 2） | 切回瞬时；内存兜底 | 只保活当前站 |
| 图标三档：显式简笔/文字 > 官方 favicon > 首字 | 零配置可用、可个性化、绝不破图 | 只做首字；第三方图标服务 |
| 总分区 key `ai-webapps:shared`（T12 保持） | 规则简单、进程少 | 每站一 key |
| 启动强制回会话 | 避免"DSH 好像坏了" | 恢复上次面板 |

## 外部依赖与边界

- 依赖 DSH 内部桥 `dshDesktop.browser`：可能随版本变化 → 降级提示 + 升级回归。
- 依赖站点自身存储形态（token 是否在 localStorage）：站点改版需重新核对，不改站点、不代理流量。
- 运行时只写本机页面 localStorage 三个键（站点表 / 登录快照 / 保活设置）；不写 profile、不写安装目录。

## 未决问题

- P5 已收口（文案与文档）；P6 冷启动已跑：顺序启停图标保持、多站诊断、两站内存（+0.68 GB）有结论；DeepSeek 免登录成立，千问待 P6.5 在插件内尝试（标注暂「未知」）。
- P6.5（插件内、可安装即用）：cookie 属性保真、IndexedDB 快照/回填、回填时序、登录态探测；不改 DSH、不依赖端口或外部工具。
- 剩余：4 站常驻内存实测、崩溃重建单站回归复跑（需调试端口窗口）；P7 发布（版本 `1.1.0`、tag、GitHub pin 切回）。
- 单文件拆分（宿主单入口，D12）与图标右键菜单（需扩展 contextMenu target family）→ V2.1 候选。
