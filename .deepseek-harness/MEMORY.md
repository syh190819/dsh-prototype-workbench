## 环境必知
- DSH 桌面版全部实现代码打包在 `D:\Software\DeepSeek-Harness-Desktop\resources\app.asar`，无法用常规文件工具读取；需用自写 asar 读取脚本（header：偏移 12 处的 UInt32LE 是 json 长度，dataOffset = 16 + ceil(jsonLen/4)*4）先解包再读。

## 插件开发约定
- DSH 插件 Host 半边禁止静态 import `@deepseek-ai/*`（profile 的 node_modules 解析不到，只有 cosmokit/schemastery），一律用 `ctx.inject([...])` / `ctx.get()` 取服务；client 半边用 `window.__ModuleLoader__.load({id,factory:(require)=>{}})` 拿 React，HTTP 请求基址用 `document.baseURI` 而非 transport 的 streamBaseUrl（否则跨源无 CORS）。

## 本项目交付物
- 本仓库根目录就是三栏原型工作台插件包（`index.js` Host 半边 + `client.js` 浏览器半边），用 `plugin_manager` 的 `install_bundle` 以仓库绝对路径安装（软链到 profile），Host 半边立刻生效无需重启，client 半边改完必须在 DSH 窗口按 Ctrl+R 重载。