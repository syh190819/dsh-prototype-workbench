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

## 结构

- `index.js` — Host 半边：`webServer` 前缀路由读写 `$DSH_HOME/prototype-workbench/state.json`；注册 `prototype_apply`、`delegate_to_specialist` 两个工具。
- `client.js` — 浏览器半边：注册 `conversation.view` 工作台视图、会话 View“更多”菜单的显式入口、画布对象、PRD 联动及 `sidebarRight` 只读对话历史页签；保留宿主原生 composer。
- `cordis.patch.yml` — bundle 补丁；`locale/` — 插件元信息；`docs/DETAIL.md` — 面板与数据流说明。
- `.deepseek-harness/` — 会话记忆与逐轮日志，是对话记录的权威副本，随仓库同步，**不要删**。

## 硬约束（踩过的坑）

1. Host 半边**禁止** `import '@deepseek-ai/...'`：插件从 profile 目录加载，那里没有这些包。用 `ctx.inject([...])` / `ctx.get()`。
2. 浏览器半边请求基址用 **`document.baseURI`**，不要用 `__DSH_TRANSPORT__.streamBaseUrl`（跨源、无 CORS）。
3. `client.js` 中插件自有槽位 key/id 使用包名 `@local/dsh-prototype-workbench`；会话工作台注册在 `conversation.view`，不得覆盖 `main:conversation` 或宿主 composer。
4. 画布必须是**可定位对象**（draggable iframe），不要退化成铺满中栏的 iframe。
5. 文件删除在 DSH 的 workspace-write 沙箱下会被拒；清理文件需要一次性 `danger-full-access` 授权。

## 当前状态

- 已可用：会话 `conversation.view` 工作台、宿主原生底部 composer、右侧只读历史页签、画布左上悬浮可折叠路由树（最多 10 层）、画布/PRD 初始 50/50 且支持拖拽与键盘调宽、AI Host 工具、revision 数据写入、区域矩形选取并附到 PRD 或复制坐标到原生草稿；Host 自动化测试通过。
- 限制：当前 Client 未公开 sandbox iframe 截图捕获接口，因此区域只保存坐标，不附截图；改完 `client.js` 需 Ctrl+R。
