# AGENTS.md

DSH 插件：三栏原型工作台（路由树 + 可拖拽画布 + PRD 面板 + 右侧栏对话页签）。
零构建、零运行时依赖，源码即产物。

## 跑起来

```bash
# 安装（把本目录软链进 profile）
plugin_manager action=install_bundle target=<本仓库绝对路径>

# 语法检查（宿主机常常没有全局 node，用 DSH 自带的）
"$DSH_HOME/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node" --check client.js

# Host 半边自检
curl -s http://127.0.0.1:<web-port>/prototype-workbench/api/health
```

装完 **Host 半边立即生效，客户端半边必须重载窗口（Ctrl+R）**，否则你改的 `client.js` 不会执行。

## 结构

- `index.js` — Host 半边：`webServer` 前缀路由读写 `$DSH_HOME/prototype-workbench/state.json`；注册 `prototype_apply`、`delegate_to_specialist` 两个工具。
- `client.js` — 浏览器半边：`sidebar.panellist` 入口 + `main` 面板（三栏）、画布对象、PRD 联动、`sidebarRight` 页签。
- `cordis.patch.yml` — bundle 补丁；`locale/` — 插件元信息；`docs/DETAIL.md` — 面板与数据流说明。
- `.deepseek-harness/` — 会话记忆与逐轮日志，是对话记录的权威副本，随仓库同步，**不要删**。

## 硬约束（踩过的坑）

1. Host 半边**禁止** `import '@deepseek-ai/...'`：插件从 profile 目录加载，那里没有这些包。用 `ctx.inject([...])` / `ctx.get()`。
2. 浏览器半边请求基址用 **`document.baseURI`**，不要用 `__DSH_TRANSPORT__.streamBaseUrl`（跨源、无 CORS）。
3. `client.js` 里注册槽位的 id 必须等于包名；`main` 面板的 `key` 与 `sidebar.panellist` 的 `id` 必须是同一个值。
4. 画布必须是**可定位对象**（draggable iframe），不要退化成铺满中栏的 iframe。
5. 文件删除在 DSH 的 workspace-write 沙箱下会被拒；清理文件需要一次性 `danger-full-access` 授权。

## 当前状态

- 已可用：左侧栏入口、三栏、路由级视口尺寸、画布拖拽/缩放/适配、PRD 章节与标注、框选联动、Host 两个工具、HTTP 读写。
- 待办：右侧栏对话页签目前是自建输入框（`ctx.sessions.retain` + `prompt`），未接宿主原生对话面板；页签标题在部分宿主版本回退成 kind 名；无自动化测试。
