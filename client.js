/**
 * Prototype Workbench — browser half.
 *
 * Selectable conversation target view, plus a read-only history tab. The
 * prototype remains a positioned, draggable iframe rather than full-bleed.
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


    // ---------------------------------------------------------------- transport

    /** 布局诊断开关：排查画布塌陷用，定位后置回 false。 */

    /**
     * Session whose workspace owns the document. Set from the view's
     * `inject(sessionId)` so the Host half can resolve the per-workspace data
     * directory instead of falling back to a global file.
     */
    var currentSessionId = null

    /** Resolve an API path against the page origin, never the Host origin. */
    function apiUrl(path) {
      var url = new URL('prototype-workbench/api/' + path, document.baseURI)
      if (currentSessionId !== null && currentSessionId !== '') url.searchParams.set('sessionId', currentSessionId)
      return url.href
    }

    /**
     * Compose `<dataDir>/index.json` without knowing the host platform: the
     * health endpoint answers with a native path, so follow its separator.
     * The readable layout keeps the index beside `pages/` and `evidence/`;
     * `state.json` is only the legacy single-file document.
     * @param {string} dataDir - absolute directory reported by `/api/health`.
     * @returns {string | null} the index path, or null when unusable.
     */
    function statePathFromDataDir(dataDir) {
      if (typeof dataDir !== 'string' || dataDir === '') return null
      var trimmed = dataDir.replace(/[\\/]+$/, '')
      if (trimmed === '') return null
      var separator = trimmed.indexOf('\\') >= 0 ? '\\' : '/'
      return trimmed + separator + 'index.json'
    }

    /**
     * Ask the Host where this workspace's document lives. Used when the reveal
     * route is missing (Host half not restarted yet) or the network failed.
     * @returns {Promise<string | null>} absolute path, or null.
     */
    function fetchStatePath() {
      return fetch(apiUrl('health'), { cache: 'no-store' })
        .then(function (response) {
          if (!response.ok) throw new Error('health ' + response.status)
          return response.json()
        })
        .then(function (health) {
          if (health === null || health === undefined) return null
          // Current hosts describe the readable layout explicitly; `dataDir`
          // stays as the fallback for hosts that predate the `layout` field.
          var layout = health.layout
          if (layout !== null && typeof layout === 'object' && typeof layout.index === 'string' && layout.index !== '') {
            return layout.index
          }
          return statePathFromDataDir(health.dataDir)
        })
        .catch(function () {
          return null
        })
    }

    /**
     * Copy a path, preferring the async clipboard API and falling back to the
     * legacy textarea trick. Resolves false when both are unavailable, which
     * the caller turns into selectable text rather than a silent no-op.
     * @param {string} text - the path to copy.
     * @returns {Promise<boolean>} whether the clipboard now holds the text.
     */
    function copyPathText(text) {
      var legacyCopy = function () {
        var area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
        document.body.appendChild(area)
        var copied = false
        try {
          area.select()
          copied = document.execCommand('copy') === true
        } catch (error) {
          copied = false
        }
        document.body.removeChild(area)
        return copied
      }
      if (navigator.clipboard !== undefined && navigator.clipboard !== null && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(text).then(
          function () { return true },
          function () { return legacyCopy() },
        )
      }
      return Promise.resolve(legacyCopy())
    }

    /** The browser blocklists these; keep the canvas honest about failures. */
    var bridgeInjected = new WeakSet()

    /** 按锚点（其次按文案）把画布上选中的元素对回 PRD 条款。 */
    function findPrdSection(route, picked) {
      if (route === null || !Array.isArray(route.prd)) return null
      var selector = picked !== null && typeof picked.selector === 'string' ? picked.selector : ''
      var matched = null
      route.prd.forEach(function (section) {
        if (matched !== null) return
        var anchors = Array.isArray(section.anchors) ? section.anchors : []
        anchors.forEach(function (anchor) {
          if (matched !== null) return
          if (typeof anchor !== 'string' || anchor === '') return
          if (anchor === selector || selector.indexOf(anchor) >= 0) matched = section
        })
      })
      if (matched !== null) return matched
      var needle = picked !== null && typeof picked.label === 'string' ? picked.label.slice(0, 12) : ''
      if (needle === '') return null
      route.prd.forEach(function (section) {
        if (matched !== null) return
        if (typeof section.body === 'string' && section.body.indexOf(needle) >= 0) matched = section
      })
      return matched
    }

    /** 把选中元素渲染成交给模型的上下文块（元素标识 + 对应 PRD 条款）。 */
    function describePick(route, picked) {
      var lines = []
      var tag = typeof picked.tag === 'string' && picked.tag !== '' ? picked.tag : 'element'
      var label = typeof picked.label === 'string' ? picked.label : ''
      lines.push('- 元素：<' + tag + '>' + (label !== '' ? ' 文本「' + label + '」' : ''))
      lines.push('- 定位标识：selector=' + picked.selector + (picked.id ? '；id=#' + picked.id : ''))
      var attrs = picked.attrs !== null && typeof picked.attrs === 'object' ? Object.keys(picked.attrs) : []
      if (attrs.length > 0) {
        lines.push('- 属性：' + attrs.map(function (key) { return key + '="' + String(picked.attrs[key]) + '"' }).join(' '))
      }
      var section = findPrdSection(route, picked)
      if (section === null) {
        lines.push('- PRD 条款：未匹配到锚点。请先判断该元素属于哪条规则；确实是新规则就先 update_prd 新建条目再改页面。')
      } else {
        lines.push('- PRD 条款：【' + section.title + '】' + section.body)
        if (Array.isArray(section.anchors) && section.anchors.length > 0) {
          lines.push('- 条款锚点：' + section.anchors.join(', '))
        }
      }
      return lines.join('\n')
    }

    /** 所有“发给模型”的草稿共用同一段流程约束。 */
    function syncRuleText() {
      return '要求：先调用 update_prd 更新或补充对应条款，再调用 update_prototype 同步页面 HTML；两步不可拆分，也不要只改视觉。'
    }

    /**
     * Find the route a `navigate` message means: id first, then the exact
     * `path`, then the path compared without leading slashes (the bridge writes
     * `settings` from a link href, while stored paths may be `/settings`).
     * @param {Array<object>} routes - the document routes.
     * @param {string} slug - id or path sent by the prototype link.
     * @returns {object | null} the matching route.
     */
    function resolveRouteTarget(routes, slug) {
      if (!Array.isArray(routes) || typeof slug !== 'string') return null
      var wanted = slug.trim()
      if (wanted === '') return null
      var byId = routes.find(function (item) {
        return item !== null && typeof item === 'object' && item.id === wanted
      })
      if (byId) return byId
      var byPath = routes.find(function (item) {
        return item !== null && typeof item === 'object' && item.path === wanted
      })
      if (byPath) return byPath
      var trimmed = wanted.replace(/^\/+/, '').replace(/\/+$/, '')
      if (trimmed === '') return null
      return (
        routes.find(function (item) {
          if (item === null || typeof item !== 'object' || typeof item.path !== 'string') return false
          return item.path.replace(/^\/+/, '').replace(/\/+$/, '') === trimmed
        }) || null
      )
    }

    /** Set by Canvas: post an inbound `focus` message into its frame. */
    var focusFrame = function () {}

    /**
     * Append the canvas bridge to a route document. The bridge turns pointer
     * events inside the sandboxed frame into selector messages the canvas can
     * map back to PRD anchors.
     * @param {string} html - the route document.
     * @returns {string} the document with the bridge appended.
     */
    function withBridge(html) {
      if (typeof html !== 'string' || html === '') return ''
      // Mode vocabulary: the host sends the user-facing `select` (and `region`),
      // the frame works in `pick`; `select` maps to `pick` here so both halves
      // agree. Messages back to the host are posted with an explicit `'*'`
      // targetOrigin because the sandboxed frame is an opaque origin.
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
        'function at(el){var o={},ns=["id","name","role","type","aria-label"];for(var i=0;i<el.attributes.length&&i<16;i++){var a=el.attributes[i];' +
        'if(ns.indexOf(a.name)>=0||a.name.indexOf("data-")===0)o[a.name]=String(a.value).slice(0,80)}return o}' +
        'var mode="off";' +
        'window.addEventListener("message",function(e){if(e.source!==parent)return;var d=e.data;if(!d||d.__pw!==1)return;' +
        'if(d.type==="mode"&&(d.mode==="off"||d.mode==="select"||d.mode==="pick"||d.mode==="region")){mode=(d.mode==="select"?"pick":d.mode)}' +
        'if(d.type==="focus"&&typeof d.selector==="string"&&d.selector.length<=2000){try{var t=document.querySelector(d.selector);if(t){t.scrollIntoView({block:"center",behavior:"smooth"});t.style.outline="2px solid currentColor";t.style.outlineOffset="2px";setTimeout(function(){t.style.outline="";t.style.outlineOffset=""},1600)}}catch(x){}}' +
        '});' +
        'document.addEventListener("mousedown",function(e){if(mode!=="pick")return;' +
        'e.preventDefault();e.stopPropagation();var el=e.target;if(!el||el.nodeType!==1)return;' +
        'parent.postMessage({__pw:1,type:"picked",selector:sel(el),tag:el.tagName.toLowerCase(),' +
        'label:(el.textContent||"").trim().slice(0,90),id:el.id||"",attrs:at(el),box:box(el)},' + '"*"' + ')},true);' +
        'window.addEventListener("message",function(e){if(e.source!==parent)return;var d=e.data;if(!d||d.__pw!==1)return;' +
        'if(d.type==="marquee"){var hit=document.elementFromPoint(d.x,d.y);if(hit&&hit.nodeType===1){' +
        'parent.postMessage({__pw:1,type:"hover",selector:sel(hit),box:box(hit)},"*")}}' +
        'if(d.type==="marquee-end"&&d.x!==undefined){var el=document.elementFromPoint(d.x,d.y);' +
        'if(el&&el.nodeType===1&&el!==document.body&&el!==document.documentElement)parent.postMessage({__pw:1,type:"picked",selector:sel(el),' +
        'tag:el.tagName.toLowerCase(),label:(el.textContent||"").trim().slice(0,90),id:el.id||"",attrs:at(el),box:box(el)},"*")}' +
        'if(d.type==="snapshot"&&typeof d.id==="string"){(function(rid,rect,scale,src){' +
        'var fail=function(msg){parent.postMessage({__pw:1,type:"snapshot",id:rid,ok:false,error:msg},"*")};' +
        'var go=function(){var fn=window.html2canvas;if(typeof fn!=="function"){fail("html2canvas 未加载");return}' +
        'fn(document.body,{x:rect.x,y:rect.y,width:rect.width,height:rect.height,backgroundColor:"#ffffff",scale:scale,logging:false,useCORS:true,allowTaint:false}).then(function(c){' +
        'var url="";try{url=c.toDataURL("image/png")}catch(err){fail("截图像素被跨域资源污染，浏览器不允许导出");return}' +
        'parent.postMessage({__pw:1,type:"snapshot",id:rid,ok:url!=="",dataUrl:url,width:c.width,height:c.height},"*")' +
        '}).catch(function(err){fail(String(err&&err.message||err))})};' +
        'if(typeof window.html2canvas==="function"){go();return}' +
        'var tag=document.createElement("script");tag.src=src;tag.onload=go;tag.onerror=function(){fail("html2canvas 加载失败")};document.head.appendChild(tag)' +
        '})(d.id,d.rect||{x:0,y:0,width:0,height:0},typeof d.scale==="number"?d.scale:1,String(d.src||""))}' +
        '});' +
        '})();</scr' +
        'ipt>'
      if (html.indexOf('</body>') >= 0) return html.replace('</body>', bridge + '</body>')
      return html + bridge
    }

    /** Render PRD sections as the Markdown the Host parser accepts back. */
    function prdToMarkdown(prd) {
      var lines = []
      prd.forEach(function (section) {
        lines.push('## ' + section.title)
        if (Array.isArray(section.anchors) && section.anchors.length > 0) lines.push('锚点：' + section.anchors.join(', '))
        var body = typeof section.body === 'string' ? section.body.replace(/\s+$/, '') : ''
        if (body !== '') {
          lines.push('')
          lines.push(body)
        }
        lines.push('')
      })
      return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '')
    }

    /** Parse the editor text back into sections, keeping ids and evidence. */
    function parsePrdMarkdown(markdown, previous) {
      var text = typeof markdown === 'string' ? markdown.replace(/\r\n/g, '\n') : ''
      var re = /^##[ \t]+(.+)$/gm
      var headings = []
      var match
      while ((match = re.exec(text)) !== null) headings.push({ title: match[1].trim(), start: match.index, end: re.lastIndex })
      if (headings.length === 0) {
        if (text.trim() === '') return []
        throw new Error('PRD 需要用「## 标题」分节：当前文本里一个二级标题都没有')
      }
      var prior = Array.isArray(previous) ? previous : []
      var claimed = {}
      return headings.map(function (heading, index) {
        var until = index + 1 < headings.length ? headings[index + 1].start : text.length
        var chunk = text.slice(heading.end, until)
        var anchors = []
        var anchorLine = chunk.match(/^[ \t]*锚点[：:][ \t]*(.+)$/m)
        if (anchorLine !== null) {
          anchors = anchorLine[1].split(',').map(function (part) { return part.trim() }).filter(Boolean).slice(0, 40)
          chunk = chunk.replace(anchorLine[0], '')
        }
        var body = chunk.replace(/^\s+|\s+$/g, '')
        var existing = null
        for (var i = 0; i < prior.length; i += 1) {
          if (prior[i].title === heading.title && claimed[prior[i].id] !== true) {
            existing = prior[i]
            claimed[prior[i].id] = true
            break
          }
        }
        var section = {
          id: existing !== null ? existing.id : 'prd-' + Date.now().toString(36) + '-' + index,
          title: heading.title,
          body: body,
          anchors: anchors,
        }
        if (existing !== null && Array.isArray(existing.evidence) && existing.evidence.length > 0) section.evidence = existing.evidence
        return section
      })
    }

    /**
     * Track one drag gesture for its whole life. Pointer events cover mouse,
     * pen and touch; the extra mouse listeners keep wheel-less fallbacks and older
     * engines working (every handler recomputes absolute positions, so a stray
     * duplicate event is harmless). Release is also detected on blur, tab hide,
     * Escape and pointercancel, which is what stops a drag from sticking when the
     * button is released outside the window or over a child frame.
     */
    /**
     * Evidence images are served per session, so a Markdown link written before
     * that rule existed (or copied between sessions) would 404. Rewrite the
     * rendered `src` only — the stored Markdown stays byte-identical, otherwise
     * every save would rewrite the user's own PRD text.
     */
    function evidenceSrc(src) {
      var prefix = '/prototype-workbench/evidence/'
      if (typeof src !== 'string' || src.indexOf(prefix) !== 0) return src
      if (/[?&]sessionId=/.test(src)) return src
      if (typeof currentSessionId !== 'string' || currentSessionId === '') return src
      return src + (src.indexOf('?') >= 0 ? '&' : '?') + 'sessionId=' + encodeURIComponent(currentSessionId)
    }

    /**
     * Inline Markdown for the rendered PRD. Everything is escaped first, so a
     * prototype note can never inject markup into the workbench.
     */
    function markdownInline(text) {
      var out = String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
      out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
      out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>')
      out = out.replace(/(^|[\s(（])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
      out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (whole, alt, src) {
        return '<img class="pw-mdimg" alt="' + alt + '" src="' + evidenceSrc(src).replace(/"/g, '&quot;') + '">'
      })
      out = out.replace(/\[([^\]]+)\]\((https?:[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
      return out
    }

    /**
     * Split a Markdown document into top-level blocks that remember the exact
     * slice of source they came from. Editing a block rewrites only that slice,
     * so blank lines, ordering and anchors outside the block stay untouched.
     */
    function markdownBlocks(markdown) {
      var text = String(markdown === null || markdown === undefined ? '' : markdown).replace(/\r\n?/g, '\n')
      var lines = text.split('\n')
      var offsets = []
      var cursor = 0
      var lineIndex
      for (lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
        offsets.push(cursor)
        cursor += lines[lineIndex].length + 1
      }
      var blocks = []
      var push = function (kind, startLine, endLine, html) {
        var last = Math.min(endLine, lines.length) - 1
        if (last < startLine) last = startLine
        blocks.push({
          kind: kind,
          start: offsets[startLine],
          end: offsets[last] + lines[last].length,
          raw: lines.slice(startLine, last + 1).join('\n'),
          html: html,
        })
      }
      var i = 0
      while (i < lines.length) {
        var line = lines[i]
        if (/^\s*$/.test(line)) {
          i += 1
          continue
        }
        if (/^\s*```/.test(line)) {
          var fenceEnd = i + 1
          while (fenceEnd < lines.length && !/^\s*```/.test(lines[fenceEnd])) fenceEnd += 1
          var codeBody = lines
            .slice(i + 1, fenceEnd)
            .map(function (row) {
              return row.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            })
            .join('\n')
          push('code', i, Math.min(lines.length, fenceEnd + 1), '<pre><code>' + codeBody + '</code></pre>')
          i = fenceEnd + 1
          continue
        }
        var heading = /^(#{1,6})[ \t]+(.*)$/.exec(line)
        if (heading) {
          var level = heading[1].length
          var hashes = ''
          for (var hash = 0; hash < level; hash += 1) hashes += '#'
          push('h' + level, i, i + 1, '<span class="pw-mdhash">' + hashes + '</span>' + markdownInline(heading[2]))
          i += 1
          continue
        }
        if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
          push('hr', i, i + 1, '')
          i += 1
          continue
        }
        if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
          var items = []
          var listStart = i
          while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
            items.push('<li>' + markdownInline(lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, '')) + '</li>')
            i += 1
          }
          push('list', listStart, i, '<ul>' + items.join('') + '</ul>')
          continue
        }
        if (/^\s*>\s?/.test(line)) {
          var quotes = []
          var quoteStart = i
          while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
            quotes.push(markdownInline(lines[i].replace(/^\s*>\s?/, '')))
            i += 1
          }
          push('quote', quoteStart, i, '<blockquote>' + quotes.join('<br>') + '</blockquote>')
          continue
        }
        var paragraph = []
        var paragraphStart = i
        while (
          i < lines.length &&
          !/^\s*$/.test(lines[i]) &&
          !/^(#{1,6})[ \t]+/.test(lines[i]) &&
          !/^\s*```/.test(lines[i]) &&
          !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) &&
          !/^\s*>/.test(lines[i])
        ) {
          paragraph.push(markdownInline(lines[i]))
          i += 1
        }
        push('p', paragraphStart, i, '<p>' + paragraph.join('<br>') + '</p>')
      }
      return blocks
    }

    function trackPointer(onMove, onEnd) {
      var finished = false
      var finish = function () {
        if (finished) return
        finished = true
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('pointerup', finish)
        window.removeEventListener('mouseup', finish)
        window.removeEventListener('pointercancel', finish)
        window.removeEventListener('blur', finish)
        window.removeEventListener('keydown', onKey)
        document.removeEventListener('visibilitychange', onHide)
        if (onEnd) onEnd()
      }
      var onKey = function (event) {
        if (event.key === 'Escape') finish()
      }
      var onHide = function () {
        if (document.visibilityState === 'hidden') finish()
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('mousemove', onMove)
      window.addEventListener('pointerup', finish)
      window.addEventListener('mouseup', finish)
      window.addEventListener('pointercancel', finish)
      window.addEventListener('blur', finish)
      window.addEventListener('keydown', onKey)
      document.addEventListener('visibilitychange', onHide)
      return finish
    }

    // ------------------------------------------------------------------ store

    /** Module-scoped document store shared by the panel and the chat tab. */
    var store = {
      state: null,
      loading: true,
      saving: false,
      error: null,
      conflict: false,
      dirty: false,
      saveTimerPending: false,
      notice: null,
      baseRevision: null,
      listeners: new Set(),
    }

    /**
     * Selection is interaction state, deliberately not persisted. Gestures start
     * disarmed (`off`): the prototype must be clickable on entry, and picking is
     * an explicit mode the user turns on from the toolbar.
     */
    var view = {
      selection: null,
      focusedPrdId: null,
      mode: 'off',
      zoom: 1,
      autoFit: true,
      region: null,
      hover: null,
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

    function fetchState() {
      return fetch(apiUrl('state'), { cache: 'no-store' }).then(function (response) {
        if (!response.ok) throw new Error('load failed: ' + response.status)
        return response.json()
      })
    }

    /** Debounced compatibility write, guarded by a revision preflight. */
    function scheduleSave() {
      if (store.state === null) return
      store.dirty = true
      store.saveTimerPending = true
      store.error = null
      store.conflict = false
      if (saveTimer !== null) clearTimeout(saveTimer)
      emit(store)
      saveTimer = setTimeout(function () {
        saveTimer = null
        commitSave()
      }, 350)
    }

    /** Write the pending document immediately; resolves when the server answered. */
    function commitSave() {
      if (store.state === null) return Promise.resolve(null)
      store.saveTimerPending = false
      var candidate = JSON.parse(JSON.stringify(store.state))
      var expectedRevision = store.baseRevision
      store.saving = true
      emit(store)
      return fetchState()
          .then(function (latest) {
            var latestRevision = Number(latest.revision) || 0
            if (expectedRevision !== null && latestRevision !== expectedRevision) {
              store.state = latest
              store.baseRevision = latestRevision
              store.dirty = false
              store.conflict = true
              store.notice = null
              store.error = '工作台已被另一写入更新。为避免覆盖，已载入较新版本；本次未保存的本地编辑已放弃，请核对后重新编辑。'
              throw new Error(store.error)
            }
            return fetch(apiUrl('state'), {
              method: 'PUT',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(candidate),
            })
          })
          .then(function (response) {
            if (!response.ok) throw new Error('save failed: ' + response.status)
            return response.json()
          })
          .then(function (saved) {
            store.state = saved
            store.baseRevision = Number(saved.revision) || 0
            store.dirty = false
            store.saving = false
            store.saveTimerPending = false
            store.conflict = false
            store.error = null
            store.notice = '保存完成 ' + dateTimeText()
            emit(store)
          })
          .catch(function (error) {
            store.saving = false
            store.saveTimerPending = false
            store.error = String(error && error.message ? error.message : error)
            emit(store)
            throw error
          })
    }

    var loadedOnce = false

    /** Load the document once per browser session. */
    function ensureLoaded() {
      if (loadedOnce) return
      loadedOnce = true
      fetchState()
        .then(function (document) {
          store.state = document
          store.baseRevision = Number(document.revision) || 0
          store.loading = false
          emit(store)
        })
        .catch(function (error) {
          store.loading = false
          store.error = String(error && error.message ? error.message : error)
          emit(store)
        })
    }

    /** Replace stale state only when no local edit is pending. */
    function refreshState() {
      return fetchState().then(function (latest) {
        var revision = Number(latest.revision) || 0
        if (revision > (Number(store.baseRevision) || 0) && !store.dirty && !store.saving) {
          store.state = latest
          store.baseRevision = revision
          store.conflict = false
          store.error = null
          store.notice = '已载入较新版本'
          emit(store)
        }
      }).catch(function (error) {
        store.error = String(error && error.message ? error.message : error)
        emit(store)
      })
    }

    /** Manual refresh: take the server document wholesale and report it. */
    function reloadState() {
      return fetchState().then(function (latest) {
        store.state = latest
        store.baseRevision = Number(latest.revision) || 0
        store.loading = false
        store.dirty = false
        store.saving = false
        store.saveTimerPending = false
        store.conflict = false
        store.error = null
        store.notice = '刷新成功 ' + dateTimeText()
        emit(store)
        return latest
      })
    }

    /** Apply a mutation to a shallow copy and persist it. */
    function mutate(fn) {
      if (store.state === null) return
      var next = JSON.parse(JSON.stringify(store.state))
      fn(next)
      store.state = next
      store.dirty = true
      store.conflict = false
      store.error = null
      store.notice = null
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
      '.pw-root{position:relative;z-index:1;display:flex;flex-direction:column;height:100%;max-height:100%;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#12161c);font-size:13px}' +
      '.pw-head{display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#e6eaf1);flex:0 0 auto}' +
      '.pw-title{font-weight:600;font-size:13px;letter-spacing:.01em}' +
      '.pw-spacer{flex:1}' +
      '.pw-badge{font-size:11.5px;color:var(--dsw-alias-label-secondary,#8b95a3);font-variant-numeric:tabular-nums}' +
      '.pw-sizeedit{display:inline-flex;align-items:center;gap:4px}' +
      '.pw-num{width:62px;height:24px;padding:0 6px;border:1px solid var(--dsw-alias-border-l2,#dde3ec);border-radius:6px;background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;font:inherit;font-size:11.5px;font-variant-numeric:tabular-nums}' +
      '.pw-num:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#2b5cff);outline-offset:1px}' +
      '.pw-refresh[data-busy="1"]{opacity:.6;pointer-events:none}' +
      '.pw-body{display:flex;align-items:stretch;flex:1 1 auto;min-height:0;min-width:0;overflow:hidden}' +
      '.pw-work{display:grid;grid-template-rows:auto minmax(0,1fr);min-width:0;min-height:0;overflow:hidden;flex:0 0 auto}' +
      '.pw-work>.pw-col{flex:1 1 auto;min-height:0}' +
      '.pw-divider{position:relative;z-index:2;flex:0 0 8px;cursor:col-resize;touch-action:none;background:transparent;outline:none}' +
      '.pw-divider:after{content:"";position:absolute;left:3px;top:0;bottom:0;width:2px;background:var(--dsw-alias-border-l2,#e6eaf1)}' +
      '.pw-divider:hover:after,.pw-divider:focus-visible:after{background:var(--dsw-alias-brand-primary,#2b5cff)}' +
      '.pw-route-tree{position:absolute;z-index:10;left:10px;top:10px;width:min(300px,calc(100% - 20px));max-height:calc(100% - 20px);display:flex;flex-direction:column;overflow:hidden;background:#fff;border:1px solid var(--dsw-alias-border-l2,#dde3ec);border-radius:10px;box-shadow:0 8px 26px rgba(15,23,42,.16);color:var(--dsw-alias-label-primary,#12161c)}' +
      '.pw-routetree-head{display:flex;align-items:center;gap:6px;padding:7px 8px;border-bottom:1px solid var(--dsw-alias-border-l2,#e6eaf1);flex:0 0 auto}' +
      '.pw-routetree-list{overflow:auto;min-height:0;padding:4px}' +
      '.pw-route-node{display:flex;align-items:center;gap:4px;min-height:31px;border-radius:6px;padding:2px 4px}' +
      '.pw-route-group{display:block}' +
      '.pw-route-node:hover{background:#f5f7fa}' +
      '.pw-route-node[data-on="1"]{background:#eef3fb}' +
      '.pw-route-node-name{flex:1;min-width:0;border:0;background:transparent;color:inherit;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:inherit;cursor:pointer}' +
      '.pw-route-tree-toggle{position:absolute;z-index:10;left:10px;top:10px}' +
      '.pw-routemenu{position:relative;display:inline-flex;align-items:center}' +
      '.pw-routemenu-btn{display:inline-flex;align-items:center;gap:6px;max-width:min(34vw,260px)}' +
      '.pw-routemenu-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.pw-caret{opacity:.55;font-size:10px}' +
      '.pw-routemenu-pop{position:absolute;left:0;top:calc(100% + 6px);z-index:80;width:min(330px,76vw)}' +
      '.pw-routemenu-pop .pw-route-tree{position:static;width:100%;max-height:min(56vh,420px)}' +
      '.pw-pathwrap{position:relative;display:inline-flex;align-items:center;gap:6px}' +
      '.pw-pathhint{max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--dsw-alias-label-secondary,#8b95a3)}' +
      '.pw-col{position:relative}' +
      '.pw-tools{position:absolute;left:10px;top:10px;z-index:6;border:1px solid var(--dsw-alias-border-l2,#dde3ec);border-radius:10px;background:rgba(255,255,255,.96);box-shadow:0 6px 18px rgba(15,23,42,.10);padding:4px 8px}' +
      '.pw-editorwrap{position:relative;flex:1 1 auto;min-height:0;display:flex;flex-direction:column}' +
      '.pw-paneswitch{position:absolute;right:12px;top:5px;z-index:5;display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--dsw-alias-border-l2,#dde3ec);border-radius:999px;background:rgba(255,255,255,.96);box-shadow:0 2px 8px rgba(15,23,42,.08)}' +
      '.pw-paneswitch .pw-switch{padding:1px 9px;border-radius:999px;font-size:11px;line-height:1.6}' +
      '.pw-prdpane{box-sizing:border-box;display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden;border-left:1px solid var(--dsw-alias-border-l2,#e6eaf1)}' +
      '.pw-routebar{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l2,#e6eaf1);flex:0 0 auto}' +
      '.pw-region{position:absolute;z-index:5;border:1px solid #2b5cff;background:rgba(43,92,255,.16);pointer-events:none}' +
      '.pw-surface{position:absolute;z-index:3;background:transparent;cursor:crosshair}' +
      '.pw-marquee{position:absolute;z-index:7;box-sizing:border-box;border:1px dashed #2b5cff;background:rgba(43,92,255,.10);pointer-events:none}' +
      '.pw-select{position:absolute;z-index:6;box-sizing:border-box;border:2px solid #2b5cff;border-radius:3px;box-shadow:0 0 0 2px rgba(43,92,255,.16);pointer-events:none}' +
      '.pw-selectlabel{position:absolute;left:-2px;top:-19px;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:1px 6px;border-radius:4px 4px 4px 0;background:#2b5cff;color:#fff;font:10.5px/1.5 ui-monospace,Menlo,Consolas,monospace}' +
      '.pw-hoverbox{position:absolute;z-index:5;box-sizing:border-box;border:1px solid rgba(43,92,255,.55);background:rgba(43,92,255,.06);pointer-events:none}' +
      '.pw-regioncard{padding:10px;border-bottom:1px solid var(--dsw-alias-border-l2,#e6eaf1);font-size:11.5px;line-height:1.55}' +
      '.pw-regioncoords{font-family:ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}' +
      '.pw-region-actions{position:absolute;z-index:9;display:flex;align-items:center;gap:6px;padding:6px;background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l2,#dde3ec);border-radius:8px;box-shadow:0 4px 16px rgba(15,23,42,.16);white-space:nowrap;transform-origin:top left}' +
      '.pw-linkrail{flex:0 0 auto;padding:6px 10px;background:#fbfcfe;border-bottom:1px solid var(--dsw-alias-border-l2,#e6eaf1)}' +
      '.pw-linkrail[data-open="1"]{max-height:172px;overflow:auto}' +
      '.pw-linkrailhead{display:flex;width:100%;align-items:center;gap:6px;border:0;background:transparent;padding:0;cursor:pointer;text-align:left;font-size:11px;color:var(--dsw-alias-label-secondary,#8b95a3)}' +
      '.pw-linkrailhead:hover .pw-linkrailtitle{color:#2b5cff}' +
      '.pw-linkrailchev{display:inline-flex;align-items:center;color:var(--dsw-alias-label-secondary,#8b95a3)}' +
      '.pw-linkrailcount{font-size:11px;color:var(--dsw-alias-label-secondary,#8b95a3);font-variant-numeric:tabular-nums}' +
      '.pw-linkrailbody{padding-top:2px}' +
      '.pw-linkrailtitle{font-weight:600;font-size:11.5px;color:var(--dsw-alias-label-primary,#1f2733)}' +
      '.pw-linkrailhint{font-size:11px;color:var(--dsw-alias-label-secondary,#8b95a3)}' +
      '.pw-linkrow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;row-gap:4px;min-height:26px;padding:2px;border-radius:6px}' +
      '.pw-linkrow[data-focused="1"]{background:#eef3fb}' +
      '.pw-linktitle{flex:0 1 132px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--dsw-alias-label-primary,#1f2733)}' +
      '.pw-linkempty{font-size:11px;color:var(--dsw-alias-label-secondary,#8b95a3)}' +
      '.pw-linkchip{display:inline-flex;align-items:center;border:1px solid #c9d8f5;background:#eef3fb;border-radius:5px;overflow:hidden}' +
      '.pw-linkchip-label{border:0;background:transparent;cursor:pointer;font:11px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:#2b5cff;padding:3px 5px}' +
      '.pw-linkchip-label:hover{text-decoration:underline}' +
      '.pw-linkchip-x{border:0;border-left:1px solid #c9d8f5;background:transparent;cursor:pointer;color:#8b95a3;font-size:11px;padding:2px 5px}' +
      '.pw-linkchip-x:hover{color:#c0362c;background:#fdf0ef}' +
      '.pw-linkadd{margin-left:auto;flex:0 0 auto;border:1px dashed #c9d8f5;background:transparent;color:#2b5cff;border-radius:5px;font-size:11px;padding:2px 6px;cursor:pointer}' +
      '.pw-linkadd:disabled{color:#b6c0d4;border-color:#e6eaf1;cursor:not-allowed}' +
      '.pw-richeditor{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-1,#fff)}' +
      '.pw-richeditor .ql-toolbar.ql-snow{border:0;border-bottom:1px solid var(--dsw-alias-border-l1,#dfe5ee);padding:5px 8px;background:var(--dsw-alias-bg-layer-1,#fff)}' +
      '.pw-quill{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden}' +
      '.pw-richeditor .ql-container.ql-snow{border:0;flex:1 1 auto;min-height:0;overflow:auto;font:13px/1.72 inherit;color:var(--dsw-alias-label-primary,#1f2733)}' +
      '.pw-richeditor .ql-editor{padding:10px 14px;min-height:100%}' +
      '.pw-richeditor .ql-editor h2{font-size:15px;font-weight:650;margin:10px 0 4px}' +
      '.pw-richeditor .ql-editor h1{font-size:18px;font-weight:650;margin:10px 0 4px}' +
      '.pw-richeditor .ql-editor h3{font-size:13.5px;font-weight:650;margin:14px 0 3px}' +
      '.pw-richeditor .ql-editor h4{font-size:12.5px;font-weight:650;margin:12px 0 2px;color:var(--dsw-alias-label-secondary,#5b6470)}' +
      '.pw-richeditor .ql-editor pre{background:#f5f7fa;border-radius:6px;padding:8px 10px}' +
      '.pw-mdhint-error{color:#b42318}' +
      '.pw-selectbar{z-index:10;padding:4px 5px}' +
      '.pw-actionlabel{max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:3px 6px;border-radius:5px;background:rgba(43,92,255,.1);color:#2b5cff;font:10.5px/1.5 ui-monospace,Menlo,Consolas,monospace}' +
      '.pw-actionerror{color:#b42318;font-size:11px;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.pw-mdimg{display:block;max-width:100%;margin:6px 0;border:1px solid var(--dsw-alias-border-l1,#dfe5ee);border-radius:6px;background:#fff}' +
      '.pw-sectionselect{max-width:220px;border:1px solid var(--dsw-alias-border-l2,#dde3ec);border-radius:6px;padding:4px 6px;font:inherit;color:inherit;background:var(--dsw-alias-bg-layer-1,#fff)}' +
      '.pw-history{display:flex;flex-direction:column;height:100%;min-height:0}' +
      '.pw-historylog{flex:1;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:8px}' +
      '.pw-col{min-width:0;display:flex;flex-direction:column;min-height:0}' +
      '.pw-col+.pw-col{border-left:1px solid var(--dsw-alias-border-l2,#e6eaf1)}' +
      '.pw-prdroute{max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:1px 6px;border-radius:5px;background:var(--dsw-alias-bg-layer-2,#f2f5fa);color:var(--dsw-alias-label-secondary,#5a6472);font-weight:600;letter-spacing:0;text-transform:none}' +
      '.pw-colhead{display:flex;align-items:center;gap:6px;padding:8px 10px;font-size:11.5px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--dsw-alias-label-secondary,#8b95a3);border-bottom:1px solid var(--dsw-alias-border-l2,#e6eaf1);flex:0 0 auto}' +
      '.pw-scroll{flex:1 1 auto;overflow:auto;min-height:0}' +
      '.pw-md{flex:1 1 auto;min-height:0;width:100%;box-sizing:border-box;border:0;outline:none;resize:none;padding:10px 12px;background:transparent;color:var(--dsw-alias-label-primary,#1f2733);font:12px/1.7 ui-monospace,Menlo,Consolas,monospace;tab-size:2}' +
      '.pw-mdbar{display:flex;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-l2,#e6eaf1);font-size:11.5px;flex:0 0 auto}' +
      '.pw-mdhint{font-family:ui-monospace,Menlo,Consolas,monospace;color:var(--dsw-alias-label-secondary,#8b95a3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.pw-mdhint-error{white-space:normal;overflow:visible;text-overflow:clip;line-height:1.5}' +
      '.pw-mdnotes{flex:0 0 auto;max-height:120px;overflow:auto;padding:6px 10px;border-top:1px solid var(--dsw-alias-border-l2,#e6eaf1)}' +
      '.pw-mdview{flex:1 1 auto;min-height:0;overflow:auto;padding:10px 14px;font-size:13px;line-height:1.72;color:var(--dsw-alias-label-primary,#1f2733)}' +
      '.pw-mdblock{padding:2px 6px;margin:2px -6px;border-radius:7px;cursor:text;outline:none}' +
      '.pw-mdblock:hover{background:rgba(43,92,255,.05)}' +
      '.pw-mdblock:focus-visible{box-shadow:inset 0 0 0 1px rgba(43,92,255,.35)}' +
      '.pw-mdblock-h1,.pw-mdblock-h2{font-weight:650;font-size:15px;margin:12px 0 2px}' +
      '.pw-mdblock-h1{font-size:18px}' +
      '.pw-mdblock-h3,.pw-mdblock-h4,.pw-mdblock-h5,.pw-mdblock-h6{font-weight:600;font-size:13.5px;margin:10px 0 2px}' +
      '.pw-mdhash{color:#b6c0d4;margin-right:6px;font-weight:400}' +
      '.pw-mdblock-p p{margin:4px 0}' +
      '.pw-mdblock-list ul{margin:4px 0;padding-left:20px}' +
      '.pw-mdblock-list li{margin:2px 0}' +
      '.pw-mdblock-code pre{margin:6px 0;padding:8px 10px;border-radius:7px;background:#f4f6fa;overflow:auto;font:12px/1.6 ui-monospace,Menlo,Consolas,monospace}' +
      '.pw-mdblock-quote blockquote{margin:6px 0;padding-left:10px;border-left:3px solid #dbe2ee;color:#5b6780}' +
      '.pw-mdblock-hr{border-top:1px solid #e6eaf1;height:0;margin:10px 0;padding:0}' +
      '.pw-mdblock code{padding:1px 4px;border-radius:4px;background:#eef1f7;font:12px ui-monospace,Menlo,Consolas,monospace}' +
      '.pw-mdeditor{width:100%;min-height:110px;box-sizing:border-box;resize:vertical;padding:8px 10px;border:1px solid #2b5cff;border-radius:8px;background:#fff;color:inherit;font:12.5px/1.7 ui-monospace,Menlo,Consolas,monospace;outline:none}' +
      '.pw-route{padding:7px 9px;margin:3px 6px;border-radius:8px;cursor:pointer;border:1px solid transparent}' +
      '.pw-route:hover{background:var(--dsw-alias-bg-layer-2,#f5f7fb)}' +
      '.pw-route[data-on="1"]{background:var(--dsw-alias-bg-layer-2,#eef2ff);border-color:var(--dsw-alias-brand-primary,#c7d4ff)}' +
      '.pw-routename{font-size:12.5px;font-weight:600;display:flex;align-items:center;gap:6px}' +
      '.pw-routepath{display:flex;align-items:baseline;gap:6px;min-width:0}' +
      '.pw-routepath-path{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}' +
      '.pw-routepath-meta{flex:0 0 auto;font-variant-numeric:tabular-nums;opacity:.72}' +
      '.pw-routepath{font-size:11px;color:var(--dsw-alias-label-secondary,#8b95a3);margin-top:1px}' +
      '.pw-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0}' +
      '.pw-svgicon{display:block;flex:0 0 auto}' +
      '.pw-route-del{color:#c0362c}' +
      '.pw-routetree-note{padding:6px 9px;font-size:11px;line-height:1.5;color:#8a5a00;background:#fff8e6;border-bottom:1px solid var(--dsw-alias-border-l2,#e6eaf1)}' +
      '.pw-route-confirm{padding:9px;font-size:11.5px;line-height:1.55;background:#fff;border-bottom:1px solid var(--dsw-alias-border-l2,#e6eaf1)}' +
      '.pw-route-confirm-actions{display:flex;gap:6px;justify-content:flex-end;margin-top:8px}' +
      '.pw-danger{color:#fff;background:#d92d20;border-color:#d92d20}' +
      '.pw-danger:hover{background:#b42318}' +
      '.pw-route-del:hover{background:#fdeceb;color:#b42318}' +
      '.pw-size{display:flex;align-items:center;gap:4px;margin-top:5px}' +
      '.pw-num{width:56px;border:1px solid var(--dsw-alias-border-l2,#dde3ec);background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;border-radius:6px;padding:2px 5px;font-size:11.5px;font-family:inherit;font-variant-numeric:tabular-nums}' +
      '.pw-x{font-size:11px;color:var(--dsw-alias-label-secondary,#8b95a3)}' +
      '.pw-btn{border:1px solid var(--dsw-alias-border-l2,#dde3ec);background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;border-radius:7px;padding:4px 9px;font-size:11.5px;cursor:pointer;font-family:inherit}' +
      '.pw-btn:hover{background:var(--dsw-alias-bg-layer-2,#f3f6fb)}' +
      '.pw-btn[data-primary="1"]{background:var(--dsw-alias-brand-primary,#2b5cff);border-color:transparent;color:#fff;font-weight:600}' +
      '.pw-btn:disabled{opacity:.45;cursor:default}' +
      '.pw-canvas{position:relative;flex:1 1 auto;min-height:120px;overflow:hidden;overscroll-behavior:contain;background:var(--dsw-alias-bg-base,#f1f3f7);background-image:radial-gradient(circle at 1px 1px, rgba(120,132,150,.22) 1px, transparent 0);background-size:16px 16px;cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none}' +
      '.pw-canvas[data-mode="region"]{cursor:crosshair}' +
      '.pw-canvas[data-mode="pick"]{cursor:cell}' +
      '.pw-canvas[data-mode="off"]{cursor:default}' +
        '.pw-canvas[data-dragging="1"]{cursor:grabbing}' +
        '.pw-canvas[data-dragging="1"] .pw-frame,.pw-body[data-dragging="1"] .pw-frame{pointer-events:none}' +
      '.pw-canvas[data-panning="1"]{cursor:grabbing}' +
      '.pw-stage{position:absolute;left:0;top:0;transform-origin:0 0}' +
      '.pw-obj{position:absolute;border-radius:10px;background:#fff;box-shadow:0 8px 28px rgba(15,23,42,.16),0 1px 2px rgba(15,23,42,.10);border:1px solid var(--dsw-alias-border-l2,#dde3ec);overflow:hidden}' +
      '.pw-objbar{display:flex;align-items:center;gap:6px;height:26px;padding:0 8px;background:var(--dsw-alias-bg-layer-2,#f5f7fb);border-bottom:1px solid var(--dsw-alias-border-l2,#e6eaf1);cursor:grab;user-select:none}' +
      '.pw-objdot{width:7px;height:7px;border-radius:50%;background:#39c07a}' +
      '.pw-objname{font-size:11.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.pw-objsize{font-size:10.5px;color:var(--dsw-alias-label-secondary,#8b95a3);font-variant-numeric:tabular-nums;margin-left:auto}' +
      '.pw-frame{border:0;display:block;background:#fff}' +
      '.pw-handle{position:absolute;z-index:8;width:14px;height:14px;border-radius:4px;background:#2b5cff;border:2px solid #fff;cursor:nwse-resize}' +
      '.pw-tools{display:flex;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-l2,#e6eaf1);flex:0 0 auto;background:var(--dsw-alias-bg-layer-1,#fff)}' +
      '.pw-revealwrap{position:relative;display:inline-flex;align-items:center;flex:0 0 auto}' +
      '.pw-pathhint{position:absolute;left:0;top:calc(100% + 5px);z-index:14;max-width:min(520px,64vw);padding:4px 8px;border:1px solid var(--dsw-alias-border-l2,#dde3ec);border-radius:7px;background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:0 4px 14px rgba(15,23,42,.14);color:var(--dsw-alias-label-secondary,#8b95a3);font:11px/1.5 ui-monospace,Menlo,Consolas,monospace;font-weight:400;letter-spacing:0;text-transform:none;white-space:normal;word-break:break-all;user-select:text;-webkit-user-select:text;opacity:1;transition:opacity .4s ease}' +
      '.pw-pathhint[data-align="right"]{left:auto;right:0}' +
      '.pw-pathhint[data-fading="1"]{opacity:0}' +
      '.pw-prd{padding:8px 10px}' +
      '.pw-sec{border:1px solid var(--dsw-alias-border-l2,#e6eaf1);border-radius:9px;padding:9px 10px;margin-bottom:8px;background:var(--dsw-alias-bg-layer-1,#fff)}' +
      '.pw-sec[data-focus="1"]{border-color:#2b5cff;box-shadow:0 0 0 2px rgba(43,92,255,.14)}' +
      '.pw-sectitle{font-size:12.5px;font-weight:600;margin-bottom:5px;display:flex;gap:6px;align-items:center}' +
      '.pw-secbody{font-size:12px;line-height:1.62;color:var(--dsw-alias-label-primary,#4a5462);white-space:pre-wrap}' +
      '.pw-richeditor .ql-editor h1,.pw-richeditor .ql-editor h2,.pw-richeditor .ql-editor h3{cursor:pointer}' +
      '.pw-richeditor .ql-editor h1:hover,.pw-richeditor .ql-editor h2:hover,.pw-richeditor .ql-editor h3:hover{color:var(--dsw-alias-brand-primary,#2b5cff);text-decoration:underline}' +
      '.pw-richeditor .ql-editor .pw-focusable{cursor:pointer;background:rgba(43,92,255,.07);border-radius:4px}' +
      '.pw-chip{display:inline-flex;align-items:center;max-width:100%;border:1px solid transparent;border-radius:11px;padding:3px 9px;font-size:13px;line-height:1.3;color:var(--dsw-alias-label-secondary,#5f6b7a);background:var(--dsw-alias-bg-base,#fff);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.pw-chip:hover,.pw-chip:focus-visible{background:#f2f6ff;color:#2b5cff;outline:none}' +
      '.pw-chip[data-active="1"]{border-color:#2b5cff;color:#2b5cff;background:#f2f6ff}' +
      '.pw-chip-more{font-size:12px;color:var(--dsw-alias-label-tertiary,#8b96a5)}' +
      '.pw-note{font-size:11.5px;color:#2b5cff;background:rgba(43,92,255,.07);border-radius:7px;padding:5px 8px;margin-top:6px}' +
      '.pw-area{width:100%;border:1px solid var(--dsw-alias-border-l2,#dde3ec);border-radius:7px;padding:6px;font-size:12px;font-family:inherit;color:inherit;background:var(--dsw-alias-bg-layer-1,#fff);resize:vertical;min-height:38px}' +
      '.pw-list{padding:14px}' +
      '.pw-table{width:100%;border-collapse:collapse;font-size:12.5px}' +
      '.pw-table th{text-align:left;font-weight:600;color:var(--dsw-alias-label-secondary,#8b95a3);font-size:11px;text-transform:uppercase;letter-spacing:.04em;padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l2,#e6eaf1)}' +
      '.pw-table td{padding:7px 8px;border-bottom:1px solid var(--dsw-alias-border-l2,#f0f3f8)}' +
      '.pw-empty{padding:22px;text-align:center;color:var(--dsw-alias-label-secondary,#8b95a3);font-size:12px}' +
      '.pw-chat{display:flex;flex-direction:column;height:100%;min-height:0}' +
      '.pw-chatlog{flex:1 1 auto;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:8px}' +
      '.pw-msg{max-width:92%;border-radius:10px;padding:7px 10px;font-size:12.5px;line-height:1.55;white-space:pre-wrap}' +
      '.pw-msg[data-role="user"]{align-self:flex-end;background:#2b5cff;color:#fff}' +
      '.pw-msg[data-role="assistant"]{align-self:flex-start;background:var(--dsw-alias-bg-layer-2,#f2f5fa)}' +
      '.pw-chathead{display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l2,#e6eaf1);flex:0 0 auto}' +
      '.pw-chattitle{font-size:12.5px;font-weight:600}' +
      '.pw-chatfoot{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
      '.pw-hint{font-size:11px;color:var(--dsw-alias-label-secondary,#8b95a3)}' +
      '.pw-chaterror{font-size:11.5px;color:var(--dsw-alias-state-error-primary,#c0392b);padding:0 10px 6px}' +
      '.pw-saveerror{position:absolute;z-index:20;right:12px;top:44px;max-width:min(560px,70vw);padding:8px 10px;background:var(--dsw-alias-bg-overlay,#fff);border:1px solid var(--dsw-alias-state-error-primary,#c0392b);border-radius:8px;color:var(--dsw-alias-state-error-primary,#c0392b);box-shadow:0 4px 14px rgba(0,0,0,.14)}' +
      '.pw-save-status{font-size:11.5px;color:var(--dsw-alias-label-primary,#626a75)}' +
      '.pw-save-status[data-error="1"]{color:var(--dsw-alias-state-error-primary,#c0392b)}' +
      '.pw-chatfallback{padding:16px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#8b95a3)}' +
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

    /** Collapsible route tree floating over the canvas top-left corner. */
    function dateTimeText() {
      var now = new Date()
      var pad = function (value) { return value < 10 ? '0' + value : String(value) }
      return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds())
    }

    /**
     * Copy the folder that holds this page's page.html + prd.md. The user asked
     * for a clipboard-only action (no file manager window), so the only state
     * this button owns is the resolved path and the toast that confirms it.
     */
    function CopyPathButton(props) {
      var pathPair = useState('')
      var path = pathPair[0]
      var setPath = pathPair[1]
      var hintPair = useState('')
      var hint = hintPair[0]
      var setHint = hintPair[1]
      var timer = useRef(null)
      var alive = useRef(true)
      useEffect(
        function () {
          alive.current = true
          return function () {
            alive.current = false
            if (timer.current !== null) clearTimeout(timer.current)
          }
        },
        [],
      )
      var flash = function (text) {
        setHint(text)
        if (timer.current !== null) clearTimeout(timer.current)
        timer.current = setTimeout(function () { if (alive.current) setHint('') }, 2800)
      }
      var request = function () {
        return fetch(apiUrl('paths'), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ routeId: props.routeId, sessionId: currentSessionId }),
        })
          .then(function (response) {
            if (!response.ok) throw new Error('paths ' + response.status)
            return response.json()
          })
          .then(function (data) {
            var folder = data !== null && typeof data.folder === 'string' ? data.folder : ''
            if (folder !== '' && alive.current) setPath(folder)
            return folder
          })
          .catch(function () { return '' })
      }
      useEffect(
        function () {
          setPath('')
          request()
        },
        [props.routeId],
      )
      var onClick = function () {
        request()
          .then(function (folder) { return folder !== '' ? folder : path })
          .then(function (target) {
            if (typeof target !== 'string' || target === '') { flash('暂未取到路径'); return null }
            return copyPathText(target).then(function (copied) { flash(copied ? '复制地址成功' : '浏览器拒绝了剪贴板') })
          })
          .catch(function () { flash('复制失败') })
      }
      return h(
        'span',
        { className: 'pw-pathwrap' },
        h('button', {
          className: 'pw-btn',
          type: 'button',
          onClick: onClick,
          title: path === '' ? '复制当前页面所在的文件夹地址' : path,
        }, '复制路径'),
        hint === '' ? null : h('span', { className: 'pw-pathhint', role: 'status' }, hint),
      )
    }

    /**
     * The page switcher. It replaced the floating tree over the canvas: one
     * dropdown in the workbench bar now owns every global page action.
     */
    function RouteDropdown(props) {
      var pair = useState(false)
      var open = pair[0]
      var setOpen = pair[1]
      var wrapRef = useRef(null)
      useEffect(
        function () {
          if (!open) return function () {}
          var onDown = function (event) {
            var box = wrapRef.current
            if (box !== null && event.target instanceof Node && box.contains(event.target)) return
            setOpen(false)
          }
          document.addEventListener('mousedown', onDown, true)
          return function () { document.removeEventListener('mousedown', onDown, true) }
        },
        [open],
      )
      var active = props.route
      return h(
        'div',
        { className: 'pw-routemenu', ref: wrapRef },
        h('button', {
          className: 'pw-btn pw-routemenu-btn',
          type: 'button',
          'aria-haspopup': 'tree',
          'aria-expanded': open ? 'true' : 'false',
          onClick: function () { setOpen(!open) },
          title: '切换页面，或新建 / 删除页面',
        }, h('span', { className: 'pw-routemenu-name' }, active ? active.name : '选择页面'), h('span', { className: 'pw-caret', 'aria-hidden': 'true' }, '▾')),
        open
          ? h('div', { className: 'pw-routemenu-pop' },
              h(RouteTree, {
                state: props.state,
                onSelect: function (id) { props.onSelect(id); setOpen(false) },
                onAdd: props.onAdd,
                onDelete: props.onDelete,
                open: true,
                onOpenChange: function (value) { if (!value) setOpen(false) },
              }),
            )
          : null,
      )
    }

    /** Shared 16px line icons (canvas toolbar, route tree, disclosure handles). */
    function svgIcon(name) {
        var paths = {
          plus: 'M8 3.2v9.6M3.2 8h9.6',
          trash: 'M3.6 5h8.8M6.5 5V3.6h3V5M5.2 5l.5 7.2h4.6L10.8 5M6.7 7.4v3M9.3 7.4v3',
          'chevron-up': 'M4.2 10.2 8 6.4l3.8 3.8',
          'chevron-down': 'M4.2 5.8 8 9.6 11.8 5.8',
        }
        return h('svg', {
          className: 'pw-svgicon',
          viewBox: '0 0 16 16',
          width: 14,
          height: 14,
          'aria-hidden': 'true',
          focusable: 'false',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }, h('path', { d: paths[name] }))
    }

    function RouteTree(props) {
      var localOpenPair = useState(false)
      var isOpen = typeof props.open === 'boolean' ? props.open : localOpenPair[0]
      var setOpen = function (value) {
        if (typeof props.onOpenChange === 'function') props.onOpenChange(value)
        else localOpenPair[1](value)
      }
      var expandedPair = useState({})
      var expanded = expandedPair[0]
      var setExpanded = expandedPair[1]
      var state = props.state
      var byParent = new Map()
      state.routes.forEach(function (route) {
        var key = route.parentRouteId || ''
        if (!byParent.has(key)) byParent.set(key, [])
        byParent.get(key).push(route)
      })
      var routeById = new Map(state.routes.map(function (route) { return [route.id, route] }))
      var active = routeById.get(state.activeRouteId)
      var roots = byParent.get('') || []
      var noticePair = useState('')
      var notice = noticePair[0]
      var setNotice = noticePair[1]
      var confirmPair = useState(null)
      var pendingDelete = confirmPair[0]
      var setPendingDelete = confirmPair[1]
      var noticeTimer = useRef(null)
      var warn = function (text) {
        setNotice(text)
        if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(function () { setNotice('') }, 2600)
      }
      useEffect(function () {
        return function () { if (noticeTimer.current !== null) clearTimeout(noticeTimer.current) }
      }, [])
      var countDescendants = function (routeId) {
        var total = 0
        var queue = (byParent.get(routeId) || []).slice()
        while (queue.length > 0) {
          var current = queue.shift()
          total += 1
          ;(byParent.get(current.id) || []).forEach(function (child) { queue.push(child) })
        }
        return total
      }
      var routeNoteCount = function (route) {
        return Array.isArray(route.annotations) ? route.annotations.length : 0
      }
      var addChild = function (parentId) { props.onAdd(parentId || null) }
      var requestChild = function (route, depth) {
        if (depth >= 10) { warn('页面路由最多嵌套 10 层，无法再新建子页面'); return }
        addChild(route.id)
      }
      if (!isOpen) {
        return h('button', {
          className: 'pw-btn pw-route-tree-toggle',
          'aria-expanded': 'false',
          onClick: function () { setOpen(true) },
          title: '展开页面路由树',
        }, '☷ 页面路由 · ' + (active ? active.name : '选择页面') + ' ▾')
      }
      var renderNode = function (route, depth) {
        var children = byParent.get(route.id) || []
        var hasChildren = children.length > 0
        var isExpanded = expanded[route.id] !== false
        return h('div', { key: route.id, className: 'pw-route-group', role: 'treeitem', 'data-route-id': route.id, tabIndex: route.id === state.activeRouteId ? 0 : -1, 'aria-level': depth, 'aria-expanded': hasChildren ? String(isExpanded) : undefined, 'aria-selected': route.id === state.activeRouteId ? 'true' : 'false', 'aria-label': route.name + '，' + route.path + '，第 ' + depth + ' 层', onKeyDown: function (event) {
          var currentItem = event.currentTarget
          var tree = currentItem.closest('[role="tree"]')
          var items = tree ? Array.from(tree.querySelectorAll('[role="treeitem"]')) : []
          var index = items.indexOf(currentItem)
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
            event.preventDefault()
            var next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : Math.max(0, Math.min(items.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
            if (items[next]) { items.forEach(function (item) { item.tabIndex = -1 }); items[next].tabIndex = 0; items[next].focus() }
          } else if (event.key === 'ArrowLeft') {
            event.preventDefault()
            if (hasChildren && isExpanded) { var collapse = Object.assign({}, expanded); collapse[route.id] = false; setExpanded(collapse) }
            else { var parent = route.parentRouteId && tree ? Array.from(tree.querySelectorAll('[role="treeitem"]')).find(function (item) { return item.getAttribute('data-route-id') === route.parentRouteId }) : null; if (parent) parent.focus() }
          } else if (event.key === 'ArrowRight' && hasChildren) {
            event.preventDefault()
            if (!isExpanded) { var expand = Object.assign({}, expanded); expand[route.id] = true; setExpanded(expand) }
            else setTimeout(function () { var child = currentItem.querySelector('[role="group"] [role="treeitem"]'); if (child) child.focus() }, 0)
          } else if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) { event.preventDefault(); props.onSelect(route.id); setOpen(false) }
          else if (event.key === '+' || event.key === '=') { event.preventDefault(); requestChild(route, depth) }
        } },
          h('div', { className: 'pw-route-node', 'data-on': route.id === state.activeRouteId ? '1' : undefined, style: { paddingLeft: (4 + Math.max(0, depth - 1) * 15) + 'px' } },
            h('button', {
              className: 'pw-btn',
              style: { padding: '1px 5px', visibility: hasChildren ? 'visible' : 'hidden' },
              'aria-label': (isExpanded ? '收起' : '展开') + '子路由：' + route.name,
              'aria-expanded': hasChildren ? String(isExpanded) : undefined,
              onClick: function () { var next = Object.assign({}, expanded); next[route.id] = !isExpanded; setExpanded(next) },
              tabIndex: -1,
              onKeyDown: function (event) { event.preventDefault(); event.stopPropagation(); if (event.key === 'ArrowRight' && !isExpanded) { var next = Object.assign({}, expanded); next[route.id] = true; setExpanded(next) } if (event.key === 'ArrowLeft' && isExpanded) { var next = Object.assign({}, expanded); next[route.id] = false; setExpanded(next) } },
            }, isExpanded ? '▾' : '▸'),
            h('button', { className: 'pw-route-node-name', tabIndex: -1, title: route.path, onClick: function () { props.onSelect(route.id); setOpen(false) } }, route.name),
            h('button', {
              className: 'pw-btn pw-iconbtn',
              title: depth >= 10 ? '已达最大层级（10 层）' : '在此页面下新建子页面',
              'aria-label': '新建子页面：' + route.name,
              onClick: function () { requestChild(route, depth) },
            }, svgIcon('plus')),
            h('button', {
              className: 'pw-btn pw-iconbtn pw-route-del',
              title: '删除此页面' + (countDescendants(route.id) > 0 ? '（含其子页面）' : ''),
              'aria-label': '删除页面：' + route.name,
              onClick: function (event) {
                event.stopPropagation()
                setPendingDelete({ id: route.id, name: route.name, children: countDescendants(route.id) })
              },
            }, svgIcon('trash')),
          ),
          h('div', { className: 'pw-routepath', style: { paddingLeft: (depth * 15 + 31) + 'px' } },
            h('span', { className: 'pw-routepath-path' }, route.path),
            h('span', { className: 'pw-routepath-meta' }, route.width + '×' + route.height),
            routeNoteCount(route) > 0 ? h('span', { className: 'pw-routepath-meta' }, routeNoteCount(route) + ' 注') : null,
          ),
          hasChildren && isExpanded ? h('div', { role: 'group' }, children.map(function (child) { return renderNode(child, depth + 1) })) : null,
        )
      }
      return h('div', { className: 'pw-route-tree', role: 'tree', 'aria-label': '页面路由树' },
        h('div', { className: 'pw-routetree-head', role: 'presentation' },
          h('strong', null, '页面路由'),
          h('span', { className: 'pw-spacer' }),
          h('button', { className: 'pw-btn pw-iconbtn', tabIndex: -1, onClick: function () { addChild(null) }, title: '新建根页面', 'aria-label': '新建根页面' }, svgIcon('plus')),
          h('button', { className: 'pw-btn pw-iconbtn', tabIndex: -1, 'aria-expanded': 'true', onClick: function () { setOpen(false) }, title: '收起页面路由（也可点画布空白处）', 'aria-label': '收起页面路由树' }, svgIcon('chevron-up')),
        ),
        notice ? h('div', { className: 'pw-routetree-note', role: 'status' }, notice) : null,
        pendingDelete
          ? h('div', { className: 'pw-route-confirm', role: 'alertdialog', 'aria-label': '确认删除页面' },
              h('div', null, '删除「' + pendingDelete.name + '」' + (pendingDelete.children > 0 ? '及其 ' + pendingDelete.children + ' 个子页面' : '') + '？该页面的 PRD 会一起被移除，且不可撤销。'),
              h('div', { className: 'pw-route-confirm-actions' },
                h('button', { className: 'pw-btn pw-danger', onClick: function () { var target = pendingDelete; setPendingDelete(null); props.onDelete(target.id) } }, '删除'),
                h('button', { className: 'pw-btn', onClick: function () { setPendingDelete(null) } }, '取消'),
              ),
            )
          : null,
        h('div', { className: 'pw-routetree-list', role: 'group' }, roots.length ? roots.map(function (root) { return renderNode(root, 1) }) : h('div', { className: 'pw-empty' }, '暂无根路由')),
      )
    }

    /**
     * Canvas: a pannable stage holding the prototype as a positioned object.
     * The frame keeps the route viewport size; only the object is scaled.
     */
    /**
     * "Where did this file go?" control for the workbench document. It asks the
     * Host to reveal the file, and when the Host predates that route (404) or
     * cannot open a file manager, it copies the path instead so the user can
     * paste it into Explorer/Finder. The hint is a small transient line, never
     * an alert, because the path itself is the payload the user needs.
     */
    function RevealPathButton(props) {
      var hintPair = useState(null)
      var hint = hintPair[0]
      var setHint = hintPair[1]
      var fadePair = useState(false)
      var fading = fadePair[0]
      var setFading = fadePair[1]
      var busyPair = useState(false)
      var busy = busyPair[0]
      var setBusy = busyPair[1]
      var hideTimer = useRef(null)
      var fadeTimer = useRef(null)

      var clearTimers = function () {
        if (hideTimer.current !== null) {
          clearTimeout(hideTimer.current)
          hideTimer.current = null
        }
        if (fadeTimer.current !== null) {
          clearTimeout(fadeTimer.current)
          fadeTimer.current = null
        }
      }

      useEffect(function () { return clearTimers }, [])

      /** Show one hint line and let it fade out after three seconds. */
      var showHint = function (text) {
        clearTimers()
        setFading(false)
        setHint(text)
        fadeTimer.current = setTimeout(function () { setFading(true) }, 2600)
        hideTimer.current = setTimeout(function () {
          hideTimer.current = null
          setHint(null)
          setFading(false)
        }, 3000)
      }

      /** Copy the resolved path; without one, say so instead of copying "". */
      var copyPath = function (path, reason) {
        var resolved = path !== null ? Promise.resolve(path) : fetchStatePath()
        return resolved.then(function (target) {
          if (target === null || target === '') {
            showHint('暂未取到路径' + (typeof reason === 'string' && reason !== '' ? '（' + reason + '）' : ''))
            return
          }
          return copyPathText(target).then(function (copied) {
            showHint(copied ? '已复制路径：' + target : '复制失败，请手动选择路径：' + target)
          })
        })
      }

      var reveal = function () {
        if (busy === true) return
        setBusy(true)
        var body = { target: props.target === 'evidence' ? 'evidence' : 'state' }
        if (currentSessionId !== null && currentSessionId !== '') body.sessionId = currentSessionId
        fetch(apiUrl('reveal'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
          .then(function (response) {
            if (!response.ok) throw new Error('reveal ' + response.status)
            return response.json()
          })
          .then(function (result) {
            var payload = result === null || result === undefined ? {} : result
            var read = function (key) {
              return typeof payload[key] === 'string' && payload[key] !== '' ? payload[key] : null
            }
            // Newer hosts name the exact file they revealed; pointing the copy
            // fallback at that file beats handing the user a workspace folder.
            var pagePath = read('pagePath')
            var prdPath = read('prdPath')
            var ordered = props.prefer === 'page' ? [pagePath, prdPath] : [prdPath, pagePath]
            var specific = ordered[0] !== null ? ordered[0] : ordered[1]
            var path = specific !== null ? specific : read('path')
            if (payload.revealed === true && path !== null) {
              showHint('已打开：' + path)
              return undefined
            }
            return copyPath(path, typeof payload.reason === 'string' ? payload.reason : '')
          })
          .catch(function () {
            // 404 means the Host half predates this button; a network failure
            // behaves the same, and health still knows where the file lives.
            return copyPath(null, '')
          })
          .then(
            function () { setBusy(false) },
            function () { setBusy(false) },
          )
      }

      return h(
        'span',
        { className: 'pw-revealwrap' },
        h(
          'button',
          {
            className: 'pw-btn',
            type: 'button',
            'data-pw-reveal': props.target === 'evidence' ? 'evidence' : 'state',
            title: typeof props.title === 'string' && props.title !== '' ? props.title : '在文件管理器中显示该工作区的索引文件（index.json，页面与 PRD 分文件存放）',
            disabled: busy,
            onClick: reveal,
          },
          typeof props.label === 'string' && props.label !== '' ? props.label : '📁 位置',
        ),
        hint === null
          ? null
          : h(
              'span',
              {
                className: 'pw-pathhint',
                'data-align': props.align === 'right' ? 'right' : 'left',
                'data-fading': fading ? '1' : undefined,
                role: 'status',
                'aria-live': 'polite',
              },
              hint,
            ),
      )
    }

    function Canvas(props) {
      var state = props.state
      var route = props.route
      var frameRef = useRef(null)
      var dragRef = useRef(null)
      var treeOpenRef = useRef(false)
      treeOpenRef.current = Boolean(props.treeOpen)
      var canvasRef = useRef(null)
      var marqueeRef = useRef(null)
      var dragPair = useState(false)
      var dragging = dragPair[0]
      var setDragging = dragPair[1]
      var endDragRef = useRef(null)
      var marqueePair = useState(null)
      var marquee = marqueePair[0]
      var setMarquee = marqueePair[1]
      var viewState = useStore(view)
      // Read the latest autoFit inside the ResizeObserver without re-running its
      // effect: a manual zoom must survive a container resize.
      var autoFitRef = useRef(viewState.autoFit !== false)
      autoFitRef.current = viewState.autoFit !== false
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
      var captureSeq = useRef(0)
      var pendingCapture = useRef(null)
      if (pendingCapture.current === null) pendingCapture.current = {}
      var capturingPair = useState(false)
      var capturing = capturingPair[0]
      var setCapturing = capturingPair[1]
      var captureErrorPair = useState(null)
      var captureError = captureErrorPair[0]
      var setCaptureError = captureErrorPair[1]

      /**
       * Ask the frame to rasterise one region of the prototype. The bridge runs
       * html2canvas inside the frame (it owns the document), so this side only
       * posts the rectangle and waits for the PNG data URL.
       */
      var captureRegion = useCallback(function (rect) {
        return new Promise(function (resolve, reject) {
          var frame = frameRef.current
          if (frame === null || frame.contentWindow === null) {
            reject(new Error('原型还没加载完，稍后再试'))
            return
          }
          captureSeq.current += 1
          var id = 'cap-' + captureSeq.current
          var timer = setTimeout(function () {
            delete pendingCapture.current[id]
            reject(new Error('截图超时：原型里可能有跨域图片，浏览器不允许读取像素'))
          }, 20000)
          pendingCapture.current[id] = function (payload) {
            clearTimeout(timer)
            delete pendingCapture.current[id]
            if (payload.ok === true && typeof payload.dataUrl === 'string' && payload.dataUrl.indexOf('data:image/png;base64,') === 0) {
              resolve(payload)
              return
            }
            reject(new Error(typeof payload.error === 'string' && payload.error !== '' ? payload.error : '截图失败'))
          }
          frame.contentWindow.postMessage(
            {
              __pw: 1,
              type: 'snapshot',
              id: id,
              rect: {
                x: Math.round(rect.x),
                y: Math.round(rect.y),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              },
              scale: Math.min(2, Math.max(1, Number(window.devicePixelRatio) || 1)),
              src: new URL('/prototype-workbench/vendor/html2canvas.min.js', document.baseURI).href,
            },
            '*',
          )
        })
      }, [])

      /** Capture the current region, store the PNG next to the document, link it. */
      var snapshotRegion = function (sectionId) {
        if (viewState.region === null || capturing === true) return
        setCaptureError(null)
        setCapturing(true)
        captureRegion(viewState.region)
          .then(function (result) {
            return fetch(apiUrl('evidence'), {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                dataUrl: result.dataUrl,
                width: result.width,
                height: result.height,
                sessionId: currentSessionId,
              }),
            }).then(function (response) {
              return response.json().then(function (payload) {
                if (!response.ok || payload.ok !== true) {
                  throw new Error(payload && payload.error ? payload.error : '保存截图失败（HTTP ' + response.status + '）')
                }
                return payload
              })
            })
          })
          .then(function (payload) {
            setCapturing(false)
            if (typeof props.onAttachSnapshot === 'function') {
              props.onAttachSnapshot(sectionId, payload.url, viewState.region, payload.width, payload.height)
            }
          })
          .catch(function (error) {
            setCapturing(false)
            setCaptureError(String(error && error.message ? error.message : error))
          })
      }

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
            // Only the auto-fit view tracks the container; a user zoom stays put.
            if (autoFitRef.current === false) return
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
            var frame = frameRef.current
            if (frame === null || event.source !== frame.contentWindow) return
            // The prototype frame is sandboxed without `allow-same-origin`, so its
            // messages carry the opaque origin `'null'`; a frame that does keep
            // same-origin reports `location.origin`. No single fixed origin covers
            // both, and `event.source` already binds the message to this frame.
            if (event.origin !== 'null' && event.origin !== location.origin) return
            var data = event.data
            if (data === null || typeof data !== 'object' || data.__pw !== 1) return
            if (data.type === 'snapshot') {
              var waiter = pendingCapture.current[data.id]
              if (typeof waiter === 'function') waiter(data)
              return
            }
            if (data.type === 'navigate') {
              if (typeof data.slug === 'string' && data.slug.length <= 200 && typeof props.onNavigate === 'function') {
                props.onNavigate(data.slug)
              }
              return
            }
            if (data.type !== 'picked' && data.type !== 'hover') return
            if (data.type === 'hover') {
              var hoverBox = data.box
              if (hoverBox === null || typeof hoverBox !== 'object') return
              if (![hoverBox.left, hoverBox.top, hoverBox.width, hoverBox.height].every(function (part) { return typeof part === 'number' && Number.isFinite(part) && Math.abs(part) <= 1000000 })) return
              setView({ hover: { selector: typeof data.selector === 'string' ? data.selector.slice(0, 400) : '', box: { left: hoverBox.left, top: hoverBox.top, width: hoverBox.width, height: hoverBox.height } } })
              return
            }
            if (typeof data.selector !== 'string' || data.selector.length === 0 || data.selector.length > 2000) return
            if (typeof data.tag !== 'string' || data.tag.length > 100) return
            var label = typeof data.label === 'string' ? data.label.slice(0, 90) : ''
            var elementId = typeof data.id === 'string' ? data.id.slice(0, 200) : ''
            var attrs = null
            if (data.attrs !== null && typeof data.attrs === 'object') {
              attrs = {}
              Object.keys(data.attrs).slice(0, 16).forEach(function (key) {
                if (typeof key === 'string' && key.length <= 40 && typeof data.attrs[key] === 'string') {
                  attrs[key] = data.attrs[key].slice(0, 90)
                }
              })
            }
            var box = null
            if (data.box && typeof data.box === 'object') {
              var candidate = data.box
              if ([candidate.left, candidate.top, candidate.width, candidate.height].every(function (part) { return typeof part === 'number' && Number.isFinite(part) && Math.abs(part) <= 1000000 })) {
                box = { left: candidate.left, top: candidate.top, width: candidate.width, height: candidate.height }
              }
            }
            props.onPick({ selector: data.selector, tag: data.tag, label: label, id: elementId, attrs: attrs, box: box })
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

      /** Publish the PRD → canvas focus channel; the bridge scrolls and highlights. */
      useEffect(
        function () {
          var send = function (selector) {
            if (typeof selector !== 'string' || selector === '' || selector.length > 2000) return
            var frame = frameRef.current
            if (frame === null || frame.contentWindow === null) return
            frame.contentWindow.postMessage({ __pw: 1, type: 'focus', selector: selector }, '*')
          }
          focusFrame = send
          return function () {
            // Clear only when nothing newer took over the channel.
            if (focusFrame === send) focusFrame = function () {}
          }
        },
        [],
      )

      var beginDrag = function (event, kind) {
        event.preventDefault()
        event.stopPropagation()
        if (dragRef.current !== null) return
        dragRef.current = {
          kind: kind,
          startX: event.clientX,
          startY: event.clientY,
          offsetX: offset.x,
          offsetY: offset.y,
          width: size.width,
          height: size.height,
        }
        setDragging(true)
        endDragRef.current = trackPointer(
          function (moveEvent) {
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
          },
          function () {
            dragRef.current = null
            endDragRef.current = null
            setDragging(false)
          },
        )
      }

      var srcDoc = useMemo(
        function () {
          return withBridge(route.html)
        },
        [route.html, props.reloadNonce],
      )

      var pageBox = function (box) {
        return {
          left: (offset.x + box.left) * zoom + 'px',
          top: (offset.y + 26 + box.top) * zoom + 'px',
          width: Math.max(1, box.width * zoom) + 'px',
          height: Math.max(1, box.height * zoom) + 'px',
        }
      }

      /**
       * Canvas-level gestures. Capture phase on the canvas keeps the host's own
       * column splitters from claiming the drag, and keeps the marquee on the
        * workbench surface instead of inside the prototype document.
       */
      useEffect(
        function () {
          var el = canvasRef.current
          if (el === null) return
          var isControl = function (target) {
            return (
              target !== null &&
              target.nodeType === 1 &&
              target.closest('.pw-region-actions, .pw-actionbar, .pw-handle, .pw-objbar, .pw-routebar, .pw-tree, button, input, textarea, select, option, a') !== null
            )
          }
          /**
           * One press, two outcomes: a press that never moves picks the element
           * under the cursor, a press that travels draws a region. Both start on
           * the workbench surface, never inside the prototype document, so the
           * frame cannot swallow the gesture.
           */
          var startSelect = function (event) {
            var bounds = el.getBoundingClientRect()
            var start = { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
            var current = { x: start.x, y: start.y, width: 0, height: 0 }
            var moved = false
            var cancelled = false
            var lastProbe = 0
            var onEscape = function (keyEvent) {
              if (keyEvent.key === 'Escape') cancelled = true
            }
            var probe = function (canvasX, canvasY, kind) {
              var pageX = canvasX / zoom - offset.x
              var pageY = canvasY / zoom - offset.y - 26
              if (pageX < 0 || pageY < 0 || pageX > size.width || pageY > size.height) return
              var frame = frameRef.current
              if (frame === null || frame.contentWindow === null) return
              frame.contentWindow.postMessage({ __pw: 1, type: kind, x: pageX, y: pageY }, '*')
            }
            var move = function (moveEvent) {
              var x = moveEvent.clientX - bounds.left
              var y = moveEvent.clientY - bounds.top
              if (!moved && Math.abs(x - start.x) + Math.abs(y - start.y) > 3) {
                moved = true
                setDragging(true)
              }
              if (!moved) {
                var hoverNow = Date.now()
                if (hoverNow - lastProbe > 90) {
                  lastProbe = hoverNow
                  probe(x, y, 'marquee')
                }
                return
              }
              current = {
                x: Math.min(start.x, x),
                y: Math.min(start.y, y),
                width: Math.abs(x - start.x),
                height: Math.abs(y - start.y),
              }
              setMarquee(current)
            }
            var up = function () {
              window.removeEventListener('keydown', onEscape, true)
              setMarquee(null)
              setDragging(false)
              endDragRef.current = null
              if (cancelled) return
              if (!moved) {
                probe(current.x, current.y, 'marquee-end')
                return
              }
              if (current.width < 4 || current.height < 4) {
                // A press that crossed the click threshold but never grew into a
                // real region is still a pick, not a dead press.
                probe(current.x + current.width / 2, current.y + current.height / 2, 'marquee-end')
                return
              }
              var left = current.x / zoom - offset.x
              var top = current.y / zoom - offset.y - 26
              var right = left + current.width / zoom
              var bottom = top + current.height / zoom
              var x0 = Math.max(0, Math.min(size.width, left))
              var y0 = Math.max(0, Math.min(size.height, top))
              var x1 = Math.max(0, Math.min(size.width, right))
              var y1 = Math.max(0, Math.min(size.height, bottom))
              if (x1 - x0 < 2 || y1 - y0 < 2) return
              setView({
                region: { x: Math.round(x0), y: Math.round(y0), width: Math.round(x1 - x0), height: Math.round(y1 - y0) },
                selection: null,
                hover: null,
              })
            }
            window.addEventListener('keydown', onEscape, true)
            probe(start.x, start.y, 'marquee')
            endDragRef.current = trackPointer(move, up)
          }
          var onDown = function (event) {
            if (event.button !== 0) return
            if (dragRef.current !== null || endDragRef.current !== null) {
              // Finalise the stale gesture, then keep handling this press: the
              // release that never arrived must not swallow the next click.
              if (endDragRef.current !== null) endDragRef.current()
              dragRef.current = null
              setDragging(false)
            }
            if (isControl(event.target)) return
            if (event.target !== null && event.target.nodeType === 1 && event.target.classList.contains('pw-surface')) {
              event.preventDefault()
              event.stopPropagation()
              startSelect(event)
              return
            }
            if (event.target !== el) return
            event.stopPropagation()
            if (treeOpenRef.current) {
              if (typeof props.onTreeOpenChange === 'function') props.onTreeOpenChange(false)
              return
            }
            beginDrag(event, 'pan')
          }
          var onWheel = function (event) {
            event.preventDefault()
            event.stopPropagation()
            var bounds = el.getBoundingClientRect()
            var cursorX = event.clientX - bounds.left
            var cursorY = event.clientY - bounds.top
            var factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
            var next = Math.min(3, Math.max(0.1, zoom * factor))
            if (Math.abs(next - zoom) < 0.001) return
            setView({ zoom: Number(next.toFixed(3)), autoFit: false })
            setOffset({
              x: cursorX / next - (cursorX / zoom - offset.x),
              y: cursorY / next - (cursorY / zoom - offset.y),
            })
          }
          var onKey = function (keyEvent) {
            if (keyEvent.key === 'Escape' && mode !== 'off') setView({ mode: 'off', region: null, hover: null })
          }
          // Wheel anywhere in the left column zooms; the route tree keeps its own scroll.
          var wheelHost = el.parentElement !== null ? el.parentElement : el
          var onHostWheel = function (event) {
            if (event.target !== null && typeof event.target.closest === 'function' && event.target.closest('.pw-route-tree') !== null) return
            onWheel(event)
          }
          el.addEventListener('pointerdown', onDown, true)
          el.addEventListener('wheel', onWheel, { passive: false })
          wheelHost.addEventListener('wheel', onHostWheel, { passive: false })
          window.addEventListener('keydown', onKey)
          return function () {
            el.removeEventListener('pointerdown', onDown, true)
            el.removeEventListener('wheel', onWheel)
            wheelHost.removeEventListener('wheel', onHostWheel)
            window.removeEventListener('keydown', onKey)
          }
        },
        [mode, zoom, offset.x, offset.y, size.width, size.height],
      )

      useEffect(
        function () {
          return function () {
            if (endDragRef.current !== null) endDragRef.current()
          }
        },
        [],
      )

      var belowBar = function (box) {
        if (box === null || box === undefined) return undefined
        return {
          left: (offset.x + box.left) * zoom + 'px',
          top: (offset.y + 26 + box.top + box.height) * zoom + 8 + 'px',
        }
      }

      var hoverBox = viewState.hover !== null && viewState.hover.box ? viewState.hover.box : null
      var selectedBox = viewState.selection !== null && viewState.selection.box ? viewState.selection.box : null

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
              'data-primary': mode === 'select' ? '1' : undefined,
              onClick: function () {
                setView({ mode: mode === 'select' ? 'off' : 'select', region: null, hover: null, selection: null })
              },
              title: '选取：单击选中元素，按住拖拽框选区域；按 Esc 退出后可在原型里直接操作',
            },
            mode === 'select' ? '选取中' : '选取',
          ),
          h(
            'button',
            {
              className: 'pw-btn',
              title: '缩小（也可以在画布上滚动滚轮）',
              'aria-label': '缩小画布',
              onClick: function () {
                setView({ zoom: Math.max(0.1, Number((zoom - 0.1).toFixed(2))), autoFit: false })
              },
            },
            '−',
          ),
          h('span', { className: 'pw-badge' }, Math.round(zoom * 100) + '%'),
          h(
            'button',
            {
              className: 'pw-btn',
              title: '放大（也可以在画布上滚动滚轮）',
              'aria-label': '放大画布',
              onClick: function () {
                setView({ zoom: Math.min(3, Number((zoom + 0.1).toFixed(2))), autoFit: false })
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
          h('span', { className: 'pw-sizeedit', title: '输入数字精确设置原型视口' },
            h('input', {
              type: 'number',
              className: 'pw-num',
              min: 160,
              max: 6000,
              step: 1,
              value: String(route.width),
              'aria-label': '原型宽度',
              onChange: function (event) {
                var value = Math.round(Number(event.target.value))
                if (!isFinite(value) || value < 160 || value > 6000) return
                if (value !== route.width) props.onResizeRoute({ width: value, height: route.height })
              },
            }),
            h('span', { className: 'pw-badge' }, '×'),
            h('input', {
              type: 'number',
              className: 'pw-num',
              min: 120,
              max: 6000,
              step: 1,
              value: String(route.height),
              'aria-label': '原型高度',
              onChange: function (event) {
                var value = Math.round(Number(event.target.value))
                if (!isFinite(value) || value < 120 || value > 6000) return
                if (value !== route.height) props.onResizeRoute({ width: route.width, height: value })
              },
            }),
            h('span', { className: 'pw-badge' }, 'px'),
          ),
        ),
        h(
          'div',
          {
            className: 'pw-canvas',
            ref: canvasRef,
            'data-mode': mode,
            'data-dragging': dragging ? '1' : undefined,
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
              viewState.region !== null
                ? h('div', { className: 'pw-region', style: { left: viewState.region.x + 'px', top: viewState.region.y + 26 + 'px', width: viewState.region.width + 'px', height: viewState.region.height + 'px' } })
                : null,
            ),
          ),
          hoverBox !== null && (viewState.selection === null || viewState.hover === null || viewState.selection.selector !== viewState.hover.selector)
            ? h('div', { className: 'pw-hoverbox', style: pageBox(hoverBox) })
            : null,
          selectedBox !== null
            ? h(
                'div',
                { className: 'pw-select', style: pageBox(selectedBox) },
                h('span', { className: 'pw-selectlabel' }, viewState.selection.selector),
              )
            : null,
          mode === 'select'
            ? h('div', { className: 'pw-surface', style: pageBox({ left: 0, top: 0, width: size.width, height: size.height }) })
            : null,
          marquee !== null
            ? h('div', { className: 'pw-marquee', style: { left: marquee.x + 'px', top: marquee.y + 'px', width: marquee.width + 'px', height: marquee.height + 'px' } })
            : null,
          viewState.region !== null
            ? h(
                'div',
                {
                  className: 'pw-region-actions pw-actionbar',
                  style: { left: (offset.x + viewState.region.x) * zoom + 'px', top: (offset.y + 26 + viewState.region.y + viewState.region.height) * zoom + 8 + 'px' },
                  onMouseDown: function (event) {
                    event.stopPropagation()
                  },
                },
                h(
                  'button',
                  {
                    className: 'pw-btn',
                    'data-primary': '1',
                    onClick: function () {
                      if (typeof props.onSendRegion === 'function') props.onSendRegion(viewState.region)
                    },
                    title: '把区域坐标与命中的 PRD 条款写进原生草稿（含同步更新要求）',
                  },
                  '发给模型',
                ),
                h(
                  'button',
                  {
                    className: 'pw-btn',
                    onClick: function () {
                      if (typeof props.onDraftRegion === 'function') props.onDraftRegion(viewState.region)
                    },
                    title: '仅将所选区域坐标写入原生聊天草稿，不含截图、不发送',
                  },
                  '加入对话草稿（仅坐标）',
                ),
                h(
                  'select',
                  {
                    className: 'pw-sectionselect',
                    value: route.prd.some(function (item) { return item.id === viewState.focusedPrdId }) ? viewState.focusedPrdId : '',
                    'aria-label': '选择区域证据要附加的 PRD 章节',
                    onChange: function (event) {
                      setView({ focusedPrdId: event.target.value || null })
                    },
                  },
                  h('option', { value: '' }, route.prd.length === 0 ? '请先创建 PRD 章节' : '选择需求点…'),
                  route.prd.map(function (item) { return h('option', { key: item.id, value: item.id }, item.title) }),
                ),
                h(
                  'button',
                  {
                    className: 'pw-btn',
                    disabled: !route.prd.some(function (item) { return item.id === viewState.focusedPrdId }),
                    onClick: function () {
                      var target = route.prd.find(function (item) { return item.id === viewState.focusedPrdId })
                      if (target && typeof props.onAttachRegion === 'function') props.onAttachRegion(target.id, viewState.region)
                    },
                    title: '将坐标作为区域证据附加到所选 PRD 章节',
                  },
                  '附加到需求点',
                ),
                h(
                  'button',
                  {
                    className: 'pw-btn',
                    disabled: capturing === true || !route.prd.some(function (item) { return item.id === viewState.focusedPrdId }),
                    onClick: function () {
                      if (route.prd.some(function (item) { return item.id === viewState.focusedPrdId })) snapshotRegion(viewState.focusedPrdId)
                    },
                    title: '把选中的原型区域截成 PNG，存进所选需求点（Markdown 图片）',
                  },
                  capturing === true ? '截图中…' : '截图到需求点',
                ),
                captureError !== null ? h('span', { className: 'pw-actionerror', title: captureError }, '截图失败') : null,
                h('button', { className: 'pw-btn', onClick: function () { setView({ region: null }) } }, '取消'),
              )
            : null,
          viewState.region === null && selectedBox !== null
            ? h(
                'div',
                {
                  className: 'pw-actionbar pw-selectbar',
                  style: belowBar(selectedBox),
                  onMouseDown: function (event) {
                    event.stopPropagation()
                  },
                },
                h('span', { className: 'pw-actionlabel', title: viewState.selection.selector }, viewState.selection.selector),
                h(
                  'button',
                  {
                    className: 'pw-btn',
                    'data-primary': '1',
                    onClick: function () {
                      if (typeof props.onSendToModel === 'function') props.onSendToModel()
                    },
                    title: '把元素标识与命中的 PRD 条款写进原生草稿（含同步更新要求）',
                  },
                  '发给模型',
                ),
                h('button', { className: 'pw-btn', onClick: function () { setView({ selection: null, hover: null }) } }, '取消'),
              )
            : null,
          h('div', {
            className: 'pw-handle',
            title: '拖拽调整画布对象尺寸',
            style: {
              left: (offset.x + size.width) * zoom - 7 + 'px',
              top: (offset.y + 26 + size.height) * zoom - 7 + 'px',
            },
            onMouseDown: function (event) {
              beginDrag(event, 'resize')
            },
          }),
        ),
      )
    }

    /** Right column: the PRD as one editable Markdown document. */
    /**
     * PRD pane. Renders the document as Markdown (headings, lists, code), and
     * lets any block be edited in place: click a block to get a raw textarea for
     * exactly that slice, blur or ⌘/Ctrl+Enter to write it back. A 「源码」 toggle
     * exposes the whole document for bulk edits.
     */
    /** Escape text for embedding in generated HTML. */
    function escapeAngle(value) {
      return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    }

    /** Markdown → the HTML Quill expects. Structure only; styling comes from CSS. */
    function markdownToEditorHtml(markdown) {
      return markdownBlocks(markdown)
        .map(function (block) {
          var raw = block.raw
          if (/^h[1-6]$/.test(block.kind)) {
            var level = Number(block.kind.slice(1))
            return '<h' + level + '>' + markdownInline(raw.replace(/^#{1,6}[ \t]+/, '')) + '</h' + level + '>'
          }
          if (block.kind === 'code') {
            var body = raw.replace(/^\s*```[^\n]*\n?/, '').replace(/\n?\s*```\s*$/, '')
            return '<pre>' + escapeAngle(body) + '</pre>'
          }
          if (block.kind === 'quote') {
            return (
              '<blockquote>' +
              raw
                .split('\n')
                .map(function (line) {
                  return markdownInline(line.replace(/^\s*>\s?/, ''))
                })
                .join('<br>') +
              '</blockquote>'
            )
          }
          if (block.kind === 'hr') return '<hr>'
          if (block.kind === 'list') {
            var ordered = /^\s*\d+[.)]\s/.test(raw)
            var items = raw
              .split('\n')
              .map(function (line) {
                return line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
              })
              .filter(function (line) {
                return line.trim() !== ''
              })
            var tag = ordered ? 'ol' : 'ul'
            return (
              '<' + tag + '>' +
              items.map(function (item) { return '<li>' + markdownInline(item) + '</li>' }).join('') +
              '</' + tag + '>'
            )
          }
          return '<p>' + markdownInline(raw) + '</p>'
        })
        .join('')
    }

    /** HTML from the editor → Markdown, keeping this plugin's Markdown dialect. */
    var turndownService = null
    function htmlToMarkdown(html) {
      if (typeof window.TurndownService !== 'function') throw new Error('富文本转换器未加载')
      if (turndownService === null) {
        turndownService = new window.TurndownService({
          headingStyle: 'atx',
          hr: '---',
          bulletListMarker: '-',
          codeBlockStyle: 'fenced',
          emDelimiter: '*',
          strongDelimiter: '**',
        })
        turndownService.keep(['del'])
        // Quill's code block is a stack of divs, not <pre><code>; convert it back
        // to a fenced block so the document stays plain Markdown.
        // A <pre> that Quill kept as-is (no inner <code>) still has to come back
        // as a fenced block, otherwise the code text would merge into a paragraph.
        turndownService.addRule('plainPre', {
          filter: function (node) {
            return node.nodeName === 'PRE' && !(node.firstChild !== null && node.firstChild.nodeName === 'CODE')
          },
          replacement: function (content, node) {
            return '\n\n\`\`\`\n' + node.textContent.replace(/\n+$/, '') + '\n\`\`\`\n\n'
          },
        })
        turndownService.addRule('quillCodeBlock', {
          filter: function (node) {
            return node.nodeName === 'DIV' && node.classList !== undefined && node.classList.contains('ql-code-block-container')
          },
          replacement: function (content, node) {
            var lines = []
            Array.prototype.forEach.call(node.querySelectorAll('.ql-code-block'), function (line) {
              lines.push(line.textContent)
            })
            if (lines.length === 0) lines.push('')
            return '\n\n\`\`\`\n' + lines.join('\n') + '\n\`\`\`\n\n'
          },
        })
      }
      // Quill stores every list as <ol> and distinguishes the style on the <li>
      // (data-list="bullet" / "ordered"). Turndown only looks at the parent tag,
      // so a bullet list would come back as 1. 2. 3. and the document would
      // degrade on every save. Flip those containers to <ul> first.
      var normalised = String(html || '').replace(/<ol>([\s\S]*?)<\/ol>/g, function (whole, inner) {
        return /<li[^>]*data-list="(?:bullet|checked|unchecked)"/.test(inner) ? '<ul>' + inner + '</ul>' : whole
      })
      var markdown = turndownService.turndown(normalised)
      // Turndown pads list markers; this document is edited by humans, so keep
      // one space after the bullet.
      return markdown
        .replace(/^(\s*)([-*+])\s{2,}/gm, '$1$2 ')
        .replace(/^(\s*)(\d+)[.)]\s{2,}/gm, '$1$2. ')
        .replace(/\n{3,}/g, '\n\n')
    }

    /** Load the bundled editor assets once; fall back to the CDN if absent. */
    var vendorPromise = null
    function loadVendor() {
      if (vendorPromise !== null) return vendorPromise
      var base = new URL('/prototype-workbench/vendor/', document.baseURI).href
      var loadScript = function (url, fallback) {
        return new Promise(function (resolve, reject) {
          var script = document.createElement('script')
          script.src = url
          script.async = true
          script.onload = function () {
            resolve(true)
          }
          script.onerror = function () {
            script.remove()
            if (!fallback) {
              reject(new Error('无法加载 ' + url))
              return
            }
            loadScript(fallback, null).then(resolve, reject)
          }
          document.head.appendChild(script)
        })
      }
      var link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = base + 'quill.snow.css'
      link.onerror = function () {
        var cdn = document.createElement('link')
        cdn.rel = 'stylesheet'
        cdn.href = 'https://cdn.jsdelivr.net/npm/quill@2.0.3/dist/quill.snow.css'
        document.head.appendChild(cdn)
      }
      document.head.appendChild(link)
      vendorPromise = loadScript(base + 'quill.js', 'https://cdn.jsdelivr.net/npm/quill@2.0.3/dist/quill.js')
        .then(function () {
          return loadScript(base + 'turndown.js', 'https://cdn.jsdelivr.net/npm/turndown@7.2.0/dist/turndown.js')
        })
        .then(function () {
          return { Quill: window.Quill }
        })
        .catch(function (error) {
          vendorPromise = null
          throw error
        })
      return vendorPromise
    }

    /** Quill wrapper: edits HTML, reports Markdown through onChange. */
    /**
     * Drop the 「锚点：」 lines from a Markdown body. The editor shows rules, not
     * plumbing; the selectors are rendered as chips in the link rail instead.
     * @param {string} markdown - document text.
     * @returns {string} text without anchor lines.
     */
    function stripAnchorLines(markdown) {
      if (typeof markdown !== 'string') return ''
      return markdown
        .split('\n')
        .filter(function (line) { return !/^[ \t]*锚点[：:]/.test(line) })
        .join('\n')
    }

    /**
     * Structural fingerprint of a PRD body. Used to refuse a write that would
     * "腰斩" the document: a rich-text round trip that loses most bullets or
     * headings is a renderer fault, not an edit, and it used to be saved
     * silently with no way back.
     * @param {string} markdown - document text.
     * @returns {{ bullets: number, headings: number, chars: number, lines: number }} counts.
     */
    function structureProfile(markdown) {
      var text = typeof markdown === 'string' ? markdown : ''
      var lines = text.split('\n')
      var profile = { bullets: 0, headings: 0, chars: 0, lines: 0 }
      for (var i = 0; i < lines.length; i += 1) {
        var line = lines[i]
        if (line.trim() === '') continue
        profile.lines += 1
        if (/^\s*[-*+]\s+/.test(line)) profile.bullets += 1
        if (/^\s*#{2,4}\s+/.test(line)) profile.headings += 1
        profile.chars += line.trim().length
      }
      return profile
    }

    /**
     * Did `after` lose a large share of what `before` carried?
     * @param {string} before - text as last saved.
     * @param {string} after - text about to be saved.
     * @returns {{ bullets: [number, number], headings: [number, number], chars: [number, number] } | null} loss, or null.
     */
    function structureRegression(before, after) {
      var a = structureProfile(before)
      var b = structureProfile(after)
      var bulletsLost = a.bullets >= 6 && b.bullets < Math.ceil(a.bullets * 0.6)
      var headingsLost = a.headings >= 4 && b.headings < Math.ceil(a.headings * 0.6)
      var textLost = a.chars >= 400 && b.chars < Math.ceil(a.chars * 0.5)
      if (!bulletsLost && !headingsLost && !textLost) return null
      return { bullets: [a.bullets, b.bullets], headings: [a.headings, b.headings], chars: [a.chars, b.chars] }
    }

    /** Human sentence for a refused save. */
    function describeRegression(loss) {
      var parts = []
      if (loss.bullets[0] !== loss.bullets[1]) parts.push('无序列表 ' + loss.bullets[0] + ' → ' + loss.bullets[1] + ' 条')
      if (loss.headings[0] !== loss.headings[1]) parts.push('标题 ' + loss.headings[0] + ' → ' + loss.headings[1] + ' 个')
      parts.push('正文 ' + loss.chars[0] + ' → ' + loss.chars[1] + ' 字')
      return parts.join('、')
    }

    /**
     * Put the saved bindings back onto freshly parsed sections. Matching is by
     * title, because the Markdown file is the only source of truth: a clause
     * renamed in the editor is a new clause and starts unbound.
     * @param {object[]} sections - sections parsed from the edited text.
     * @param {object[]} previous - sections as last saved.
     * @returns {object[]} sections carrying their anchors.
     */
    function mergeAnchors(sections, previous) {
      if (!Array.isArray(sections)) return []
      var saved = Array.isArray(previous) ? previous : []
      return sections.map(function (section) {
        var match = null
        for (var i = 0; i < saved.length; i += 1) {
          if (saved[i] !== null && typeof saved[i] === 'object' && saved[i].title === section.title) {
            match = saved[i]
            break
          }
        }
        var anchors = match !== null && Array.isArray(match.anchors) ? match.anchors.slice() : []
        return Object.assign({}, section, { anchors: anchors })
      })
    }

    /** Which selector does a click inside an 「锚点：」 line point at? */
    function anchorSelectorAt(text, offset) {
      var match = /^[ \t]*锚点[：:][ \t]*(.+)$/.exec(text)
      if (match === null) return null
      var start = text.indexOf(match[1])
      var tokens = []
      var re = /[^,，、]+/g
      var hit = null
      while ((hit = re.exec(match[1])) !== null) {
        var value = hit[0].trim()
        if (value === '') continue
        tokens.push({ value: value, start: start + hit.index, end: start + hit.index + hit[0].length })
      }
      if (tokens.length === 0) return null
      for (var i = 0; i < tokens.length; i += 1) {
        if (offset >= tokens[i].start && offset <= tokens[i].end) return tokens[i].value
      }
      return tokens[0].value
    }

    /** Character offset of the caret inside a block, or -1 when it cannot be resolved. */
    function caretOffsetInBlock(block, event) {
      var range = null
      if (typeof document.caretRangeFromPoint === 'function') {
        range = document.caretRangeFromPoint(event.clientX, event.clientY)
      } else if (typeof document.caretPositionFromPoint === 'function') {
        var position = document.caretPositionFromPoint(event.clientX, event.clientY)
        if (position !== null && position !== undefined) {
          range = document.createRange()
          try {
            range.setStart(position.offsetNode, position.offset)
            range.collapse(true)
          } catch (error) {
            range = null
          }
        }
      }
      if (range === null || !block.contains(range.startContainer)) return -1
      var pre = document.createRange()
      pre.selectNodeContents(block)
      try {
        pre.setEnd(range.startContainer, range.startOffset)
      } catch (error) {
        return -1
      }
      return pre.toString().length
    }

    function PrdRichEditor(props) {
      var hostRef = useRef(null)
      var statusPair = useState('loading')
      var status = statusPair[0]
      var setStatus = statusPair[1]
      var changeRef = useRef(props.onChange)
      changeRef.current = props.onChange
      var propsOnFocusAnchor = useRef(props.onFocusAnchor)
      propsOnFocusAnchor.current = props.onFocusAnchor
      var propsOnFocusSection = useRef(props.onFocusSection)
      propsOnFocusSection.current = props.onFocusSection
      /** The live Quill instance; null until the vendor bundle resolves. */
      var quillRef = useRef(null)
      /**
       * Markdown the editor currently displays. While the user types the editor
       * is the source of truth, so the incoming prop is compared against this
       * (never against itself) before it is allowed to replace the document.
       */
      var shownRef = useRef(typeof props.markdown === 'string' ? props.markdown : '')
      /** True while content is written programmatically; those changes are not edits. */
      var seedingRef = useRef(false)
      /**
       * Deadline (ms) until which a text-change is the echo of a programmatic
       * write rather than a keystroke. Quill 2 re-emits `setContents(..., 'silent')`
       * through its MutationObserver with source "user", and that event lands
       * after the synchronous guard above has been reset, so the flag alone was
       * never enough.
       */
      var programmaticUntilRef = useRef(0)
      /** Freshest prop value, readable from the async vendor loader. */
      var incomingRef = useRef(shownRef.current)
      incomingRef.current = typeof props.markdown === 'string' ? props.markdown : ''
      useEffect(
        function () {
          var alive = true
          var holder = hostRef.current
          if (holder === null) return undefined
          loadVendor()
            .then(function (lib) {
              if (!alive || holder === null) return
              var Quill = lib.Quill
              if (typeof Quill !== 'function') {
                setStatus('unavailable')
                return
              }
              holder.innerHTML = ''
              var quill = new Quill(holder, {
                theme: 'snow',
                placeholder: '用 ## 章节 分章，### 子节 写规则，#### 更细的点…',
                modules: {
                  toolbar: [
                    [{ header: [1, 2, 3, 4, false] }],
                    ['bold', 'italic', 'underline', 'strike'],
                    [{ list: 'ordered' }, { list: 'bullet' }],
                    ['blockquote', 'code-block'],
                    ['link'],
                    ['clean'],
                  ],
                },
              })
              quillRef.current = quill
              // Seed from the freshest prop, not the one captured when the
              // loader started: the pane may have been handed a new document.
              var initial = incomingRef.current
              seedingRef.current = true
              try {
                quill.root.innerHTML = markdownToEditorHtml(initial)
              } finally {
                seedingRef.current = false
              }
              shownRef.current = initial
              quill.on('text-change', function () {
                if (seedingRef.current) return
                // A programmatic write re-emits through the mutation observer as
                // "user" a moment later. Dropping that window is what keeps an
                // external update from being saved back as if the user typed it.
                if (programmaticUntilRef.current !== 0) {
                  if (Date.now() < programmaticUntilRef.current) return
                  programmaticUntilRef.current = 0
                }
                var html = quill.root.innerHTML
                var next = null
                try {
                  next = htmlToMarkdown(html)
                } catch (error) {
                  next = null
                }
                if (typeof next === 'string') shownRef.current = next
                if (changeRef.current) changeRef.current(html, typeof next === 'string' ? next : undefined)
              })
              setStatus('ready')
            })
            .catch(function () {
              if (alive) setStatus('unavailable')
            })
          return function () {
            alive = false
            quillRef.current = null
          }
        },
        [],
      )
      // A different document must replace what the editor shows: the pane is
      // remounted per route, an external write lands through the 2s poll, and a
      // flushed draft is canonicalised. Comparing with shownRef keeps the echo
      // of the user's own typing from rewriting the editor under the caret.
      useEffect(
        function () {
          var quill = quillRef.current
          if (quill === null) return
          var next = typeof props.markdown === 'string' ? props.markdown : ''
          if (next === shownRef.current) return
          // The echo of our own save carries no change once the anchor lines are
          // stripped. Rebuilding the DOM for it made Quill rewrite blocks and
          // emit a "user" text-change for content nobody edited, which was then
          // written back - the wipe in the field report.
          if (stripAnchorLines(next) === stripAnchorLines(shownRef.current)) return
          shownRef.current = next
          var html = markdownToEditorHtml(next)
          programmaticUntilRef.current = Date.now() + 1500
          try {
            quill.setContents(quill.clipboard.convert({ html: html, text: '' }), 'silent')
          } catch (error) {
            seedingRef.current = true
            try {
              quill.root.innerHTML = html
            } finally {
              seedingRef.current = false
            }
          }
        },
        [props.markdown],
      )

      return h(
        'div',
        { className: 'pw-richeditor' },
        h('div', { ref: hostRef, className: 'pw-quill' }),
        status === 'loading' ? h('div', { className: 'pw-mdhint' }, '正在载入富文本编辑器…') : null,
        status === 'unavailable'
          ? h('div', { className: 'pw-mdhint pw-mdhint-error' }, '富文本编辑器不可用（vendor 资源没加载到）。切到「源码」可以直接编辑 Markdown。')
          : null,
      )
    }

    /**
     * The only visible place where a PRD clause and canvas elements meet. A
     * clause with no chip is unbound; clicking a chip highlights the element,
     * the × unbinds it, and "绑定选中" writes the current canvas selection in.
     */
    function PrdLinkRail(props) {
      var route = props.route
      var selection = props.selection
      var selectedSelector = selection !== null && selection !== undefined && typeof selection.selector === 'string' ? selection.selector : ''
      var sections = Array.isArray(route.prd) ? route.prd : []
      var openPair = useState(false)
      var open = openPair[0]
      var setOpen = openPair[1]
      var count = 0
      sections.forEach(function (section) {
        if (Array.isArray(section.anchors)) count += section.anchors.length
      })
      var body = sections.length === 0
        ? h('div', { className: 'pw-linkempty' }, '还没有章节。')
        : sections.map(function (section) {
            var anchors = Array.isArray(section.anchors) ? section.anchors : []
            var isTarget = props.focusedId === section.id
            return h(
              'div',
              { key: section.id, className: 'pw-linkrow', 'data-focused': isTarget ? '1' : undefined },
              h(
                'span',
                { className: 'pw-linktitle', title: section.title },
                section.title,
              ),
              anchors.length === 0
                ? h('span', { className: 'pw-linkempty' }, '未绑定')
                : anchors.map(function (selector) {
                    return h(
                      'span',
                      { key: section.id + ':' + selector, className: 'pw-linkchip' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'pw-linkchip-label',
                          title: '在画布上高亮 ' + selector,
                          onClick: function () { focusFrame(selector) },
                        },
                        selector,
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'pw-linkchip-x',
                          'aria-label': '解绑 ' + selector,
                          title: '解绑',
                          onClick: function () {
                            if (typeof props.onLink === 'function') props.onLink({ sectionId: section.id, selectors: [selector], mode: 'remove' })
                          },
                        },
                        '×',
                      ),
                    )
                  }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'pw-linkadd',
                  disabled: selection === null || selection === undefined || selectedSelector === '',
                  title:
                    selectedSelector === ''
                      ? '先在画布上点选一个元素'
                      : '把 ' + selectedSelector + ' 绑定到「' + section.title + '」',
                  onClick: function () {
                    if (typeof props.onLink === 'function') props.onLink({ sectionId: section.id, selectors: [selectedSelector], mode: 'add' })
                  },
                },
                '+ 绑定选中',
              ),
            )
          })
      return h(
        'div',
        { className: 'pw-linkrail', role: 'group', 'aria-label': '章节与画布元素的绑定', 'data-open': open ? '1' : '0' },
        h(
          'button',
          {
            type: 'button',
            className: 'pw-linkrailhead',
            'aria-expanded': open ? 'true' : 'false',
            title: open ? '收起章节与联动' : '展开章节与联动',
            onClick: function () { setOpen(!open) },
          },
          h('span', { className: 'pw-linkrailchev', 'aria-hidden': 'true' }, svgIcon(open ? 'chevron-up' : 'chevron-down')),
          h('span', { className: 'pw-linkrailtitle' }, '章节与联动'),
          h('span', { className: 'pw-linkrailcount' }, count === 0 ? '未绑定' : count + ' 处绑定'),
          h('span', { className: 'pw-spacer' }),
          selection !== null && selection !== undefined
            ? h('span', { className: 'pw-linkrailhint' }, '画布已选中 ' + (selectedSelector || '区域'))
            : null,
        ),
        open ? h('div', { className: 'pw-linkrailbody' }, body) : null,
      )
    }

    function PrdPane(props) {
      var route = props.route
      var viewState = useStore(view)
      var srcPair = useState(stripAnchorLines(prdToMarkdown(route.prd)))
      var markdown = srcPair[0]
      var setMarkdown = srcPair[1]
      var dirtyRef = useRef(false)
      var panePair = useState('rich')
      var pane = panePair[0]
      var setPane = panePair[1]
      var errorPair = useState('')
      var error = errorPair[0]
      var setError = errorPair[1]
      var commitTimer = useRef(null)
      /** Text that was already refused once; saving it again is confirmation. */
      var confirmLossRef = useRef(null)
      var lastCommitted = useRef(stripAnchorLines(prdToMarkdown(route.prd)))
      var source = stripAnchorLines(prdToMarkdown(route.prd))
      /**
       * Newest buffer plus the route it belongs to. The pane is keyed by route
       * id, so switching routes unmounts it; this is what the cleanup flushes
       * while a draft is still inside the 600ms debounce window.
       */
      var draftRef = useRef(null)
      draftRef.current = { route: route, markdown: markdown }
      var saveRef = useRef(props.onSavePrd)
      saveRef.current = props.onSavePrd

      // A different route, or an outside write (an agent calling update_prd),
      // replaces the buffer; the echo of our own save must not reset the caret.
      useEffect(
        function () {
          if (source === lastCommitted.current) return
          lastCommitted.current = source
          setMarkdown(source)
          setError('')
        },
        [route.id, source],
      )

      // Route switching unmounts this pane (key = route.id). Never drop what the
      // user typed but did not save: write it back to the document it belongs to
      // before the next pane takes over. A buffer that cannot be split into
      // sections is left alone - the pane already showed that error while typing.
      useEffect(
        function () {
          return function () {
            if (commitTimer.current !== null) {
              clearTimeout(commitTimer.current)
              commitTimer.current = null
            }
            var draft = draftRef.current
            if (draft === null) return
            // Nothing typed and nothing pending: this is an unmount caused by an
            // autosave echo, not a draft to rescue. Flushing here used to write
            // the same text again and restart the whole save cycle.
            if (!dirtyRef.current) return
            if (draft.markdown === lastCommitted.current) return
            var sections
            try {
              sections = parsePrdMarkdown(draft.markdown, draft.route.prd)
            } catch (cause) {
              return
            }
            var canonical = stripAnchorLines(prdToMarkdown(sections))
            if (canonical === lastCommitted.current) return
            lastCommitted.current = canonical
            if (typeof saveRef.current === 'function') saveRef.current(draft.route.id, mergeAnchors(sections, draft.route.prd))
          }
        },
        [],
      )

      var commit = function (next, fromEditor) {
        var text = typeof next === 'string' ? next : markdown
        try {
          // A renderer or converter fault must never silently wipe a document.
          // This guard runs on EVERY entry point - the editor, source mode,
          // Ctrl+S, the 30s flush, addSection - because the bypassed paths were
          // exactly how a mangled round trip reached prd.md. The refuse is
          // one-shot: saving the same text again is treated as confirmation, and
          // the host keeps a .bak of the previous file.
          if (fromEditor !== 'force') {
            var regression = structureRegression(lastCommitted.current, text)
            if (regression !== null) {
              if (confirmLossRef.current !== text) {
                confirmLossRef.current = text
                throw new Error(
                  '已阻止保存：这次修改让内容结构大幅缩水（' + describeRegression(regression) + '），' +
                    '可能是富文本转换异常。原文件已备份为 prd.md.bak-*；确认要这样改，请再保存一次（或切到「源码」自己改）。',
                )
              }
              confirmLossRef.current = null
            } else {
              confirmLossRef.current = null
            }
          }
          var sections = mergeAnchors(parsePrdMarkdown(text, route.prd), route.prd)
          var canonical = stripAnchorLines(prdToMarkdown(sections))
          // Same text as the document on disk: saving would only bump the
          // revision (and used to remount the editor) for nothing.
          if (canonical === lastCommitted.current && canonical === stripAnchorLines(prdToMarkdown(route.prd))) {
            setError('')
            dirtyRef.current = false
            return
          }
          lastCommitted.current = canonical
          setError('')
          dirtyRef.current = false
          // Name the route the text came from: the pane may have been re-keyed
          // to another route while a debounce was still pending.
          if (typeof props.onSavePrd === 'function') props.onSavePrd(route.id, sections)
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      }

      var scheduleCommit = function (next, fromEditor) {
        setMarkdown(next)
        dirtyRef.current = true
        if (commitTimer.current !== null) clearTimeout(commitTimer.current)
        commitTimer.current = setTimeout(function () {
          commitTimer.current = null
          commit(next, fromEditor)
        }, 600)
      }

      useEffect(
        function () {
          return function () {
            if (commitTimer.current !== null) clearTimeout(commitTimer.current)
          }
        },
        [],
      )

      var flushRef = useRef(function () {})
      var flush = function () {
        var current = draftRef.current
        if (current === null) return
        if (!dirtyRef.current) return
        commit(current.markdown)
      }
      flushRef.current = flush

      // The save button is gone: blur saves, a 30s timer saves, Ctrl+S saves.
      useEffect(
        function () {
          var timer = setInterval(function () { flushRef.current() }, 30000)
          var onKeyDown = function (event) {
            var withModifier = event.ctrlKey === true || event.metaKey === true
            var isS = event.key === 's' || event.key === 'S'
            if (!withModifier || !isS) return
            event.preventDefault()
            event.stopPropagation()
            flushRef.current()
          }
          window.addEventListener('keydown', onKeyDown, true)
          return function () {
            clearInterval(timer)
            window.removeEventListener('keydown', onKeyDown, true)
          }
        },
        [],
      )

      var editorChange = function (html) {
        var next
        try {
          next = htmlToMarkdown(html)
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
          return
        }
        if (next === markdown) return
        scheduleCommit(next, true)
      }

      var addSection = function () {
        var next = markdown.replace(/\s+$/, '')
        next = (next === '' ? '' : next + '\n\n') + '## 新章节\n\n'
        setMarkdown(next)
        commit(next)
      }

      var regionBar =
        viewState.region !== null
          ? h(
              'div',
              { className: 'pw-mdbar' },
              h(
                'span',
                { className: 'pw-mdbar-label' },
                '已框选 x=' + viewState.region.x + ' y=' + viewState.region.y + ' ' + viewState.region.width + '×' + viewState.region.height,
              ),
              h(
                'select',
                {
                  className: 'pw-sectionselect',
                  value: route.prd.some(function (item) { return item.id === viewState.focusedPrdId }) ? viewState.focusedPrdId : '',
                  'aria-label': '选择区域证据要附加的 PRD 章节',
                  onChange: function (event) {
                    setView({ focusedPrdId: event.target.value || null })
                  },
                },
                h('option', { value: '' }, route.prd.length === 0 ? '请先创建 PRD 章节' : '选择需求点…'),
                route.prd.map(function (item) {
                  return h('option', { key: item.id, value: item.id }, item.title)
                }),
              ),
              h(
                'button',
                {
                  className: 'pw-btn',
                  disabled: !route.prd.some(function (item) { return item.id === viewState.focusedPrdId }),
                  onClick: function () {
                    var target = route.prd.find(function (item) { return item.id === viewState.focusedPrdId })
                    if (target && typeof props.onAttachRegion === 'function') props.onAttachRegion(target.id, viewState.region)
                  },
                  title: '把坐标作为区域证据附加到所选章节',
                },
                '附加',
              ),
            )
          : null

      var notes = Array.isArray(route.annotations) ? route.annotations : []
      // Anchors of the document being edited, flattened into the bar above the
      // editor. Parsed from the live Markdown (not the saved route.prd) so a
      // freshly typed 「锚点：」 line already targets the new selector.
      return h(
        'div',
        { className: 'pw-col pw-prdpane', style: { flex: '0 0 ' + props.splitWidth } },
        h(
          'div',
          { className: 'pw-colhead' },
          h('span', { className: 'pw-coltitle' }, '需求文档'),
          h('span', { className: 'pw-prdroute', title: route.path || '' }, route.name || route.id),
          h('span', { className: 'pw-spacer' }),
        ),
        error !== '' ? h('div', { className: 'pw-mdhint pw-mdhint-error', role: 'alert' }, error) : null,
        h(PrdLinkRail, {
          route: route,
          selection: viewState.selection,
          focusedId: viewState.focusedPrdId,
          onLink: props.onLink,
        }),
        regionBar,
        h(
          'div',
          {
            className: 'pw-editorwrap',
            onBlur: function () {
              if (typeof flushRef.current === 'function') flushRef.current()
            },
          },
          h(
            'div',
            { className: 'pw-paneswitch', role: 'group', 'aria-label': '编辑方式' },
            h('button', {
              className: 'pw-btn pw-switch',
              type: 'button',
              'data-primary': pane === 'rich' ? '1' : undefined,
              'aria-pressed': pane === 'rich' ? 'true' : 'false',
              onClick: function () { setPane('rich') },
              title: '富文本编辑，保存时仍写成 Markdown',
            }, '富文本'),
            h('button', {
              className: 'pw-btn pw-switch',
              type: 'button',
              'data-primary': pane === 'source' ? '1' : undefined,
              'aria-pressed': pane === 'source' ? 'true' : 'false',
              onClick: function () { setPane('source') },
              title: '直接编辑 Markdown 源码',
            }, '源码'),
          ),
          pane === 'source'
            ? h('textarea', {
                className: 'pw-md',
                value: markdown,
                spellCheck: false,
                onChange: function (event) { scheduleCommit(event.target.value) },
                onBlur: function (event) { commit(event.target.value) },
                onKeyDown: function (event) {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault()
                    commit(event.target.value)
                  }
                },
              })
            : h(PrdRichEditor, {
                key: route.id,
                markdown: markdown,
                onChange: editorChange,
              }),
        ),
        h('div', { className: 'pw-mdhint' }, '按 ## 章 / ### 节 / #### 细点保存；哪章管画布上的哪些元素，改在上面的「章节与联动」里。'),
        notes.length > 0
          ? h(
              'div',
              { className: 'pw-mdnotes' },
              notes.slice(0, 6).map(function (note) {
                return h('div', { key: note.id, className: 'pw-note' }, '标注 · ' + note.note + (note.selector ? '（' + note.selector + '）' : ''))
              }),
            )
          : null,
      )
    }

    /** UI List tab: every route at a glance. */    /** UI List tab: every route at a glance. */
    /** The split canvas/PRD workbench page. */
    /**
     * The Conversation shell absolutely positions two `.widthHandle` strips
     * (cursor:col-resize, z-index:0) across the whole conversation body, so
     * they land on this view and a press there starts the shell column
     * resize instead of our gesture. The z-index above makes our surface the
     * target; this shield is the guard for when stacking does not apply: it
     * claims such a press inside our box before the shell handle sees it, and
     * keeps every gesture from bubbling out to shell-level listeners.
     */
    function installGestureShield(rootEl) {
      if (rootEl === null) return function () {}
      var claim = function (event) {
        var target = event.target
        if (target === null || target.nodeType !== 1 || typeof target.closest !== 'function') return
        if (target.closest('[data-width-handle]') === null) return
        var box = rootEl.getBoundingClientRect()
        if (event.clientX < box.left || event.clientX > box.right) return
        if (event.clientY < box.top || event.clientY > box.bottom) return
        event.stopPropagation()
        if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
        event.preventDefault()
      }
      document.addEventListener('pointerdown', claim, true)
      document.addEventListener('mousedown', claim, true)
      return function () {
        document.removeEventListener('pointerdown', claim, true)
        document.removeEventListener('mousedown', claim, true)
      }
    }

    function WorkbenchPage(props) {
      installStyle()
      if (props !== null && props !== undefined && typeof props.sessionId === 'string' && props.sessionId !== '') currentSessionId = props.sessionId
      var snapshot = useStore(store)
      var viewState = useStore(view)
      var layout = useState({ x: 48, y: 44, width: 0, height: 0 })
      var objectBox = layout[0]
      var setObjectBox = layout[1]
      var splitPair = useState(50)
      var splitPercent = splitPair[0]
      var setSplitPercent = splitPair[1]
      var bodyRef = useRef(null)
      var treeOpenPair = useState(true)
      var treeOpen = treeOpenPair[0]
      var setTreeOpen = treeOpenPair[1]
      var rootRef = useRef(null)
      var splitDragPair = useState(false)
      var splitDragging = splitDragPair[0]
      var setSplitDragging = splitDragPair[1]
      var offset = { x: objectBox.x, y: objectBox.y }
      var size = {
        width: objectBox.width,
        height: objectBox.height,
      }

      useEffect(function () {
        ensureLoaded()
      }, [])
      useEffect(function () {
        var timer = setInterval(refreshState, 2000)
        return function () { clearInterval(timer) }
      }, [])
      // Depend on the loading flag: the first render is the placeholder (no
      // root element yet), so a [] dependency would never install the document
      // level guard for the host's width handles.
      useEffect(function () {
        return installGestureShield(rootRef.current)
      }, [snapshot.loading])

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

      useEffect(
        function () {
          var rootEl = rootRef.current
          if (rootEl === null) return
          var scroller = null
          var node = rootEl.parentElement
          while (node !== null && node !== document.body && node !== document.documentElement) {
            var computed = window.getComputedStyle(node)
            if ((computed.overflowY === 'auto' || computed.overflowY === 'scroll') && node.clientHeight > 0) {
              scroller = node
              break
            }
            node = node.parentElement
          }
          var fit = function () {
            if (scroller === null) return
            var rootBox = rootEl.getBoundingClientRect()
            var hostBox = scroller.getBoundingClientRect()
            var used = rootBox.top - hostBox.top + scroller.scrollTop
            var available = Math.max(320, Math.round(scroller.clientHeight - used))
            rootEl.style.height = available + 'px'
            rootEl.style.maxHeight = available + 'px'
          }
          fit()
          var observer = typeof ResizeObserver === 'function' ? new ResizeObserver(function () { fit() }) : null
          if (observer !== null && scroller !== null) observer.observe(scroller)
          window.addEventListener('resize', fit)
          return function () {
            window.removeEventListener('resize', fit)
            if (observer !== null) observer.disconnect()
            rootEl.style.height = ''
            rootEl.style.maxHeight = ''
          }
        },
        // The first render is the loading placeholder — `.pw-root` does not exist
        // yet, so a one-shot [] effect would return early and the clamp would
        // never apply. Re-run once the document arrives.
        [snapshot.loading],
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
      var startSplitDrag = function (event) {
        event.preventDefault()
        var body = bodyRef.current
        if (!body) return
        var bounds = body.getBoundingClientRect()
        var move = function (moveEvent) {
          var percent = ((moveEvent.clientX - bounds.left) / bounds.width) * 100
          setSplitPercent(Math.max(20, Math.min(80, percent)))
        }
        setSplitDragging(true)
        trackPointer(move, function () { setSplitDragging(false) })
      }
      var adjustSplit = function (delta) { setSplitPercent(function (value) { return Math.max(20, Math.min(80, value + delta)) }) }
      var refreshAll = function () {
        var finish = function () {
          store.error = null
          reloadState()
            .then(function () {
              setView({ reloadNonce: (view.reloadNonce || 0) + 1, selection: null, region: null, hover: null })
            })
            .catch(function (error) {
              store.error = String(error && error.message ? error.message : error)
              emit(store)
            })
        }
        // A pending edit must reach the server before it is replaced, otherwise
        // one click would silently drop it.
        if (store.dirty || store.saving || store.saveTimerPending) {
          commitSave().then(finish, finish)
          return
        }
        finish()
      }

      /** Map a pick inside the frame to a PRD section and focus it. */
      var selectRoute = function (id) { mutate(function (draft) { draft.activeRouteId = id }) }
      var createRoute = function (parentId) {
        var id = 'route-' + Date.now().toString(36)
        var parent = parentId ? state.routes.find(function (item) { return item.id === parentId }) : null
        var selectedParent = parent
        var depth = 1
        var seenParents = new Set()
        while (parent) {
          if (seenParents.has(parent.id)) { store.error = '路由层级存在循环，无法新建子路由'; emit(store); return }
          seenParents.add(parent.id)
          if (!parent.parentRouteId) break
          depth += 1
          parent = state.routes.find(function (item) { return item.id === parent.parentRouteId })
        }
        if (parentId && (!parent || depth >= 10)) { store.error = '路由最多嵌套 10 层或父路由不存在'; emit(store); return }
        var name = '新页面 ' + (state.routes.length + 1)
        var path = (selectedParent ? selectedParent.path.replace(/\/$/, '') : '') + '/' + 'page-' + (state.routes.length + 1)
        mutate(function (draft) {
          draft.routes.push({ id: id, name: name, path: path, ...(parentId ? { parentRouteId: parentId } : {}), width: 1440, height: 900, html: '<!doctype html><html><body></body></html>', prd: [] })
          draft.activeRouteId = id
        })
      }
      var removeRouteTree = function (routeId) {
        var doomed = new Set([routeId])
        var grew = true
        while (grew) {
          grew = false
          state.routes.forEach(function (item) {
            if (item.parentRouteId && doomed.has(item.parentRouteId) && !doomed.has(item.id)) { doomed.add(item.id); grew = true }
          })
        }
        mutate(function (draft) {
          draft.routes = draft.routes.filter(function (item) { return !doomed.has(item.id) })
          if (Array.isArray(draft.annotations)) {
            draft.annotations = draft.annotations.filter(function (annotation) { return !annotation || !doomed.has(annotation.routeId) })
          }
          if (doomed.has(draft.activeRouteId)) { draft.activeRouteId = draft.routes.length > 0 ? draft.routes[0].id : null }
        })
        setView({ selection: null, hover: null, region: null, focusedPrdId: null })
      }

      var onPick = function (picked) {
        var matched = findPrdSection(route, picked)
        setView({
          selection: picked,
          hover: null,
          focusedPrdId: matched === null ? null : matched.id,
        })
      }

      /** 把框选区域的坐标（与命中条款）作为上下文塞进原生草稿。 */
      var sendRegionToModel = function (rect) {
        var inputActions = props.inputActions
        if (!inputActions || typeof inputActions.setDraft !== 'function') {
          store.error = '当前宿主未提供原生草稿接口，无法把选中区域带入对话。'
          emit(store)
          return
        }
        var focused = route.prd.find(function (item) { return item.id === viewState.focusedPrdId })
        var text =
          '请按“PRD 是唯一权威”的流程处理画布上框选的这块区域：\n' +
          '路由：' + route.path + '（' + route.width + '×' + route.height + '）\n' +
          '视口坐标（CSS px）：x=' + rect.x + ', y=' + rect.y + ', width=' + rect.width + ', height=' + rect.height + '\n' +
          (focused
            ? '关联条款：【' + focused.title + '】' + focused.body + '\n'
            : '目前没有指定关联条款；如果需要新条款，请先用 update_prd 补一条。\n') +
          '如需截图，画面浮层上有「截图到需求点」。\n' +
          syncRuleText()
        inputActions.setDraft(text)
        // Stay in the workbench: the draft is ready in the composer, no jump needed.
        setView({ region: null, mode: 'off' })
      }

      /** 把「元素标识 + 对应 PRD 条款」作为上下文塞进原生草稿。 */
      var sendSelectionToModel = function () {
        var picked = viewState.selection
        if (picked === null) return
        var inputActions = props.inputActions
        if (!inputActions || typeof inputActions.setDraft !== 'function') {
          store.error = '当前宿主未提供原生草稿接口，无法把选中元素带入对话。'
          emit(store)
          return
        }
        var text =
          '请按“PRD 是唯一权威”的流程处理画布上选中的这个元素：\n' +
          describePick(route, picked) + '\n' +
          '路由：' + route.path + '（' + route.width + '×' + route.height + '）\n' +
          syncRuleText()
        inputActions.setDraft(text)
      }

      return h(
        'div',
        { ref: rootRef, className: 'pw-root' },
        h(
          'div',
          { className: 'pw-head' },
          h('span', { className: 'pw-title' }, '原型工作台'),
          h(
            'button',
            {
              className: 'pw-btn pw-refresh',
              title: '重新载入原型与需求文档（未保存的修改会先保存）',
              'aria-label': '刷新原型与需求文档',
              onClick: refreshAll,
            },
            '↻ 刷新',
          ),
          h(RouteDropdown, {
            state: state,
            route: route,
            onSelect: selectRoute,
            onAdd: createRoute,
            onDelete: removeRouteTree,
          }),
          h(CopyPathButton, { routeId: route.id }),
          h('span', { className: 'pw-spacer' }),
          h('span', { className: 'pw-save-status', role: 'status', 'aria-live': 'polite', 'data-error': snapshot.error ? '1' : undefined }, snapshot.error ? '保存失败' : snapshot.saving ? '保存中…' : snapshot.saveTimerPending || snapshot.dirty ? '未保存' : snapshot.notice || '已保存'),
          snapshot.error
            ? h('div', { className: 'pw-saveerror', role: 'alert' },
                h('span', null, snapshot.error),
                snapshot.conflict
                  ? h('div', { style: { display: 'flex', gap: 6, marginTop: 6 } },
                      h('button', { className: 'pw-btn', onClick: function () { store.notice = '已载入最新版本；未保存的本地编辑未保留'; store.error = null; store.conflict = false; emit(store) } }, '知道了'),
                    )
                  : h('button', { className: 'pw-btn', style: { marginTop: 6 }, onClick: function () { store.error = null; store.notice = null; emit(store); scheduleSave() } }, '重试保存'),
              )
            : null,
        ),
        h(
              'div',
              { className: 'pw-body', ref: bodyRef, 'data-dragging': splitDragging ? '1' : undefined },
              h('div', { className: 'pw-work', style: { width: 'calc(' + splitPercent + '% - 4px)' } },
                h('div', { className: 'pw-routebar' },
                  h('span', { className: 'pw-title' }, '原型画布'),
                ),
                h(Canvas, {
                state: state,
                route: route,
                offset: offset,
                setOffset: setObjectOffset,
                objectSize: size,
                setObjectSize: setObjectSize,
                reloadNonce: view.reloadNonce || 0,
                onResizeRoute: function (next) {
                  mutate(function (draft) {
                    draft.routes.forEach(function (item) {
                      if (item.id !== route.id) return
                      item.width = next.width
                      item.height = next.height
                    })
                  })
                },
                onDraftRegion: function (rect) {
                  var inputActions = props.inputActions
                  if (!inputActions || typeof inputActions.setDraft !== 'function') {
                    store.error = '当前宿主未提供安全的原生草稿接口；区域坐标可附加到 PRD，但不会自动发送。'
                    emit(store)
                    return
                  }
                  var text = '请根据原型区域补充需求：\n路由：' + route.path + '\n视口坐标（CSS px）：x=' + rect.x + ', y=' + rect.y + ', width=' + rect.width + ', height=' + rect.height + '\n注意：未附带截图。\n' + syncRuleText()
                  inputActions.setDraft(text)
                  setView({ region: null, mode: 'off' })
                },
                onAttachSnapshot: function (sectionId, url, rect, width, height) {
                  var suffix = currentSessionId === null ? '' : '?sessionId=' + encodeURIComponent(currentSessionId)
                  var caption = '选中区域 ' + Math.round(rect.width) + '×' + Math.round(rect.height) + (width ? '（导出 ' + width + 'px）' : '')
                  mutate(function (draft) {
                    draft.routes.forEach(function (item) {
                      if (item.id !== route.id) return
                      item.prd.forEach(function (section) {
                        if (section.id !== sectionId) return
                        var body = typeof section.body === 'string' ? section.body.replace(/\s+$/, '') : ''
                        section.body = (body === '' ? '' : body + '\n\n') + '![' + caption + '](' + url + suffix + ')'
                      })
                    })
                  })
                  setView({ region: null })
                },
                onPick: onPick,
                onSendToModel: sendSelectionToModel,
                onSendRegion: sendRegionToModel,
                treeOpen: treeOpen,
                onTreeOpenChange: setTreeOpen,
                onSelectRoute: function (id) { mutate(function (draft) { draft.activeRouteId = id }) },
                onDeleteRoute: function (routeId) {
                  var doomed = new Set([routeId])
                  var grew = true
                  while (grew) {
                    grew = false
                    state.routes.forEach(function (item) {
                      if (item.parentRouteId && doomed.has(item.parentRouteId) && !doomed.has(item.id)) {
                        doomed.add(item.id)
                        grew = true
                      }
                    })
                  }
                  mutate(function (draft) {
                    draft.routes = draft.routes.filter(function (item) { return !doomed.has(item.id) })
                    if (Array.isArray(draft.annotations)) {
                      draft.annotations = draft.annotations.filter(function (annotation) {
                        return !annotation || !doomed.has(annotation.routeId)
                      })
                    }
                    if (doomed.has(draft.activeRouteId)) {
                      draft.activeRouteId = draft.routes.length > 0 ? draft.routes[0].id : null
                    }
                  })
                  setView({ selection: null, hover: null, region: null, focusedPrdId: null })
                },
                onNavigate: function (slug) {
                  // Links may carry a route id or the route path; resolve both so
                  // a prototype link does not silently do nothing.
                  var target = resolveRouteTarget(state.routes, slug)
                  if (target) mutate(function (draft) { draft.activeRouteId = target.id })
                },
                onAddRoute: function (parentId) {
                  var id = 'route-' + Date.now().toString(36)
                  var parent = parentId ? state.routes.find(function (item) { return item.id === parentId }) : null
                  var selectedParent = parent
                  var depth = 1
                  var seenParents = new Set()
                  while (parent) {
                    if (seenParents.has(parent.id)) { store.error = '路由层级存在循环，无法新建子路由'; emit(store); return }
                    seenParents.add(parent.id)
                    if (!parent.parentRouteId) break
                    depth += 1
                    parent = state.routes.find(function (item) { return item.id === parent.parentRouteId })
                  }
                  if (parentId && (!parent || depth >= 10)) { store.error = '路由最多嵌套 10 层或父路由不存在'; emit(store); return }
                  var name = '新页面 ' + (state.routes.length + 1)
                  var path = (selectedParent ? selectedParent.path.replace(/\/$/, '') : '') + '/' + 'page-' + (state.routes.length + 1)
                  mutate(function (draft) {
                    draft.routes.push({ id: id, name: name, path: path, ...(parentId ? { parentRouteId: parentId } : {}), width: 1440, height: 900, html: '<!doctype html><html><body></body></html>', prd: [] })
                    draft.activeRouteId = id
                  })
                },
              }),
              ),
              h('div', { className: 'pw-divider', role: 'separator', tabIndex: 0, 'aria-orientation': 'vertical', 'aria-label': '调整画布与需求文档宽度', 'aria-valuemin': 20, 'aria-valuemax': 80, 'aria-valuenow': Math.round(splitPercent), onMouseDown: startSplitDrag, onKeyDown: function (event) { if (event.key === 'ArrowLeft') adjustSplit(-2); if (event.key === 'ArrowRight') adjustSplit(2) } }),
              h(PrdPane, {
                // Remount only on an explicit refresh, never on a revision bump:
                // every autosave would otherwise rebuild Quill and lose the scroll position.
                key: route.id + ':' + (view.reloadNonce || 0),
                splitWidth: 'calc(' + (100 - splitPercent) + '% - 4px)',
                state: state,
                route: route,
                onAttachRegion: function (sectionId, rect) {
                  fetch(apiUrl('action'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'attach-region', routeId: route.id, prdId: sectionId, rect: rect }) })
                    .then(function (response) { if (!response.ok) throw new Error('区域附加失败：' + response.status); return response.json() })
                    .then(function (result) { if (result.document) { store.state = result.document; store.baseRevision = Number(result.document.revision) || 0; store.dirty = false; store.error = null; store.notice = '区域坐标已附加到“' + (route.prd.find(function (item) { return item.id === sectionId })?.title || '需求点') + '”'; emit(store); setView({ region: null }) } })
                    .catch(function (error) { store.error = String(error && error.message ? error.message : error); emit(store) })
                },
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
                onLink: function (payload) {
                  var body = Object.assign({ route: route.id, sessionId: currentSessionId }, payload)
                  fetch(apiUrl('link'), {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(body),
                  })
                    .then(function (response) {
                      if (response.ok) return response.json()
                      return response.json().then(
                        function (value) { throw new Error(value && value.error ? value.error : '联动保存失败：' + response.status) },
                        function () { throw new Error('联动保存失败：' + response.status) },
                      )
                    })
                    .then(function () { refreshState() })
                    .catch(function (error) {
                      store.error = String(error && error.message ? error.message : error)
                      emit(store)
                    })
                },
                onSavePrd: function (routeId, sections) {
                  // Write strictly by id. A debounced save can outlive the route it
                  // was typed in, and falling back to "whatever is rendered now"
                  // would write one page's PRD onto another.
                  if (typeof routeId !== 'string' || routeId === '') return
                  if (!Array.isArray(sections)) return
                  if (!state.routes.some(function (item) { return item.id === routeId })) return
                  mutate(function (draft) {
                    draft.routes.forEach(function (item) {
                      if (item.id !== routeId) return
                      item.prd = sections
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

    /** Read-only current conversation history tab. */
    function ChatTab(props) {
      installStyle()
      var snapshot = useStore(store)
      useEffect(function () {
        ensureLoaded()
      }, [])

      var rows = []
      try {
        if (typeof props.useConversation === 'function') {
          var chatView = props.useConversation(function (conversation) { return conversation.views.get('chat') })
          var nodes = chatView && chatView.legacy && Array.isArray(chatView.legacy.nodes) ? chatView.legacy.nodes : []
          rows = nodes.map(function (node) {
            if (!node || typeof node !== 'object') return null
            if (node.kind === 'user' && Array.isArray(node.content)) {
              var userText = textOf(node.content)
              return userText ? { role: 'user', text: userText } : null
            }
            if (node.kind === 'assistant' && Array.isArray(node.blocks)) {
              var assistantText = textOf(node.blocks)
              return assistantText ? { role: 'assistant', text: assistantText } : null
            }
            return null
          }).filter(Boolean).slice(-60)
        }
      } catch (error) {
        console.warn('prototype-workbench: read-only conversation unavailable', error)
      }
      var state = snapshot.state
      var route = activeRoute(state)
      return h(
        'div',
        { className: 'pw-history' },
        h('div', { className: 'pw-chathead' },
          h('span', { className: 'pw-chattitle' }, '当前对话历史 · 只读'),
          route === null ? null : h('span', { className: 'pw-badge' }, route.name + ' ' + route.width + '×' + route.height),
        ),
        h('div', { className: 'pw-historylog' },
          rows.length === 0
            ? h('div', { className: 'pw-empty' }, '当前会话暂无可显示的文本消息。原生聊天输入框仍由宿主提供。')
            : rows.map(function (row, index) { return h('div', { key: index, className: 'pw-msg', 'data-role': row.role }, row.text) }),
        ),
      )
    }

    // -------------------------------------------------------------- registering

    return {
      inject: ['slots'],
      apply: function apply(ctx) {
        ctx.effect(function () {
          return ctx.slots.inject('conversation.view', function () {
            return ctx.slots.register(
              {
                name: 'conversation.view',
                id: NS,
                order: 1,
                label: '原型工作台',
                inject: function (sessionId) {
                  if (typeof sessionId === 'string' && sessionId !== '') currentSessionId = sessionId
                  return { sessionId: sessionId }
                },
              },
              WorkbenchPage,
            )
          })
        }, 'prototype-workbench: conversation view')

        ctx.effect(function () {
          return ctx.slots.inject('conversation.input.left', function () {
            return ctx.slots.register(
              { name: 'conversation.input.left', id: NS + ':composer-shortcut', order: 30, label: function () { return '原型设计' } },
              function ComposerShortcut(props) {
                var actionStyle = {
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                  border: '1px solid var(--dsw-alias-border-l1,#dfe5ee)', borderRadius: 7,
                  padding: '6px 9px', background: 'var(--dsw-alias-bg-layer-1,#fff)',
                  color: 'var(--dsw-alias-label-primary,#1f2733)', font: 'inherit',
                  fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap',
                }
                var inputState = props.useInput(function (state) { return state })
                var existingDraft = inputState && typeof inputState.draft === 'string' ? inputState.draft : ''
                var hasDraft = existingDraft.length > 0
                return h('button', {
                  type: 'button',
                  style: actionStyle,
                  title: hasDraft
                    ? '将设计提示追加到现有草稿前会先确认；不会发送。工作台视图需从 View 菜单打开。'
                    : '填入原型 / 产品设计提示，不会自动发送。工作台视图需从 View 菜单打开。',
                  'aria-label': hasDraft ? '将原型或产品设计提示追加到现有草稿' : '准备原型或产品设计提示',
                  onClick: function () {
                    var prompt = '我想进行原型 / 产品设计。请先澄清目标用户、核心流程、页面与验收标准，再使用 prototype_apply 创建或更新原型工作台中的路由、画布 HTML 和 PRD；不要假设已截图。完成后提醒我从会话顶部 View 菜单打开“原型工作台模式”查看结果。'
                    if (hasDraft) {
                      if (!window.confirm('将在现有草稿末尾追加原型设计提示；原文与引用标记会保留，不会自动发送。是否继续？')) return
                    }
                    if (props.inputActions && typeof props.inputActions.setDraft === 'function') {
                      props.inputActions.setDraft(existingDraft ? existingDraft + (existingDraft.endsWith('\n') ? '\n' : '\n\n') + prompt : prompt)
                    } else {
                      console.warn('prototype-workbench: input draft API unavailable')
                    }
                  },
                }, '◇ 原型设计')
              },
            )
          })
        }, 'prototype-workbench: composer shortcut')

        ctx.effect(function () {
          return ctx.slots.inject('conversation.session.header.views.actions', function () {
            return ctx.slots.register(
              { name: 'conversation.session.header.views.actions', id: NS + ':open-workbench', order: 30, label: function () { return '原型工作台模式' } },
              function (props) {
                var entry = (props.entries || []).find(function (item) { return item.id === NS })
                var rowStyle = { display: 'flex', alignItems: 'center', gap: 8, minWidth: 220, padding: '4px 8px' }
                var actionStyle = { border: 0, borderRadius: 6, padding: '6px 8px', background: 'transparent', color: 'var(--dsw-alias-label-primary,#1f2733)', font: 'inherit', cursor: 'pointer', textAlign: 'left' }
                return h('div', { style: rowStyle },
                  h('button', {
                    type: 'button',
                    style: Object.assign({ flex: 1 }, actionStyle),
                    onClick: function () { props.onOpen(NS); props.onDismiss() },
                    title: '切换到会话内原型工作台模式；打开后固定模式标签便于下次切换',
                  }, entry && entry.active ? '当前模式：原型工作台' : '打开原型工作台模式'),
                  entry ? h('button', {
                    type: 'button',
                    style: Object.assign({ fontSize: 12, color: 'var(--dsw-alias-label-secondary,#8b95a3)' }, actionStyle),
                    onClick: function () { props.onPinnedChange(NS, !entry.pinned) },
                    title: entry.pinned ? '从 View 栏取消固定' : '固定到 View 栏，方便下次切换',
                    'aria-label': entry.pinned ? '取消固定原型工作台模式' : '固定原型工作台模式',
                  }, entry.pinned ? '取消固定' : '固定模式') : null,
                )
              },
            )
          })
        }, 'prototype-workbench: visible workbench mode action')

        ctx.inject(['sidebarRightTabs'], function (scope) {
          scope.effect(function () {
            return scope.sidebarRightTabs.register({
              id: NS,
              kind: NS,
              priority: 'extension',
              title: function () { return '对话历史' },
            })
          }, 'prototype-workbench: readonly history tab type')
          scope.effect(function () {
            return scope.slots.inject('sidebar.right.pane.tab', function () {
              return scope.slots.register(
                { name: 'sidebar.right.pane.tab', key: NS },
                ChatTab,
              )
            })
          }, 'prototype-workbench: readonly history tab')
          scope.effect(function () {
            return scope.slots.inject('sidebar.right.pane.tab.title', function () {
              return scope.slots.register(
                { name: 'sidebar.right.pane.tab.title', key: NS },
                function () { return h('span', null, '对话历史') },
              )
            })
          }, 'prototype-workbench: readonly history tab title')
        })
      },
    }
  },
})
