# Prototype Workbench · 面板与数据流

三栏联动的原型工作台，从左侧栏图标进入，主区域替换为工作台面板。

## 结构

- **左栏 · 页面路由树**：每条路由自带视口尺寸（宽 × 高，单位 CSS px）。尺寸可直接在条目内编辑，切换路由时画布按该路由的尺寸重排。
- **中栏 · 画布**：原型 HTML 渲染在一个**可定位对象**里，不是铺满的画布 iframe。对象可拖动（标题条）、可缩放（右下角手柄），画布背景可平移，工具条可缩放视图。对象内部始终是 route 的视口尺寸，缩放只影响显示比例。
- **右栏 · PRD 文档**：按章节展示需求规则 / 验收要点 / 开发细则。每个章节可挂锚点选择器；画布上点选元素后，命中锚点的章节自动高亮并定位。每章节可写标注，标注会记录当时的选中选择器。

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
2. iframe 内的 bridge 捕获点击，生成选择器（`#id` 优先，否则 `tag.class:nth-of-type(n)`，最多 8 层），带标签名与包围盒回传宿主。
3. 右栏先按锚点精确匹配、再按锚点包含匹配、最后按可见文字前 12 字模糊匹配，命中即高亮并滚动到该章节，选中选择器同时显示在顶栏。
4. 在该章节输入标注并提交，标注与选择器一起写进 `annotations`。

## 数据

文档保存在插件自己的数据目录 `$DSH_HOME/prototype-workbench/state.json`，通过 Host 的 `/prototype-workbench/api/state` 读写，不触碰 profile 或会话数据。字段说明见仓库根目录 `README.md`。

## 工具

- `prototype_apply`：写入某条路由的 HTML、视口尺寸或 PRD 章节。
- `delegate_to_specialist`：把当前路由的尺寸、HTML 与 PRD 章节索引打包交给子 Agent（specialty: prototype / prd / annotation / size-fit；route_scope: current / cross-page）。

## 开发约束

Host 半边不能静态 import `@deepseek-ai/*`（profile 解析不到），浏览器半边请求基址用 `document.baseURI`，改完 `client.js` 必须重载窗口。完整说明见 `AGENTS.md`。
