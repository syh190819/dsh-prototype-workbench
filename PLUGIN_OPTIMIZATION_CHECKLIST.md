# dsh-prototype-workbench 插件优化清单

> **背景**：以「工厂管理移动端」原型 Demo 为测试用例，对插件的 Host 半边（`index.js`，1505 行）、Client 半边（`client.js`，2684 行）、清单/文档/测试三处做只读审计后汇总。
> **用法**：按优先级逐条修，每条给出「现象 / 位置 / 影响 / 建议」。未做浏览器实测的部分已标注「需实测」。
> **审计方式**：静态只读审计 + 16 项测试实跑（16/16 通过）+ state.json 结构校验；Host 半边改动需重启 DSH，Client 半边改动需 Ctrl+R。

---

## P0 — 阻断功能（必修）

### P0-1 【Host】会话失效时静默读旧全局文档，写操作会落到错误工作区
- **现象**：会话 ID 缺失/过期时，路径解析逐级回退到全局路径；任何异常（JSON 解析失败、EACCES）都被兜底成「迁移一份或空文档」。我在本次测试中实际踩到：用旧 sessionId 请求 state，拿到的是 rev 3 的全局旧文档，而不是工作区 rev 36 的新文档。
- **位置**：`index.js:52-54`（`workspacePaths(null)` → `dataDir()`）、`:73-95`（sessionId 失效返回 null）、`:104-111`（`pathsForAgent` 回退 `globalPaths`）、`:342-348`（catch-all → `migrateLegacyDocument ?? emptyDocument`）、调用点 `:1336-1341, :1364-1367, :1394, :1202`；下次写入 `:365-372` 会把内容持久化到错的文件。
- **影响**：多工作区/会话切换后，读到过期数据、把改动写错地方，用户以为改动丢了。
- **建议**：未知 sessionId 直接失败关闭（fail closed），写操作禁止回退全局路径；工作区根固定到 `header.cwd`/`sandboxPolicy`，不要跟随 `cd` 变化；catch 只收 `ENOENT`，其余抛错。

### P0-2 【Client】区域截图 POST 地址被重复拼接，必然 404
- **现象**：`apiUrl()` 已经拼了 `prototype-workbench/api/`，截图处又传一次完整路径。
- **位置**：`client.js:964` `fetch(apiUrl('/prototype-workbench/api/evidence'))`；`apiUrl()` 在 `client.js:35-39`；服务端路由在 `index.js:23`。
- **影响**：实际请求 `prototype-workbench/api//prototype-workbench/api/evidence` → 404，截图无法落盘。
- **建议**：改为 `fetch(apiUrl('evidence'))`，或用 `new URL('prototype-workbench/api/evidence', document.baseURI)` 绕过 `apiUrl`。

### P0-3 【Host】`update_prd` 的 `content` 分支完全绕过校验
- **现象**：`sections` 分支走 `validatePrd`（`index.js:410-427`），但 `content` 分支直接调 `parsePrdMarkdown`，而 parser 不校验：section id 仅由标题生成（可能重复）、锚点数量不限、上限 200k（sections 分支是 100k）。
- **位置**：`index.js:956-958` vs `:410-427`；`parsePrdMarkdown` `:625-655`；`sectionId` `:610-616`。
- **影响**：经 `content` 写入的 PRD 可以含重复 id、超量锚点、超限正文，破坏后续锚点定位与工具读写闭环。
- **建议**：两条分支统一过 `validatePrd`；上限统一 100000；`sectionId` 做碰撞处理。

---

## P1 — 功能缺陷（应修）

### P1-1 【Host】Markdown 往返丢失 evidence、锚点位置错，且注入策略与 schema 自相矛盾
- **现象**：`prdToMarkdown` 把锚点写在节末（`:603-604`），但策略/skill 要求写在首行；evidence 从未序列化，解析时也无法重建（`:647-652`）。更糟的是注入的 systemPrompt 说「编辑时不要保留稳定的 section id」（`:1451`），而工具 schema（`:920`）和 `prototype-prd-authoring` skill §5.6 都要求「保留 id 不变」——每轮都会注入（`:1469-1473`）。
- **影响**：每次 get_context → update_prd 往返都会丢掉附在 PRD 上的截图；模型按注入策略会 churn section id，打断锚点/evidence 的对应关系。本次测试中 PRD 条款的锚点出现转义嵌套问题，也反映出 PRD 格式在工具链里不够稳。
- **建议**：锚点改首行输出；序列化 evidence 引用或单独字段；翻转 `:1451` 的策略文字，与 schema/skill 一致。

### P1-2 【Host】evidence 上传解析到不同工作区，且返回 URL 缺 sessionId → 链接 404
- **现象**：body 里的 sessionId 在 `:1347-1349`、`:1364-1366` 被采纳，但在 `:1394` 被忽略；返回的 URL 不带 `?sessionId`（`:1402`），而 GET 侧从 query 读 session（`:1275, :1282`）。
- **影响**：即使 Client 的 P0-2 修好、截图 POST 成功，返回的图片链接依然打不开。
- **建议**：所有 API 用同一套 session 解析逻辑；返回 URL 带上 sessionId 并编码。

### P1-3 【Client】桥接模式枚举不一致，点选/框选两条路径打架
- **现象**：iframe 内桥接只认 `'off'|'pick'|'region'`（`client.js:119`），帧内点选要求 `mode === "pick"`（`:122`）；Client 实际只发 `'off'|'select'`（`:1091`，开关在 `:1323-1329`）。
- **影响**：帧内 `picked` 上报（`:124`）和 `focus` 入站（`:120`）是死代码；点选目前只靠父层遮罩的 `marquee-end` 探测（`:129-131, :1219`）在工作。PRD 锚点也因此做不成可点击定位（见 P2-8）。
- **建议**：统一枚举（`pick`/`region` ↔ `select`），打通两条路径或删掉不可达分支。

### P1-4 【Client】3–10px 拖拽落入死区
- **现象**：`moved` 在位移 > 3px 置位（`client.js:1192`），但框选在 `width/height < 4` 时被丢弃（`:1222`），`up()` 又提前 return 不走 `marquee-end` 点选（`:1218-1222`）。
- **建议**：低于阈值的拖拽回退到 `marquee-end` 探测。

### P1-5 【Client】源码模式编辑 PRD 不自动保存
- **位置**：富文本有 600ms `scheduleCommit`（`client.js:1892-1899, 1910-1920`）；源码 `<textarea>` 的 `onChange` 只 `setMarkdown`（`:2008-2013`），无定时器、无 dirty 状态；只有切路由卸载时 flush（`:1855-1878`）。
- **建议**：源码 `onChange` 也调用 `scheduleCommit(event.target.value)`。

### P1-6 【Client】保存竞态可能把草稿写到错误路由
- **位置**：普通提交 `props.onSavePrd(sections)` 不带路由 id（`client.js:1886`），`WorkbenchPage.onSavePrd` 回退到「当前渲染路由」（`:2425-2429`）；卸载 flush 正确传了 `draft.route.id`（`:1874`）。
- **建议**：`:1886` 统一改为 `onSavePrd(route.id, sections)`。

### P1-7 【Client】ResizeObserver 重置用户缩放/平移
- **位置**：`fit()` 无条件重写 zoom/offset（`:994-1011`），每次 resize 都调用（`:1013-1027`），即使用户已手动缩放（`autoFit:false`，`:1271`）。
- **建议**：`view.autoFit === false` 时跳过 `fit()`，或 resize 时保留 offset/zoom。

### P1-8 【Client】卡住手势的恢复逻辑吞掉下一次按下
- **位置**：`onDown` 结束残留拖拽后直接 `return`（`client.js:1244-1250`）。
- **建议**：结束残留拖拽后继续处理本次按下。

### P1-9 【Host】mutating HTTP 路由零鉴权/CSRF，且泄露绝对路径
- **现象**：`sendJson` 只有 content-type + cache-control（`:1119-1125`），`readBody` 不看 Content-Type（`:1103-1111`），跨源简单 POST JSON 可直接打；`/api/reveal` 会 spawn `explorer.exe`/`open`/`xdg-open`（`:1167-1174`）并返回绝对路径（`:1210`）；`/api/health` 泄露 dataDir/workspaceRoot/legacyDir（`:1406-1413`）。
- **建议**：Origin/Referer 校验 + 按会话 CSRF token；敏感路径不再外泄。若 Web GUI 绑定 `0.0.0.0` 则更严重（需实测确认绑定）。

### P1-10 【Host】迁移存在竞态，标记写入晚于目标写入
- **位置**：`:315-319` 检查标记，`:329` 写目标，`:330` 才写标记；`:332-333` 通通 catch 隐藏 I/O 失败。
- **影响**：两个工作区可同时认领；崩溃在两者之间会留下无标记副本。
- **建议**：用 `writeFile(marker, {flag:'wx'})` 原子占位再写目标。

### P1-11 【Host】`delegate_to_specialist` 并非纯桩，且描述与实现不符
- **位置**：`:883-891` 实际调用 `startActivation`；服务缺失时工具静默消失（`:813`）；描述承诺「无需重新读取」（`:819`）但 HTML 被截断到 12000 字符（`:873`，实际路由 30–44k），PRD 只给 id/title/锚点索引（`:879`）；`:884` 三元两分支都是 `'spawn'`；`:857` 未知路由静默回退 `routes[0]`；`:892` 未检查 `started.name`。
- **建议**：去掉「无需重读」承诺，改为传 HTML 引用而非截断文本；补真实 provider 回退；未知路由抛错。

### P1-12 【Host】`get_prototype_context` 无上限返回完整 HTML
- **位置**：`:1078` 返回 html，`:1060` 注入工具文本；30–44k 字符每次读取都烧上下文。
- **建议**：默认 `includeHtml:false` + 可配置长度上限（我这边用 `get_prototype_context` 时确实拉到了完整 HTML）。

### P1-13 【Host】`prototype_apply` 描述漏了「PRD 先于原型」的同步要求
- **位置**：`:728-729`；对比 `update_prd` `:907`、`update_prototype` `:973`、`get_context` `:1023`、策略 `:1435-1438` 都写了。
- **建议**：补同一句话，否则模型用 apply 时容易跳过 PRD。

### P1-14 【清单/文档】Quill 打包缺许可证文件
- **位置**：`vendor/quill.js:1` 声明 `/*! For license information please see quill.js.LICENSE.txt */`，但 `vendor/` 只有 4 个文件，没有该 LICENSE 文件。
- **建议**：把上游 `quill.js.LICENSE.txt` 放进 `vendor/`（会被 `package.json:22` 的 `"vendor"` 条目打包）。

### P1-15 【清单/文档】README 关于截图能力的描述与实现矛盾
- **位置**：`README.md:3, :14` 说「仅坐标，不含截图」，`:139` 说「不能将截图附到聊天/PRD」；但 `AGENTS.md:39`、`docs/DETAIL.md:50-51`、`client.js:950`（iframe 内注入 html2canvas）、`index.js:1377-1391`（`POST /api/evidence`，16MB 上限）实现的是真实 PNG → PRD 流程。
- **建议**：重写 README 段落，描述 html2canvas → `/prototype-workbench/evidence/*.png` → PRD `![…]` 流程；保留真实限制（跨域图片会污染画布）。

### P1-16 【测试】Client 侧行为零自动化测试
- **现象**：16 项测试全是 Host 侧（`test/host.test.js`、`test/workbench.test.js`）；未覆盖：navigate 桥接（`client.js:1042-1044`）、Quill/Turndown 加载与 vendor→CDN 回退（`:1660-1704`）、HTML↔Markdown 往返（`:1757-1797`）、截图路径（`:133-140, :950`）、手势/画布交互。上面多数 Client 缺陷测试抓不到。
- **建议**：加 jsdom/纯函数测试 harness（至少覆盖 `markdownToEditorHtml`/`htmlToMarkdown` 与 navigate 消息处理），放进 `test/`，AGENTS.md/README 改成指向它，而不是被 gitignore 的 `.tmp/layout/check8.mjs`。

---

## P2 — 规范/质量（择机修）

### 【Host】
1. **并发写竞态**：409 检查只在 legacy 整本文档路径（`:381-384`），工具/action 路径用 `Math.max+1`（`:367, :572, :960, :1010`）；`serializeWrite`（`:356-363`）仅进程内有效。→ CAS/lockfile。
2. **静默破坏性归一化**：annotations 截到 2000（`:292-293`）、parentRouteId 在环/深度>10 时被删（`:269-281`），无提示。→ 打日志说明数量。
3. **正则片段 patcher 脆弱**：`:671-688` 遇注释/script/void 标签会断深度；selector 只支持 `#id`（`:711`），而 PRD 锚点允许 `.class`/`[data-testid]`。→ 真 HTML parser + 统一 selector 语法。
4. **`## ` 在 fenced code 内被误判为节**：`:627` 无 fence 跟踪。
5. **校验器限额与 skill 不符**：body 100k（`:419`）vs skill 20k、锚点 200（`:422`）vs 6、无 CSS 格式/首行检查、evidence 被 flatMap 静默丢弃（`:425`）。→ 与规范对齐并加测试。
6. **JSON Schema 非法**：`:777-781, :843-845` 在单个属性上写 `required:true`（正确写法见 `:935, :1036` 的根级 required）。
7. **`/api/action` 泄露整份文档**：`applyAction` 返回 document（`:573`），handler 原样下发（`:1367-1368`），工具侧才剥离（`:801`）。
8. **evidence POST 接受任意字节伪造 PNG**：`:1384-1390` 不做签名检查，`:1285` 一律以 image/png 返回。→ 校验 8 字节 PNG 签名。
9. **静默降级无日志**：`:723, :813, :1096, :1466`；`test/workbench.test.js:177-182` 还把「4 工具回退」写成了预期。
10. **限额不一致**：32MB（`:1108`）/ 24MB（`:1383`）/ 12MB（`:390`）；日志泄露 dataDir（`:1493`）。
11. **Host 无热更新已确认**：`apply()` 只注册一次（`:1489-1493`），`VENDOR` 是模块常量（`:1222-1226`）；AGENTS.md 约束 6 准确。→ health 里加指纹/重载端点便于判断是否需要重启。

### 【Client】
12. **postMessage 只校验 `event.source` 不校验 `event.origin`**（`:1034-1036`）；帧内桥接向 `'*'` 发（`:125, :137`）；`hover` 盒子跳过 `picked` 的 ≤1e6 量级校验（`:1050-1054` vs `:1072`）。→ origin 白名单 + hover 数值校验。
13. **navigate 转发只匹配 `route.id`**（`:1042-1047, :2373-2376`）。当前 `factory-*.html` 发的 slug 与 id 一致所以能用；用 `path` 导航会失败。→ 加 path 回退。
14. **可见文案全硬编码中文，locale 服务注入但没用**：`package.json:32-36` 注入 `@deepseek-ai/dsh-client-locale`；`client.js:19-20` 声明 `NS` 但全仓无 `t()`/`props.t`；硬编码见 `:2549, :2563, :2602, :2661, :2583`。→ 走 locale 服务，或删掉未用的注入并明确只做中文。
15. **图标按钮缺 `aria-label`**（`:1330-1362` 的 `−/+`、适配视图；`:2003` 保存）。
16. **无 reduced-motion**：`:656-659` 两个无限动画，CSS 块（`:609-746`）没有 `@media (prefers-reduced-motion: reduce)`（已 grep 确认 0 处）。
17. **死代码/重复转换/宽泛 catch**：桥接 `pick`/`focus` 不可达（见 P1-3）；注释重复 `:2035`、诊断注释 `:25-26`；每次按键 HTML→Markdown 转两遍（`:1763` 与 `:1913`）；`console.warn` 在 `:2469, :2518, :2590`；约 10 处裸 `.catch()`（`:532, :988, :2410` 等）。
18. **模块级 `currentSessionId` 并发污染**（`:32`，render 和 view inject 都改写：`:2137, :2550-2552`）。→ 按会话作用域存储或显式传参。
19. **PRD 锚点不可点击、Markdown 表格不往返**：桥接有 `focus` 入站（`:120`）但无发送方，备注只渲染纯文本（`:2027-2029`）；`markdownBlocks` 把表格行当段落（`:365-378`），Quill 工具栏无表格工具（`:1743-1751`）。→ 条款旁加「定位到画布」按钮发 `focus`；明确是否支持表格。

### 【清单/文档/测试】
20. **`docs/DETAIL.md` 不符合插件详情规范**：规范要求 `meta.detail` 文档只含一行 `![Feature result](preview.svg)` 且配 640×300 自包含 SVG；实际是 12KB 手册、无 preview.svg；`locale/zh.json:5` 指向英文 `docs/DETAIL.md`。→ 把能力/用法移到 `meta.description`，DETAIL 缩成一行图片引用并补 preview.svg（中文版另配）；或移除 `meta.detail` 走 README 回退。
21. **README 开发者指令过期**：`:109` 引 `.tmp/layout/check.mjs`（AGENTS.md:41 引 `check8.mjs`，都被 gitignore）；`:111-116` 的 `node tools/asar-read.js` 在 ESM 仓库下失败，需用 bundled node + `--input-type=commonjs`；`:61` 示例仍含已移除的 `activeTab`。
22. **临时文件混进链接安装**：`.build-routes.cjs`、`.inject-routes.cjs` 及 6 个 `factory-*.html` 被跟踪，`.prototype-workbench/state.json.18120.….tmp` 未跟踪；软链安装不按 `files` 过滤，全可见。→ 删未跟踪 tmp；两个隐藏生成器移到 `.tmp/` 或删除；`factory-*.html` 属用户数据可留；state.json 有意提交保留。

---

## 已核验正确（无需处理）

- **零构建、零运行时依赖**：`package.json` 无 `dependencies`，仅可选 peer `@deepseek-ai/cordis ^4.0.4`。
- **Host 无静态 `import '@deepseek-ai/...'`**：只有 JSDoc type import，实际走 `ctx.inject`/`ctx.get`（`:721, :809, :899, :1094, :1464, :1483`）—— AGENTS.md 约束 1 满足。
- **`apply(ctx)` 导出 + `scope.effect` 释放正确**（`:1489-1494` 等）；`systemPrompt.section` 用法符合 practices.md。
- **路径穿越不可利用**：vendor 先 whitelist 再拼路径（`:1235-1243`）；evidence 先正则校验再 join（`:1265, :1276, :1283`）。
- **无 console.*、热路径无同步 fs**；`execFile` 用 argv 无 shell 注入。
- **迁移只给第一个工作区**（`:308-334`，`test/workbench.test.js:222` 覆盖）；**路由层级 ≤10**（`index.js:507`，`test/host.test.js:43-49` 覆盖）。
- **baseURI 规则满足**：所有请求经 `apiUrl()`（`document.baseURI`）或 `new URL(..., document.baseURI)`，无 `__DSH_TRANSPORT__` 引用。
- **槽位注册合规**：`conversation.view` 新 id、`order:1`，不覆盖 `main:conversation`/composer；composer dock、sidebarRight 页签均用 disposer。用户说的「更多」入口实际是两处独立注册：`conversation.input.left`（`:2560-2597`）+ `conversation.session.header.views.actions`（`:2627-2653`），命名与直觉不符但功能正常。
- **`icon.svg`** 386B 合法；`cordis.patch.yml` 的 `- insert:` 方言合法；`locale` 的 `meta.title/description/detail` 齐全（仅 detail 形态见 P2-20）。
- **测试**：`node --test test/*.test.js` → **16/16 通过**（4 套件，~843ms），AGENTS.md 的「16 项」准确。

---

## 建议修复顺序

1. **P0-1 / P0-3（Host）**：会话解析 fail-closed + PRD 校验统一 —— 这两条会直接导致「改了不生效/写错文件」，先修。
2. **P0-2 + P1-2（截图链路）**：Client URL 拼接与 Host evidence 会话解析一起改，改完实测「区域截图 → 发给模型 → PRD 图片」全链路。
3. **P1-1（PRD 往返）**：evidence 序列化 + 锚点首行 + 翻转 id 策略文字 —— 这是「PRD 是唯一事实源」能否成立的关键，也是本次 Demo 测试暴露出的痛点。
4. **P1-3 ~ P1-8（Client 交互/保存）**：集中在 `client.js`，改完 Ctrl+R 验证；同时补 P1-16 测试防回归。
5. **P1-9 / P1-10 / P1-11（Host 安全与委托）**：涉及鉴权、迁移原子性、子代理描述，改动面较大，单独排期。
6. **P1-14 ~ P1-15 / P2 批量**：文档合规与规范对齐，最后集中处理。
