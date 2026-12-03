/* Generator for the split factory-management prototype routes.
 * Produces one self-contained HTML per route so the workbench canvas can
 * switch routes independently via activeRouteId. Run with bundled node. */
const fs = require('fs')
const path = require('path')
const DIR = __dirname

/* ---------------- shared design-system CSS ---------------- */
const BASE_CSS = `
:root{
  --orange:#F37321; --ink:#040821; --black:#000; --white:#fff;
  --gray:#5C6170; --gray-2:#8E8E93; --gray-d:#A6A9AE; --gray-3:#7C7F85;
  --s0:#F4F5F7; --s1:#FFFFFF; --line:rgba(4,8,33,.08);
  --spring:cubic-bezier(.32,.72,0,1); --pop:cubic-bezier(.34,1.56,.64,1);
  --glass:rgba(255,255,255,.78); --sh:0 8px 30px rgba(4,8,33,.08),0 1px 2px rgba(4,8,33,.05);
}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{width:375px;height:812px;margin:0;overflow:hidden}
body{font-family:"MiSans","PingFang SC","Microsoft YaHei",-apple-system,sans-serif;color:var(--ink);background:var(--s0)}
button{font:inherit;color:inherit;border:0;background:none;cursor:pointer;padding:0}
svg{display:block}
.ico{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.phone{position:relative;width:375px;height:812px;overflow:hidden;background:var(--s0)}
.scr{position:absolute;inset:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:none}
.scr::-webkit-scrollbar{display:none}
.glass{background:var(--glass);border:1px solid rgba(255,255,255,.9);box-shadow:var(--sh);backdrop-filter:blur(20px) saturate(150%);border-radius:22px}

/* status bar */
.statusbar{position:absolute;z-index:60;top:0;left:0;right:0;height:44px;display:flex;align-items:center;justify-content:space-between;padding:0 22px;font-size:13px;font-weight:700;letter-spacing:.2px;pointer-events:none;color:var(--ink)}
.statusbar.light{color:#fff}
.statusbar .sb-r{display:flex;align-items:center;gap:6px}
.sb-bars{display:flex;align-items:flex-end;gap:2px;height:11px}
.sb-bars i{width:3px;background:currentColor;border-radius:1px;display:block}
.sb-bars i:nth-child(1){height:4px}.sb-bars i:nth-child(2){height:6px}.sb-bars i:nth-child(3){height:8px}.sb-bars i:nth-child(4){height:11px}
.sb-wifi{width:14px;height:11px}
.sb-bat{width:22px;height:11px;border:1.5px solid currentColor;border-radius:3px;position:relative;padding:1.5px}
.sb-bat::after{content:"";position:absolute;right:-3.5px;top:3px;width:2px;height:5px;background:currentColor;border-radius:0 1px 1px 0}
.sb-bat i{display:block;height:100%;width:72%;background:currentColor;border-radius:1px}

/* page head */
.page-head{display:flex;align-items:flex-end;justify-content:space-between;padding:56px 18px 16px}
.h-eyebrow{font-size:10px;letter-spacing:2.4px;color:var(--gray);font-weight:700;margin-bottom:5px}
.h-title{font-size:26px;font-weight:800;letter-spacing:-.7px;line-height:1.15;margin:0}
.h-title span{color:var(--orange)}
.h-sub{font-size:11px;color:var(--gray);margin-top:5px}
.icon-btn{width:36px;height:36px;border-radius:13px;background:var(--glass);border:1px solid rgba(255,255,255,.85);backdrop-filter:blur(14px);display:grid;place-items:center;color:var(--ink);box-shadow:0 3px 12px rgba(4,8,33,.05);position:relative}
.icon-btn .ico{width:18px;height:18px}
.icon-btn i{position:absolute;top:7px;right:7px;width:6px;height:6px;border-radius:50%;background:var(--orange);box-shadow:0 0 0 2px #fff}

/* iOS tab bar: 68pt fixed row, liquid glass, home-indicator safe area */
.tabbar{position:absolute;z-index:40;left:0;right:0;bottom:0;height:83px;background:rgba(250,250,252,.72);backdrop-filter:blur(24px) saturate(180%);-webkit-backdrop-filter:blur(24px) saturate(180%);border-top:1px solid rgba(255,255,255,.85);box-shadow:0 -1px 20px rgba(4,8,33,.06)}
.tabs{height:68px;display:flex}
.tab{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:10px;font-weight:600;color:var(--gray-2);transition:color .25s var(--spring)}
.tab .ico{width:24px;height:24px;stroke-width:1.7}
.tab.on{color:var(--orange)}
.tab.on .ico{stroke-width:2.1}
.tab span{letter-spacing:.2px}
.home-indicator{position:absolute;left:50%;bottom:8px;transform:translateX(-50%);width:134px;height:5px;border-radius:5px;background:rgba(4,8,33,.32)}
/* independent AI button: LEFTMOST item of the tab bar, same navigation as other tabs */
.tab-ai{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;font-size:10px;font-weight:700;color:var(--orange)}
.tab-ai .ai-orb{position:relative;width:34px;height:34px;border-radius:12px;background:var(--orange);color:#fff;display:grid;place-items:center;box-shadow:0 6px 14px rgba(243,115,33,.36);transition:transform .35s var(--pop)}
.tab-ai .ai-orb .ico{width:20px;height:20px;stroke-width:2}
.tab-ai:active .ai-orb{transform:scale(.88)}
.tab-ai span{letter-spacing:.2px}
.tab-divider{width:1px;height:30px;align-self:center;flex:0 0 1px;background:rgba(4,8,33,.1)}
.fab-badge{position:absolute;top:-5px;right:-5px;min-width:15px;height:15px;padding:0 4px;border-radius:8px;background:var(--ink);color:#fff;font-size:8px;font-weight:700;display:grid;place-items:center;border:1.5px solid #fff}

/* toast */
.toast{position:absolute;z-index:80;left:50%;bottom:110px;transform:translate(-50%,14px);padding:10px 16px;border-radius:13px;background:rgba(4,8,33,.9);color:#fff;font-size:11.5px;backdrop-filter:blur(12px);opacity:0;pointer-events:none;transition:.3s var(--spring);white-space:nowrap;max-width:320px;text-align:center}
.toast.on{opacity:1;transform:translate(-50%,0)}
@media (prefers-reduced-motion:reduce){*{transition-duration:.01ms!important;animation-duration:.01ms!important;animation-iteration-count:1!important}}
`

/* ---------------- shared SVG symbol sprite ---------------- */
const SYMBOLS = `
<svg style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true">
<symbol id="i-spark" viewBox="0 0 24 24"><path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3z"/><path d="M18.5 16.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2z"/></symbol>
<symbol id="i-send" viewBox="0 0 24 24"><path d="M4 12l16-8-6 16-2.5-6.5L4 12z"/><path d="M11.5 13.5L20 4"/></symbol>
<symbol id="i-grid" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></symbol>
<symbol id="i-tool" viewBox="0 0 24 24"><path d="M4 20l5-5M14 4a5 5 0 00-6 6L4 14l6 6 4-4a5 5 0 006-6l-4 4-2-2 4-4z"/></symbol>
<symbol id="i-user" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/></symbol>
<symbol id="i-bell" viewBox="0 0 24 24"><path d="M18 8a6 6 0 10-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M10 21h4"/></symbol>
<symbol id="i-back" viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></symbol>
<symbol id="i-more" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></symbol>
<symbol id="i-plan" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="17" rx="3"/><path d="M3 9h18M8 2v4M16 2v4M8 14h3M8 17h7"/></symbol>
<symbol id="i-order" viewBox="0 0 24 24"><path d="M6 3h12l2 4-2 4H6L4 7l2-4z"/><path d="M6 11v9h12v-9M9 15h6"/></symbol>
<symbol id="i-report" viewBox="0 0 24 24"><path d="M12 3v12m0 0l-4-4m4 4l4-4"/><path d="M4 17v3h16v-3"/></symbol>
<symbol id="i-quality" viewBox="0 0 24 24"><path d="M12 2l8 3v6c0 5-3.4 9-8 11-4.6-2-8-6-8-11V5l8-3z"/><path d="M9 12l2 2 4-4"/></symbol>
<symbol id="i-device" viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 7h8M8 11h8M8 15h4"/><circle cx="16.5" cy="16.5" r="1"/></symbol>
<symbol id="i-material" viewBox="0 0 24 24"><path d="M12 2l9 5-9 5-9-5 9-5z"/><path d="M3 12l9 5 9-5M3 17l9 5 9-5"/></symbol>
<symbol id="i-process" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M19.1 4.9l-2.8 2.8M7.7 16.3l-2.8 2.8"/></symbol>
<symbol id="i-alert" viewBox="0 0 24 24"><path d="M12 3l10 18H2L12 3z"/><path d="M12 9v5M12 17.5h.01"/></symbol>
<symbol id="i-key" viewBox="0 0 24 24"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l2 2M14 9l2 2"/></symbol>
<symbol id="i-help" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 115 1c0 1.5-2.5 2-2.5 4M12 17.5h.01"/></symbol>
<symbol id="i-info" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></symbol>
<symbol id="i-logout" viewBox="0 0 24 24"><path d="M10 4H5a2 2 0 00-2 2v12a2 2 0 002 2h5"/><path d="M14 8l4 4-4 4M18 12H9"/></symbol>
<symbol id="i-id" viewBox="0 0 24 24"><rect x="2.5" y="4" width="19" height="16" rx="3"/><circle cx="8.5" cy="10" r="2"/><path d="M5.5 15.5c.6-1.3 1.7-2 3-2s2.4.7 3 2M14 9h4M14 13h4"/></symbol>
<symbol id="i-lock" viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 018 0v3"/></symbol>
<symbol id="i-eye" viewBox="0 0 24 24"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.5"/></symbol>
<symbol id="i-eyeoff" viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 6.2A10 10 0 0112 6c6.4 0 10 6 10 6a17 17 0 01-3.2 3.6M6.2 8.2A16 16 0 002 12s3.6 6 10 6a9.7 9.7 0 003.6-.7"/><path d="M9.9 9.9a3 3 0 004.2 4.2"/></symbol>
<symbol id="i-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></symbol>
<symbol id="i-history" viewBox="0 0 24 24"><path d="M3 12a9 9 0 109-9 9 9 0 00-7.5 4"/><path d="M3 4v5h5M12 7v5l3 2"/></symbol>
<symbol id="i-trash" viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/></symbol>
<symbol id="i-setting" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/></symbol>
<symbol id="i-check" viewBox="0 0 24 24"><path d="M4 12l5 5L20 6"/></symbol>
<symbol id="i-chart" viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></symbol>
<symbol id="i-logo" viewBox="0 0 32 32"><path d="M6 17h9" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M15 17l7-7" stroke="#F37321" stroke-width="2.8" stroke-linecap="round"/><path d="M15 17l7 7" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><circle cx="6" cy="17" r="2" fill="#fff"/></symbol>
</svg>`

/* ---------------- shared markup ---------------- */
function statusbar(light) {
  return '<div class="statusbar' + (light ? ' light' : '') + '"><span>9:41</span><span class="sb-r">' +
    '<span class="sb-bars"><i></i><i></i><i></i><i></i></span>' +
    '<svg class="sb-wifi" viewBox="0 0 16 12" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M1 4.2a10 10 0 0114 0M3.6 7a6.3 6.3 0 018.8 0M6.2 9.7a2.5 2.5 0 013.6 0"/></svg>' +
    '<span class="sb-bat"><i></i></span></span></div>'
}
function tabbar(active) {
  function t(slug, icon, label) {
    return '<button class="tab' + (active === slug ? ' on' : '') + '" data-go="' + slug + '"><svg class="ico"><use href="#' + icon + '"/></svg><span>' + label + '</span></button>'
  }
  var ai = '<button class="tab-ai" data-go="chat" aria-label="打开 AI 助手"><span class="ai-orb"><svg class="ico"><use href="#i-spark"/></svg><i class="fab-badge">2</i></span><span>AI</span></button>'
  return '<nav class="tabbar"><div class="tabs">' +
    ai + '<i class="tab-divider"></i>' +
    t('dashboard', 'i-grid', '可视化') + t('production', 'i-tool', '生产') + t('profile', 'i-user', '我的') +
    '</div><div class="home-indicator"></div></nav>'
}

/* ---------------- shared JS (nav + toast) ---------------- */
function commonJs(extra) {
  return '(function(){\n' +
    'var $=function(s,r){return (r||document).querySelector(s)};\n' +
    'var $$=function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))};\n' +
    'var toastEl=document.getElementById("toast"),tt=null;\n' +
    'function toast(m){toastEl.textContent=m;toastEl.classList.add("on");clearTimeout(tt);tt=setTimeout(function(){toastEl.classList.remove("on")},1900)}\n' +
    'function go(slug){' +
    'try{if(window.parent!==window){parent.postMessage({__pw:1,type:"navigate",slug:slug},"*");return}}catch(e){}' +
    'location.href="factory-"+slug+".html"}\n' +
    '$$("[data-go]").forEach(function(b){b.addEventListener("click",function(){go(b.getAttribute("data-go"))})});\n' +
    '$$("[data-toast]").forEach(function(b){b.addEventListener("click",function(){toast(b.getAttribute("data-toast"))})});\n' +
    (extra ? extra + '\n' : '') +
    '})();'
}

function doc(title, bodyHtml, extraCss, extraJs) {
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    '<title>' + title + '</title><style>' + BASE_CSS + (extraCss || '') + '</style></head><body>' +
    '<div class="phone">' + SYMBOLS + bodyHtml + '<div class="toast" id="toast"></div></div>' +
    '<script>' + commonJs(extraJs) + '</script></body></html>'
}

/* ================= 1. LOGIN ================= */
const LOGIN_CSS = `
.login{position:absolute;inset:0;background:var(--black);color:#fff;overflow:hidden}
.login::before{content:"";position:absolute;width:430px;height:430px;left:-140px;top:-190px;border-radius:50%;background:radial-gradient(circle at 50% 50%,rgba(243,115,33,.62),rgba(243,115,33,.12) 58%,transparent 70%);filter:blur(6px)}
.login::after{content:"";position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px);background-size:30px 30px;mask-image:linear-gradient(180deg,#000,transparent 65%)}
.brand{position:relative;z-index:2;padding:118px 28px 0}
.brand-lock{display:flex;align-items:center;gap:10px}
.brand-mark{width:44px;height:44px;border-radius:14px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);display:grid;place-items:center;backdrop-filter:blur(16px)}
.brand-mark svg{width:30px;height:30px}
.brand-en{font-size:21px;font-weight:800;letter-spacing:-.5px;line-height:1.1}.brand-en em{font-style:normal;color:var(--orange)}
.brand-cn{font-size:11px;letter-spacing:5px;color:var(--gray-d);margin-top:5px}
.brand h1{font-size:30px;line-height:1.3;margin:30px 0 8px;letter-spacing:-.6px;font-weight:750}
.brand p{margin:0;color:var(--gray-d);font-size:13px;line-height:1.7}
.login-card{position:relative;z-index:2;margin:34px 20px 0;padding:22px 20px 20px;border-radius:26px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.13);backdrop-filter:blur(24px) saturate(150%);box-shadow:0 20px 50px rgba(0,0,0,.35)}
.fld{margin-bottom:14px}.fld label{display:block;font-size:11px;color:var(--gray-d);margin:0 0 7px 2px;letter-spacing:.5px}
.fld-in{display:flex;align-items:center;gap:10px;height:48px;padding:0 14px;border-radius:15px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);transition:border-color .25s,background .25s}
.fld-in:focus-within{border-color:var(--orange);background:rgba(243,115,33,.08)}
.fld-in .ico{width:18px;height:18px;color:var(--gray-d);flex:none}
.fld-in input{flex:1;min-width:0;background:none;border:0;outline:0;color:#fff;font-size:14px}
.fld-in input::placeholder{color:rgba(255,255,255,.32)}
.fld-in .eye{width:20px;height:20px;color:var(--gray-d);display:grid;place-items:center}
.login-row{display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:var(--gray-d);margin:2px 2px 20px}
.login-row label{display:flex;align-items:center;gap:6px;cursor:pointer}
.dotbox{width:15px;height:15px;border-radius:5px;border:1.5px solid rgba(255,255,255,.35);display:grid;place-items:center;transition:.2s}
.dotbox.on{background:var(--orange);border-color:var(--orange)}
.dotbox.on::after{content:"";width:7px;height:4px;border-left:1.6px solid #fff;border-bottom:1.6px solid #fff;transform:rotate(-45deg) translateY(-1px)}
.login-btn{width:100%;height:50px;border-radius:16px;background:var(--orange);color:#fff;font-size:15px;font-weight:700;letter-spacing:2px;box-shadow:0 10px 26px rgba(243,115,33,.3);transition:transform .25s var(--pop)}
.login-btn:active{transform:scale(.97)}
.login-tip{position:relative;z-index:2;text-align:center;margin-top:18px;font-size:11px;color:var(--gray-3);line-height:1.7}
.login-tip b{color:var(--orange);font-weight:600}
.login-err{height:18px;text-align:center;font-size:11px;color:#FF9B5C;margin-top:8px}
`
const LOGIN_BODY =
  statusbar(true) +
  '<section class="login"><div class="brand"><div class="brand-lock">' +
  '<div class="brand-mark"><svg viewBox="0 0 32 32" fill="none"><use href="#i-logo"/></svg></div>' +
  '<div><div class="brand-en">SyncPlant<em>XAI</em></div><div class="brand-cn">深刻启智</div></div></div>' +
  '<h1>欢迎回来<br>开始 today 的生产</h1><p>工厂管理 · 让每一条产线都清晰可见</p></div>' +
  '<div class="login-card">' +
  '<div class="fld"><label>工号</label><div class="fld-in"><svg class="ico"><use href="#i-id"/></svg><input id="empId" type="text" inputmode="numeric" placeholder="请输入工号" autocomplete="off" value="10086"></div></div>' +
  '<div class="fld"><label>密码</label><div class="fld-in"><svg class="ico"><use href="#i-lock"/></svg><input id="pwd" type="password" placeholder="请输入密码" value="123456"><button class="eye" id="eyeBtn" aria-label="显示密码"><svg class="ico" id="eyeIcon"><use href="#i-eye"/></svg></button></div></div>' +
  '<div class="login-row"><label id="remember"><span class="dotbox on" id="rememberBox"></span>记住我</label><button id="forgot">忘记密码？</button></div>' +
  '<button class="login-btn" id="loginBtn">登 录</button><div class="login-err" id="loginErr"></div></div>' +
  '<div class="login-tip">演示账号：工号 <b>10086</b> · 密码 <b>123456</b><br>点击登录进入工厂管理工作台</div></section>'
const LOGIN_JS = `
var sb=document.querySelector(".statusbar");
document.getElementById("eyeBtn").addEventListener("click",function(){var p=document.getElementById("pwd"),s=p.type==="password";p.type=s?"text":"password";document.getElementById("eyeIcon").innerHTML='<use href="#i-'+(s?"eyeoff":"eye")+'"/>'});
document.getElementById("remember").addEventListener("click",function(){document.getElementById("rememberBox").classList.toggle("on")});
document.getElementById("forgot").addEventListener("click",function(){toast("请联系管理员重置密码")});
function doLogin(){var id=document.getElementById("empId").value.trim(),pw=document.getElementById("pwd").value.trim();
 if(!id||!pw){document.getElementById("loginErr").textContent="请输入工号和密码";return}
 if(id!=="10086"||pw!=="123456"){document.getElementById("loginErr").textContent="工号或密码不正确（演示：10086 / 123456）";return}
 document.getElementById("loginErr").textContent="";toast("登录成功，进入工作台");setTimeout(function(){go("dashboard")},500)}
document.getElementById("loginBtn").addEventListener("click",doLogin);
document.getElementById("empId").addEventListener("keydown",function(e){if(e.key==="Enter")document.getElementById("pwd").focus()});
document.getElementById("pwd").addEventListener("keydown",function(e){if(e.key==="Enter")doLogin()});
`

/* ================= 2. DASHBOARD ================= */
const DASH_CSS = `
.model{position:relative;aspect-ratio:16/9;margin:0 18px;border-radius:22px;overflow:hidden;background:var(--black);box-shadow:0 12px 30px rgba(0,0,0,.16)}
.model .grid{position:absolute;inset:0;opacity:.5;background-image:linear-gradient(rgba(243,115,33,.22) 1px,transparent 1px),linear-gradient(90deg,rgba(243,115,33,.22) 1px,transparent 1px);background-size:28px 28px;transform:perspective(300px) rotateX(52deg) scale(1.7) translateY(20px);transform-origin:center 70%}
.model .iso{position:absolute;inset:0;display:grid;place-items:center}.model .iso svg{width:190px;height:110px;opacity:.9}
.model-tag{position:absolute;left:14px;top:13px;display:flex;align-items:center;gap:6px;font-size:10px;letter-spacing:1.4px;color:#fff;font-weight:700}
.model-tag::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--orange);box-shadow:0 0 10px var(--orange)}
.model-hint{position:absolute;left:0;right:0;bottom:12px;text-align:center;font-size:10px;color:rgba(255,255,255,.5);letter-spacing:.8px}
.model-badge{position:absolute;right:12px;top:11px;font-size:9px;color:#fff;border:1px solid rgba(255,255,255,.25);padding:3px 7px;border-radius:8px;background:rgba(255,255,255,.06)}
.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:14px 18px}
.kpi{border-radius:18px;padding:12px 10px;background:rgba(255,255,255,.72);border:1px solid rgba(255,255,255,.9);box-shadow:0 4px 16px rgba(4,8,33,.05);backdrop-filter:blur(14px)}
.kpi small{display:block;font-size:10px;color:var(--gray);margin-bottom:6px}
.kpi b{font-size:19px;letter-spacing:-.5px}.kpi b i{font-style:normal;font-size:10px;color:var(--gray);font-weight:500;margin-left:2px}
.sec-t{display:flex;align-items:center;justify-content:space-between;margin:8px 20px 12px}
.sec-t h2{font-size:14px;margin:0;font-weight:750}.sec-t span{font-size:10px;color:var(--gray)}
.cards2{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:0 18px}
.mcard{padding:14px 14px 12px;border-radius:21px;background:var(--glass);border:1px solid rgba(255,255,255,.92);box-shadow:var(--sh);backdrop-filter:blur(20px) saturate(140%);overflow:hidden;position:relative}
.mcard::after{content:"";position:absolute;width:80px;height:80px;border-radius:50%;right:-30px;top:-36px;background:rgba(243,115,33,.08)}
.mcard .mi{width:30px;height:30px;border-radius:10px;background:rgba(243,115,33,.12);display:grid;place-items:center;color:var(--orange)}
.mcard .mi .ico{width:17px;height:17px}
.mcard h3{margin:11px 0 3px;font-size:12px;color:var(--gray);font-weight:600}
.mcard .val{font-size:23px;font-weight:800;letter-spacing:-.8px;line-height:1.2}
.mcard .val small{font-size:10px;color:var(--gray);font-weight:500;margin-left:2px}
.mcard .delta{font-size:10px;color:var(--orange);margin-top:5px;display:flex;align-items:center;gap:3px}
.mcard .delta.dn{color:var(--gray)}
.spark{height:26px;margin-top:8px}.spark svg{width:100%;height:100%;overflow:visible}
`
const DASH_BODY =
  statusbar(false) +
  '<div class="scr" style="padding-bottom:96px">' +
  '<div class="page-head"><div><div class="h-eyebrow">OVERVIEW</div><h1 class="h-title">可视化<span>大屏</span></h1><div class="h-sub">苏州一号工厂 · 2026年12月3日 周四</div></div>' +
  '<div class="head-actions"><button class="icon-btn" data-toast="已切换至苏州一号工厂"><svg class="ico"><use href="#i-grid"/></svg></button><button class="icon-btn" data-toast="2 条未读通知"><svg class="ico"><use href="#i-bell"/></svg><i></i></button></div></div>' +
  '<div class="model"><div class="grid"></div><div class="iso"><svg viewBox="0 0 200 116" fill="none" stroke="#F37321" stroke-width="1.4" stroke-linejoin="round" opacity=".85"><path d="M100 8l78 38-78 38-78-38 78-38z"/><path d="M22 46v34l78 38 78-38V46"/><path d="M100 84v34"/><path d="M61 27l78 38M139 27L61 65"/><path d="M61 61v34M139 61v34" opacity=".5"/><rect x="82" y="30" width="36" height="18" fill="#F37321" fill-opacity=".18"/><rect x="44" y="49" width="22" height="14" fill="#F37321" fill-opacity=".12"/><rect x="134" y="49" width="22" height="14" fill="#F37321" fill-opacity=".12"/></svg></div>' +
  '<div class="model-tag">工厂建模图 · 实时</div><div class="model-badge">16:9 横向占位</div><div class="model-hint">建模图占位区 · 接入数字孪生后替换</div></div>' +
  '<div class="kpis"><div class="kpi"><small>今日产出</small><b>12,480<i>件</i></b></div><div class="kpi"><small>设备稼动</small><b>87.6<i>%</i></b></div><div class="kpi"><small>在制工单</small><b>36<i>单</i></b></div></div>' +
  '<div class="sec-t"><h2>关键指标</h2><span>数据每 5 分钟刷新</span></div>' +
  '<div class="cards2">' +
  '<div class="mcard"><div class="mi"><svg class="ico"><use href="#i-plan"/></svg></div><h3>排产排程</h3><div class="val">92<i>%</i></div><div class="delta">↑ 排产达成率 3.2%</div><div class="spark"><svg viewBox="0 0 120 26" preserveAspectRatio="none"><defs><linearGradient id="g1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F37321" stop-opacity=".22"/><stop offset="1" stop-color="#F37321" stop-opacity="0"/></linearGradient></defs><path d="M0 22L15 18 30 20 45 12 60 15 75 8 90 11 105 4 120 6V26H0Z" fill="url(#g1)"/><path d="M0 22L15 18 30 20 45 12 60 15 75 8 90 11 105 4 120 6" stroke="#F37321" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg></div></div>' +
  '<div class="mcard"><div class="mi"><svg class="ico"><use href="#i-process"/></svg></div><h3>工艺参数</h3><div class="val">168<i>℃</i></div><div class="delta dn">● 区间 165–172 ℃</div><div class="spark"><svg viewBox="0 0 120 26" preserveAspectRatio="none"><path d="M0 13L20 12 40 15 60 11 80 14 100 12 120 13" stroke="#F37321" stroke-width="2" fill="none" stroke-linecap="round"/><path d="M0 6H120M0 21H120" stroke="#F37321" stroke-opacity=".18" stroke-dasharray="3 3"/></svg></div></div>' +
  '<div class="mcard"><div class="mi"><svg class="ico"><use href="#i-device"/></svg></div><h3>设备信息</h3><div class="val">48<i>/52</i></div><div class="delta">↑ 在线设备 4 台</div><div class="spark"><svg viewBox="0 0 120 26" preserveAspectRatio="none"><rect x="4" y="9" width="9" height="12" rx="2" fill="#F37321" opacity=".35"/><rect x="20" y="5" width="9" height="16" rx="2" fill="#F37321" opacity=".55"/><rect x="36" y="11" width="9" height="10" rx="2" fill="#F37321" opacity=".35"/><rect x="52" y="3" width="9" height="18" rx="2" fill="#F37321"/><rect x="68" y="8" width="9" height="13" rx="2" fill="#F37321" opacity=".5"/><rect x="84" y="6" width="9" height="15" rx="2" fill="#F37321" opacity=".7"/><rect x="100" y="2" width="9" height="19" rx="2" fill="#F37321"/></svg></div></div>' +
  '<div class="mcard"><div class="mi"><svg class="ico"><use href="#i-material"/></svg></div><h3>库存容量</h3><div class="val">76<i>%</i></div><div class="delta dn">● 安全水位以上</div><div class="spark"><svg viewBox="0 0 120 26" preserveAspectRatio="none"><path d="M0 20H120" stroke="#F37321" stroke-opacity=".2" stroke-dasharray="3 3"/><path d="M0 18L18 16 36 17 54 11 72 13 90 8 108 9 120 5V26H0Z" fill="#F37321" fill-opacity=".12"/><path d="M0 18L18 16 36 17 54 11 72 13 90 8 108 9 120 5" stroke="#F37321" stroke-width="2" fill="none" stroke-linecap="round"/></svg></div></div>' +
  '</div></div>' + tabbar('dashboard')

/* ================= 3. PRODUCTION ================= */
const PROD_CSS = `
.tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:9px;margin:0 18px}
.tile{aspect-ratio:1;border-radius:18px;background:var(--glass);border:1px solid rgba(255,255,255,.92);box-shadow:0 5px 16px rgba(4,8,33,.06);backdrop-filter:blur(16px);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;transition:transform .3s var(--pop)}
.tile:active{transform:scale(.94)}
.tile .ti{width:36px;height:36px;border-radius:12px;background:rgba(243,115,33,.11);display:grid;place-items:center;color:var(--orange)}
.tile .ti .ico{width:20px;height:20px}
.tile span{font-size:10px;color:var(--ink);font-weight:600;white-space:nowrap}
.tile-row2{margin-top:9px}
.notabs{display:flex;gap:16px;padding:0 20px;margin:22px 0 12px;overflow-x:auto;scrollbar-width:none;border-bottom:1px solid var(--line)}
.notabs::-webkit-scrollbar{display:none}
.nt{position:relative;white-space:nowrap;font-size:11.5px;color:var(--gray);padding:0 0 11px;font-weight:600;transition:color .25s}
.nt.on{color:var(--ink);font-weight:750}
.nt.on::after{content:"";position:absolute;left:50%;bottom:0;transform:translateX(-50%);width:22px;height:3px;border-radius:3px 3px 0 0;background:var(--orange);animation:tabIn .35s var(--spring)}
@keyframes tabIn{from{width:0;opacity:0}to{width:22px;opacity:1}}
.notif{display:flex;gap:11px;padding:13px;border-radius:18px;background:rgba(255,255,255,.7);border:1px solid rgba(255,255,255,.9);box-shadow:0 3px 12px rgba(4,8,33,.045);margin:0 18px 9px;backdrop-filter:blur(14px)}
.notif .ni{width:34px;height:34px;border-radius:11px;display:grid;place-items:center;flex:none;background:rgba(243,115,33,.11);color:var(--orange)}
.notif .ni .ico{width:18px;height:18px}
.notif .nc{flex:1;min-width:0}.notif .nt1{display:flex;justify-content:space-between;gap:8px;align-items:center}
.notif .nt1 b{font-size:12.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.notif .nt1 time{font-size:10px;color:var(--gray);flex:none}
.notif p{margin:5px 0 0;font-size:11px;color:var(--gray);line-height:1.5;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.notif .udot{width:6px;height:6px;border-radius:50%;background:var(--orange);margin-top:5px;flex:none}
`
const PROD_BODY =
  statusbar(false) +
  '<div class="scr" style="padding-bottom:96px">' +
  '<div class="page-head"><div><div class="h-eyebrow">PRODUCTION</div><h1 class="h-title">生产<span>管理</span></h1><div class="h-sub">今日 3 条待办 · 1 条预警</div></div>' +
  '<button class="icon-btn" data-toast="搜索工单 / 设备 / 物料"><svg class="ico"><use href="#i-plus"/></svg></button></div>' +
  '<div class="tiles">' +
  '<button class="tile" data-toast="打开 生产计划"><span class="ti"><svg class="ico"><use href="#i-plan"/></svg></span><span>生产计划</span></button>' +
  '<button class="tile" data-toast="打开 工单管理"><span class="ti"><svg class="ico"><use href="#i-order"/></svg></span><span>工单管理</span></button>' +
  '<button class="tile" data-toast="打开 报工录入"><span class="ti"><svg class="ico"><use href="#i-report"/></svg></span><span>报工录入</span></button>' +
  '<button class="tile" data-toast="打开 质检管理"><span class="ti"><svg class="ico"><use href="#i-quality"/></svg></span><span>质检管理</span></button>' +
  '</div><div class="tiles tile-row2">' +
  '<button class="tile" data-toast="打开 设备管理"><span class="ti"><svg class="ico"><use href="#i-device"/></svg></span><span>设备管理</span></button>' +
  '<button class="tile" data-toast="打开 物料库存"><span class="ti"><svg class="ico"><use href="#i-material"/></svg></span><span>物料库存</span></button>' +
  '<button class="tile" data-toast="打开 工艺参数"><span class="ti"><svg class="ico"><use href="#i-process"/></svg></span><span>工艺参数</span></button>' +
  '<button class="tile" data-toast="打开 异常上报"><span class="ti"><svg class="ico"><use href="#i-alert"/></svg></span><span>异常上报</span></button>' +
  '</div>' +
  '<div class="notabs" id="notabs">' +
  '<button class="nt on" data-cat="all">全部</button>' +
  '<button class="nt" data-cat="flow">生产流转与报工信息</button>' +
  '<button class="nt" data-cat="node">流程节点信息</button>' +
  '<button class="nt" data-cat="alarm">报警预警通知</button></div>' +
  '<div id="notifList"></div></div>' + tabbar('production')
const PROD_JS = `
var N=[
 {cat:"flow",icon:"i-report",title:"3号线批次 #A2317 报工已提交",time:"09:42",desc:"产出 1,280 件，良率 98.4%，等待班组长复核。",unread:true},
 {cat:"node",icon:"i-plan",title:"工艺变更单等待审批",time:"09:15",desc:"印花工序温度参数由 168℃ 调整为 170℃，待生产经理确认。",unread:true},
 {cat:"alarm",icon:"i-alert",title:"设备 D-12 张力异常预警",time:"08:57",desc:"张力波动超出阈值 12%，系统已自动生成点检工单。",unread:true},
 {cat:"flow",icon:"i-order",title:"工单 #MO-8821 已下发",time:"08:30",desc:"织布车间 1 号线，计划数量 2,400 件，交期 12月5日。",unread:false},
 {cat:"node",icon:"i-quality",title:"质检节点：色差复检通过",time:"昨天 16:20",desc:"印染车间 3 号线批次复检合格，可进入下一工序。",unread:false},
 {cat:"alarm",icon:"i-device",title:"设备 E-07 保养提醒",time:"昨天 14:05",desc:"累计运行 720 小时，建议安排预防性保养。",unread:false}
];
function ic(id){return '<svg class="ico"><use href="#i-'+id+'"/></svg>'}
function render(cat){var l=cat==="all"?N:N.filter(function(n){return n.cat===cat});
 document.getElementById("notifList").innerHTML=l.map(function(n){return '<div class="notif"><div class="ni">'+ic(n.icon)+'</div><div class="nc"><div class="nt1"><b>'+n.title+'</b><time>'+n.time+'</time></div><p>'+n.desc+'</p></div>'+(n.unread?'<span class="udot"></span>':'')+'</div>'}).join('')||'<div style="text-align:center;color:var(--gray);font-size:11px;padding:24px">暂无通知</div>'}
render("all");
Array.prototype.forEach.call(document.querySelectorAll(".nt"),function(b){b.addEventListener("click",function(){Array.prototype.forEach.call(document.querySelectorAll(".nt"),function(x){x.classList.toggle("on",x===b)});render(b.getAttribute("data-cat"))})});
`

/* ================= 4. PROFILE ================= */
const PROFILE_CSS = `
.me-card{padding:20px;margin:0 18px;border-radius:24px;background:var(--ink);color:#fff;position:relative;overflow:hidden;box-shadow:0 14px 32px rgba(4,8,33,.18)}
.me-card::before{content:"";position:absolute;right:-60px;top:-70px;width:190px;height:190px;border-radius:50%;background:radial-gradient(circle,rgba(243,115,33,.5),transparent 68%)}
.me-top{position:relative;display:flex;align-items:center;gap:13px}
.avatar{width:56px;height:56px;border-radius:18px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.18);display:grid;place-items:center;font-size:20px;font-weight:800;color:var(--orange);flex:none}
.me-top h2{margin:0;font-size:18px;font-weight:750}.me-top p{margin:4px 0 0;font-size:11px;color:var(--gray-d)}
.me-tags{display:flex;gap:6px;margin-top:9px}.me-tags span{font-size:9px;padding:3px 8px;border-radius:8px;background:rgba(255,255,255,.1);color:#fff}
.me-lines{position:relative;display:flex;margin-top:18px;padding-top:14px;border-top:1px solid rgba(255,255,255,.12)}
.me-lines div{flex:1;font-size:10px;color:var(--gray-d)}.me-lines div b{display:block;color:#fff;font-size:12px;margin-top:4px;font-weight:600}
.aiquota{margin:12px 18px 0;padding:17px;border-radius:22px;background:var(--glass);border:1px solid rgba(255,255,255,.92);box-shadow:var(--sh);backdrop-filter:blur(18px)}
.qa-head{display:flex;justify-content:space-between;align-items:center}.qa-head h3{margin:0;font-size:13px;font-weight:750}.qa-head span{font-size:10px;color:var(--gray)}
.q-body{display:flex;align-items:center;gap:16px;margin-top:12px}
.ring{width:78px;height:78px;flex:none;position:relative}.ring svg{width:100%;height:100%;transform:rotate(-90deg)}
.ring .bg{fill:none;stroke:rgba(4,8,33,.07);stroke-width:8}.ring .fg{fill:none;stroke:var(--orange);stroke-width:8;stroke-linecap:round;stroke-dasharray:201;stroke-dashoffset:63}
.ring b{position:absolute;inset:0;display:grid;place-items:center;font-size:17px;font-weight:800}
.q-stat{flex:1;display:flex;flex-direction:column;gap:8px}.q-stat div{display:flex;justify-content:space-between;font-size:10.5px;color:var(--gray)}
.q-stat div b{color:var(--ink);font-size:12px;font-weight:700}
.menus{margin:12px 18px 0;border-radius:22px;overflow:hidden;background:var(--glass);border:1px solid rgba(255,255,255,.92);box-shadow:var(--sh);backdrop-filter:blur(18px)}
.menu-i{display:flex;align-items:center;gap:12px;width:100%;padding:14px 16px;border-bottom:1px solid var(--line);font-size:12.5px;text-align:left}
.menu-i:last-child{border-bottom:0}.menu-i .ico{width:18px;height:18px;color:var(--orange)}.menu-i span{flex:1}.menu-i::after{content:"›";color:var(--gray-3);font-size:17px}
.logout{margin:12px 18px 0;width:calc(100% - 36px);height:46px;border-radius:16px;border:1.5px solid rgba(243,115,33,.4);color:var(--orange);font-size:13px;font-weight:700;background:rgba(255,255,255,.5)}
`
const PROFILE_BODY =
  statusbar(false) +
  '<div class="scr" style="padding-bottom:96px">' +
  '<div class="page-head"><div><div class="h-eyebrow">PROFILE</div><h1 class="h-title">个人<span>中心</span></h1></div></div>' +
  '<div class="me-card"><div class="me-top"><div class="avatar">张</div><div><h2>张伟</h2><p>生产主管 · 制造运营部</p><div class="me-tags"><span>工号 10086</span><span>管理员</span></div></div></div>' +
  '<div class="me-lines"><div>邮箱<b>zhangwei@syncplantxai.com</b></div><div>入职<b>2021.06</b></div></div></div>' +
  '<div class="aiquota"><div class="qa-head"><h3>AI 算力使用情况</h3><span>2026年12月</span></div>' +
  '<div class="q-body"><div class="ring"><svg viewBox="0 0 78 78"><circle class="bg" cx="39" cy="39" r="32"/><circle class="fg" cx="39" cy="39" r="32"/></svg><b>68%</b></div>' +
  '<div class="q-stat"><div><span>本月已用</span><b>6,800 / 10,000</b></div><div><span>调用次数</span><b>1,284 次</b></div><div><span>剩余额度</span><b>3,200 点</b></div></div></div></div>' +
  '<div class="menus">' +
  '<button class="menu-i" data-toast="修改密码"><svg class="ico"><use href="#i-key"/></svg><span>修改密码</span></button>' +
  '<button class="menu-i" data-toast="系统设置"><svg class="ico"><use href="#i-setting"/></svg><span>系统设置</span></button>' +
  '<button class="menu-i" data-toast="帮助与反馈"><svg class="ico"><use href="#i-help"/></svg><span>帮助与反馈</span></button>' +
  '<button class="menu-i" data-toast="关于 SyncPlantXAI"><svg class="ico"><use href="#i-info"/></svg><span>关于</span></button></div>' +
  '<button class="logout" id="logoutBtn">退出登录</button></div>' + tabbar('profile')
const PROFILE_JS = `document.getElementById("logoutBtn").addEventListener("click",function(){toast("已退出登录");setTimeout(function(){go("login")},500)});`

/* ================= 5. CHAT ================= */
const CHAT_CSS = `
.chat{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--s0)}
.chat-head{height:88px;padding:46px 16px 0;display:flex;align-items:center;gap:10px;position:relative;z-index:3;background:rgba(244,245,247,.86);backdrop-filter:blur(18px);border-bottom:1px solid var(--line)}
.ch-btn{width:36px;height:36px;border-radius:13px;background:rgba(255,255,255,.8);border:1px solid rgba(255,255,255,.9);display:grid;place-items:center;flex:none}
.ch-btn .ico{width:19px;height:19px}
.ch-title{flex:1;text-align:center}.ch-title b{display:block;font-size:14px;font-weight:750}
.ch-title small{display:block;font-size:9.5px;color:var(--orange);margin-top:2px;letter-spacing:.5px}
.ch-menu{position:absolute;right:14px;top:78px;width:158px;padding:6px;border-radius:16px;background:rgba(255,255,255,.94);border:1px solid rgba(4,8,33,.07);box-shadow:0 16px 40px rgba(4,8,33,.16);backdrop-filter:blur(20px);opacity:0;transform:translateY(-8px) scale(.96);transform-origin:top right;pointer-events:none;transition:.28s var(--pop)}
.ch-menu.on{opacity:1;transform:none;pointer-events:auto}
.ch-menu button{display:flex;align-items:center;gap:9px;width:100%;padding:10px;border-radius:10px;font-size:11.5px;text-align:left}
.ch-menu button:active{background:rgba(243,115,33,.08)}.ch-menu .ico{width:15px;height:15px;color:var(--orange)}
.chat-body{flex:1;overflow-y:auto;padding:18px 16px 96px;scrollbar-width:none}.chat-body::-webkit-scrollbar{display:none}
.msg{display:flex;gap:9px;margin-bottom:16px;animation:msgIn .38s var(--spring)}
@keyframes msgIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.msg .av{width:30px;height:30px;border-radius:10px;flex:none;display:grid;place-items:center;font-size:11px;font-weight:800}
.msg.ai .av{background:var(--ink);color:var(--orange)}.msg.me{flex-direction:row-reverse}.msg.me .av{background:var(--orange);color:#fff}
.bub{max-width:246px;padding:11px 13px;border-radius:16px;font-size:12px;line-height:1.65}
.msg.ai .bub{background:#fff;border:1px solid rgba(4,8,33,.06);box-shadow:0 3px 12px rgba(4,8,33,.04);border-top-left-radius:5px}
.msg.me .bub{background:var(--orange);color:#fff;border-top-right-radius:5px}
.bub b{color:var(--orange)}.msg.me .bub b{color:#fff}
.typing{display:flex;gap:4px;padding:4px 0}.typing i{width:5px;height:5px;border-radius:50%;background:var(--gray-3);animation:tp 1s infinite}
.typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}
@keyframes tp{0%,60%,100%{opacity:.25;transform:translateY(0)}30%{opacity:1;transform:translateY(-3px)}}
.qsuggest{display:flex;flex-wrap:wrap;gap:7px;margin:2px 0 18px 39px}
.qsuggest button{font-size:10.5px;padding:7px 11px;border-radius:12px;background:rgba(255,255,255,.8);border:1px solid rgba(243,115,33,.22);color:var(--orange)}
.composer{position:absolute;z-index:40;left:0;right:0;bottom:0;height:83px;background:rgba(250,250,252,.78);backdrop-filter:blur(24px) saturate(180%);border-top:1px solid rgba(255,255,255,.85);display:flex;align-items:flex-start;padding:12px 14px 0;gap:9px}
.composer .cin{flex:1;height:44px;border-radius:16px;background:rgba(255,255,255,.92);border:1px solid rgba(4,8,33,.08);display:flex;align-items:center;padding:0 13px;gap:8px}
.composer .cin input{flex:1;min-width:0;border:0;outline:0;background:none;font-size:12.5px;color:var(--ink)}
.composer .cin input::placeholder{color:var(--gray-3)}
.composer .cin .plus{color:var(--gray)}.composer .cin .plus .ico{width:17px;height:17px}
.composer .send{width:44px;height:44px;border-radius:15px;background:var(--orange);color:#fff;display:grid;place-items:center;box-shadow:0 6px 16px rgba(243,115,33,.3);transition:transform .3s var(--pop)}
.composer .send:active{transform:scale(.92)}.composer .send .ico{width:21px;height:21px}
.composer .home-indicator{bottom:8px}
`
const CHAT_BODY =
  statusbar(false) +
  '<section class="chat"><header class="chat-head">' +
  '<button class="ch-btn" id="chatBack" aria-label="返回"><svg class="ico"><use href="#i-back"/></svg></button>' +
  '<div class="ch-title"><b>SyncPlant AI</b><small>工厂智能助手 · 在线</small></div>' +
  '<button class="ch-btn" id="chatMenuBtn" aria-label="功能菜单"><svg class="ico"><use href="#i-more"/></svg></button>' +
  '<div class="ch-menu" id="chMenu">' +
  '<button data-toast="已新建会话"><svg class="ico"><use href="#i-plus"/></svg>新建会话</button>' +
  '<button data-toast="打开历史记录"><svg class="ico"><use href="#i-history"/></svg>历史记录</button>' +
  '<button data-toast="已清除当前会话"><svg class="ico"><use href="#i-trash"/></svg>清除记录</button>' +
  '<button data-toast="打开 AI 设置"><svg class="ico"><use href="#i-setting"/></svg>设置</button></div></header>' +
  '<div class="chat-body" id="chatBody">' +
  '<div class="msg ai"><div class="av">AI</div><div class="bub">你好，张伟。我是 <b>SyncPlant AI</b>，可以帮你查询工单进度、分析设备异常、生成排产建议。有什么可以帮你？</div></div>' +
  '<div class="qsuggest"><button data-q="今天有哪些工单延期？">今天有哪些工单延期？</button><button data-q="3号线设备状态如何？">3号线设备状态如何？</button><button data-q="生成本周排产建议">生成本周排产建议</button></div></div>' +
  '<div class="composer"><div class="cin"><input id="chatInput" placeholder="向 SyncPlant AI 提问…"><button class="plus" id="plusBtn"><svg class="ico"><use href="#i-plus"/></svg></button></div>' +
  '<button class="send" id="sendBtn" aria-label="发送"><svg class="ico"><use href="#i-send"/></svg></button><div class="home-indicator"></div></div></section>'
const CHAT_JS = `
var replies={
 "今天有哪些工单延期？":"查询到 <b>2 条</b>延期工单：<br>#MO-8814 印染 3 号线，延期 2 小时；<br>#MO-8830 织布 2 号线，延期 4 小时。<br>主要原因为原料到料延迟。",
 "3号线设备状态如何？":"3 号线共 <b>12 台</b>设备，在线 11 台。D-12 张力波动预警处理中，其余参数正常。建议今日 14:00 前完成点检。",
 "生成本周排产建议":"已基于当前产能与交期生成建议：<br>1. 优先保障 #MO-8821 等 3 张急单；<br>2. 织布 1 号线加班 2 小时；<br>3. 印染 3 号线预留 1 小时换线。"
};
function bubbles(who,html){var d=document.createElement("div");d.className="msg "+who;
 d.innerHTML='<div class="av">'+(who==="ai"?"AI":"我")+'</div><div class="bub">'+html+'</div>';
 document.getElementById("chatBody").appendChild(d);document.getElementById("chatBody").scrollTop=document.getElementById("chatBody").scrollHeight;return d}
function send(){var inp=document.getElementById("chatInput"),t=inp.value.trim();if(!t){toast("请输入提问内容");return}
 bubbles("me",t.replace(/</g,"&lt;"));inp.value="";var w=bubbles("ai",'<div class="typing"><i></i><i></i><i></i></div>');
 setTimeout(function(){w.querySelector(".bub").innerHTML=replies[t]||('已收到「'+t.replace(/</g,"&lt;")+'」，正在检索工厂数据…<br>当前为原型演示，回复为预置示例。');document.getElementById("chatBody").scrollTop=document.getElementById("chatBody").scrollHeight},900)}
document.getElementById("sendBtn").addEventListener("click",send);
document.getElementById("chatInput").addEventListener("keydown",function(e){if(e.key==="Enter")send()});
document.getElementById("plusBtn").addEventListener("click",function(){toast("已展开更多输入工具")});
document.getElementById("chatBack").addEventListener("click",function(){go("dashboard")});
document.getElementById("chatMenuBtn").addEventListener("click",function(e){e.stopPropagation();document.getElementById("chMenu").classList.toggle("on")});
document.addEventListener("click",function(e){if(!e.target.closest("#chMenu")&&!e.target.closest("#chatMenuBtn"))document.getElementById("chMenu").classList.remove("on")});
Array.prototype.forEach.call(document.querySelectorAll(".qsuggest button"),function(b){b.addEventListener("click",function(){bubbles("me",b.getAttribute("data-q"));var w=bubbles("ai",'<div class="typing"><i></i><i></i><i></i></div>');setTimeout(function(){w.querySelector(".bub").innerHTML=replies[b.getAttribute("data-q")]},800)})});
`

/* ================= 6. LAUNCHER / INDEX ================= */
const INDEX_CSS = `
.idx{padding:56px 18px 96px}
.idx .brand-lock{display:flex;align-items:center;gap:11px;margin-bottom:6px}
.idx .logo{width:42px;height:42px;border-radius:13px;background:var(--ink);display:grid;place-items:center}
.idx .logo svg{width:28px;height:28px}
.idx .ename{font-size:19px;font-weight:800;letter-spacing:-.4px}.idx .ename em{font-style:normal;color:var(--orange)}
.idx .cname{font-size:10px;letter-spacing:4px;color:var(--gray);margin-top:3px}
.idx h1{font-size:27px;font-weight:800;letter-spacing:-.7px;margin:26px 0 6px}
.idx .lead{font-size:12px;color:var(--gray);line-height:1.7;margin:0 0 22px}
.idx .tag{display:inline-block;font-size:10px;color:var(--orange);background:rgba(243,115,33,.1);padding:4px 10px;border-radius:9px;margin-bottom:14px;font-weight:700;letter-spacing:.5px}
.card{display:flex;align-items:center;gap:14px;width:100%;padding:15px;margin-bottom:11px;border-radius:20px;background:var(--glass);border:1px solid rgba(255,255,255,.92);box-shadow:var(--sh);backdrop-filter:blur(18px);text-align:left;transition:transform .3s var(--pop)}
.card:active{transform:scale(.98)}
.card .ci{width:46px;height:46px;border-radius:15px;background:rgba(243,115,33,.11);color:var(--orange);display:grid;place-items:center;flex:none}
.card .ci .ico{width:23px;height:23px}
.card .ct{flex:1;min-width:0}.card .ct b{font-size:14px;font-weight:750;display:block}
.card .ct span{font-size:10.5px;color:var(--gray);display:block;margin-top:3px;line-height:1.5}
.card .arrow{color:var(--gray-3);font-size:20px}
.idx .foot{font-size:10px;color:var(--gray-3);text-align:center;margin-top:18px;line-height:1.7}
`
const INDEX_BODY =
  statusbar(false) +
  '<div class="scr idx">' +
  '<div class="brand-lock"><div class="logo"><svg viewBox="0 0 32 32" fill="none"><use href="#i-logo"/></svg></div><div><div class="ename">SyncPlant<em>XAI</em></div><div class="cname">深刻启智</div></div></div>' +
  '<h1>移动端原型<br><span style="color:var(--orange)">路由导览</span></h1>' +
  '<p class="lead">五个独立路由，底部标签栏遵循 iOS 规范（68pt 固定高度、Liquid Glass），AI 聊天作为独立全屏路由。点击卡片进入对应页面。</p>' +
  '<span class="tag">5 个独立路由 · 可切换</span>' +
  '<button class="card" data-go="login"><span class="ci"><svg class="ico"><use href="#i-lock"/></svg></span><span class="ct"><b>登录页</b><span>工号 + 密码校验，演示账号 10086 / 123456</span></span><span class="arrow">›</span></button>' +
  '<button class="card" data-go="dashboard"><span class="ci"><svg class="ico"><use href="#i-chart"/></svg></span><span class="ct"><b>可视化大屏</b><span>工厂建模图占位 + 排产/工艺/设备/库存玻璃卡</span></span><span class="arrow">›</span></button>' +
  '<button class="card" data-go="production"><span class="ci"><svg class="ico"><use href="#i-tool"/></svg></span><span class="ct"><b>生产管理</b><span>两行四列功能图标 + 四类通知 Tab 切换</span></span><span class="arrow">›</span></button>' +
  '<button class="card" data-go="profile"><span class="ci"><svg class="ico"><use href="#i-user"/></svg></span><span class="ct"><b>个人中心</b><span>个人信息 / AI 算力统计 / 修改密码 / 退出</span></span><span class="arrow">›</span></button>' +
  '<button class="card" data-go="chat"><span class="ci"><svg class="ico"><use href="#i-spark"/></svg></span><span class="ct"><b>AI 聊天</b><span>独立全屏会话，右上菜单 + 预置问答</span></span><span class="arrow">›</span></button>' +
  '<div class="foot">在页面内点击底部标签栏（含最左侧 AI 按钮）可切换路由<br>也可使用画布左上角路由树直接跳转</div></div>'

/* ---------------- emit files ---------------- */
const outputs = {
  'factory-login.html': doc('登录 · SyncPlantXAI', LOGIN_BODY, LOGIN_CSS, LOGIN_JS),
  'factory-dashboard.html': doc('可视化大屏 · SyncPlantXAI', DASH_BODY, DASH_CSS, ''),
  'factory-production.html': doc('生产管理 · SyncPlantXAI', PROD_BODY, PROD_CSS, PROD_JS),
  'factory-profile.html': doc('个人中心 · SyncPlantXAI', PROFILE_BODY, PROFILE_CSS, PROFILE_JS),
  'factory-chat.html': doc('AI 聊天 · SyncPlantXAI', CHAT_BODY, CHAT_CSS, CHAT_JS),
  'factory-index.html': doc('原型导览 · SyncPlantXAI', INDEX_BODY, INDEX_CSS, ''),
}
for (const [name, html] of Object.entries(outputs)) {
  fs.writeFileSync(path.join(DIR, name), html, 'utf8')
  console.log('wrote', name, html.length, 'chars')
}
console.log('routes html ready')
