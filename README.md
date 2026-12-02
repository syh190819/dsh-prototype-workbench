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

插件只读写自己的数据目录，不碰 profile 和会话数据：

```
$DSH_HOME/prototype-workbench/state.json
```

Host 侧注册的是不需要 shell token 的前缀路由（`ctx.inject(['webServer'])`）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/prototype-workbench/api/health` | `{ ok, name, dataDir }` |
| GET | `/prototype-workbench/api/state` | 整个工作台文档（routes / activeTab / annotations） |
| PUT | `/prototype-workbench/api/state` | 兼容整文档覆盖写，body 上限 32 MB；传入较旧 revision 返回 409 |
| POST | `/prototype-workbench/api/action` | 共享 Host 操作：apply / create-route / attach-region / attach-image / save-image |

`state.json` 结构要点：

```jsonc
{
  "version": 2,
  "revision": 0,
  "activeRouteId": "home",
  "activeTab": "review",
  "routes": [
    { "id": "home", "name": "首页 Demo", "path": "/",
      "parentRouteId": null,
      "width": 1440, "height": 900, "html": "<!doctype html>…",
      "prd": [ { "id": "rules", "title": "需求规则", "body": "…", "anchors": ["#hero"],
                 "evidence": [ { "rect": {"x": 1, "y": 2, "width": 30, "height": 20}, "region": true } ] } ] }
  ],
  "annotations": [ { "routeId": "home", "prdId": "rules-1", "selector": "#hero", "note": "…" } ]
}
```

## 工具

- **`prototype_apply`** — 写某条路由的 HTML / 视口尺寸 / PRD 章节，或新增根路由/子路由（`parentRouteId` 指定父路由，最多嵌套 10 层）。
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
3. **改完 `client.js` 必须重载窗口**（Ctrl+R）。如果 `pnpm run dev:web` 已在同一 DSH checkout 运行，Client 插件 HMR 才可能自动更新；否则需手动重载。

## 目录

```
index.js              Host 半边：HTTP 路由、数据读写、两个模型工具
client.js             浏览器半边：Conversation View、悬浮路由树、可调画布/PRD 分栏、只读历史页签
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
