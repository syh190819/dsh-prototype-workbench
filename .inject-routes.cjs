/* Inject the six split routes into the workspace prototype-workbench state.
 * PRD is the single source of truth: each route carries its own PRD sections. */
const fs = require('fs')
const path = require('path')
const DIR = __dirname
const STATE = path.join(DIR, '.prototype-workbench', 'state.json')

const doc = JSON.parse(fs.readFileSync(STATE, 'utf8'))
const read = (name) => fs.readFileSync(path.join(DIR, name), 'utf8')

const sec = (id, title, body, anchors = []) => ({ id, title, body, anchors, evidence: [] })

/* ---- PRDs (single source of truth) ---- */
const INDEX_PRD = [
  sec('idx-01', '导览页用途', '本路由是五个独立页面的导览入口，列出登录、可视化大屏、生产管理、个人中心、AI 聊天五张卡片；点击卡片切换到对应路由。仅在原型工作台内作为运行入口使用，不属于最终 App 的信息架构。点击行为通过 iframe 向宿主 postMessage({__pw:1,type:"navigate",slug}) 切换路由，独立打开文件时回退为 location.href。', ['.card']),
  sec('idx-02', '视觉规范', '品牌唯一强调色 品牌橙 #F37321；深色墨 #040821 仅用于浅底文字；字体 MiSans 回落 Microsoft YaHei；玻璃卡半透明底 + backdrop-filter blur(18px)；线性 SVG 图标，无 Emoji。', ['body']),
]

const LOGIN_PRD = [
  sec('login-01', '登录页字段与校验', '展示 SyncPlantXAI 品牌标识、欢迎语与登录卡片。输入工号与密码，点击登录触发校验：为空提示"请输入工号和密码"；错误提示"工号或密码不正确（演示：10086 / 123456）"。演示账号 10086 / 123456。校验通过后 Toast"登录成功，进入工作台"并切换到 dashboard 路由。', ['#empId', '#pwd', '#loginBtn', '#loginErr']),
  sec('login-02', '登录页交互', '密码框支持显示/隐藏切换（i-eye / i-eyeoff）；"记住我"勾选框可切换；忘记密码提示联系管理员；工号框回车聚焦密码框，密码框回车提交登录。', ['#eyeBtn', '#rememberBox', '#forgot']),
  sec('login-03', '视觉与状态栏', '纯黑底 #000000 + 橙色径向光晕 + 细网格（mask 渐隐）；状态栏为浅色（白字）；登录卡为深色玻璃 backdrop-filter blur(24px) saturate(150%)。遵守 prefers-reduced-motion。', ['.login', '.statusbar.light', '.login-card']),
]

const DASH_PRD = [
  sec('dash-01', '可视化大屏信息架构', '顶部为状态栏（44px，深色字）；页头含 OVERVIEW 眉题、标题"可视化大屏"、工厂与日期副标题、工厂切换与通知两个图标按钮。主体为工厂建模图占位区、3 条 KPI 横条、关键指标区标题与四张玻璃数据卡。底部为 68pt iOS 标签栏。', ['.page-head', '.model', '.kpis', '.cards2']),
  sec('dash-02', '工厂建模图占位', '16:9 横向占位区（aspect-ratio:16/9），黑底橙色透视网格 + 等距工厂线框图，角标"工厂建模图 · 实时"与"16:9 横向占位"，居中提示"建模图占位区 · 接入数字孪生后替换"。不得伪造为真实截图。', ['.model', '.model-hint', '.model-badge']),
  sec('dash-03', '数据与卡片', 'KPI：今日产出 12,480 件、设备稼动 87.6%、在制工单 36 单。四张卡：排产排程 92%（达成率 +3.2% 折线）、工艺参数 168℃（区间 165–172℃）、设备信息 48/52（在线 +4 台柱状）、库存容量 76%（安全水位以上面积图）。数据标注"每 5 分钟刷新"。卡片为玻璃材质 + 橙色线性 SVG 迷你图。', ['.mcard', '.kpi', '.spark']),
  sec('dash-04', '底部导航规范', '底部标签栏固定 68pt 高 + 15pt Home Indicator 安全区，Liquid Glass 半透明背景与模糊；四个入口从左至右为：独立的 AI 按钮（橙色圆角方块带"2"角标，位于最左侧并以细分隔线与其余项隔开）、可视化、生产、我的；三个主标签选中态橙色、未选中灰。AI 按钮是标签栏第一个独立项，与其他标签一样通过 data-go="chat" 点击跳转到 chat 路由。', ['.tabbar', '.tabs', '.tab-ai', '.home-indicator']),
]

const PROD_PRD = [
  sec('prod-01', '生产管理信息架构', '页头含 PRODUCTION 眉题、标题"生产管理"、副标题"今日 3 条待办 · 1 条预警"与搜索按钮。主体为两行四列共 8 个方形 MES 功能入口，下方为通知 Tab 与通知列表。底部为 iOS 标签栏。', ['.page-head', '.tiles', '.notabs']),
  sec('prod-02', '功能图标区', '第一行：生产计划、工单管理、报工录入、质检管理；第二行：设备管理、物料库存、工艺参数、异常上报。每项为圆角方形玻璃块 + 橙色图标 + 文字，点击 Toast 提示"打开 XX"。', ['.tile']),
  sec('prod-03', '通知 Tab 与列表', 'Tab：全部、生产流转与报工信息、流程节点信息、报警预警通知，选中态橙色下划线并平滑动画；列表项按所选分类过滤，含图标、标题、时间、两行摘要、未读橙点；无数据显示"暂无通知"。数据为 6 条跨 flow/node/alarm 的示例通知。', ['.nt', '#notifList', '.notif']),
  sec('prod-04', '底部导航规范', '与可视化页一致的 68pt iOS 标签栏，最左侧为独立 AI 按钮（data-go="chat" 可点击跳转），其后为可视化/生产/我的三个主标签；当前"生产"标签为选中态。', ['.tabbar', '.tab.on', '.tab-ai']),
]

const PROFILE_PRD = [
  sec('profile-01', '个人中心信息架构', '页头 PROFILE 眉题与标题"个人中心"。深色个人卡展示头像、姓名张伟、职位生产主管·制造运营部、工号 10086、管理员标签、邮箱 zhangwei@syncplantxai.com、入职 2021.06。下方为 AI 算力卡与功能菜单、退出登录按钮。', ['.me-card', '.me-top', '.me-lines']),
  sec('profile-02', 'AI 算力统计', '环形进度 68%（stroke-dasharray 201 / dashoffset 63）；本月已用 6,800 / 10,000、调用次数 1,284 次、剩余额度 3,200 点；月份标注 2026年12月。', ['.aiquota', '.ring', '.q-stat']),
  sec('profile-03', '功能菜单与退出', '菜单项：修改密码、系统设置、帮助与反馈、关于 SyncPlantXAI（点击 Toast 反馈）；退出登录 Toast"已退出登录"并切换到 login 路由。', ['.menu-i', '#logoutBtn']),
  sec('profile-04', '底部导航规范', '与可视化页一致的 68pt iOS 标签栏，最左侧为独立 AI 按钮（data-go="chat" 可点击跳转），其后为可视化/生产/我的三个主标签；当前"我的"标签为选中态。', ['.tabbar', '.tab.on', '.tab-ai']),
]

const CHAT_PRD = [
  sec('chat-01', 'AI 聊天独立路由', '全屏独立路由，不再以抽屉叠加在其他页上。顶部为状态栏与聊天头（返回按钮、SyncPlant AI 标题、在线副标题、右上功能菜单按钮）；中部为消息列表；底部为输入区。', ['#chatBack', '.chat-head', '#chatMenuBtn']),
  sec('chat-02', '功能菜单', '右上菜单含：新建会话、历史记录、清除记录、设置，点击 Toast 反馈；点击外部关闭。', ['#chMenu']),
  sec('chat-03', '消息与预置问答', '首条 AI 欢迎语 + 三个快捷提问（今天有哪些工单延期？/ 3号线设备状态如何？/ 生成本周排产建议）。用户输入回车或点击发送（橙色按钮）后追加用户气泡与打字动画，约 900ms 后显示预置回复；快捷提问走相同流程。回复为原型示例，不接真实后端。', ['#chatBody', '#chatInput', '#sendBtn', '.qsuggest']),
  sec('chat-04', '输入区与返回', '底部输入区为 Liquid Glass 背景 + 圆角输入框 + 加号按钮 + 橙色发送按钮 + Home Indicator；返回按钮切换回 dashboard 路由。', ['.composer', '#sendBtn', '#chatBack']),
]

const ROUTES = [
  { id: 'factory-index', name: '原型导览', path: '/factory', file: 'factory-index.html', prd: INDEX_PRD },
  { id: 'login', name: '登录页', path: '/login', file: 'factory-login.html', prd: LOGIN_PRD },
  { id: 'dashboard', name: '可视化大屏', path: '/dashboard', file: 'factory-dashboard.html', prd: DASH_PRD },
  { id: 'production', name: '生产管理', path: '/production', file: 'factory-production.html', prd: PROD_PRD },
  { id: 'profile', name: '个人中心', path: '/profile', file: 'factory-profile.html', prd: PROFILE_PRD },
  { id: 'chat', name: 'AI 聊天', path: '/chat', file: 'factory-chat.html', prd: CHAT_PRD },
]

/* Replace old app routes, keep unrelated demo routes (e.g. home) intact. */
const removed = new Set(['mobile', 'login', 'dashboard', 'production', 'profile', 'chat', 'factory-index'])
doc.routes = doc.routes.filter((r) => !removed.has(r.id))
for (const r of ROUTES) {
  doc.routes.push({
    id: r.id,
    name: r.name,
    path: r.path,
    width: 375,
    height: 812,
    html: read(r.file),
    prd: r.prd,
  })
}
doc.activeRouteId = 'factory-index'
doc.revision = (typeof doc.revision === 'number' ? doc.revision : 0) + 1
fs.writeFileSync(STATE, JSON.stringify(doc, null, 2), 'utf8')
console.log('state revision', doc.revision)
console.log('routes', doc.routes.map((r) => r.id + '(' + r.path + ',html=' + r.html.length + ',prd=' + r.prd.length + ')').join(' '))
console.log('activeRouteId', doc.activeRouteId)
