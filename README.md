# dsh-prototype-workbench

DeepSeek Harness（DSH）的三栏原型工作台插件：**左边页面路由树、中间可拖拽的画布、右边 PRD 文档**，右侧栏再挂一个常驻的 AI 对话页签。目标是让「写 PRD」和「出原型」在同一屏里双向定位——AI 改文档时画布跟着变，在画布上点一个元素，右边 PRD 自动跳到讲这个元素的段落。

## 功能

| 区域 | 能力 |
|---|---|
| 左侧栏入口 | 图标进入后主区域整体替换为工作台面板（`main` 槽 + `sidebar.panellist` 共用同一个 id） |
| 左栏 · 页面路由树 | 每条路由带独立视口尺寸（宽 × 高，CSS px，如 1440×900 / 375×812），条目内直接编辑；新建路由时可指定初值；切换路由画布按新尺寸重排 |
| 中栏 · 画布 | 原型 HTML 渲染在**可定位对象**里（标题条拖动、右下角手柄缩放、空白处平移、工具条缩放视图），不是铺满中栏的裸 iframe。对象内部始终是该路由的真实视口尺寸，缩放只改显示比例 |
| 右栏 · PRD 文档 | 需求规则 / 验收要点 / 开发细则等章节，可挂锚点选择器；每章节可写标注 |
| 框选联动 | 「框选元素」开启后在画布内点选元素，命中锚点的章节自动高亮并滚动定位，选中选择器显示在顶栏 |
| 右侧栏对话 | 自注册的 `sidebarRight` 页签，连到当前会话，可直接发消息 |
| Host 工具 | `prototype_apply` 写路由 HTML/尺寸/PRD；`delegate_to_specialist` 把当前路由上下文打包交给子 Agent |
| HTTP API | 插件自有数据目录的读写接口，便于脚本与外部工具复用 |

## 安装

DSH 里用 `plugin_manager` 以**绝对目录**安装（会把本仓库软链进 profile，无需构建、无需发布 npm）：

```
plugin_manager action=install_bundle target=<本仓库绝对路径>
```

装完 Host 半边立即生效；**浏览器半边要在 DSH 窗口按 Ctrl+R 重载**才会加载 `client.js`。

手工安装等价于把本目录软链到：

```
<DSH_HOME>/profiles/<profile>/node_modules/@local/dsh-prototype-workbench
```

## 数据与接口

插件只读写自己的数据目录，不碰 profile 和会话数据：

```
$DSH_HOME/prototype-workbench/state.json
```

Host 侧注册的是不需要 shell token 的前缀路由（`ctx.inject(['webServer'])`）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/prototype-workbench/api/health` | `{ ok, name, dataDir }` |
| GET | `/prototype-workbench/api/state` | 整个工作台文档（routes / activeTab / annotations） |
| PUT | `/prototype-workbench/api/state` | 整文档覆盖写，body 上限 32 MB |

`state.json` 结构要点：

```jsonc
{
  "version": 1,
  "activeRouteId": "home",
  "activeTab": "review",
  "routes": [
    { "id": "home", "name": "首页 Demo", "path": "/",
      "width": 1440, "height": 900, "html": "<!doctype html>…",
      "prd": [ { "id": "rules", "title": "需求规则", "anchor": "#hero",
                 "blocks": [ { "id": "rules-1", "title": "…", "body": "…", "anchor": "#hero" } ] } ] }
  ],
  "annotations": [ { "routeId": "home", "prdId": "rules-1", "selector": "#hero", "note": "…" } ]
}
```

## 工具

- **`prototype_apply`** — 写某条路由的 HTML / 视口尺寸 / PRD 章节，或新增路由。
- **`delegate_to_specialist`** — `specialty`（prototype / prd / annotation / size-fit）× `route_scope`（current / cross-page），把当前路由的视口尺寸、裁剪后的 HTML、PRD 章节索引和框选元素打包成 brief，经 `ctx.subagents.startActivation` 起子 Agent。

## 开发

没有构建步骤：`index.js` 是 Host 半边的纯 ESM，`client.js` 是浏览器半边的 `__ModuleLoader__` 工厂模块。源码即产物。

```bash
# 语法检查（宿主机没有全局 node，用 DSH 自带的运行时）
~/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node --check client.js
```

`tools/` 下两个脚本用来读 DSH 自己的 `app.asar`（桌面版全部实现代码都打在里面，普通文件工具读不到）：

```bash
node tools/asar-read.js  <app.asar> list|cat|extract|header <regex|path> [outDir]
node tools/asar-grep.js  <app.asar> <pathRegex> <literal> [maxHits]
```

### 三个必须知道的约束

1. **Host 半边不要 `import '@deepseek-ai/...'`**。插件是从 profile 目录被加载的，那里解析不到这些包（只有 `cosmokit`、`schemastery`）。一律用 `ctx.inject([...])` / `ctx.get()` 取服务。
2. **浏览器半边发请求用 `document.baseURI` 拼路径**，不要用 `__DSH_TRANSPORT__.streamBaseUrl`——那是 Host 真实 origin，跨源且插件路由不返回 CORS 头。
3. **改完 `client.js` 必须重载窗口**（Ctrl+R）。没有 HMR，除非你另外跑着 `pnpm run dev:web`。

## 目录

```
index.js              Host 半边：HTTP 路由、数据读写、两个模型工具
client.js             浏览器半边：左侧栏入口、三栏面板、画布、PRD、右侧对话页签
cordis.patch.yml      bundle 补丁层
locale/{zh,en}.json   插件元信息与文案
docs/DETAIL.md        面板结构、交互与数据流说明
tools/                开发辅助脚本（asar 读取/检索）
.deepseek-harness/    会话记忆与逐轮工作日志（对话记录，随仓库同步）
```

## 已知限制

- 右侧栏对话页签是**本插件自带的输入框**（`ctx.sessions.retain` 往当前会话发消息 + 就近消息回显），不是把宿主原生对话面板整块搬进来。原生嵌法依赖 `renderFactorySlot('conversation.content', { variant: 'embedded' })`，在第三方 tab 里拿不到配套 inject，硬接会抛错。
- 页签标题在部分宿主版本上会回退成 kind 名（`prototype-workbench-chat`）。
- 中栏宽度由宿主 layout 决定，1440px 的路由需要靠「适配视图」降到合适比例查看。
- 拖拽/缩放/框选的交互只在开发机上手工验过，没有自动化测试。

## 许可

未声明许可，私有仓库。
