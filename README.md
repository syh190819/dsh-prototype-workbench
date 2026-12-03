# dsh-prototype-workbench

DeepSeek Harness（DSH）的**会话内原型工作台**：在原生对话的 View 中切换到工作台，保留宿主原生底部输入框；悬浮路由树、可拖拽画布和 PRD 同屏。右侧栏提供当前对话的只读历史。用户可点击输入框旁的“◇ 原型设计”按钮将设计提示追加到现有草稿（若非空会确认追加），再由 AI 通过 `prototype_apply` 创建路由、原型 HTML 和 PRD；画布区域框选可把视口坐标附到 PRD 或写入原生聊天草稿（仅坐标，不含截图、不自动发送）。

## 功能

| 区域 | 能力 |
|---|---|
| 会话视图 | 在原生对话顶部 View 栏点击“更多”（…），选择“原型工作台模式”；也可通过输入框工具栏旁的“◇ 原型设计”按钮准备提示词（只填入未发送草稿，不会自动切换视图或发送）；宿主原生聊天输入框继续由 DSH 提供 |
| 悬浮路由树 | 画布左上角的可折叠树形导航，支持最多 10 层子路由；显示当前路由，并可在根路由或所选父路由下新建 |
| 画布与 PRD | 两个同级并排面板，初始各占 50%；拖动分隔条调宽（20%–80%），也可聚焦分隔条用左右方向键微调 |
| 画布 | 原型 HTML 渲染在**可定位对象**里（标题条拖动、右下角手柄缩放、空白处平移、工具条缩放视图），不是铺满的裸 iframe。对象内部始终是该路由的真实视口尺寸，缩放只改显示比例 |
| 需求文档 | 需求规则 / 验收要点 / 开发细则等章节，可挂锚点选择器；每章节可写标注 |
| 框选联动 | 「框选元素」点击原型元素后联动 PRD；「选择区域」拖拽矩形并显示坐标，可将坐标附到已有 PRD 点或写入聊天草稿 |
| 右侧栏历史 | 自注册 `sidebarRight` 页签，只读显示当前会话可用的文本历史；原生 composer 不被替换 |
| Host 工具 | `prototype_apply` 写路由 HTML/尺寸/PRD；`delegate_to_specialist` 把当前路由上下文打包交给子 Agent |
| Host 操作/API | `prototype_apply` 与 Client 共用校验和写入路径；修订号用于检测旧数据覆盖 |

## 发布分支（dev）

`dev` 分支是本插件的**发布分支**：只含插件代码、文档和文档模板 `templates/`，**不含任何示例原型或需求文档数据**（`prototype/`、`factory-*.html`、`.build-routes.cjs`、`.inject-routes.cjs` 等均已移除，并由 `.gitignore` 排除）。插件被打开时会在当前工作区自动创建空的 `prototype/` 目录，由用户和 AI 按需生成页面与 PRD。后续插件更新都提交到 `dev`。`main` 分支保留完整开发示例数据。

## 安装

DSH 里用 `plugin_manager` 以**绝对目录**安装（会把本仓库软链进 profile，无需构建、无需发布 npm）：

```
plugin_manager action=install_bundle target=<本仓库绝对路径>
```

装完 Host 半边立即生效；**浏览器半边要在 DSH 窗口按 Ctrl+R 重载**才会加载 `client.js`。快捷按钮只负责准备未发送的提示词；由于 composer 插槽没有公开的 View 切换回调，点击它不会自动打开工作台。AI 可在用户明确要求设计时调用 `prototype_apply`，但现有工具同样不能自动切换客户端视图。

手工安装等价于把本目录软链到：

```
<DSH_HOME>/profiles/<profile>/node_modules/@local/dsh-prototype-workbench
```

## 数据与接口

**每个工作区一份自己的原型目录**，固定放在该工作区根下，随项目一起提交，不同工作区互不干扰：

```
<workspaceRoot>/prototype/
├─ index.json                  # 只存元数据：名称/路径/视口/revision/文件指针
├─ pages/<slug>-<routeId>/
│  ├─ page.html                # 原型页面本体
│  └─ prd.md                   # PRD 正文（Markdown，唯一事实源）
├─ evidence/                   # 画布区域截图（PNG）
└─ migrated.json               # 仅在导入安装级旧文档时出现
```

`index.json` 里没有 HTML 与 PRD 正文，只有指针，所以 `page.html`、`prd.md` 可以直接看、直接改。

迁移：旧的隐藏目录 `.prototype-workbench/` 与其中的 `state.json` 在首次读取时自动搬到新布局，旧目录整体改名 `.prototype-workbench.migrated/` 保留回滚；安装级 `$DSH_HOME/prototype-workbench/` 只导入一次（在 `migrated.json` 里认领来源）。

解析不到工作区时 **fail-closed**：带了 `sessionId` 却解析不出工作区根 → 读返回 409、写一律拒绝，绝不静默回退到别人的目录；完全不带 `sessionId` 的调用只能读安装级旧文档，写会被 403。

Host 侧注册的是不需要 shell token 的前缀路由（`ctx.inject(['webServer'])`），会话通过 `?sessionId=` 指定：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/prototype-workbench/api/health` | `{ ok, dataDir, workspaceRoot, layout:{index,pages,evidence}, warnings }` |
| GET | `/prototype-workbench/api/state` | 整个工作台文档（内存形状不变：`routes[].html` / `routes[].prd`） |
| PUT | `/prototype-workbench/api/state` | 兼容整文档覆盖写，body 上限 32 MB；传入较旧 revision 返回 409 |
| POST | `/prototype-workbench/api/action` | 共享 Host 操作：apply / create-route / attach-region / attach-image / save-image |
| POST | `/prototype-workbench/api/evidence` | 上传区域截图（base64 PNG，≤16 MB），返回带 `sessionId` 的 `url` |
| GET | `/prototype-workbench/evidence/<name>.png` | 按会话解析；跨会话或匿名一律 404 |
| GET | `/prototype-workbench/vendor/*` | quill / turndown / html2canvas 静态资源 |
| POST | `/prototype-workbench/api/reveal` | 在文件管理器中定位文件；`ok`（拿到路径）与 `revealed`（真打开）分开 |

所有路由都做同源校验（`sec-fetch-site` 不属于 `same-origin`/`none` 直接 403），写请求额外要求 `content-type: application/json`。

`prd.md` 用二级标题分节，锚点写在节首，正文里可以放图片：

```markdown
## 列表排序
锚点：#order-table, button.refresh

按创建时间倒序；刷新按钮保留当前筛选。

![选中区域 100×60](/prototype-workbench/evidence/abc123def.png?sessionId=…)
```

章节 id 由标题确定性派生（`prd-` + 标题 sha1 前 6 位），所以同一份 md 每次读盘得到同一组 id，锚点与画布选区的关联不会漂移。

## 工具

单一事实源约定：**PRD 是业务逻辑的唯一权威，画布 HTML 只是它的可视化呈现**。任何交互改动都要先 `update_prd`、再 `update_prototype`，两步不可拆分；只改视觉而不动 PRD 属于缺陷。这条约定通过两处生效：

- 工具描述里写死了这条顺序（模型每次看到工具就会读到）；
- Host 用 `systemPrompt.section({ order: 8500 })` 注入一段同名策略，在真正有会话（`context.agent` 存在）时才出现，避免污染其它会话的系统提示。

- **`update_prd`** — 写某条路由的权威 PRD。`sections` 数组整体替换；或 `content` Markdown，每个 `## 标题` 起一节、可选 `锚点：a, b` 一行声明该条款管辖的 selector。
- **`update_prototype`** — 写某条路由的画布 HTML。`html` 传完整文档；或用 `html_fragment` + `selector`（`body` 或 `#id`）只替换该元素的内部 HTML。
- **`get_prototype_context`** — 只读：返回路由列表、视口尺寸、该路由的 PRD（Markdown）与 HTML，让模型在改动前拿到真实现状。
- **`prototype_link`** — 绑定/解绑：把某个 PRD 章节指到画布上的若干 selector。`sectionId`（或 `sectionTitle`）+ `selectors` + `mode`（`set`/`add`/`remove`/`clear`）。PRD 栏的「章节与联动」调的是同一个接口（`POST /prototype-workbench/api/link`），人和 agent 改出来的绑定没有区别。
- **`prototype_apply`** — 底层写入：HTML / 视口尺寸 / PRD 章节 / 新增根路由或子路由（`parentRouteId` 指定父路由，最多嵌套 10 层）。
- **`delegate_to_specialist`** — `specialty`（prototype / prd / annotation / size-fit）× `route_scope`（current / cross-page），把当前路由的视口尺寸、裁剪后的 HTML、PRD 章节索引和框选元素打包成 brief，经 `ctx.subagents.startActivation` 起子 Agent。该服务不存在时不注册这个工具。

### 画布点选带给模型的上下文

工具条打开「框选元素」后点画布里的任意元素，客户端会把下面这三类信息一起塞进原生草稿（不自动发送）：

1. **元素身份**：`selector`、`id`、`data-*` / `name` / `role` / `aria-label` 等属性，可在 HTML 里唯一定位；
2. **PRD 条款**：按 `anchors`（selector 精确或包含匹配）或元素文案匹配到的那一节 PRD 正文与标题；
3. **同步要求**：提示模型先 `update_prd` 再 `update_prototype`。

顶栏出现「选中 <selector> · 发给模型」按钮时可再手动发送一次。这样「把这个按钮改成蓝色」这类指令会连带 PRD 里「按钮状态」条款一起进上下文，而不是被当成纯视觉改动。

## 开发

没有构建步骤：`index.js` 是 Host 半边的纯 ESM，`client.js` 是浏览器半边的 `__ModuleLoader__` 工厂模块。源码即产物。

```bash
# 语法检查 + 测试（宿主机没有全局 node，用 DSH 自带的运行时）
NODE=~/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node
$NODE --check client.js
$NODE --test "test/*.test.js"
```

`test/host.test.js` 覆盖文档迁移与共享 action；`test/workbench.test.js` 覆盖每个工作区各一份文档、PRD 的 Markdown 解析、原型 HTML 片段替换，以及 `update_prd` → `update_prototype` → `get_prototype_context` 的完整读写（用临时目录做工作区，不碰真实数据）。

布局想在没有 DevTools 的情况下验证，可以跑 `.tmp/layout/check.mjs` 的思路：从 `client.js` 抽出真实 CSS，拼一个等价 DOM，再用 headless Edge `--dump-dom` 读回各盒子的实测高度。

`tools/` 下两个脚本用来读 DSH 自己的 `app.asar`（桌面版全部实现代码都打在里面，普通文件工具读不到）：

```bash
node tools/asar-read.js  <app.asar> list|cat|extract|header <regex|path> [outDir]
node tools/asar-grep.js  <app.asar> <pathRegex> <literal> [maxHits]
```

### 三个必须知道的约束

1. **Host 半边不要 `import '@deepseek-ai/...'`**。插件是从 profile 目录被加载的，那里解析不到这些包（只有 `cosmokit`、`schemastery`）。一律用 `ctx.inject([...])` / `ctx.get()` 取服务。
2. **浏览器半边发请求用 `document.baseURI` 拼路径**，不要用 `__DSH_TRANSPORT__.streamBaseUrl`——那是 Host 真实 origin，跨源且插件路由不返回 CORS 头。
3. **改完 `client.js` 必须重载窗口**（Ctrl+R）。如果 `pnpm run dev:web` 已在同一 DSH checkout 运行，Client 插件 HMR 才可能自动更新；否则需手动重载。

## 目录

```
index.js              Host 半边：HTTP 路由、每工作区文档读写、五个模型工具、单一事实源提示词
client.js             浏览器半边：Conversation View、悬浮路由树、可调画布/PRD 分栏、点选带回 PRD 条款、只读历史页签
test/                  Host 自动化测试（node --test）
cordis.patch.yml      bundle 补丁层
locale/{zh,en}.json   插件元信息与文案
docs/DETAIL.md        面板结构、交互与数据流说明
tools/                开发辅助脚本（asar 读取/检索）
.deepseek-harness/    会话记忆与逐轮工作日志（对话记录，随仓库同步）
```

## 已知限制

- 当前 DSH Client 没有向插件公开 iframe 区域截图捕获 API；iframe sandbox 也有意禁止同源访问。因此框选仅保存真实视口坐标，**不会伪造截图或放松 sandbox**。不能将截图附到聊天/PRD。
- 通过公开 `inputActions.setDraft` 将“仅坐标”写入原生聊天草稿（若运行时提供）；不会自动发送。若宿主不提供此方法，会提示用户并保留 PRD 附加路径。
- 右侧历史只读显示当前会话可用的文本消息，图片、工具细节与折叠内容仍以原生 Chat 视图为准。
- legacy `/api/state` PUT 为兼容接口：显式旧 revision 会返回 409，但缺失 revision 的旧客户端仍可写；新 Client 通过 revision 预检并刷新降低覆盖风险。并发竞争窗口未能由该兼容接口完全消除。
- 1440px 路由需要靠「适配视图」降到合适比例查看；目前有 Host 自动化测试，尚无浏览器端自动化测试。

## 许可

未声明许可，私有仓库。
