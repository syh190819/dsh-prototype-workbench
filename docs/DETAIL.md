# Prototype Workbench · 面板与数据流

原型工作台作为原生对话的一个 Conversation View 使用：从会话顶部 View 栏点击“更多”（…），选择“原型工作台模式”即可进入。输入框工具栏旁的“◇ 原型设计”快捷按钮会将设计提示写入原生聊天草稿（如已有内容，会先明确确认替换），但不会自动切换工作台视图或发送消息；用户检查提示后可自行发送。宿主仍持有页面底部的原生聊天输入框，工作台不替换它；右侧栏提供当前对话的只读历史。AI 收到明确设计请求后可调用 `prototype_apply` 修改工作台数据，并应提醒用户手动切换 View 查看结果。

## 快捷入口与 AI 协作

- 输入框工具栏旁的“◇ 原型设计”按钮将中文设计提示追加到原生 composer 草稿（已有内容时先二次确认）；不发送消息、不切换 View。
- 这是刻意的安全回退：已检查的 composer 插槽没有 `openView` owner prop；公开 `openView(view, focus)` 仅属于 `conversation.view`。不通过 DOM、私有 store 或自动提交模拟导航。
- 用户明确提出设计请求后，AI 可调用 `prototype_apply` 写路由/HTML/PRD；Host 工具目前不能主动切换 Client View。AI 应告知用户手动从 View 菜单打开工作台。
- 要实现点击按钮或 AI 工具后自动打开，需要 DSH 提供公开的会话级 View 导航服务/事件，并确认 Host→当前会话 Client 的寻址语义。

## 底栏

插件**不再**往 `conversation.composer.dock` 注册任何东西：草稿框上方那行「正在分析请求 / 正在使用 …」由宿主自己渲染，插件再复刻一条会和宿主重复，所以在需求里被去掉了。工作台里要表达「AI 在做什么」，靠的是顶栏右上角的保存提示与原型透出（`store.notice`），不再有第二条状态行。

## 结构

- **顶栏：页面下拉 + 复制路径**：切换页面不再占用画布角落——「原型工作台」这一行上有当前页名的下拉按钮（点开就是原来的路由树，可新建子页面、删除、看到每页的 `/path · 视口 · 标注数`），旁边是「复制路径」按钮：复制该页在磁盘上的文件夹（`prototype/pages/<slug>-<id>`）到剪贴板并提示「复制地址成功」，鼠标悬浮时提示里就是完整地址。它不再调用文件管理器（`POST /api/paths` 拿到绝对路径，因此未重启 Host 时只会提示「暂未取到路径」）。
- **画布**：原型 HTML 渲染在一个**可定位对象**里，不是铺满的画布 iframe。左栏顶部只有「原型画布」一行标题；「选取 / − 89% + / 适配视图」那一行是悬浮在画布上的一条工具条（白底、圆角、投影），不占画布高度。
- **画布与 PRD**：两个同级区域，初始各占 50%；分隔条可拖拽调宽（20%–80%）并支持键盘方向键。画布尺寸改变时，画布视口会自动适配。
- **一屏高度，两个面板各自滚动**：工作台根节点只有一屏高——`WorkbenchPage` 启动时向上找最近的可滚动祖先（`overflow-y: auto|scroll`），把根节点高度钉成 `祖先可视高 − 自身顶边偏移`（下限 320px），并用 `ResizeObserver` 跟随宿主窗口变化，所以**整页不再出现工作台自己的滚动条**（`overscroll-behavior: contain` 顺带挡住滚动链）。左栏的滚轮是缩放画布（0.1×–3×，以光标为锚点，只要指针在左栏内就生效，路由树自己保留滚动）；右栏的滚动只翻动 Quill 正文（`.ql-container` 是右栏唯一的滚动容器）。**第一帧是「加载工作台…」占位（还没有 `.pw-root`），所以这段测量必须跟着 `snapshot.loading` 重跑一次**——写成只跑一次的 `[]` effect 会拿不到根节点、早期返回，页面就退回全局滚动。
- **画布**：原型 HTML 渲染在一个**可定位对象**里，不是铺满的画布 iframe。对象可拖动（标题条）、可缩放（右下角手柄），画布背景可平移，工具条可缩放视图，**滚轮在画布上即缩放（以光标为锚点，0.1×–3×）**。对象内部始终是 route 的视口尺寸，缩放只影响显示比例。
- **尺寸可数输**：工具条右侧是两个 `input[type=number]`（宽 × 高，单位 px，160–6000 / 120–6000），回车或失焦即写回路由并重排画布，拖动右下角手柄时数字同步跳动。
- **顶栏刷新**：标题后的「↻ 刷新」先 `commitSave()` 冲掉 350 ms 防抖里的未保存修改，再整份 `reloadState()`，把提示写进顶栏右侧那一行（「刷新成功 YYYY-MM-DD HH:MM:SS」，与「保存完成 …」共用同一个位置），并通过 `reloadNonce` 让画布 iframe 与 PRD 编辑器一起重建。
- **画布手势归画布**：框选、点选、平移、滚轮缩放都在画布层统一接管（`pointerdown` capture + `wheel {passive:false}` + `preventDefault/stopPropagation`），不会冒泡成宿主的「调整聊天列宽」。工具按钮、浮层操作条、对象标题条、右下角手柄等控件照常放行。
  - 护栏只做一件事：document capture 阶段拦下宿主自己绑定的 `[data-width-handle]` 竖条（它与画布的 `pointerdown` 都在捕获阶段竞争）。**不要在 `.pw-root` 上 `stopPropagation`**——React 18 的事件委托挂在 `.pw-root` 之外的宿主根容器上，冒泡被掐掉后 `onMouseDown` 全部失效，三种拖拽会一起死，而按钮点击仍然正常。
- **拖拽一定能结束**：所有拖拽（拖对象、拖平移、拖手柄、拖框选、拖分隔条）走同一个 `trackPointer(onMove, onEnd)` 收口——拖拽期间给画布/body 打 `data-dragging`，CSS 把原型 iframe 设为 `pointer-events:none`（否则指针滑进 iframe 后父窗口收不到 mouseup，拖拽会卡住）；结束信号除了 `pointerup/mouseup`，还包括 `pointercancel`、窗口 `blur`、页面隐藏、`Esc`。同一时刻只允许一个拖拽（重复 `pointerdown` 被忽略，新的按下会先清掉残留状态）。
- **点选与框选（同一个「选取」开关）**：工具条只有一个「选取」按钮，点选还是框选由动作决定——按下后位移不超过 3px 算**点选**（松手时用 `elementFromPoint` 取该位置的元素，画布上留下高亮框与 selector 标签，另有更淡的 hover 框跟随）；拖动超过 3px 算**框选**（拉出虚线矩形，松手后在画布层生成区域）。两种结果都会在画布上弹出**浮层操作条**：点选条是「选择器 + 发给模型 + 取消」，框选条是「加入草稿 / 选择章节 / 附加 / 发给模型 / 取消」。`Esc` 取消当前手势并退出选取模式。
- **需求文档**：右侧标题是「需求文档」，富文本/源码是一个压在该行右端的圆角开关。没有「保存」按钮：「脱离焦点即存」（编辑器外层 `onBlur` 触发冲刷）、每 30 秒定时存一次、`Ctrl/⌘+S` 立即存，有改动才会写；结果提示落在工作台顶栏右侧，形如「保存完成 2026-12-03 18:21:14」。标题/列表/代码块/引用都是真样式；编辑器里的 HTML 在每次变更后经 Turndown 转回 Markdown 再按 `## 标题` 分节解析，因此 `##` 分节、`锚点：a, b`、章节 id 复用等规则与纯文本时代完全一致——Markdown 仍是唯一落盘格式。Quill 的静态资源由 Host 的 `/prototype-workbench/vendor/*` 提供（`vendor/quill.js`、`vendor/quill.snow.css`、`vendor/turndown.js`，均为本地文件），本地加载失败时回落到 jsDelivr CDN；两者都失败则提示切到「源码」直接改 Markdown。文本域上方显示区域框选坐标、目标章节与「附加」按钮。
- **章节与联动（默认收起）**：编辑器上方是一行可展开的绑定栏，收起时只占一行——chevron + 「章节与联动」+「N 处绑定」（画布有选中时再加「画布已选中 X」），点这一行才展开每节明细。展开后每行一个 PRD 章节：章节名 + 它管辖的 selector chip（点 chip → 画布滚到该元素并高亮 1.6 秒；点 chip 上的 × → 解绑）+「+ 绑定选中」（把画布当前点选的元素加进该章节）。**编辑器本身不再响应标题/锚点点击** —— 以前每个 `h2` 都能点，用户看不出它到底连到哪里；现在绑定关系只有这一处可见、可改。
- **锚点是结构，不是正文**：编辑器显示的 Markdown 会滤掉 `锚点：` 行（`stripAnchorLines`），保存时按章节标题把已存的 anchors 重新贴回（`mergeAnchors`），所以`prd.md` 里那行仍然是唯一落盘形式，但正文读起来只有规则本身。改名等于新章节、从零开始绑定。

## 路由树就是页面清单

工作台只有一个视图，没有 Tab。页面清单不单列一张表——它就是「原型工作台」这一行上的页面下拉：

- 顶栏按钮显示当前页名与 `▾`，点开是一个浮层，里面就是路由树；点浮层外面关闭。

- 每一行第一行是页面名 + 「新建子页面」「删除」两个图标按钮，第二行是 `/path · 视口`（有标注时再加 `· N 注`）。
- 点页面名切换路由并顺手收起树；`+` 新建子页面（最多 10 层，到顶只提示不新建）；垃圾桶走二次确认，删父页面会连子树一起删。
- 路径过长时截断显示，尺寸/节数是等宽数字，`aria` 标签与 `title` 仍带完整信息。
- 旧版 `UI List` 表格（路径、视口、PRD 章节数、标注数）已并入这一行，避免同一份清单出现两次。

## 尺寸与持久化

- 尺寸属于**路由**，不属于画布视图：切换路由时画布对象自动换成新路由的宽高，视图缩放随之重新适配（`min(可用宽/route.width, 可用高/route.height, 1)`，下限 0.2）。
- 顶栏右侧的徽标显示当前路由尺寸，画布工具条显示当前显示比例；两者不同——前者是设计视口，后者是屏幕上的缩放。
- 所有改动（HTML、尺寸、PRD、标注、当前路由与 Tab）都防抖 350 ms 后整体写回工作区的 `prototype/` 文件树（每路由 `page.html` + `prd.md`，外加 `index.json`），刷新与重启后原样恢复。
- **存盘护栏**：Quill 把任何列表都存成 `<ol>`、只在 `<li data-list>` 上区分样式，转换前会先把 bullet 容器改回 `<ul>`（否则每次保存都把 `- ` 变成 `1. `）；编辑器路径另有一条护栏——一次保存如果让内容行数掉到原来的 40% 以下（12 行以上才触发），会拒绝写入并在 PRD 面板显示原因，只有切到「源码」才放行这类删改。

## 联动流程

1. 画布层在「选取」模式下用一层透明 `.pw-surface` 盖住原型对象，指针事件全部由画布接管：按下记起点，位移 > 3px 走框选，否则在松手时向 iframe 发 `probe` 指令，由桥内 `document.elementFromPoint` 取该坐标上的元素。
2. iframe 内的 bridge 生成选择器（`#id` 优先，否则 `tag.class:nth-of-type(n)`，最多 8 层），带标签名与包围盒回传宿主；包围盒以 iframe 自身视口为原点，宿主换算成画布坐标时加上对象偏移。
3. 命中元素后画布上出现高亮框与 selector 标签，浮层操作条提供「发给模型」；右栏富文本按锚点精确匹配、再包含匹配、最后按可见文字前 12 字模糊匹配并滚动定位。
4. 框选时画布层画虚线矩形，松手把矩形换算回页面坐标并夹进 `[0, route 视口]`，浮动操作条贴在矩形下方。
5. 对框选区域，浮层操作栏可直接把坐标作为区域证据写入（需选目标章节），或「发给模型」把「路由 + 区域坐标 + 命中的 PRD 条款 + 先 update_prd 再 update_prototype 的同步要求」写进原生聊天草稿；不自动发送。保存状态会区分未保存、保存中、成功、失败；失败时提供重试或冲突提示。
6. 截图不依赖父窗口读 iframe（sandbox 是不透明源，父窗口拿不到 DOM）：桥接脚本在 iframe 内部按需插入 `/prototype-workbench/vendor/html2canvas.min.js`，对 `document.body` 的指定矩形跑 `html2canvas` → `toDataURL('image/png')` → `postMessage` 回画布。20 秒超时；原型里若有跨域图片导致画布被污染，返回可读错误而不是静默失败。PNG 经 `POST /prototype-workbench/api/evidence` 落成 `<工作区>/prototype/evidence/<随机名>.png`（≤16MB），再由 `GET /prototype-workbench/evidence/<name>.png?sessionId=` 读回；PRD 里只写一行 Markdown 图片语法，Markdown 仍是 PRD 的唯一落盘格式。
7. 区域浮层操作条上的「截图到需求点」把截图追加到目标章节正文末尾（`![选中区域 W×H（导出 Npx）](…png?sessionId=…)`），富文本编辑器里立刻可见。

### 点选元素 → 带回 PRD 条款

点选除定位之外还要把「改动对象」说清楚，否则模型只会当成纯视觉调整：

1. bridge 除选择器外还回传元素身份：`id`、`name`、`role`、`type`、`aria-label` 与全部 `data-*`（最多 16 个，值截断 80 字符），这些是 HTML 里唯一定位的凭据。
2. 客户端据此匹配 PRD 章节（先按 `anchors` 精确匹配、再包含匹配、最后按元素文字匹配），把命中的标题、正文与章节锚点一起写进上下文。
3. 点选后画布上的浮层操作条出现「发给模型」，点击即把「路由 + 视口 + 元素身份 + PRD 条款 + 先 update_prd 再 update_prototype 的同步要求」写入原生草稿；框选区域的草稿同样追加这条同步要求。仍然不自动发送，由用户确认后发出。**点击后停留在工作台视图**（不跳回对话记录）：草稿已写好，用户就在下方原生 composer 里确认发送。

## 路由层级

`routes[]` 可选 `parentRouteId`；未设置的旧路由视作根路由。Host 归一化会清理不存在父级、循环或超出 10 层的层级关系；新建操作会拒绝第 11 层。`prototype_apply` 同样支持 `parentRouteId`。

## 数据

每个**工作区**一个**可见文件夹**：`<workspaceRoot>/prototype/`，通过 Host 的 `/prototype-workbench/api/state` 读写，不触碰 profile 或会话数据。里面是给人看、也给人改的可读文件：

- `index.json` — 只存元数据（路由 id/名称/路径/父子关系/视口、`files` 相对路径、标注、`revision`、`activeRouteId`），不含 HTML 与 PRD 正文；
- `pages/<slug>-<routeId>/page.html` — 该路由的完整原型文档；
- `pages/<slug>-<routeId>/prd.md` — 该路由的 PRD（`##` 章 / `###` 节 / `####` 细点三级结构，建议编号如 `## 4. 事件与状态` / `### 4.1 提交`；可选 `锚点：a, b` 行声明管辖的 selector；模板十章全部保留，不适用的章写 `无` 或 `/`）；
- `evidence/` — 区域截图 PNG。

**默认模板**：工作区还没有 `prototype/` 文件夹时，Host 不创建空文档，而是读取插件内置的 `templates/prototype/`（欢迎页 + 设置页，两页的 `prd.md` 分别用 `锚点：` 绑定本页真实选择器，并与 `templates/prd-template.md` 的十类章节骨架一致）。模板是只读的：`/api/health` 返回 `template: true` 表示当前展示的是模板；用户第一次保存时，整份模板作为用户自己的副本落盘到 `<workspaceRoot>/prototype/`，之后读写都走这份副本。已有 `prototype/` 文件夹的工作区完全走原逻辑，不受模板影响。

写入先写临时文件再 `rename`，逐个路由落盘后再更新 `index.json`；`index.json` 损坏会报错而不是被清空，`page.html` 缺失时该路由退化为空文档占位。旧的隐藏目录 `.prototype-workbench/` 会在首次读取时迁移进 `prototype/` 并改名 `.prototype-workbench.migrated/`（保留可回滚）；再旧的全局文档 `$DSH_HOME/prototype-workbench/state.json` 只读导入一次，认领标记为 `prototype/migrated.json`。字段说明见仓库根目录 `README.md`。

几条保护：

- **fail-closed**：带 `sessionId` 但解析不出工作区根时，读返回 409、写一律拒绝，绝不静默回退到全局目录（否则会把别人的原型写成自己的）；完全不带 `sessionId` 的调用只能读安装级旧文档，写被 403。
- **同源校验**：所有路由检查 `sec-fetch-site`（非 `same-origin`/`none` 直接 403），写请求要求 `content-type: application/json`，挡住跨站表单与简单请求。
- **超长章节护栏**：某节正文 > 20,000 字符时（典型的重复转义事故）读出来标记 `oversized` 并截断显示，`/api/health` 的 `warnings` 计数；回写时若能按「同路由 + 同序号 + 同标题」匹配回原文就自动恢复，匹配不上则 409 拒绝，避免把半截内容覆盖回文件。
- **章节 id 稳定**：id 由标题确定性派生（`prd-` + 标题 sha1 前 6 位），同一份 `prd.md` 每次读盘得到同一组 id，文档内标题/锚点链接与画布选区的关联不会漂移。

## 自动保存

编辑 PRD 是**幂等**的：编辑器把富文本转回 Markdown，规范化后与磁盘上的内容只差空白或标记时，`commit` 直接短路，不写库、不 bump `revision`。`PrdPane` 的 `key` 只跟 `route.id` 和显式的「↻ 刷新」计数（`reloadNonce`）走，**绝不跟 `revision`**：若按 revision 重挂，每次保存都会重建 Quill（右侧滚动条跳回顶部），并触发卸载冲刷把同一段文本再写一次，形成约 1 次/秒的自持循环。程序化写入（vendor 编辑器载入后的首次 seed、外部内容同步）都用 `seedingRef` 包住，那段时间的 `text-change` 不算编辑；离开路由时只有 `dirtyRef` 为真才冲刷未保存草稿。

## PRD 防腰斩

富文本往返一旦出错（Quill 把程序写入通过 MutationObserver 以 `source="user"` 重发、Turndown 把 `<p><br></p>` 翻成空行），会**静默**把 `prd.md` 的列表与正文抹掉。四道防线：

- **回声不重绘**：外部更新若在去掉 `锚点：` 行后与编辑器当前文本相同，直接跳过，不重建 DOM。
- **程序写入窗口**：真正的重绘前把 `programmaticUntilRef` 置为 `Date.now() + 1500`，窗口内的 `text-change` 一律丢弃——Quill 2 会忽略 `'silent'` 并把事件标成 `user`，只靠同步 ref 挡不住。
- **结构守卫（所有入口）**：编辑器、源码、`Ctrl+S`、30 秒定时冲刷、`addSection` 全部经过 `structureRegression(旧, 新)`：无序列表少于 60%、标题少于 60%、正文字数少于 50%（且原有量足够）即拒绝保存并提示；同一段文本再保存一次视为确认。
- **Host 备份**：`writeDocumentTree` 写 `prd.md` 前，若检测到同样的结构退化，先落一份 `prd.md.bak-YYYYMMDD-HHmmss`，再覆盖。

## 工具

单一事实源：PRD 是业务逻辑的唯一权威，画布 HTML 只是它的渲染。所以写入被拆成一对必须按顺序调用的工具，另有只读上下文工具：

- `update_prd`：写权威 PRD（`sections` 整体替换，或 `content` Markdown）。文档形状是 `##` 章 → `###` 节 → `####` 细点并带编号；模板十章每章都必须出现，不适用写 `无` 或 `/`；`锚点：a, b` 声明管辖的 selector。返回 `warnings` 提醒空章节、散文化长段、章数不足，agent 应在同一轮内修完。
- `prototype_link`：**唯一**的绑定写入口（`POST /prototype-workbench/api/link` 与工具体共用 `applyLinkEdit`）。`sectionId`/`sectionTitle` 指定条款，`selectors` 给 CSS 选择器，`mode` 为 `set`（默认）/`add`/`remove`/`clear`；选择器去空、去重、截断 200 字符、最多 20 个。客户端绑定栏调的就是这个接口，所以人和 agent 改绑定的结果完全一致。
- `update_prototype`：写画布 HTML（完整文档，或 `html_fragment` + `selector` 只替换某元素内部）。
- `get_prototype_context`：只读返回路由列表、视口、PRD 与 HTML。
- `prototype_apply`：底层写入，HTML / 尺寸 / PRD / 新增路由。
- `delegate_to_specialist`：把当前路由的尺寸、HTML 与 PRD 章节索引打包交给子 Agent（specialty: prototype / prd / annotation / size-fit；route_scope: current / cross-page）；`subagents` 服务不存在时不注册。

同一策略还会通过 `systemPrompt.section({ name: 'prototype-workbench:single-source', order: 8500 })` 注入会话系统提示，且只在 `context.agent` 存在时返回正文，避免影响无关会话。

Host action `POST /prototype-workbench/api/action` 与 `prototype_apply` 共用同一操作函数。文档版本 2 使用单调递增 `revision`；图片证据只持久化 Host 附件引用，不在状态 JSON 中存 base64。旧 version 1 文档会迁移读取。

## 开发约束

Host 半边不能静态 import `@deepseek-ai/*`（profile 解析不到），浏览器半边请求基址用 `document.baseURI`，改完 `client.js` 必须重载窗口（Ctrl+R）；**改完 `index.js` 必须重启 DSH**，Host 路由与工具注册都不热更新。测试用 `node --test "test/*.test.js"`。完整说明见 `AGENTS.md`。
