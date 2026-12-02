/**
 * Prototype Workbench — browser half.
 *
 * One sidebar entry (`sidebar.panellist`) paired with one global main panel
 * (`main` keyed by the same id). The panel owns the three columns; the canvas
 * holds the prototype as a positioned, draggable, resizable object rather than
 * a full-bleed iframe.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-prototype-workbench',
  factory: (require) => {
    var module = { exports: {} }
    var React = require('react')
    var h = React.createElement
    var useState = React.useState
    var useEffect = React.useEffect
    var useRef = React.useRef
    var useMemo = React.useMemo
    var useCallback = React.useCallback

    /** Package name; doubles as the locale namespace and the slot key. */
    var NS = '@local/dsh-prototype-workbench'

    /** Host client context, captured so slot bodies can reach host services. */
    var hostCtx = null
    /** Main panel id and sidebar entry id — they must be the same value. */
    var PANEL_ID = 'prototype-workbench'
    /** Right sidebar tab kind owned by this plugin. */
    var CHAT_KIND = 'prototype-workbench-chat'

    // ---------------------------------------------------------------- transport

    /** Resolve an API path against the page origin, never the Host origin. */
    function apiUrl(path) {
      return new URL('prototype-workbench/api/' + path, document.baseURI).href
    }

    /** The browser blocklists these; keep the canvas honest about failures. */
    var bridgeInjected = new WeakSet()

    /**
     * Append the canvas bridge to a route document. The bridge turns pointer
     * events inside the sandboxed frame into selector messages the canvas can
     * map back to PRD anchors.
     * @param {string} html - the route document.
     * @returns {string} the document with the bridge appended.
     */
    function withBridge(html) {
      if (typeof html !== 'string' || html === '') return ''
      var bridge =
        '<scr' +
        'ipt>(function(){' +
        'var PW="pw-bridge";' +
        'function sel(el){var parts=[],cur=el;while(cur&&cur.nodeType===1&&parts.length<8){' +
        'var s=cur.tagName.toLowerCase();if(cur.id){parts.unshift("#"+cur.id);break}' +
        'var cls=(cur.getAttribute("class")||"").trim().split(/\\s+/).filter(Boolean)[0];' +
        'if(cls)s+="."+cls;var p=cur.parentElement;if(p){var i=1,q=cur;while((q=q.previousElementSibling)){if(q.tagName===cur.tagName)i++}s+=":nth-of-type("+i+")"}' +
        'parts.unshift(s);cur=p}return parts.join(">")}' +
        'function box(el){var r=el.getBoundingClientRect();return{left:r.left,top:r.top,width:r.width,height:r.height}}' +
        'var mode="off";' +
        'window.addEventListener("message",function(e){var d=e.data;if(!d||d.__pw!==1)return;' +
        'if(d.type==="mode"){mode=d.mode}' +
        'if(d.type==="focus"){try{var t=document.querySelector(d.selector);if(t){t.scrollIntoView({block:"center",behavior:"smooth"});t.style.outline="2px solid #2b5cff";t.style.outlineOffset="2px";setTimeout(function(){t.style.outline="";t.style.outlineOffset=""},1600)}}catch(x){}}' +
        '});' +
        'document.addEventListener("mousedown",function(e){if(mode!=="pick")return;' +
        'e.preventDefault();e.stopPropagation();var el=e.target;if(!el||el.nodeType!==1)return;' +
        'parent.postMessage({__pw:1,type:"picked",selector:sel(el),tag:el.tagName.toLowerCase(),' +
        'label:(el.textContent||"").trim().slice(0,90),box:box(el)},' + '"*"' + ')},true);' +
        'window.addEventListener("message",function(e){var d=e.data;if(!d||d.__pw!==1)return;' +
        'if(d.type==="marquee"){var hit=document.elementFromPoint(d.x,d.y);if(hit&&hit.nodeType===1){' +
        'parent.postMessage({__pw:1,type:"hover",selector:sel(hit),box:box(hit)},"*")}}' +
        'if(d.type==="marquee-end"&&d.x!==undefined){var el=document.elementFromPoint(d.x,d.y);' +
        'if(el&&el.nodeType===1)parent.postMessage({__pw:1,type:"picked",selector:sel(el),' +
        'tag:el.tagName.toLowerCase(),label:(el.textContent||"").trim().slice(0,90),box:box(el)},"*")}' +
        '});' +
        '})();</scr' +
        'ipt>'
      if (html.indexOf('</body>') >= 0) return html.replace('</body>', bridge + '</body>')
      return html + bridge
    }

    // ------------------------------------------------------------------ store

    /** Module-scoped document store shared by the panel and the chat tab. */
    var store = {
      state: null,
      loading: true,
      saving: false,
      error: null,
      listeners: new Set(),
    }

    /** Selection is interaction state, deliberately not persisted. */
    var view = {
      selection: null,
      focusedPrdId: null,
      mode: 'off',
      zoom: 1,
      autoFit: true,
      listeners: new Set(),
    }

    function emit(which) {
      which.listeners.forEach(function (listener) {
        listener()
      })
    }

    /** Subscribe a component to one of the two stores. */
    function useStore(target) {
      var pair = useState(0)
      var bump = pair[1]
      useEffect(
        function () {
          var listener = function () {
            bump(function (n) {
              return n + 1
            })
          }
          target.listeners.add(listener)
          return function () {
            target.listeners.delete(listener)
          }
        },
        [target],
      )
      return target
    }

    var saveTimer = null

    /** Debounced whole-document write; the Host normalises on the way in. */
    function scheduleSave() {
      if (store.state === null) return
      if (saveTimer !== null) clearTimeout(saveTimer)
      saveTimer = setTimeout(function () {
        saveTimer = null
        var body = JSON.stringify(store.state)
        store.saving = true
        emit(store)
        fetch(apiUrl('state'), {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: body,
        })
          .then(function (response) {
            if (!response.ok) throw new Error('save failed: ' + response.status)
            return response.json()
          })
          .then(function (saved) {
            store.state = saved
            store.saving = false
            store.error = null
            emit(store)
          })
          .catch(function (error) {
            store.saving = false
            store.error = String(error && error.message ? error.message : error)
            emit(store)
          })
      }, 350)
    }

    var loadedOnce = false

    /** Load the document once per browser session. */
    function ensureLoaded() {
      if (loadedOnce) return
      loadedOnce = true
      fetch(apiUrl('state'))
        .then(function (response) {
          if (!response.ok) throw new Error('load failed: ' + response.status)
          return response.json()
        })
        .then(function (document) {
          store.state = document
          store.loading = false
          emit(store)
        })
        .catch(function (error) {
          store.loading = false
          store.error = String(error && error.message ? error.message : error)
          emit(store)
        })
    }

    /** Apply a mutation to a shallow copy and persist it. */
    function mutate(fn) {
      if (store.state === null) return
      var next = JSON.parse(JSON.stringify(store.state))
      fn(next)
      store.state = next
      emit(store)
      scheduleSave()
    }

    function setView(patch) {
      Object.assign(view, patch)
      emit(view)
    }

    function activeRoute(state) {
      if (state === null) return null
      return (
        state.routes.find(function (route) {
          return route.id === state.activeRouteId
        }) || state.routes[0] || null
      )
    }

    // ------------------------------------------------------------------ styles

    var CSS =
      '.pw-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-primary,#fff);color:var(--dsw-alias-text-primary,#12161c);font-size:13px}' +
      '.pw-head{display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-secondary,#e6eaf1);flex:0 0 auto}' +
      '.pw-title{font-weight:600;font-size:13px;letter-spacing:.01em}' +
      '.pw-tabs{display:flex;gap:2px;margin-left:6px}' +
      '.pw-tab{border:0;background:transparent;color:var(--dsw-alias-text-secondary,#5a6472);padding:5px 11px;border-radius:7px;cursor:pointer;font-size:12.5px;font-family:inherit}' +
      '.pw-tab[data-on="1"]{background:var(--dsw-alias-bg-elevated,#f2f5fa);color:var(--dsw-alias-text-primary,#12161c);font-weight:600}' +
      '.pw-spacer{flex:1}' +
      '.pw-badge{font-size:11.5px;color:var(--dsw-alias-text-tertiary,#8b95a3);font-variant-numeric:tabular-nums}' +
      '.pw-body{display:grid;grid-template-columns:232px minmax(0,1fr) 336px;flex:1 1 auto;min-height:0}' +
      '.pw-col{min-width:0;display:flex;flex-direction:column;min-height:0}' +
      '.pw-col+.pw-col{border-left:1px solid var(--dsw-alias-border-secondary,#e6eaf1)}' +
      '.pw-colhead{display:flex;align-items:center;gap:6px;padding:8px 10px;font-size:11.5px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--dsw-alias-text-tertiary,#8b95a3);border-bottom:1px solid var(--dsw-alias-border-secondary,#e6eaf1);flex:0 0 auto}' +
      '.pw-scroll{flex:1 1 auto;overflow:auto;min-height:0}' +
      '.pw-route{padding:7px 9px;margin:3px 6px;border-radius:8px;cursor:pointer;border:1px solid transparent}' +
      '.pw-route:hover{background:var(--dsw-alias-bg-elevated,#f5f7fb)}' +
      '.pw-route[data-on="1"]{background:var(--dsw-alias-bg-elevated,#eef2ff);border-color:var(--dsw-alias-border-primary,#c7d4ff)}' +
      '.pw-routename{font-size:12.5px;font-weight:600;display:flex;align-items:center;gap:6px}' +
      '.pw-routepath{font-size:11px;color:var(--dsw-alias-text-tertiary,#8b95a3);margin-top:1px}' +
      '.pw-size{display:flex;align-items:center;gap:4px;margin-top:5px}' +
      '.pw-num{width:56px;border:1px solid var(--dsw-alias-border-secondary,#dde3ec);background:var(--dsw-alias-bg-primary,#fff);color:inherit;border-radius:6px;padding:2px 5px;font-size:11.5px;font-family:inherit;font-variant-numeric:tabular-nums}' +
      '.pw-x{font-size:11px;color:var(--dsw-alias-text-tertiary,#8b95a3)}' +
      '.pw-btn{border:1px solid var(--dsw-alias-border-secondary,#dde3ec);background:var(--dsw-alias-bg-primary,#fff);color:inherit;border-radius:7px;padding:4px 9px;font-size:11.5px;cursor:pointer;font-family:inherit}' +
      '.pw-btn:hover{background:var(--dsw-alias-bg-elevated,#f3f6fb)}' +
      '.pw-btn[data-primary="1"]{background:var(--dsw-alias-accent-primary,#2b5cff);border-color:transparent;color:#fff;font-weight:600}' +
      '.pw-btn:disabled{opacity:.45;cursor:default}' +
      '.pw-canvas{position:relative;flex:1 1 auto;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-secondary,#f1f3f7);background-image:radial-gradient(circle at 1px 1px, rgba(120,132,150,.22) 1px, transparent 0);background-size:16px 16px;cursor:grab}' +
      '.pw-canvas[data-panning="1"]{cursor:grabbing}' +
      '.pw-stage{position:absolute;left:0;top:0;transform-origin:0 0}' +
      '.pw-obj{position:absolute;border-radius:10px;background:#fff;box-shadow:0 8px 28px rgba(15,23,42,.16),0 1px 2px rgba(15,23,42,.10);border:1px solid var(--dsw-alias-border-secondary,#dde3ec);overflow:hidden}' +
      '.pw-objbar{display:flex;align-items:center;gap:6px;height:26px;padding:0 8px;background:var(--dsw-alias-bg-elevated,#f5f7fb);border-bottom:1px solid var(--dsw-alias-border-secondary,#e6eaf1);cursor:grab;user-select:none}' +
      '.pw-objdot{width:7px;height:7px;border-radius:50%;background:#39c07a}' +
      '.pw-objname{font-size:11.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.pw-objsize{font-size:10.5px;color:var(--dsw-alias-text-tertiary,#8b95a3);font-variant-numeric:tabular-nums;margin-left:auto}' +
      '.pw-frame{border:0;display:block;background:#fff}' +
      '.pw-handle{position:absolute;right:-5px;bottom:-5px;width:14px;height:14px;border-radius:4px;background:#2b5cff;border:2px solid #fff;cursor:nwse-resize}' +
      '.pw-tools{display:flex;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-secondary,#e6eaf1);flex:0 0 auto;background:var(--dsw-alias-bg-primary,#fff)}' +
      '.pw-prd{padding:8px 10px}' +
      '.pw-sec{border:1px solid var(--dsw-alias-border-secondary,#e6eaf1);border-radius:9px;padding:9px 10px;margin-bottom:8px;background:var(--dsw-alias-bg-primary,#fff)}' +
      '.pw-sec[data-focus="1"]{border-color:#2b5cff;box-shadow:0 0 0 2px rgba(43,92,255,.14)}' +
      '.pw-sectitle{font-size:12.5px;font-weight:600;margin-bottom:5px;display:flex;gap:6px;align-items:center}' +
      '.pw-secbody{font-size:12px;line-height:1.62;color:var(--dsw-alias-text-secondary,#4a5462);white-space:pre-wrap}' +
      '.pw-anchor{display:inline-block;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:10.5px;background:var(--dsw-alias-bg-elevated,#f2f5fa);border-radius:5px;padding:1px 5px;margin:2px 3px 0 0;color:var(--dsw-alias-text-tertiary,#6b7684)}' +
      '.pw-note{font-size:11.5px;color:#2b5cff;background:rgba(43,92,255,.07);border-radius:7px;padding:5px 8px;margin-top:6px}' +
      '.pw-area{width:100%;border:1px solid var(--dsw-alias-border-secondary,#dde3ec);border-radius:7px;padding:6px;font-size:12px;font-family:inherit;color:inherit;background:var(--dsw-alias-bg-primary,#fff);resize:vertical;min-height:38px}' +
      '.pw-list{padding:14px}' +
      '.pw-table{width:100%;border-collapse:collapse;font-size:12.5px}' +
      '.pw-table th{text-align:left;font-weight:600;color:var(--dsw-alias-text-tertiary,#8b95a3);font-size:11px;text-transform:uppercase;letter-spacing:.04em;padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-secondary,#e6eaf1)}' +
      '.pw-table td{padding:7px 8px;border-bottom:1px solid var(--dsw-alias-border-secondary,#f0f3f8)}' +
      '.pw-empty{padding:22px;text-align:center;color:var(--dsw-alias-text-tertiary,#8b95a3);font-size:12px}' +
      '.pw-chat{display:flex;flex-direction:column;height:100%;min-height:0}' +
      '.pw-chatlog{flex:1 1 auto;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:8px}' +
      '.pw-msg{max-width:92%;border-radius:10px;padding:7px 10px;font-size:12.5px;line-height:1.55;white-space:pre-wrap}' +
      '.pw-msg[data-role="user"]{align-self:flex-end;background:#2b5cff;color:#fff}' +
      '.pw-msg[data-role="assistant"]{align-self:flex-start;background:var(--dsw-alias-bg-elevated,#f2f5fa)}' +
      '.pw-chatbar{display:flex;flex-direction:column;gap:6px;padding:8px;border-top:1px solid var(--dsw-alias-border-secondary,#e6eaf1);flex:0 0 auto}' +
      '.pw-chatbar textarea{flex:0 0 auto;width:100%;box-sizing:border-box;min-height:34px;max-height:120px;border:1px solid var(--dsw-alias-border-secondary,#dde3ec);border-radius:8px;padding:7px 9px;font-size:12.5px;font-family:inherit;color:inherit;background:var(--dsw-alias-bg-primary,#fff);resize:none}' +
      '.pw-chathead{display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-secondary,#e6eaf1);flex:0 0 auto}' +
      '.pw-chattitle{font-size:12.5px;font-weight:600}' +
      '.pw-chatfoot{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
      '.pw-hint{font-size:11px;color:var(--dsw-alias-text-tertiary,#8b95a3)}' +
      '.pw-chaterror{font-size:11.5px;color:#c0392b;padding:0 10px 6px}' +
      '.pw-chatfallback{padding:16px;font-size:12px;line-height:1.6;color:var(--dsw-alias-text-tertiary,#8b95a3)}' +
      '.pw-btn.pw-primary{background:#2b5cff;border-color:#2b5cff;color:#fff}'

    var styleInstalled = false

    /** Install the stylesheet once for the whole page. */
    function installStyle() {
      if (styleInstalled) return
      styleInstalled = true
      var tag = document.createElement('style')
      tag.setAttribute('data-dsh-prototype-workbench', '')
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    // -------------------------------------------------------------- components

    /** Sidebar entry: a 16px glyph, no layout of its own. */
    function PanelIcon() {
      return h(
        'svg',
        { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2.5 }),
        h('path', { d: 'M9 4v16' }),
        h('path', { d: 'M15.5 4v16' }),
        h('rect', { x: 4.4, y: 7, width: 3.9, height: 4.6, rx: 1 }),
        h('path', { d: 'M10.6 7.6h3.3M10.6 10.2h2.2' }),
      )
    }

    /** Numeric field used for the per-route viewport size. */
    function SizeField(props) {
      var pair = useState(String(props.value))
      var text = pair[0]
      var setText = pair[1]
      useEffect(
        function () {
          setText(String(props.value))
        },
        [props.value],
      )
      return h('input', {
        className: 'pw-num',
        value: text,
        inputMode: 'numeric',
        title: props.title,
        onChange: function (event) {
          setText(event.target.value)
          var parsed = Number(event.target.value)
          if (Number.isFinite(parsed) && parsed > 0) props.onCommit(Math.round(parsed))
        },
      })
    }

    /** Left column: the route tree with per-route size editing. */
    function RouteTree(props) {
      var state = props.state
      return h(
        'div',
        { className: 'pw-col' },
        h(
          'div',
          { className: 'pw-colhead' },
          h('span', null, '页面路由'),
          h('span', { className: 'pw-spacer' }),
          h(
            'button',
            {
              className: 'pw-btn',
              onClick: function () {
                props.onAdd()
              },
            },
            '+ 新建',
          ),
        ),
        h(
          'div',
          { className: 'pw-scroll' },
          state.routes.map(function (route) {
            return h(
              'div',
              {
                key: route.id,
                className: 'pw-route',
                'data-on': route.id === state.activeRouteId ? '1' : undefined,
                onClick: function () {
                  props.onSelect(route.id)
                },
              },
              h(
                'div',
                { className: 'pw-routename' },
                h('span', null, route.name),
                h('span', { className: 'pw-spacer' }),
                state.routes.length > 1
                  ? h(
                      'button',
                      {
                        className: 'pw-btn',
                        title: '删除该路由',
                        onClick: function (event) {
                          event.stopPropagation()
                          props.onRemove(route.id)
                        },
                      },
                      '×',
                    )
                  : null,
              ),
              h('div', { className: 'pw-routepath' }, route.path),
              h(
                'div',
                {
                  className: 'pw-size',
                  onClick: function (event) {
                    event.stopPropagation()
                  },
                },
                h(SizeField, {
                  value: route.width,
                  title: '视口宽（px）',
                  onCommit: function (value) {
                    props.onSize(route.id, { width: value })
                  },
                }),
                h('span', { className: 'pw-x' }, '×'),
                h(SizeField, {
                  value: route.height,
                  title: '视口高（px）',
                  onCommit: function (value) {
                    props.onSize(route.id, { height: value })
                  },
                }),
                h('span', { className: 'pw-x' }, 'px'),
              ),
            )
          }),
        ),
      )
    }

    /**
     * Canvas: a pannable stage holding the prototype as a positioned object.
     * The frame keeps the route viewport size; only the object is scaled.
     */
    function Canvas(props) {
      var state = props.state
      var route = props.route
      var frameRef = useRef(null)
      var dragRef = useRef(null)
      var canvasRef = useRef(null)
      var viewState = useStore(view)
      var mode = viewState.mode
      var zoom = viewState.zoom
      var offset = props.offset
      var setOffset = props.setOffset
      var size = props.objectSize
      var setSize = props.setObjectSize

      /**
       * Fit the object into the visible canvas and centre it. A 1440px route is
       * wider than any centre column, so opening one at 100% would clip it.
       */
      var fit = useCallback(
        function () {
          var el = canvasRef.current
          if (el === null) return
          var usableWidth = el.clientWidth - 96
          var usableHeight = el.clientHeight - 96
          if (usableWidth <= 0 || usableHeight <= 0) return
          var next = Math.min(usableWidth / route.width, usableHeight / route.height, 1)
          next = Math.max(0.2, Number(next.toFixed(3)))
          setView({ zoom: next, autoFit: true })
          setSize({ width: route.width, height: route.height })
          setOffset({
            x: Math.max(12, Math.round((el.clientWidth / next - route.width) / 2)),
            y: Math.max(12, Math.round((el.clientHeight / next - route.height - 26) / 2)),
          })
        },
        [route.id, route.width, route.height],
      )

      useEffect(
        function () {
          fit()
          var el = canvasRef.current
          if (el === null || typeof ResizeObserver === 'undefined') return
          var observer = new ResizeObserver(function () {
            fit()
          })
          observer.observe(el)
          return function () {
            observer.disconnect()
          }
        },
        [fit],
      )

      /** Pump bridge messages from the frame into the selection pipeline. */
      useEffect(
        function () {
          function onMessage(event) {
            var data = event.data
            if (data === null || typeof data !== 'object' || data.__pw !== 1) return
            if (data.type === 'picked' && typeof data.selector === 'string') {
              props.onPick({
                selector: data.selector,
                tag: data.tag,
                label: data.label,
                box: data.box,
              })
            }
          }
          window.addEventListener('message', onMessage)
          return function () {
            window.removeEventListener('message', onMessage)
          }
        },
        [props],
      )

      /** Tell the frame which interaction mode is live. */
      useEffect(
        function () {
          var frame = frameRef.current
          if (frame === null || frame.contentWindow === null) return
          frame.contentWindow.postMessage({ __pw: 1, type: 'mode', mode: mode }, '*')
        },
        [mode, route.id, route.html],
      )

      var beginDrag = function (event, kind) {
        event.preventDefault()
        event.stopPropagation()
        dragRef.current = {
          kind: kind,
          startX: event.clientX,
          startY: event.clientY,
          offsetX: offset.x,
          offsetY: offset.y,
          width: size.width,
          height: size.height,
        }
        var onMove = function (moveEvent) {
          var drag = dragRef.current
          if (drag === null) return
          var dx = (moveEvent.clientX - drag.startX) / zoom
          var dy = (moveEvent.clientY - drag.startY) / zoom
          if (drag.kind === 'pan') setOffset({ x: drag.offsetX + dx, y: drag.offsetY + dy })
          if (drag.kind === 'object') setOffset({ x: drag.offsetX + dx, y: drag.offsetY + dy })
          if (drag.kind === 'resize') {
            setSize({
              width: Math.max(160, Math.round(drag.width + dx)),
              height: Math.max(120, Math.round(drag.height + dy)),
            })
          }
        }
        var onUp = function () {
          dragRef.current = null
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
      }

      var srcDoc = useMemo(
        function () {
          return withBridge(route.html)
        },
        [route.html],
      )

      return h(
        'div',
        { className: 'pw-col' },
        h(
          'div',
          { className: 'pw-tools' },
          h(
            'button',
            {
              className: 'pw-btn',
              'data-primary': mode === 'pick' ? '1' : undefined,
              onClick: function () {
                setView({ mode: mode === 'pick' ? 'off' : 'pick' })
              },
              title: '开启后点击画布内元素即可联动右侧 PRD',
            },
            mode === 'pick' ? '选择中…' : '框选元素',
          ),
          h(
            'button',
            {
              className: 'pw-btn',
              onClick: function () {
                setView({ zoom: Math.max(0.2, Number((zoom - 0.1).toFixed(2))), autoFit: false })
              },
            },
            '−',
          ),
          h('span', { className: 'pw-badge' }, Math.round(zoom * 100) + '%'),
          h(
            'button',
            {
              className: 'pw-btn',
              onClick: function () {
                setView({ zoom: Math.min(2, Number((zoom + 0.1).toFixed(2))), autoFit: false })
              },
            },
            '+',
          ),
          h(
            'button',
            {
              className: 'pw-btn',
              onClick: function () {
                fit()
              },
            },
            '适配视图',
          ),
          h('span', { className: 'pw-spacer' }),
          h('span', { className: 'pw-badge', title: '当前路由视口尺寸' }, route.width + ' × ' + route.height),
        ),
        h(
          'div',
          {
            className: 'pw-canvas',
            ref: canvasRef,
            'data-panning': undefined,
            onMouseDown: function (event) {
              if (event.button !== 0) return
              if (event.target !== event.currentTarget) return
              beginDrag(event, 'pan')
            },
          },
          h(
            'div',
            {
              className: 'pw-stage',
              style: { transform: 'scale(' + zoom + ')' },
            },
            h(
              'div',
              {
                className: 'pw-obj',
                style: {
                  left: offset.x + 'px',
                  top: offset.y + 'px',
                  width: size.width + 'px',
                  height: size.height + 26 + 'px',
                },
              },
              h(
                'div',
                {
                  className: 'pw-objbar',
                  onMouseDown: function (event) {
                    beginDrag(event, 'object')
                  },
                },
                h('span', { className: 'pw-objdot' }),
                h('span', { className: 'pw-objname' }, route.name),
                h('span', { className: 'pw-objsize' }, size.width + '×' + (size.height + 26)),
              ),
              h('iframe', {
                ref: frameRef,
                className: 'pw-frame',
                title: route.name,
                sandbox: 'allow-scripts allow-forms allow-modals',
                srcDoc: srcDoc,
                style: { width: size.width + 'px', height: size.height + 'px' },
              }),
              h('div', {
                className: 'pw-handle',
                title: '拖拽调整画布对象尺寸',
                onMouseDown: function (event) {
                  beginDrag(event, 'resize')
                },
              }),
            ),
          ),
        ),
      )
    }

    /** Right column: PRD sections, anchors and annotations. */
    function PrdPane(props) {
      var route = props.route
      var state = props.state
      var viewState = useStore(view)
      var draft = useState({})
      var drafts = draft[0]
      var setDrafts = draft[1]

      var notesFor = function (sectionId) {
        return state.annotations.filter(function (note) {
          return note.routeId === route.id && note.prdId === sectionId
        })
      }

      return h(
        'div',
        { className: 'pw-col' },
        h(
          'div',
          { className: 'pw-colhead' },
          h('span', null, 'PRD 文档'),
          h('span', { className: 'pw-spacer' }),
          h(
            'button',
            {
              className: 'pw-btn',
              onClick: function () {
                props.onAddSection()
              },
            },
            '+ 章节',
          ),
        ),
        h(
          'div',
          { className: 'pw-scroll pw-prd' },
          route.prd.length === 0
            ? h('div', { className: 'pw-empty' }, '还没有 PRD 章节。可以让 AI 生成，或点右上角新增。')
            : route.prd.map(function (section) {
                var focused = viewState.focusedPrdId === section.id
                var notes = notesFor(section.id)
                var matched =
                  viewState.selection !== null &&
                  (section.anchors.indexOf(viewState.selection.selector) >= 0 ||
                    section.anchors.some(function (anchor) {
                      return viewState.selection.selector.indexOf(anchor) >= 0
                    }))
                return h(
                  'div',
                  {
                    key: section.id,
                    className: 'pw-sec',
                    'data-focus': focused || matched ? '1' : undefined,
                  },
                  h(
                    'div',
                    { className: 'pw-sectitle' },
                    h('span', null, section.title),
                    h('span', { className: 'pw-spacer' }),
                    h(
                      'button',
                      {
                        className: 'pw-btn',
                        title: '把画布聚焦到该段落的锚点',
                        onClick: function () {
                          var frame = document.querySelector('.pw-frame')
                          if (frame !== null && frame.contentWindow !== null && section.anchors.length > 0) {
                            frame.contentWindow.postMessage(
                              { __pw: 1, type: 'focus', selector: section.anchors[0] },
                              '*',
                            )
                          }
                          setView({ focusedPrdId: section.id })
                        },
                      },
                      '定位',
                    ),
                  ),
                  h(
                    'div',
                    { className: 'pw-secbody' },
                    section.body === '' ? h('i', { style: { opacity: 0.5 } }, '（空）') : section.body,
                  ),
                  h(
                    'div',
                    null,
                    section.anchors.map(function (anchor) {
                      return h('span', { key: anchor, className: 'pw-anchor' }, anchor)
                    }),
                  ),
                  notes.map(function (note) {
                    return h(
                      'div',
                      { key: note.id, className: 'pw-note' },
                      '标注 · ' + note.note + (note.selector ? '（' + note.selector + '）' : ''),
                    )
                  }),
                  h('textarea', {
                    className: 'pw-area',
                    style: { marginTop: 6 },
                    placeholder: '为该段落写一条标注，回车提交',
                    value: drafts[section.id] || '',
                    onChange: function (event) {
                      var next = Object.assign({}, drafts)
                      next[section.id] = event.target.value
                      setDrafts(next)
                    },
                    onKeyDown: function (event) {
                      if (event.key !== 'Enter' || event.shiftKey) return
                      event.preventDefault()
                      var text = (drafts[section.id] || '').trim()
                      if (text === '') return
                      props.onAnnotate(section.id, text)
                      var next = Object.assign({}, drafts)
                      next[section.id] = ''
                      setDrafts(next)
                    },
                  }),
                )
              }),
        ),
      )
    }

    /** UI List tab: every route at a glance. */
    function RouteList(props) {
      var state = props.state
      return h(
        'div',
        { className: 'pw-list pw-scroll' },
        h(
          'table',
          { className: 'pw-table' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', null, '页面'),
              h('th', null, '路径'),
              h('th', null, '视口'),
              h('th', null, 'PRD 章节'),
              h('th', null, '标注'),
              h('th', null, '操作'),
            ),
          ),
          h(
            'tbody',
            null,
            state.routes.map(function (route) {
              var notes = state.annotations.filter(function (note) {
                return note.routeId === route.id
              }).length
              return h(
                'tr',
                { key: route.id },
                h('td', null, route.name),
                h('td', { style: { fontFamily: 'ui-monospace,monospace', fontSize: 11.5 } }, route.path),
                h('td', null, route.width + ' × ' + route.height),
                h('td', null, String(route.prd.length)),
                h('td', null, String(notes)),
                h(
                  'td',
                  null,
                  h(
                    'button',
                    {
                      className: 'pw-btn',
                      onClick: function () {
                        props.onSelect(route.id)
                        props.onTab('demo')
                      },
                    },
                    '打开',
                  ),
                ),
              )
            }),
          ),
        ),
      )
    }

    /** The three-column workbench page. */
    function WorkbenchPage(props) {
      installStyle()
      var snapshot = useStore(store)
      var viewState = useStore(view)
      var layout = useState({ x: 48, y: 44, width: 0, height: 0 })
      var objectBox = layout[0]
      var setObjectBox = layout[1]
      var offset = { x: objectBox.x, y: objectBox.y }
      var size = {
        width: objectBox.width,
        height: objectBox.height,
      }

      useEffect(function () {
        ensureLoaded()
      }, [])

      var state = snapshot.state
      var route = activeRoute(state)

      useEffect(
        function () {
          if (route === null) return
          setObjectBox(function (previous) {
            if (previous.width === route.width && previous.height === route.height) return previous
            return { x: previous.x, y: previous.y, width: route.width, height: route.height }
          })
        },
        [route === null ? '' : route.id, route === null ? 0 : route.width, route === null ? 0 : route.height],
      )

      if (snapshot.loading) return h('div', { className: 'pw-empty' }, '加载工作台…')
      if (state === null) {
        return h(
          'div',
          { className: 'pw-empty' },
          '工作台不可用：' + String(snapshot.error || 'Host 未返回文档'),
        )
      }
      if (route === null) return h('div', { className: 'pw-empty' }, '还没有任何路由。')

      var setObjectSize = function (value) {
        setObjectBox(function (previous) {
          return { x: previous.x, y: previous.y, width: value.width, height: value.height }
        })
      }
      var setObjectOffset = function (value) {
        setObjectBox(function (previous) {
          return { x: value.x, y: value.y, width: previous.width, height: previous.height }
        })
      }

      /** Map a pick inside the frame to a PRD section and focus it. */
      var onPick = function (picked) {
        var matched = null
        for (var index = 0; index < route.prd.length; index += 1) {
          var section = route.prd[index]
          var hit = section.anchors.some(function (anchor) {
            return anchor === picked.selector || picked.selector.indexOf(anchor) >= 0
          })
          if (hit) {
            matched = section
            break
          }
        }
        if (matched === null && route.prd.length > 0) {
          var needle = (picked.label || '').slice(0, 12)
          if (needle !== '') {
            for (var second = 0; second < route.prd.length; second += 1) {
              if (route.prd[second].body.indexOf(needle) >= 0) {
                matched = route.prd[second]
                break
              }
            }
          }
        }
        setView({
          selection: picked,
          focusedPrdId: matched === null ? null : matched.id,
        })
      }

      return h(
        'div',
        { className: 'pw-root' },
        h(
          'div',
          { className: 'pw-head' },
          h('span', { className: 'pw-title' }, '原型工作台'),
          h(
            'div',
            { className: 'pw-tabs' },
            [
              ['demo', 'Demo'],
              ['review', '评审原型'],
              ['list', 'UI List'],
            ].map(function (pair) {
              return h(
                'button',
                {
                  key: pair[0],
                  className: 'pw-tab',
                  'data-on': state.activeTab === pair[0] ? '1' : undefined,
                  onClick: function () {
                    mutate(function (draft) {
                      draft.activeTab = pair[0]
                    })
                  },
                },
                pair[1],
              )
            }),
          ),
          h('span', { className: 'pw-spacer' }),
          viewState.selection !== null
            ? h('span', { className: 'pw-badge', title: viewState.selection.selector }, '选中 ' + viewState.selection.selector)
            : null,
          h(
            'button',
            {
              className: 'pw-btn',
              title: '在右侧栏打开 AI 对话页签',
              onClick: function () {
                if (typeof props.openChat === 'function') props.openChat()
              },
            },
            '右侧对话',
          ),
          h('span', { className: 'pw-badge' }, snapshot.saving ? '保存中…' : '已保存'),
        ),
        state.activeTab === 'list'
          ? h(RouteList, {
              state: state,
              onSelect: function (id) {
                mutate(function (draft) {
                  draft.activeRouteId = id
                })
              },
              onTab: function (tab) {
                mutate(function (draft) {
                  draft.activeTab = tab
                })
              },
            })
          : h(
              'div',
              { className: 'pw-body' },
              h(RouteTree, {
                state: state,
                onSelect: function (id) {
                  mutate(function (draft) {
                    draft.activeRouteId = id
                  })
                },
                onAdd: function () {
                  mutate(function (draft) {
                    var index = draft.routes.length + 1
                    var id = 'route-' + index + '-' + Date.now().toString(36).slice(-4)
                    draft.routes.push({
                      id: id,
                      name: '新页面 ' + index,
                      path: '/page-' + index,
                      width: 1440,
                      height: 900,
                      html: '',
                      prd: [],
                    })
                    draft.activeRouteId = id
                  })
                },
                onRemove: function (id) {
                  mutate(function (draft) {
                    draft.routes = draft.routes.filter(function (item) {
                      return item.id !== id
                    })
                    if (draft.activeRouteId === id) draft.activeRouteId = draft.routes[0].id
                    draft.annotations = draft.annotations.filter(function (note) {
                      return note.routeId !== id
                    })
                  })
                },
                onSize: function (id, patch) {
                  mutate(function (draft) {
                    draft.routes.forEach(function (item) {
                      if (item.id !== id) return
                      if (patch.width !== undefined) item.width = patch.width
                      if (patch.height !== undefined) item.height = patch.height
                    })
                  })
                },
              }),
              h(Canvas, {
                state: state,
                route: route,
                offset: offset,
                setOffset: setObjectOffset,
                objectSize: size,
                setObjectSize: setObjectSize,
                onPick: onPick,
              }),
              h(PrdPane, {
                state: state,
                route: route,
                onAddSection: function () {
                  mutate(function (draft) {
                    draft.routes.forEach(function (item) {
                      if (item.id !== route.id) return
                      item.prd.push({
                        id: 'prd-' + Date.now().toString(36),
                        title: '新章节',
                        body: '',
                        anchors: [],
                      })
                    })
                  })
                },
                onAnnotate: function (sectionId, text) {
                  mutate(function (draft) {
                    draft.annotations.push({
                      id: 'note-' + Date.now().toString(36),
                      routeId: route.id,
                      prdId: sectionId,
                      selector: viewState.selection === null ? '' : viewState.selection.selector,
                      note: text,
                    })
                  })
                },
              }),
            ),
      )
    }

    /**
     * Keep a slot body from taking the whole app down when an optional host
     * surface is missing: a throwing subtree renders the fallback instead.
     */
    class Guard extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }

      static getDerivedStateFromError(error) {
        return { error: error }
      }

      componentDidCatch(error) {
        console.warn('prototype-workbench: guarded surface failed', error)
      }

      render() {
        if (this.state.error !== null) {
          return h('div', { className: 'pw-chatfallback' }, this.props.fallback)
        }
        return this.props.children
      }
    }

    /** Text of one content block list, when the host hands us one. */
    var textOf = function (content) {
      if (!Array.isArray(content)) return ''
      var parts = []
      for (var index = 0; index < content.length; index += 1) {
        var block = content[index]
        if (block !== null && typeof block === 'object' && typeof block.text === 'string') parts.push(block.text)
      }
      return parts.join('\n').trim()
    }

    /** Best-effort transcript of a retained session binding. */
    var transcriptOf = function (binding) {
      if (binding === null || binding === undefined) return []
      var rows = []
      try {
        var session = binding.session
        if (session !== null && session !== undefined && typeof session.snapshotEvents === 'function') {
          var events = session.snapshotEvents()
          if (Array.isArray(events)) {
            for (var index = 0; index < events.length; index += 1) {
              var event = events[index]
              if (event === null || typeof event !== 'object') continue
              var text = textOf(event.content !== undefined ? event.content : event.message && event.message.content)
              if (text === '') continue
              var role = event.role === 'user' ? 'user' : 'assistant'
              rows.push({ role: role, text: text })
            }
          }
        }
      } catch (error) {
        console.warn('prototype-workbench: cannot read the session transcript', error)
      }
      return rows.slice(-40)
    }

    /**
     * Right sidebar chat: a permanent composer for the session the workbench is
     * open in, so the canvas and the conversation stay side by side.
     */
    function ChatTab(props) {
      installStyle()
      var snapshot = useStore(store)
      useEffect(function () {
        ensureLoaded()
      }, [])

      var sessionId = props.sessionId
      var retained = useState(null)
      var binding = retained[0]
      var setBinding = retained[1]
      var draftState = useState('')
      var draft = draftState[0]
      var setDraft = draftState[1]
      var errorState = useState(null)
      var sendError = errorState[0]
      var setSendError = errorState[1]

      useEffect(
        function () {
          if (sessionId === undefined || sessionId === null) return undefined
          if (hostCtx === null || hostCtx.sessions === undefined) return undefined
          var reference
          try {
            reference = hostCtx.sessions.retain(sessionId, { source: 'prototypeWorkbench' })
          } catch (error) {
            console.warn('prototype-workbench: cannot retain the session', error)
            return undefined
          }
          var live = true
          Promise.resolve(reference.ready)
            .then(function (ready) {
              if (live) setBinding(ready)
            })
            .catch(function (error) {
              console.warn('prototype-workbench: session binding not ready', error)
            })
          if (typeof reference.session !== 'undefined' || typeof reference.binding !== 'undefined') setBinding(reference)
          return function () {
            live = false
            try {
              reference.release()
            } catch (error) {
              console.warn('prototype-workbench: session release failed', error)
            }
          }
        },
        [sessionId],
      )

      var send = function () {
        var text = draft.trim()
        if (text === '') return
        var target = binding
        if (target === null || target === undefined) {
          setSendError('会话尚未就绪，请稍后重试。')
          return
        }
        setDraft('')
        setSendError(null)
        try {
          var prompt =
            target.binding !== undefined && target.binding.session !== undefined
              ? target.binding.session.prompt.bind(target.binding.session)
              : target.session.prompt.bind(target.session)
          Promise.resolve(prompt([{ type: 'text', text: text }], 'queue')).catch(function (error) {
            setSendError(String((error && error.message) || error))
          })
        } catch (error) {
          setSendError(String((error && error.message) || error))
        }
      }

      var state = snapshot.state
      var route = activeRoute(state)
      var rows = transcriptOf(binding)
      var shell = [
        h(
          'div',
          { className: 'pw-chathead' },
          h('span', { className: 'pw-chattitle' }, 'AI 对话'),
          route === null ? null : h('span', { className: 'pw-badge' }, route.name + ' ' + route.width + '×' + route.height),
        ),
        h(
          'div',
          { className: 'pw-chatlog' },
          rows.length === 0
            ? h(
                'div',
                { className: 'pw-msg', 'data-role': 'assistant' },
                route === null
                  ? '工作台尚未加载。'
                  : '当前路由：' + route.name + '（' + route.width + '×' + route.height + '）。\n让我改这一页，或者先说说要什么效果。',
              )
            : rows.map(function (row, index) {
                return h('div', { key: index, className: 'pw-msg', 'data-role': row.role }, row.text)
              }),
        ),
        sendError === null ? null : h('div', { className: 'pw-chaterror' }, sendError),
        h(
          'div',
          { className: 'pw-chatbar' },
          h('textarea', {
            className: 'pw-chattext',
            rows: 3,
            placeholder: '描述要改的内容，回车发送…',
            value: draft,
            onChange: function (event) {
              setDraft(event.target.value)
            },
            onKeyDown: function (event) {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                send()
              }
            },
          }),
          h(
            'div',
            { className: 'pw-chatfoot' },
            h('span', { className: 'pw-hint' }, bidingHint(binding)),
            h('button', { className: 'pw-btn pw-primary', onClick: send }, '发送'),
          ),
        ),
      ]

      return h(Guard, { fallback: '右侧对话页签不可用：宿主未提供会话接口。' }, shell)
    }

    /** One-line hint about whether the composer is wired to a live session. */
    var bidingHint = function (binding) {
      if (binding === null || binding === undefined) return '等待会话…'
      return '已连接到当前会话'
    }

    // -------------------------------------------------------------- registering

    /** Simplified Chinese copy for the sidebar entry. */
    var zh = { panel: '原型工作台' }
    /** English copy for the sidebar entry. */
    var en = { panel: 'Prototype Workbench' }

    return {
      inject: ['slots', 'locale', 'layout', 'sidebarRight'],
      apply: function apply(ctx) {
        hostCtx = ctx
        ctx.effect(function () {
          return ctx.locale.register(NS, { zh: zh, en: en })
        }, 'prototype-workbench: dictionaries')
        var t = ctx.locale.bind(NS)

        ctx.effect(
          function () {
            return ctx.slots.inject('main', function* () {
              yield ctx.slots.register(
                {
                  name: 'main',
                  key: PANEL_ID,
                  locale: NS,
                  inject: function () {
                    return {
                      openChat: function () {
                        try {
                          ctx.sidebarRight.openTab(CHAT_KIND)
                          ctx.layout.selectPanel(PANEL_ID)
                        } catch (error) {
                          console.warn('prototype-workbench: cannot open right sidebar tab', error)
                        }
                      },
                    }
                  },
                  children: {
                    'prototype-workbench.chat': { kind: 'single', scope: 'session' },
                  },
                },
                WorkbenchPage,
              )
            })
          },
          'prototype-workbench: main panel',
        )

        ctx.effect(
          function () {
            return ctx.slots.inject('sidebar.panellist', function () {
              return ctx.slots.register(
                {
                  name: 'sidebar.panellist',
                  id: PANEL_ID,
                  order: 20,
                  label: function () {
                    return t('panel')
                  },
                  locale: NS,
                },
                PanelIcon,
              )
            })
          },
          'prototype-workbench: sidebar entry',
        )

        ctx.inject(['sidebarRightTabs'], function (scope) {
          scope.effect(function () {
            return scope.sidebarRightTabs.register({
              id: NS,
              kind: CHAT_KIND,
              priority: 'extension',
              title: function () {
                return t('panel')
              },
            })
          }, 'prototype-workbench: sidebar tab type')

          scope.effect(
            function () {
              return scope.slots.inject('sidebar.right.pane.tab', function () {
                return scope.slots.register(
                  {
                    name: 'sidebar.right.pane.tab',
                    key: NS,
                    locale: NS,
                  },
                  ChatTab,
                )
              })
            },
            'prototype-workbench: sidebar tab body',
          )

          scope.effect(
            function () {
              return scope.slots.inject('sidebar.right.pane.tab.title', function () {
                return scope.slots.register(
                  {
                    name: 'sidebar.right.pane.tab.title',
                    key: NS,
                    locale: NS,
                  },
                  function () {
                    return h('span', null, t('panel'))
                  },
                )
              })
            },
            'prototype-workbench: sidebar tab title',
          )
        })
      },
    }
  },
})
