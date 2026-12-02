# Prototype Workbench · 面板与数据流

原型工作台作为原生对话的一个 Conversation View 使用：从会话顶部 View 栏点击“更多”（…），选择“原型工作台模式”即可进入。输入框工具栏旁的“◇ 原型设计”快捷按钮会将设计提示写入原生聊天草稿（如已有内容，会先明确确认替换），但不会自动切换工作台视图或发送消息；用户检查提示后可自行发送。宿主仍持有页面底部的原生聊天输入框，工作台不替换它；右侧栏提供当前对话的只读历史。AI 收到明确设计请求后可调用 `prototype_apply` 修改工作台数据，并应提醒用户手动切换 View 查看结果。

## 快捷入口与 AI 协作

- 输入框工具栏旁的“◇ 原型设计”按钮将中文设计提示追加到原生 composer 草稿（已有内容时先二次确认）；不发送消息、不切换 View。
- 这是刻意的安全回退：已检查的 composer 插槽没有 `openView` owner prop；公开 `openView(view, focus)` 仅属于 `conversation.view`。不通过 DOM、私有 store 或自动提交模拟导航。
- 用户明确提出设计请求后，AI 可调用 `prototype_apply` 写路由/HTML/PRD；Host 工具目前不能主动切换 Client View。AI 应告知用户手动从 View 菜单打开工作台。
- 要实现点击按钮或 AI 工具后自动打开，需要 DSH 提供公开的会话级 View 导航服务/事件，并确认 Host→当前会话 Client 的寻址语义。

## 结构

- **悬浮路由树**：画布左上角的可折叠树形导航，不占分栏宽度；路由可嵌套最多 10 层，可在根或指定父路由下新建。
- **画布与 PRD**：两个同级区域，初始各占 50%；分隔条可拖拽调宽（20%–80%）并支持键盘方向键。画布尺寸改变时，画布视口会自动适配。
- **画布**：原型 HTML 渲染在一个**可定位对象**里，不是铺满的画布 iframe。对象可拖动（标题条）、可缩放（右下角手柄），画布背景可平移，工具条可缩放视图。对象内部始终是 route 的视口尺寸，缩放只影响显示比例。
- **需求文档**：按章节展示需求规则 / 验收要点 / 开发细则。每个章节可挂锚点选择器；画布上点选元素后，命中锚点的章节自动高亮并定位。每章节可写标注，标注会记录当时的选中选择器。

## Tab

- `Demo`：可交互原型（iframe sandbox，允许脚本与表单）。
- `评审原型`：同一画布，开启「框选元素」后点击画布内元素即联动 PRD。
- `UI List`：所有路由的路径、视口、PRD 章节数、标注数的总表。

## 尺寸与持久化

- 尺寸属于**路由**，不属于画布视图：切换路由时画布对象自动换成新路由的宽高，视图缩放随之重新适配（`min(可用宽/route.width, 可用高/route.height, 1)`，下限 0.2）。
- 顶栏右侧的徽标显示当前路由尺寸，画布工具条显示当前显示比例；两者不同——前者是设计视口，后者是屏幕上的缩放。
- 所有改动（HTML、尺寸、PRD、标注、当前路由与 Tab）都防抖 350 ms 后整体写回 `state.json`，刷新与重启后原样恢复。

## 联动流程

1. 工具条开启「框选元素」→ 通过 `postMessage` 把 `mode=pick` 送进 iframe。
2. iframe 内的 bridge 捕获点击，生成选择器（`#id` 优先，否则 `tag.class:nth-of-type(n)`，最多 8 层），带标签名与包围盒回传宿主。另可在视口内拖拽矩形区域，坐标以路由 CSS px 为单位显示。
3. 右栏先按锚点精确匹配、再按锚点包含匹配、最后按可见文字前 12 字模糊匹配，命中即高亮并滚动到该章节，选中选择器同时显示在顶栏。
4. 在该章节输入标注并提交，标注与选择器一起写进 `annotations`。
5. 对框选区域，浮动操作栏要求明确选择目标 PRD 章节后，才可将坐标作为区域证据写入；成功后顶栏显示目标章节。也可将路由+坐标写入原生聊天草稿（若宿主公开 `inputActions.setDraft`）；不自动发送。保存状态会区分未保存、保存中、成功、失败；失败时提供重试或冲突提示。
6. 目前没有受支持的 iframe 截图捕获 API，故不附带截图，且保持 iframe sandbox 不变。

## 路由层级

`routes[]` 可选 `parentRouteId`；未设置的旧路由视作根路由。Host 归一化会清理不存在父级、循环或超出 10 层的层级关系；新建操作会拒绝第 11 层。`prototype_apply` 同样支持 `parentRouteId`。

## 数据

文档保存在插件自己的数据目录 `$DSH_HOME/prototype-workbench/state.json`，通过 Host 的 `/prototype-workbench/api/state` 读写，不触碰 profile 或会话数据。字段说明见仓库根目录 `README.md`。

## 工具

- `prototype_apply`：写入某条路由的 HTML、视口尺寸或 PRD 章节。
- `delegate_to_specialist`：把当前路由的尺寸、HTML 与 PRD 章节索引打包交给子 Agent（specialty: prototype / prd / annotation / size-fit；route_scope: current / cross-page）。

Host action `POST /prototype-workbench/api/action` 与 `prototype_apply` 共用同一操作函数。文档版本 2 使用单调递增 `revision`；图片证据只持久化 Host 附件引用，不在状态 JSON 中存 base64。旧 version 1 文档会迁移读取。

## 开发约束

Host 半边不能静态 import `@deepseek-ai/*`（profile 解析不到），浏览器半边请求基址用 `document.baseURI`，改完 `client.js` 必须重载窗口。完整说明见 `AGENTS.md`。
