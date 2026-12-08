# AGENTS.md

DSH 插件：会话内原型工作台（Conversation View + 画布左上悬浮路由树 + 可拖拽画布 + 同级 PRD 面板 + 右侧只读对话历史）。
零构建、零运行时依赖，源码即产物。

## 跑起来

```bash
# 首次安装时把本目录软链进 profile；已安装的工作区源码会直接生效
plugin_manager action=install_bundle target=<本仓库绝对路径>

# 语法检查（宿主机常常没有全局 node，用 DSH 自带的）
"$DSH_HOME/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node" --check client.js

# Host 半边自检
curl -s http://127.0.0.1:<web-port>/prototype-workbench/api/health
```

装完 **Host 半边立即生效，客户端半边必须重载窗口（Ctrl+R）**，否则你改的 `client.js` 不会执行。

## 分支约定

- `dev` 是插件**发布分支**：只含插件代码、文档和 `templates/` 文档模板，**不含示例原型/需求文档数据**（`prototype/`、`factory-*.html`、`.build-routes.cjs`、`.inject-routes.cjs` 等已移除并由 `.gitignore` 排除）。后续插件更新都提交到 `dev`。
- `main` 保留完整开发示例数据，不作为发布源。安装插件时用 `dev` 分支的工作区。

## 结构

- `index.js` — Host 半边：`webServer` 前缀路由读写 `<workspaceRoot>/prototype/`（`index.json` 元数据 + `pages/<slug>-<id>/{page.html,prd.md}` + `evidence/`，解析不到工作区时 fail-closed）；另有 `/vendor/*` 静态资源与 `/evidence/*` 区域截图读写（`POST /api/evidence` 落盘、`GET /evidence/<name>.png?sessionId=` 读回）、`POST /api/reveal` 在文件管理器中定位、`POST /api/paths` 返回某页的绝对路径（顶栏「复制路径」用它）；注册 `update_prd`、`update_prototype`、`get_prototype_context`、`prototype_apply`、`delegate_to_specialist` 五个工具，并用 `systemPrompt.section({ order: 8500 })` 注入「PRD 是唯一事实源」策略。
- `client.js` — 浏览器半边：注册 `conversation.view` 工作台视图、会话 View“更多”菜单的显式入口、画布对象、PRD 联动及 `sidebarRight` 只读对话历史页签；保留宿主原生 composer。
- `cordis.patch.yml` — bundle 补丁；`locale/` — 插件元信息；`docs/DETAIL.md` — 面板与数据流说明。
- `.deepseek-harness/` — 会话记忆与逐轮日志，是对话记录的权威副本，随仓库同步，**不要删**。

## 硬约束（踩过的坑）

1. Host 半边**禁止** `import '@deepseek-ai/...'`：插件从 profile 目录加载，那里没有这些包。用 `ctx.inject([...])` / `ctx.get()`。
2. 浏览器半边请求基址用 **`document.baseURI`**，不要用 `__DSH_TRANSPORT__.streamBaseUrl`（跨源、无 CORS）。
3. `client.js` 中插件自有槽位 key/id 使用包名 `@local/dsh-prototype-workbench`；会话工作台注册在 `conversation.view`，不得覆盖 `main:conversation` 或宿主 composer。
4. 画布必须是**可定位对象**（draggable iframe），不要退化成铺满中栏的 iframe。
5. 文件删除在 DSH 的 workspace-write 沙箱下会被拒；清理文件需要一次性 `danger-full-access` 授权。
6. **改 Host 半边（`index.js`）不会热更新**（包括 `/prototype-workbench/vendor/*` 静态路由：未重启时浏览器只能走 CDN 兜底）：加/改的 HTTP 路由会 404、新工具不出现，必须重启 DSH。只有 `client.js` 能靠 Ctrl+R 生效。判断某个行为是 Host 还是 Client 的，先看它是否需要重启。

## 当前状态

- 已可用：会话 `conversation.view` 工作台、宿主原生底部 composer、右侧只读历史页签、画布/PRD 初始 50/50 且支持拖拽与键盘调宽、「原型工作台」栏上的页面下拉（原来的画布左上悬浮树搬到这里，最多 10 层；每行第二行是该页面的 `/path · 视口 · 标注数`，页面清单就是路由树，没有单独的 UI List 页签）、同栏的「复制路径」按钮（复制 `prototype/pages/<slug>-<id>` 到剪贴板，悬浮提示显示该地址，不再打开文件管理器，PRD 与原型共用一个按钮）、画布标题栏只剩「原型画布」，选取/缩放/适配那一行是画布上的悬浮工具条、画布层统一接管手势（单一「选取」开关按位移判定点选/框选、平移、滚轮缩放，`pointerdown` capture + `wheel passive:false`，不冒泡成宿主聊天气泡拖拽）、拖拽一律走 `trackPointer` 并给 iframe 打 `pointer-events:none`（否则指针滑进 iframe 后拖拽卡死）；手势护栏只在 document 捕获阶段拦宿主的 `[data-width-handle]`，**绝不在 `.pw-root` 上 `stopPropagation`**（React 18 委托在宿主根容器，冒泡被掐会让三种拖拽一起失效而按钮照常）、画布工具条右侧有宽 × 高数字输入（160–6000/120–6000）、顶栏「↻ 刷新」先冲未保存修改再整份重载并提示「刷新成功 + 时间」（与「保存完成」共用顶栏右侧那一行）、点选与框选都留可见选中效果（高亮框 + selector 标签、hover 框、虚线矩形）、画布点选把「元素 selector/id/data-* + 命中的 PRD 条款 + 先 update_prd 再 update_prototype 的同步要求」写进原生草稿、区域矩形选取并在浮层操作条上「发给模型」/「截图到需求点」（截图由桥接脚本在 iframe 内调用 html2canvas 生成 PNG，存到 `<工作区>/prototype/evidence/`，PRD 里只写一行 Markdown 图片）、点选/框选「发给模型」后停留在工作台视图不跳转、右侧 PRD 为 Quill 富文本（`vendor/quill.js` + `vendor/turndown.js` 本地加载，失败回落 CDN；HTML↔Markdown 往返，Markdown 仍是唯一落盘格式，另有「源码」切换整份文本；编辑器上方是「章节与联动」绑定栏（默认收起，收起时只显示「N 处绑定」，点标题行才展开）；展开后每节一行，列出它管辖的 selector chip（点 chip 定位并在画布高亮 1.6 秒、× 解绑、`+ 绑定选中` 把当前画布选中元素加进去），编辑器自己不再响应标题点击；PRD 按 `##` 章 / `###` 节 / `####` 细点的三级结构书写并带编号（`## 4. 事件与状态` / `### 4.1 提交`），模板十章每章都必须出现、不适用写「无」或 `/`，`update_prd` 会在 `warnings` 里提醒空章节 / 散文化长段 / 缺章；`锚点：` 行只在文件里、编辑视图里被滤掉，保存时按章节标题贴回）、revision 数据写入。绑定唯一写入口是 `POST /prototype-workbench/api/link` 与 `prototype_link` 工具（共用 `applyLinkEdit`）。
- 数据：每个工作区一个**可见文件夹** `<workspaceRoot>/prototype/`（`index.json` 只存元数据，正文在 `pages/<slug>-<id>/page.html` 与 `prd.md`，截图在 `evidence/`）；解析不到工作区时 fail-closed（读 409、写拒绝），安装级旧文档只导入**第一个**打开它的工作区并写 `migrated.json` 认领。单一事实源策略同时写进工具描述和 `systemPrompt.section`。
- 测试：`node --test "test/*.test.js"` 覆盖文档位置与迁移认领、Markdown PRD 往返（锚点/图片/id 稳定性）、HTML 片段替换、六个工具（含 `prototype_link`）的注册与读写闭环、超长章节护栏、跨站请求拒绝、客户端纯函数与源码守卫（手势护栏不许在 `.pw-root` 上 stopPropagation、刷新链路、数字尺寸输入、Quill 列表标记归一、编辑器保存护栏、自动保存幂等与不随 revision 重挂、外部更新不伪装成编辑、结构守卫覆盖全部保存入口、Host 写前备份；93 项，92 通过 + 1 项 `htmlToMarkdown` 因无 DOM 跳过）。
- 限制：区域截图依赖 iframe 内 html2canvas，原型含跨域图片时可能因像素污染失败（会给出可读错误，不会静默）；插件不再注册 `conversation.composer.dock`（草稿框上方那行活动状态由宿主自己渲染，插件不再叠一条）；PRD 防腰斩有四道闸：回声不重绘（去掉锚点行后相同就跳过）、程序写入后 1.5s 内的 `text-change` 丢弃（Quill 会把 `setContents(..., "silent")` 重发成 `source="user"`）、结构守卫覆盖全部保存入口（列表/标题跌到 60% 或字数跌到 50% 就拒绝，同一段文本再存一次视为确认）、Host 写 `prd.md` 前留 `prd.md.bak-*`；编辑 PRD 是幂等的：规范化后与磁盘一致就不写库，`PrdPane` 的 `key` 只跟路由与「↻ 刷新」走、不跟 `revision`（否则每次保存都重挂编辑器、滚动条跳顶并自我续写）；改完 `client.js` 需 Ctrl+R，改完 `index.js` 需重启 DSH。
