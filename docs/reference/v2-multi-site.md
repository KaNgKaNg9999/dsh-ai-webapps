<!-- doc-role: v2-design -->
# AI Site Router V2 — 多站点设计

> 状态：**设计定稿**（2026-11-27）｜类型：设计事实源（V2，未施工）｜适用：DSH Desktop 0.2.2-rc.5
> 关系：V1 事实源仍是 `v1-deepseek-spec.md`；本文件**取代**其 T1（只做 DeepSeek）、T8（工具栏四键）、T10（单站图标）与「范围」段，T2 的包名/存储键与 T12 的分区决策**保持**。
> 规则：代码与本文件冲突时，先改本文件再改代码；本文所有宿主契约结论都来自 2026-11-27 的运行时核查（`cordis_inspect_query` Slots + `@deepseek-ai/dsh-client-ui-sidebar` 的 README），标注「待验证」的条目在施工前必须真机确认。

---

## 0. 命名与定位

| 项 | 值 |
|---|---|
| 产品名 | **AI Site Router**（设置导航、设置页标题、管理页、插件详情页统一用它，不另起中文译名） |
| 管理页名 | 站点管理（Site manager） |
| 包名 / 仓库 / 存储键 | **不变**：`dsh-ai-webapps`、`dsh-ai-webapps.sites.v1`（结构内 `version` 升到 2）、`dsh-ai-webapps.snapshot.v1`（改包名要迁移已装 GitHub pin 与快照，不划算） |
| 面板标题 | `<站点名> 网页`（如 `DeepSeek 网页`、`千问 网页`） |
| 一句话定位 | 把多个 AI 网页放进主面板：左栏一站一行，切换不重载，登录一次后同机重启保持登录 |

名字出现的位置只有 6 处：设置导航、设置页标题、管理面板标题、插件详情页标题、零启用时的左栏占位行（文案是「站点未配置」）、「更多」菜单里我们那一行。**站点行显示的是站点自己的名字，不是产品名。**

---

## 1. 范围

**做**

1. 多站点：内置 DeepSeek + 用户自建；每站一个左栏入口、一个主面板、一份独立登录快照。
2. 站点管理：增、删、改名、改 URL、排序、启用/停用、图标。
3. 每站面板：工具栏（状态点 / 站名 / 提示 / 刷新 / 系统浏览器 / 复制链接 / 清除登录 / **关闭页面**）。
4. 站点管理主面板（从「更多」菜单或设置页进入）+ 设置页「站点」卡（同一组件两种排版）。
5. 图标：默认取站点官方图标（favicon），可覆盖为内置简笔 / 文字 + 颜色。
6. 零启用空态、12 站上限、名称/URL 校验。
7. 保活策略（默认全部保活 + 手动释放 + 低内存降档）。

**不做**

登录态导出/导入与跨机迁移；每站独立分区（cookie 罐）；拖拽排序；图标图片上传（V2.1）；站内新消息角标；多窗口/分屏；Host 写日志文件；npm 发布。

---

## 2. 信息架构

```
                    ┌──────────────────────────────────┐
                    │ 站点表（唯一真相）                │
                    │ id · 名称 · URL · 图标 · 顺序 · 启用│
                    └───────────────┬──────────────────┘
        ┌───────────────┬───────────┴─────────┬──────────────────┐
        ▼               ▼                     ▼                  ▼
 ┌────────────┐  ┌─────────────┐      ┌─────────────┐    ┌──────────────┐
 │ 左栏行      │  │ 站点面板(每站)│      │ 站点管理面板 │    │ 登录快照(每站) │
 │ 启用的站    │  │ 工具栏+页面  │      │ 增删改排序启停│    │ 采集/回填/清除 │
 └────────────┘  └─────────────┘      └─────────────┘    └──────────────┘
        └── 状态点(灰/黄/绿/红)              ▲ 从「更多」菜单进
                                             │
                              设置页 → AI Site Router → 站点卡（同一组件 compact）
```

---

## 3. 数据模型

### 3.1 站点表

键 `dsh-ai-webapps.sites.v1` **不换键**，只把结构内 `version` 升到 2（读时兼容 v1 表与缺失字段，写回统一写 v2）。不新建 `.v2` 键：避免留下孤儿键，也让"删掉插件重装"的清理路径保持两个键的简单口径。

| 字段 | 类型 | 规则 |
|---|---|---|
| `id` | string | 由域名生成、生成后**不可改**（登录快照按它分槽）；重复时追加 `-2`、`-3` |
| `name` | string | 1–16 字；全表**禁止重名** |
| `url` | string | 必须 `https:`；规整为 `origin + pathname`（去 query/hash）；全表禁止重复 |
| `icon` | object | `{kind:'favicon' \| 'preset' \| 'text' \| 'upload', value, color}`；默认 `{kind:'favicon'}` |
| `order` | number | 左栏与列表顺序；由 ↑↓ 维护 |
| `enabled` | boolean | 是否在左栏显示 |
| `builtin` | boolean | 内置站标记；`true` 时不可删除、名称与 URL 只读 |

### 3.2 内置站

| 字段 | 值 |
|---|---|
| id | `deepseek` |
| name | `DeepSeek` |
| url | `https://chat.deepseek.com/` |
| builtin | `true` |
| 可改 | 启用/停用、顺序、图标；名称与 URL 只读；**不可删除** |

随插件自带、默认启用。老用户升级后看到的东西与 V1 一致。

### 3.3 登录快照

键 `dsh-ai-webapps.snapshot.v1`，结构**不变**（`{version:1, sites:{<id>:{savedAt,url,stale,truncated,skipped,cookie,localStorage}}}`）。V2 只是把「只读写 deepseek 槽」改为按站点 id 读写。

### 3.4 运行时设置

保活策略存站点表同键的一个额外字段或独立键（施工时定，取值 `all | 2 | 1`，默认 `all`；内存 ≤4GB 的机器默认 `2`）。诊断缓冲仍是内存态，不落盘。

---

## 4. 左栏

### 4.1 行结构

- 宿主渲染的行：32px 高、16px 图标格 + 6px 间距 + 名称；名称超长截断加省略号（完整名在面板工具栏与站点管理里可见）。
- 只显示 `enabled === true` 的站点，顺序 = `order`。
- 我们所有站点行在左栏里是**连续一段**，不与宿主功能行交错（`order` 取相邻区间）。
- 选中态由宿主渲染（左侧高亮），我们不做。

### 4.2 状态点（常驻）

压在图标右下角的 6px 圆点。宿主自己的会话行也用 16px 前置格放状态点，观感一致。

| 颜色 | 状态 | 含义 | 动效 |
|---|---|---|---|
| **灰** | 未加载 | 本次运行还没点开过（**默认**） | 无 |
| **黄** | 进行中 | 连接容器 / 加载页面 / 回填登录 / 崩溃重建中 | 呼吸 |
| **绿** | 就绪 | 页面正在运行 | 无 |
| **红** | 异常 | 登录失效 / 加载失败 / 自动重建用尽 | 无 |

状态点**不表达选中**，也不表达「站内有新消息」（那需要读 guest DOM，按站适配，不在范围）。

### 4.3 排序与启停

- 排序：站点管理里 ↑↓，立刻反映到左栏（无需重启）。
- 启用/停用：只改左栏是否出现；数据、顺序、登录快照**全部保留**；停用时**顺手释放该站页面**（省内存，快照仍在）。
- 停用或删除**当前正在看**的站 → 自动 `selectPanel(null)` 回会话，并 toast 说明。

### 4.4 零启用

- 左栏出现一个占位行，标签「**站点未配置**」（无状态点，图标为通用空标记）。
- 点进去是空态卡（见 §5.4）。
- 一旦有站启用，该行自动消失。

### 4.5 与宿主「取消固定」并存

注册 `sidebar.panellist.actions` 之后，宿主会对每个面板行加 hover「取消固定」按钮（tooltip「从左栏取消固定」）。该状态**只在内存、插件重载即重置**，不能当持久启停。

| | 宿主「取消固定」 | 我们的「停用」 |
|---|---|---|
| 生效范围 | 仅本次运行 | 持久（站点表） |
| 重置时机 | 插件重载 / 重启 | 直到再改 |
| 数据影响 | 无 | 无 |

文档与 DETAIL 里都写一句「临时收起用宿主的取消固定，彻底不看用停用」，避免用户困惑。

### 4.6 图标右键（进阶，可后置）

- 只有图标那 16px 格子能收到右键；菜单项：重载 / 关闭此网页 / 在系统浏览器打开 / 站点管理。
- 菜单渲染在我们已有的 `shell.overlay` 里（该层天然压在 guest 之上），需自处理外部点击、Escape、层级。
- **整行右键做不到**：行是宿主渲染的按钮，我们不写组件外 DOM（`CODING §4`）。
- 是否实现取决于 §16 的验证 4、5。

---

## 5. 站点面板（每站一个）

主面板 `main` 槽的 key 为 `ai-webapps:<siteId>`；每个面板只有本站的工具栏与几何占位，webview 仍由 `shell.overlay` 的单例容器承载。

### 5.1 工具栏分区（44px，内边距 12px，间距 8px）

```
┌───────────────────────────────────────────────────────────────────────────────────┐
│ ⬤  DeepSeek 网页  ⚠登录已失效  链接已复制      （弹性空白）  [刷新][浏览器][复制][清除登录] ┊ [关闭页面] │
└───────────────────────────────────────────────────────────────────────────────────┘
  上屏状态点+站名   notice        toast                     现有四键                  ┊  新增
                                                                          1px 竖线，两侧各 12px
```

| 元素 | 规格 |
|---|---|
| 状态点 | 6px，四色同 §4.2（面板里表达的是该站当前会话） |
| 站名 | `t('panelTitle', site.name)` → `<站点名> 网页` |
| notice | 金色文本，如「登录已失效，请重新登录」 |
| toast | 灰色/红色两态，成功 2.2s、失败 3.5s（V1 既有机制） |
| 四个既有按钮 | 刷新 / 在系统浏览器打开 / 复制链接 / 清除登录（只作用于本站） |
| 分隔线 | 1px `--dsw-alias-border-l2`，两侧各 12px |

### 5.2 「关闭页面」

| 项 | 规格 |
|---|---|
| 位置 | 工具栏**最右端**，单独一组 |
| 样式 | 同 `.aiwa-btn` **中性色**（不用红；红只留给「清除登录」） |
| 文案 | `关闭页面`；窄屏（<720px）自动收成 `✕` 图标按钮（20px），`title` 为「关闭页面（登录保留）」 |
| 可用态 | 未加载（灰点）→ 禁用，`title`「没有已打开的页面」；加载中/就绪/异常 → 可用 |
| 行为 | 释放该站页面 → toast「已关闭 <站点名> 页面，登录已保留」→（约 0.8s 后）`selectPanel(null)` 回会话；左栏行保留并变灰点 |
| 实现说明（2026-11-27 P4） | 宿主导航一执行 `selectPanel(null)` 就立刻卸载本面板，toast 没有落点；因此先在本面板出 toast、800ms 后再回会话。这是对「立即回会话」的唯一偏离 |
| 确认 | 不弹确认（非破坏性：登录快照保留） |

### 5.3 卡片态

| 状态 | 卡片内容 |
|---|---|
| 加载中 | 站点图标 + `<站点名> 网页` + 三步列表（连接容器 / 恢复登录 / 加载页面），当前步高亮 |
| 回填中 | 同上，步骤停在「恢复登录」 |
| 失败 | 错误原因文本 + 「刷新重试」 |
| 崩溃（重建中） | 「页面已崩溃，正在重建…」（黄点） |
| 崩溃（用尽） | 「自动重建已停止，请手动刷新」+ 按钮（红点） |
| 登录失效 | 工具栏 notice + 红点；卡片不覆盖页面（站点自己停在登录页） |
| 桥不可用 | 「桌面桥：不可用（需要 DSH 桌面端）」+ 协议版本（V1 行为） |

### 5.4 空态卡（零启用时点左栏占位行）

```
[通用空标记]
站点未配置
还没有启用任何站点。
到 设置 → AI Site Router → 站点 打开一个。
```

不提供「打开设置」按钮——宿主目前没有公开的「以编程方式打开设置页」接口（**待验证 3** 一并确认；若确认存在再加按钮）。

### 5.5 明确不做

面板内不做任何浮层菜单（会被 guest 盖住，V1 已证）；不做站内消息角标；不新增快捷键。

---

## 6. 站点管理面板

### 6.1 入口链路

```
左栏「··· 更多」→ 菜单里一行：⚙ AI Site Router · 站点管理…  → main key = ai-webapps:manage
设置页「站点」卡 → [打开站点管理]  → 同一面板
```

- 只注册**一行**到 `sidebar.panellist.actions`；点击用 `ctx.layout.selectPanel('ai-webapps:manage')` 直接选中。**2026-11-27 实测**：宿主传给菜单行的 `onOpen(id)` 只对"可定制面板条目"（左栏里出现过的面板）生效，对不在左栏的 `main` key 是 no-op；因此管理面板不能走 `onOpen`，必须自己调 layout。
- 管理面板**不进左栏**（`sidebar.panellist` 里没有它的注册，只有 `main` 的 key）。
- 「更多」按钮由宿主在「有注册时」自动出现（当前已被其它插件启用，左栏可见）。

### 6.2 布局

```
┌──────────────────────────────────────────────────────────────────────────┐
│ ⚙ 站点管理                                                    [完成]      │ 44px
├──────────────────────────────────────────────────────────────────────────┤
│ 站点                                                [＋ 添加站点]          │
│ 1 [◈] DeepSeek  chat.deepseek.com  [内置] ●已启用 ↑↓ [图标]              │
│ 2 [千] 千问      tongyi.com               ●已启用 ↑↓ [图标] 编辑 删除    │
│ 3 [K] Kimi      kimi.com                  ○已停用 ↑↓ [图标] 编辑 删除    │
│                                                                          │
│ 登录快照                                                                  │
│ ◈ DeepSeek [已保存] 08:12·30键·2cookie  [立即保存][清除][释放页面]        │
│ ◇ 千问     [未保存] 登录一次后即可保存   [立即保存][清除][释放页面]        │
│                                                                          │
│ 页面保活：全部（默认）▾                    [释放全部页面]                  │
│ 已加载 2 个站点                                                           │
└──────────────────────────────────────────────────────────────────────────┘
```

- 「完成」→ `selectPanel(null)` 回会话。
- 这个面板打开时所有站点页面都不可见，**浮层安全**（图标选择器、下拉、行内表单都可以用）。
- 内容区宽度用 `min(720px, 100%)` 居中，避免超宽屏一行过长。

### 6.3 站点行

`序号 · 图标（可点，打开图标选择器） · 名称 · 域名 · [内置] · 启用开关 · ↑↓ · 编辑 · 删除`

- 停用行整体不透明度降低。
- ↑↓ 在列表端点置灰。
- 内置行：无「删除」，无「名称/URL 编辑」，只有「图标」。
- 行点击（图标与按钮以外）展开行内详情：URL（只读 + 复制）、登录识别方式（预设/通用）、免登录能力、[立即保存][清除][释放页面]。

### 6.4 添加 / 编辑（行内展开，不弹窗）

```
名称 [千问________]   URL [https://tongyi.com________]
图标 [◈ 官方图标 ▾]
                                  [取消]  [保存]
```

| 校验 | 提示 |
|---|---|
| URL 非 https | 「需要 https 开头的网址」 |
| URL 重复（归一化后） | 「这个网址已经添加过」 |
| 名称空或 >16 字 | 「名称需 1–16 个字」 |
| 名称重复 | 「已有同名站点」 |
| 已到 12 站 | 添加按钮禁用 + 「最多 12 个站点」 |
| 编辑时改 URL | 提示「修改网址会清除本站已保存的登录」并清该站快照（保存成功后执行） |

### 6.5 图标选择器

`内置简笔 6–8 个` / `文字（1–2 字）` / `8 色调色板` / `恢复默认（官方图标）`。

- 默认 `kind='favicon'`：显示站点官方图标；读不到时显示首字兜底色。
- 上传图片：V2.1（要处理 SVG 安全、缩放、容量）。

### 6.6 删除

两步就地确认：点「删除」→ 按钮变红字「确认删除（含登录）」→ 3 秒后复位；再点一次执行。
删除同时清除该站快照并释放其页面；若当前正在该站面板 → 回会话。

### 6.7 登录快照块

每站一行：状态 pill（已保存 / 未保存 / 已失效）· 保存时间 · 键数 · cookie 条数 · 免登录能力标注 · [立即保存][清除][释放页面]。

「立即保存」在该站未就绪时禁用并说明原因（面板未打开 / 未登录）。

### 6.8 保活块

`页面保活：[全部（默认）▾]`（全部 / 最近 2 个 / 仅当前）· `[释放全部页面]` · `已加载 N 个站点`；N ≥ 6 时补一行灰字「已加载 N 个站点，内存占用可能偏高」。

---

## 7. 设置页

设置分区 id 不变（`ai-webapps`），导航名与标题改为 `AI Site Router`。

| 卡片 | 内容 | 与 V1 的差异 |
|---|---|---|
| 面板位置 | 「打开面板」按钮 + 说明 | 文案去掉 DeepSeek |
| **站点**（新） | 同一 `SitesEditor` 组件的 compact 版：列表（启用开关 / ↑↓ / 行内详情）+ [打开站点管理] | 新增 |
| 站点地址 | — | **移除**（并入站点行的详情） |
| 登录快照 | 每站一行（状态 / 时间 / 键数 / cookie / 立即保存 / 清除） | 单站 → 分站列表 |
| 桌面桥 | 不变 | — |
| 诊断 | 增加「当前站点」行；日志前缀 `[site:<id>]`；复制内容变为多站摘要 | 扩展 |
| 已知限制 | 补多站条款（§10、§9） | 扩展 |

「站点」卡与管理面板**共用同一个组件**（`compact` / `wide` 两种排版），只写一份增删改逻辑。

---

## 8. 图标

### 8.1 解析优先级

```
1. 用户显式设置的图标（内置简笔 / 文字+颜色 / 上传）
2. 站点官方图标（favicon，自动抓取并记住）
3. 名称首字 + 域名哈希色（兜底：抓不到 / 离线 / 404）
内置 DeepSeek 例外：第 2 级换成自带鲸鱼标识（离线可用）
```

### 8.2 抓取与兜底

- 抓取时机与手段（2026-11-27 P4 实测）：
  1. webview 的 `page-favicon-updated` 事件（首选，Electron 已解析成绝对地址）；
  2. 该事件没给地址时，在 guest 内读 `link[rel~="icon"] / shortcut icon / apple-touch-icon`（用 `new URL(href, location.href)` 拼绝对）；每个 guest 生命周期只问一次。
- **不猜 `/favicon.ico`**：DeepSeek 的 `/favicon.ico` 返回 200 + `text/html`（SPA 首页），猜默认路径反而会拿到一张"HTML 图标"；千问与 Gemini 的默认路径直接 404。
- 抓到后写 `icon.value`（kind 仍是 `favicon`）；用户显式设置的 preset/text **优先**，不被 favicon 覆盖。
- 不引入任何第三方图标服务（不去用站长工具/Google 图标接口）。
- 只向站点自己请求，断网不影响其它站。
- 图标 `<img>` 加载失败 → 退回首字方块，**绝不出现破图**（当真机实测：把 value 改成无效地址后立即退回首字）。
- 图标只存站点表，**不进登录快照**；换图标不重注册左栏行/面板（原地更新，避免打断正在看的页面）。

### 8.3 视觉

- 尺寸：左栏 16px、管理列表 20px、面板工具栏 16px。
- 形状：圆角方块（与 V1 的 DeepSeek 图标一致）。
- 首字方块：取名称首字符，背景按域名哈希取 8 色表之一，文字白色。

---

## 9. 登录快照与「免登录」能力

- 每站独立快照；采集时机与 V1 一致：`did-finish-load` 后 1.5s、`visibilitychange→hidden`、切走面板、每 20s 轮询、手动「立即保存」。
- 采集条件：仅在该站判定「已登录」时写入，避免坏快照覆盖好快照。
- 回填：每站每个 guest 生命周期一次；回填后仍落在登录路径或 token 键消失 → 标 `stale`，停止回填并提示重登。
- **宽松快照例外**（2026-11-27 P4 实测定稿）：自定义站按通用判定采集到的快照可能**本来就没有 token 键**（只是 localStorage 非空）。这种快照回填后不能按「token 丢失」判失效，否则每次打开都误报「登录已失效」；判定改为「快照里原本有该站 hints 的 token 键才校验 token」。预设站（DeepSeek 等）行为不变。
- 登录识别：
  - 预设站：站点特化的登录路径与 token 键提示；
  - 自定义站：通用宽松判定（非登录路径 + 存在非空 localStorage）。
- **免登录能力标注**（管理面板与设置页显示）：`可用 / 未知 / 不可用`。
- **冷启动实测（2026-11-27，重启后）**：
  - DeepSeek：快照 30 键、回填 `validated`，页面直接是已登录态（「欢迎回来」）→ **可用**。
  - 千问：快照 30 键 + 21 cookie 可读，但重启后页面仍显示站点自己的「登录」按钮、历史会话为空。**缺的登录状态不在页面可见存储里**（候选：HttpOnly cookie 或 IndexedDB）；按「不承诺」处理，能力标注暂保持「未知」，**插件内部的解决尝试见 `plans/05` P6.5**（cookie 保真 / IndexedDB 快照）。
- 明确不承诺：登录态主要在 HttpOnly cookie / IndexedDB 的站点（Gemini 已确认同类，千问待 P6.5 结论）**重启免登录可能不成立**，仍可使用但可能要重新登录；不要因此认为快照坏了。

---

## 10. 保活与内存

- **默认全部保活**：点开过的站切走后页面不卸载，切回瞬时（草稿、滚动位置都在）。
- 懒加载：只有点开才创建页面；启动时不预建。
- 兜底：
  1. 每站可「释放页面」；
  2. 停用站点时释放其页面；
  3. 内存 ≤4GB 的机器默认降为「最近 2 个保活」；
  4. 已加载 ≥6 站给灰字提示（不硬拦）。
- 口径：**保活只影响本次运行**；重启后页面必然重新加载（登录态靠快照恢复）。这条写进 DETAIL 与设置页限制。
- 崩溃隔离：一崩只崩一站，重建上限按站计（3 次/站）。
- **内存实测（2026-11-27 P6，DSH 全进程 WorkingSet）**：冷启动后 0 个页面常驻 **1.60 GB**；打开 DeepSeek + 千问（2 个 guest 常驻）**2.28 GB**，增量约 **0.68 GB / 2 站（≈0.34 GB/站）**。4 站未实测（避免往用户站点表里塞测试站）：按此线性估算约 2.9–3.0 GB，4 GB 内存机器会先触发默认「最近 2 个保活」。
- 已知限制文案：`同时使用多个站点时，较早使用的站点可能在切回时重新加载（登录态保留）。`

---

## 11. 四个动作语义（防混）

| 动作 | 页面 | 登录快照 | 左栏 | 使用场景 |
|---|---|---|---|---|
| **关闭页面** | 释放 | 保留 | 保留（灰点） | 临时不用、省内存 |
| **停用站点** | 释放 | 保留 | 消失 | 以后不想看 |
| **删除站点** | 释放 | **删除** | 消失 | 彻底不用 |
| **清除登录** | 保留 | **删除** | 保留 | 换账号 / 不留凭据 |

---

## 12. 文案

### 12.1 命名与导航

| 键 | 中文 | English |
|---|---|---|
| `appName` | AI Site Router | AI Site Router |
| `appDesc` | 把多个 AI 网页放进主面板：左栏一站一行，切换不重载，登录一次后本机重启保持登录。 | Puts several AI web apps in the main panel: one sidebar row per site, switching never reloads, and one sign-in survives restarts on this machine. |
| `panelTitle` | %s 网页 | %s web |
| `emptyRow` / `emptyTitle` | 站点未配置 | No sites configured |
| `emptyHint` | 还没有启用任何站点。到 设置 → AI Site Router → 站点 打开一个。 | No site is enabled. Open one in Settings → AI Site Router → Sites. |
| `menuManage` | AI Site Router · 站点管理… | AI Site Router · Site manager… |

### 12.2 站点列表与编辑

| 键 | 中文 | English |
|---|---|---|
| `sites` | 站点 | Sites |
| `sitesAdd` | 添加站点 | Add site |
| `sitesManage` | 站点管理 | Site manager |
| `sitesOpenManager` | 打开站点管理 | Open site manager |
| `sitesDone` | 完成 | Done |
| `sitesBuiltin` | 内置 | Built-in |
| `sitesEnabled` | 已启用 | Enabled |
| `sitesDisabled` | 已停用 | Disabled |
| `sitesMoveUp` | 上移 | Move up |
| `sitesMoveDown` | 下移 | Move down |
| `sitesEdit` | 编辑 | Edit |
| `sitesDelete` | 删除 | Delete |
| `sitesDeleteConfirm` | 确认删除（含登录） | Confirm delete (with sign-in) |
| `sitesName` | 名称 | Name |
| `sitesUrl` | 网址 | URL |
| `sitesIcon` | 图标 | Icon |
| `sitesIconDefault` | 官方图标 | Official icon |
| `sitesIconReset` | 恢复默认 | Use official icon |
| `sitesRelease` | 释放页面 | Release page |
| `sitesReleaseAll` | 释放全部页面 | Release all pages |
| `sitesLoaded` | 已加载 %d 个站点 | Loaded %d sites |
| `sitesLoadedHint` | 已加载 %d 个站点，内存占用可能偏高 | %d sites loaded; memory use may be high |
| `sitesKeepAlive` | 页面保活 | Page keep-alive |
| `sitesKeepAliveAll` | 全部（默认） | All (default) |
| `sitesKeepAliveTwo` | 最近 2 个 | Most recent 2 |
| `sitesKeepAliveOne` | 仅当前 | Current only |

### 12.3 校验与结果

| 键 | 中文 | English |
|---|---|---|
| `sitesNameInvalid` | 名称需 1–16 个字 | Name must be 1–16 characters |
| `sitesNameDup` | 已有同名站点 | A site with this name already exists |
| `sitesUrlInvalid` | 需要 https 开头的网址 | An https URL is required |
| `sitesUrlDup` | 这个网址已经添加过 | This URL is already added |
| `sitesLimit` | 最多 12 个站点 | Up to 12 sites |
| `sitesUrlChange` | 修改网址会清除本站已保存的登录 | Changing the URL clears this site's saved sign-in |
| `sitesDeleted` | 已删除 %s | Deleted %s |

### 12.4 面板与快照

| 键 | 中文 | English |
|---|---|---|
| `panelClose` | 关闭页面 | Close page |
| `panelClosed` | 已关闭 %s 页面，登录已保留 | Closed the %s page; sign-in kept |
| `panelCloseDisabled` | 没有已打开的页面 | No open page |
| `siteLoading` | 正在加载 %s… | Loading %s… |
| `snapNeedsSignin` | 在面板里登录一次后即可保存 | Sign in inside its panel once to save it |
| `loginPersistOk` | 免登录：可用 | Sign-in persistence: available |
| `loginPersistUnknown` | 免登录：未知 | Sign-in persistence: unknown |
| `loginPersistNo` | 免登录：不可用 | Sign-in persistence: unavailable |
| `diagSite` | 当前站点 | Active site |

### 12.5 需要参数化的 V1 键

把写死 "DeepSeek" 的文案改为按站名插值或用通用说法：

`title`（→ `panelTitle`）、`placeholderTitle`、`loading`（→ `siteLoading`）、`settingsDesc`（→ `appDesc`）、`settingsTargetValue`、`diagEmpty`、`settingsLimit1`、`settingsNav`（→ `appName`）。

术语继续遵守 `CODING §4.1`；新增术语：`站点 = site`、`启用/停用 = enable/disable`、`释放页面 = release page`、`免登录 = sign-in persistence`、`站点管理 = site manager`。

---

## 13. 边界与异常

| 场景 | 行为 |
|---|---|
| 12 站上限 | 添加按钮禁用；提示「最多 12 个站点」 |
| 名称重复 / 非法 URL / 改 URL | 就地红字；改 URL 保存成功后清该站快照 |
| 快照写入失败（存储满） | 面板提示，不崩、不覆盖旧快照 |
| 桌面桥不可用 / 协议不符 | 所有站点面板降级提示（V1 行为） |
| 单站崩溃 | 只影响该站；其它站与宿主正常 |
| 删除/停用正在查看的站 | 自动回会话 + toast |
| 连续切多个站 | 各自独立会话，互不阻塞 |
| 断网 | 失败卡 + 重试；图标退回首字 |
| 站点表损坏（JSON 不可解析） | 回落为只含内置 DeepSeek 的表，记 warn 日志 |

---

## 14. 宿主限制与对策

| 限制（2026-11-27 核查） | 影响 | 对策 |
|---|---|---|
| `sidebar.panellist` 注册只有 `id/order/label`，图标组件只收 `{size, active}` | 没有 badge/菜单字段 | 状态点自己画在图标上 |
| 宿主上下文菜单只覆盖 `session` / `tab`（`contextMenu.content` 的 keyDomain） | 面板行没有任何宿主右键菜单 | 关闭动作放工具栏 + 管理面板；右键菜单自己做且只限图标格 |
| 行是宿主渲染的按钮，我们只有 16px 图标格 | 整行右键不可能 | 不做整行右键 |
| guest 在 `shell.overlay` 层（z-index 20）之上 | 面板内浮层会被盖 | 管理动作放管理面板 / 设置页（设置弹窗是 body 级，V1 已证可压住 guest） |
| 宿主 pin/unpin 只在内存、重载重置 | 不能当持久启停 | 持久状态放站点表 |
| 每个 lease 只能 attach 一次、webview 不能移动 | 多站必须共用单例容器 | 容器单例 + 每站一个 guest 元素，逐元素切可见性 |
| `main` 选中不存在的 key 会抛错 | 站点删除/停用时要避开 | 操作前先切走再注销注册 |

---

## 15. 槽位映射（技术附录）

| 槽 | 用途 | 注册形状 |
|---|---|---|
| `sidebar.panellist` | 每个启用站点一行 | `{id: 'ai-webapps:<siteId>', order: 50 + i, label: () => site.name}` + 图标组件（每站一个，闭包带状态点） |
| `sidebar.panellist.actions` | 「更多」菜单里的一行 | `{id: 'ai-webapps:manage', order: 60, label: () => t('menuManage')}` + 行组件（点击走 `ctx.layout.selectPanel`，`onDismiss` 关菜单；**不要依赖 `onOpen`**） |
| `main` | 每站面板 + 管理面板 | `key: 'ai-webapps:<siteId>'` / `key: 'ai-webapps:manage'` |
| `shell.overlay` | 单例宿主容器 | 不变（V1） |
| `settings.section` / `settings.section.icon` | 设置页 | id 不变（`ai-webapps`），图标改通用标记 |

已核实的宿主行为（写清楚，避免下次重查）：

- 行高 32px、图标格 16px、标签间距 6px；折叠轨道 36px。
- `label` 是函数时每次投影重读，但**改名后仍需触发一次重渲染**（施工时用重新注册或局部状态驱动）。
- 「更多」按钮仅在 `sidebar.panellist.actions` 有注册时出现；菜单行拿到 `entries / onOpen / onPinnedChange / onDismiss`。
- **`onOpen(id)` 只认「可定制面板条目」**（`entries` 里的 id，即左栏出现过的面板）；对只在 `main` 注册的 key 是 no-op（2026-11-27 实测）。
- 有该注册时，宿主会在每个面板行加 hover「取消固定」（内存态）。

---

## 16. 待验证项（施工前，真机一次即可）

| # | 待验证 | 影响 | 结论（2026-11-27） |
|---|---|---|---|
| 1 | 运行时增删一个 `sidebar.panellist` 行 + 对应 `main` 面板是否干净（无残留选中态、无重复注册） | 每站一行方案的地基 | ✅ 已验：增站/停用/启用/排序/删除都无报错；删除当前站前先回会话，行与面板干净移除；零启用时占位行出现、启用后消失 |
| 2 | 同时保活 ≥2 个 guest 的可行性与内存/帧率 | 保活默认值 | ✅ 已验：2 站并发 ready，增量约 0.40 GB/站 |
| 3 | `onOpen('ai-webapps:manage')` 是否接受「只在 `main` 注册、不在 `panellist` 注册」的 id；以及宿主是否有「以编程方式打开设置页」的接口 | 管理入口与空态按钮 | ✅ 已验：**不接受**（`onOpen` 只认左栏条目，no-op）；改用 `ctx.layout.selectPanel` 直达，管理面板可正常打开。设置页接口仍未提供 |
| 4 | 图标 16px 格子的右键是否被宿主拦截 | 右键菜单做不做 | ✅ 已验（P4）：右键不触发宿主菜单、也无报错（宿主只为 session/file/directory/url/image/tab 打开菜单）；自建菜单需自定义 target family，V2.1 再做 |
| 5 | `useContextMenu` 槽标准 prop 的真实签名 | 若可用，可复用宿主菜单外观 | ✅ 已验（P4）：`useContextMenu(): { getTriggerProps(target, handlers?) }`（target 家族 session/file/directory/url/image/tab，可 `declare module` 扩展）；P4 不做图标右键菜单 |
| 6 | DeepSeek / 千问 / Kimi 的 favicon 抓取可用率 | 图标默认体验 | ✅ 已验（P4）：Kimi `https://www.kimi.com/favicon.ico`（`page-favicon-updated`）、千问 `img.alicdn.com/…-80-80.png`（link 抓取，页面自身 302 tongyi→qianwen）、DeepSeek 用内置鲸鱼；无效地址立即退回首字 |
| 7 | 千问与 Gemini 的登录态是否在快照可读范围 | 「免登录」能力标注的准确度 | ✅ 已验（2026-11-27 两轮）：①登录后关页 → 快照可读（30 键含 `tfstk__`/`isg__`/`_uab_collina` + 21 cookie）；②冷启动后千问仍显示登录、可读状态已全部回填 → 缺的状态在 HttpOnly cookie 或 IndexedDB（**待 P6.5 在插件内尝试恢复**；标注暂保持「未知」）。DeepSeek 冷启动免登录成立 |

---

## 17. 验收

> 状态口径：✅ 已在真机走通｜◐ 部分（写明缺口）｜⏳ 待做

1. ✅ 单站老用户升级后与 V1 逐项一致（左栏、面板、工具栏、快照、诊断）。
2. ✅ 添加千问 → 左栏立即出现 → 切换不重载 → 切回 DeepSeek 页面仍在。
3. ✅ 关闭页面 → 回会话、灰点；再点该行重新加载并自动回填（DeepSeek `backfill=validated`）。
4. ✅ 停用 → 左栏消失、快照保留；再启用 → 回原位置。
5. ✅ 删除 → 两步确认、清快照；正在看它时自动回会话（用 Kimi 实测）。
6. ✅ ↑↓ 改顺序 → 左栏立即跟随；**冷启动后顺序/启停/图标保持**（DeepSeek → 千问、均启用、各自的官方图标）。
7. ✅ 零启用 → 「站点未配置」行 + 空态卡。
8. ◐ 冷启动免登录：**DeepSeek ✅**（回填 `validated`，直接登录态）；**千问 ◐**（可读存储已全部回填，仍要求登录；缺的状态在 HttpOnly/IndexedDB，列入 P6.5 插件内尝试，标注暂「未知」）。
9. ◐ 单站崩溃不影响其它站；重建上限按站计 —— P2 真机已验，P6 未复跑（冷启动窗口无调试端口，无法注入崩溃；该路径代码未改，单测覆盖判定门）。
10. ✅ 诊断卡多站摘要（当前站点/已加载 2 站）、日志带 `[site:<id>]` 前缀、复制内容仍无凭据（单测锁住）。
11. ✅ 图标：默认显示官方图标；改内置/文字/颜色立即生效；无效或断网兜底首字。
12. ✅ 中英两套界面无溢出、键齐全；`node --test` 81 条全绿。

---

## 18. 不在范围（V2.1 候选）

图标图片上传（PNG/JPEG/WebP，≤64KB，压到 64×64）；拖拽排序；每站独立分区（分开 cookie 罐）；登录态导出/导入；站内新消息角标；多窗口/分屏；站点分类分组。

---

## 附录 A：V1 实现基线（供施工对照）

- 单站常量：`PANEL_ID = 'ai-webapps:deepseek'`、`SITE_ID = 'deepseek'`、`SITE_URL`、`SITE_DEF`（`client.js:14-25`）。
- 单宿主闭包：`createHost()`（`client.js:574`）持有唯一 `webview / lease / backfill / timers / crashes`。
- 快照按站分槽的结构已存在，只是读写写死 `SITE_ID`（`client.js:525/538`）。
- 站点表 `ensureSites()` 只保证写入内置 DeepSeek（`client.js:511`）。
- 宿主容器单例 + 几何跟随：`applyGeometry()`（`client.js:885`）、`HostOverlay`（`client.js:1415`）。
- 面板与设置页组件：`MainPanel`（`client.js:1428`）、`SettingsSection`（`client.js:1547`）。
- 槽注册：`apply()`（`client.js:1828`）；T13 启动守卫（`client.js:1884`）。
- 纯函数测试出口：`__test`（`client.js:1807`），`node --test` 41 条。
