## 环境必知
- DSH 桌面版全部实现代码打包在 `D:\Software\DeepSeek-Harness-Desktop\resources\app.asar`，无法用常规文件工具读取；需用自写 asar 读取脚本（header：偏移 12 处的 UInt32LE 是 json 长度，dataOffset = 16 + ceil(jsonLen/4)*4）先解包再读。
- 本仓库插件的工作流是「main 开发 → cherry-pick 到 `../deepseek-test-dev`（dev 分支）→ 推送 dev」，因为 profile 里的 `@local/dsh-prototype-workbench` 软链指向 dev worktree，用户看到的是 dev 代码；只改 main 不 cherry-pick 等于没生效。

## 插件开发约定
- DSH 插件 Host 半边禁止静态 import `@deepseek-ai/*`（profile 的 node_modules 解析不到，只有 cosmokit/schemastery），一律用 `ctx.inject([...])` / `ctx.get()` 取服务；client 半边用 `window.__ModuleLoader__.load({id,factory:(require)=>{}})` 拿 React，HTTP 请求基址用 `document.baseURI` 而非 transport 的 streamBaseUrl（否则跨源无 CORS）。

## 本项目交付物
- 本仓库根目录就是三栏原型工作台插件包（`index.js` Host 半边 + `client.js` 浏览器半边），用 `plugin_manager` 的 `install_bundle` 以仓库绝对路径安装（软链到 profile）：**安装时** Host 半边立即生效，但之后每次改 `index.js` 等 Host 文件都必须重启 DSH 才生效；改 `client.js` 在 DSH 窗口按 Ctrl+R 重载即可。
- 新工作区没有 `prototype/` 文件夹时，Host 只读展示插件内置 `templates/prototype/`（欢迎页 + 设置页；每页 `prd.md` 用 `锚点：` 绑定本页真实选择器，与 `templates/prd-template.md` 的十类章节骨架一致）；首次保存才把模板复制成工作区自己的副本，`/api/health` 的 `template:true` 表示当前处于模板态。该模板功能已分别提交到 dev 与 main（对应文件字节一致，从未互相合并）。

## 项目交付物
- 分支纪律：dev 分支（origin/dev，仅插件）不可合并进 main——dev 删除了全部 prototype 页面/截图/示例 HTML，合并会清空原型内容；main 是带示例原型的完整历史线。本地插件可从 dev 分支安装以便其他工作区设计原型，但生成的原型数据须保留、不得删除。