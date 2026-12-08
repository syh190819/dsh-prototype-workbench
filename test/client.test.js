'use strict'

/**
 * Client-half tests. `client.js` is a browser bundle registered through
 * `window.__ModuleLoader__`, so it cannot be imported directly under Node.
 * These tests slice the pure functions out of the published source and
 * evaluate them in one `new Function` body: no build step, no dependencies,
 * and the same bytes the browser runs.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SOURCE = fs.readFileSync(path.join(HERE, '..', 'client.js'), 'utf8')
const LINES = SOURCE.split('\n')

/** Slice one top-level `function name(` declaration out of the client factory. */
function sliceFunction(name) {
  const start = LINES.findIndex((line) => line.startsWith('    function ' + name + '('))
  assert.notEqual(start, -1, 'client.js no longer declares function ' + name)
  let end = -1
  for (let index = start + 1; index < LINES.length; index += 1) {
    if (LINES[index] === '    }') {
      end = index
      break
    }
  }
  assert.notEqual(end, -1, 'client.js function ' + name + ' is unterminated')
  return LINES.slice(start, end + 1).join('\n')
}

/** Evaluate a set of sibling functions together so mutual references resolve. */
function loadClientFunctions(names, sessionId) {
  const source = names.map(sliceFunction).join('\n')
  // eslint-disable-next-line no-new-func
  const factory = new Function('currentSessionId', source + '\nreturn { ' + names.join(', ') + ' }')
  return factory(sessionId === undefined ? null : sessionId)
}

const client = loadClientFunctions([
  'evidenceSrc',
  'escapeAngle',
  'markdownInline',
  'markdownBlocks',
  'prdToMarkdown',
  'parsePrdMarkdown',
  'markdownToEditorHtml',
  'resolveRouteTarget',
])

// ---------------------------------------------------------------------------
// markdownInline
// ---------------------------------------------------------------------------

test('markdownInline escapes markup before styling it', () => {
  assert.equal(client.markdownInline('<b>x</b> & y'), '&lt;b&gt;x&lt;/b&gt; &amp; y')
})

test('evidenceSrc binds the current session at render time only', () => {
  const bound = loadClientFunctions(['evidenceSrc', 'markdownInline'], 'sid-1')
  assert.equal(bound.evidenceSrc('/prototype-workbench/evidence/a.png'), '/prototype-workbench/evidence/a.png?sessionId=sid-1')
  assert.equal(bound.evidenceSrc('/prototype-workbench/evidence/a.png?v=2'), '/prototype-workbench/evidence/a.png?v=2&sessionId=sid-1')
  assert.equal(bound.evidenceSrc('/prototype-workbench/evidence/a.png?sessionId=old'), '/prototype-workbench/evidence/a.png?sessionId=old')
  assert.equal(bound.evidenceSrc('https://example.com/a.png'), 'https://example.com/a.png')
  assert.equal(client.evidenceSrc('/prototype-workbench/evidence/a.png'), '/prototype-workbench/evidence/a.png')
  const html = bound.markdownInline('![cap](/prototype-workbench/evidence/a.png)')
  assert.ok(html.includes('src="/prototype-workbench/evidence/a.png?sessionId=sid-1"'), html)
  assert.ok(html.includes('alt="cap"'))
})

test('markdownInline renders code, strong, del, em, images and links', () => {
  const inline = client.markdownInline
  assert.equal(inline('`a<b>`'), '<code>a&lt;b&gt;</code>')
  assert.equal(inline('**bold**'), '<strong>bold</strong>')
  assert.equal(inline('~~gone~~'), '<del>gone</del>')
  assert.equal(inline('*em*'), '<em>em</em>')
  assert.equal(inline('![alt](/e/x.png)'), '<img class="pw-mdimg" alt="alt" src="/e/x.png">')
  assert.equal(
    inline('[doc](https://example.com/a)'),
    '<a href="https://example.com/a" target="_blank" rel="noreferrer">doc</a>',
  )
  // A javascript: URL is not treated as a link (the regex only accepts http(s)).
  assert.ok(!inline('[x](javascript:alert(1))').includes('<a '))
})

// ---------------------------------------------------------------------------
// markdownBlocks
// ---------------------------------------------------------------------------

test('markdownBlocks classifies every block kind', () => {
  const markdown = [
    '## 标题',
    '正文',
    '',
    '- a',
    '- b',
    '',
    '> 引用',
    '',
    '```',
    'code',
    '```',
    '',
    '---',
  ].join('\n')
  const kinds = client.markdownBlocks(markdown).map((block) => block.kind)
  assert.deepEqual(kinds, ['h2', 'p', 'list', 'quote', 'code', 'hr'])
})

test('markdownBlocks raw slices round-trip to the source', () => {
  const markdown = '## A\n\n本文\n\n1. one\n2. two\n\n> q\n'
  for (const block of client.markdownBlocks(markdown)) {
    assert.equal(markdown.slice(block.start, block.end), block.raw)
  }
})

// ---------------------------------------------------------------------------
// prdToMarkdown / parsePrdMarkdown
// ---------------------------------------------------------------------------

test('prdToMarkdown writes the heading, the anchor line and the body', () => {
  const markdown = client.prdToMarkdown([
    { id: 'prd-a', title: '登录', body: '必须支持 Enter 提交。', anchors: ['#form', '[data-testid="go"]'] },
    { id: 'prd-b', title: '空条款', body: '', anchors: [] },
  ])
  assert.equal(
    markdown,
    '## 登录\n锚点：#form, [data-testid="go"]\n\n必须支持 Enter 提交。\n\n## 空条款\n',
  )
})

test('parsePrdMarkdown recovers titles, anchors and bodies', () => {
  const sections = client.parsePrdMarkdown(
    '## 登录\n锚点：#form, #go\n\n必须支持 Enter。\n\n## 空条款\n',
    [],
  )
  assert.equal(sections.length, 2)
  assert.equal(sections[0].title, '登录')
  assert.deepEqual(sections[0].anchors, ['#form', '#go'])
  assert.equal(sections[0].body, '必须支持 Enter。')
  assert.equal(sections[1].title, '空条款')
  assert.deepEqual(sections[1].anchors, [])
  assert.equal(sections[1].body, '')
  assert.ok(sections[0].id.startsWith('prd-'))
})

test('parsePrdMarkdown keeps ids and evidence of matching titles only once', () => {
  const previous = [
    { id: 'prd-login', title: '登录', body: '', anchors: [], evidence: [{ url: '/evidence/a.png' }] },
  ]
  const sections = client.parsePrdMarkdown('## 登录\n\n新正文\n\n## 登录\n\n第二节\n', previous)
  assert.equal(sections[0].id, 'prd-login')
  assert.deepEqual(sections[0].evidence, [{ url: '/evidence/a.png' }])
  // The second section with the same title must not steal the same id.
  assert.notEqual(sections[1].id, 'prd-login')
})

test('parsePrdMarkdown rejects text without a second-level heading', () => {
  assert.throws(() => client.parsePrdMarkdown('正文，没有标题', []), /## 标题/)
  assert.deepEqual(client.parsePrdMarkdown('   ', []), [])
})

test('prdToMarkdown → parsePrdMarkdown preserves the document', () => {
  const original = [
    { id: 'prd-x', title: 'A', body: 'line1\nline2', anchors: ['.a', '#b'] },
    { id: 'prd-y', title: 'B', body: '', anchors: [] },
  ]
  const parsed = client.parsePrdMarkdown(client.prdToMarkdown(original), original)
  assert.deepEqual(
    parsed.map((section) => ({ id: section.id, title: section.title, body: section.body, anchors: section.anchors })),
    original.map((section) => ({ id: section.id, title: section.title, body: section.body, anchors: section.anchors })),
  )
})

// ---------------------------------------------------------------------------
// markdownToEditorHtml
// ---------------------------------------------------------------------------

test('markdownToEditorHtml maps each block to the editor markup', () => {
  const toHtml = client.markdownToEditorHtml
  assert.equal(toHtml('## T'), '<h2>T</h2>')
  assert.equal(toHtml('text'), '<p>text</p>')
  assert.equal(toHtml('> q'), '<blockquote>q</blockquote>')
  assert.equal(toHtml('- a\n- b'), '<ul><li>a</li><li>b</li></ul>')
  assert.equal(toHtml('1. a\n2. b'), '<ol><li>a</li><li>b</li></ol>')
  assert.equal(toHtml('---'), '<hr>')
  assert.equal(toHtml('```\nx<y\n```'), '<pre>x&lt;y</pre>')
})

// ---------------------------------------------------------------------------
// htmlToMarkdown — needs Turndown + a DOM, unavailable under node --test
// ---------------------------------------------------------------------------

test('htmlToMarkdown needs the browser Turndown bundle', (t) => {
  // The function reads window.TurndownService; there is no DOM here, and the
  // conversion itself is exercised by the headless interaction probe instead.
  t.skip('Turndown/DOM are browser-only; covered by the headless mount probe')
})

// ---------------------------------------------------------------------------
// resolveRouteTarget (navigate: id first, then path)
// ---------------------------------------------------------------------------

const ROUTES = [
  { id: 'home', path: '/' },
  { id: 'settings', path: '/settings/' },
  { id: 'detail', path: 'detail' },
]

test('resolveRouteTarget matches a route id first', () => {
  assert.equal(client.resolveRouteTarget(ROUTES, 'settings').id, 'settings')
  assert.equal(client.resolveRouteTarget(ROUTES, 'home').id, 'home')
})

test('resolveRouteTarget falls back to an exact path', () => {
  assert.equal(client.resolveRouteTarget(ROUTES, '/').id, 'home')
  assert.equal(client.resolveRouteTarget(ROUTES, '/settings/').id, 'settings')
})

test('resolveRouteTarget compares paths without leading slashes', () => {
  assert.equal(client.resolveRouteTarget(ROUTES, 'settings').id, 'settings')
  assert.equal(client.resolveRouteTarget(ROUTES, '/detail').id, 'detail')
})

test('resolveRouteTarget returns null when nothing matches', () => {
  assert.equal(client.resolveRouteTarget(ROUTES, 'missing'), null)
  assert.equal(client.resolveRouteTarget(ROUTES, ''), null)
  assert.equal(client.resolveRouteTarget(ROUTES, '   '), null)
  assert.equal(client.resolveRouteTarget(null, 'home'), null)
  assert.equal(client.resolveRouteTarget(ROUTES, 42), null)
})

// ---------------------------------------------------------------------------
// Source-level guards for the fixes that live inside component closures.
// Each one fails if the corresponding optimisation is reverted.
// ---------------------------------------------------------------------------

test('P0-2: the screenshot POST does not double-prefix the API path', () => {
  assert.ok(!SOURCE.includes("apiUrl('/prototype-workbench/api/evidence')"))
  assert.ok(SOURCE.includes("fetch(apiUrl('evidence')"))
})

test('P1-3: the bridge accepts the host vocabulary `select` as `pick`', () => {
  assert.ok(SOURCE.includes('d.mode==="select"'))
  assert.ok(SOURCE.includes('(d.mode==="select"?"pick":d.mode)'))
})

test('P1-4: a sub-4px marquee falls back to a pick probe', () => {
  assert.ok(SOURCE.includes("probe(current.x + current.width / 2, current.y + current.height / 2, 'marquee-end')"))
})

test('P1-5: the source textarea schedules a debounced save', () => {
  assert.ok(SOURCE.includes('onChange: function (event) { scheduleCommit(event.target.value) }'))
  assert.ok(!SOURCE.includes('onChange: function (event) { setMarkdown(event.target.value) }'))
})

test('P1-6: saves always carry the route id they belong to', () => {
  assert.ok(SOURCE.includes('props.onSavePrd(route.id, sections)'))
  assert.ok(!SOURCE.includes('props.onSavePrd(sections)'))
  assert.ok(SOURCE.includes('if (typeof routeId !== \'string\' || routeId === \'\') return'))
})

test('P1-7: a container resize respects a manual zoom', () => {
  assert.ok(SOURCE.includes('if (autoFitRef.current === false) return'))
})

test('P1-8: a stale gesture does not swallow the next press', () => {
  const block = SOURCE.slice(
    SOURCE.indexOf('if (dragRef.current !== null || endDragRef.current !== null) {'),
    SOURCE.indexOf('if (isControl(event.target)) return'),
  )
  assert.ok(block.includes('setDragging(false)'))
  assert.ok(!/setDragging\(false\)\s*return/.test(block))
})

test('P2-12: bridge messages are checked against origin and source', () => {
  assert.ok(SOURCE.includes("if (event.origin !== 'null' && event.origin !== location.origin) return"))
  assert.ok(SOURCE.includes('event.source !== frame.contentWindow'))
})

test('P2-13: navigate resolves by id and by path', () => {
  assert.ok(SOURCE.includes('var target = resolveRouteTarget(state.routes, slug)'))
})

test('P2-15: symbol-only buttons expose an accessible name', () => {
  assert.ok(SOURCE.includes("'aria-label': '缩小画布'"))
  assert.ok(SOURCE.includes("'aria-label': '放大画布'"))
})

test('P2-16: the plugin does not add its own strip under the composer', () => {
  // The activity text under the composer belongs to the host now; a second copy
  // from the plugin read as duplicate, always-on chrome.
  assert.ok(!SOURCE.includes('conversation.composer.dock'), 'composer dock registration must stay removed')
  assert.ok(!SOURCE.includes('pw-actbar'), 'activity strip styles must stay removed')
  assert.ok(!SOURCE.includes("label: function () { return 'AI 活动' }"))
})

test('P2-19: clause bindings live in the rail, never on a heading click', () => {
  assert.ok(SOURCE.includes("frame.contentWindow.postMessage({ __pw: 1, type: 'focus', selector: selector }, '*')"))
  // One explicit surface: the rail lists every clause and its selectors.
  assert.ok(!SOURCE.includes("className: 'pw-anchorbar'"))
  assert.ok(SOURCE.includes('function PrdLinkRail(props)'))
  assert.ok(SOURCE.includes("'aria-label': '章节与画布元素的绑定'"))
  assert.ok(SOURCE.includes("onLink({ sectionId: section.id, selectors: [selector], mode: 'remove' })"))
  assert.ok(SOURCE.includes("onLink({ sectionId: section.id, selectors: [selectedSelector], mode: 'add' })"))
  assert.ok(SOURCE.includes('onClick: function () { focusFrame(selector) }'))
  // The editor must not interpret a click on a heading or an anchor line: that
  // was the bug where every h2 seemed to be a link to somewhere invisible.
  assert.ok(!SOURCE.includes("quill.root.addEventListener('click'"))
  assert.ok(!SOURCE.includes("target.closest('h1,h2,h3,h4,h5,h6')"))
  assert.ok(!SOURCE.includes('onFocusAnchor: focusFrame'))
  assert.ok(!SOURCE.includes('onFocusSection: focusSection'))
  // Anchors are structure: hidden from the text, re-attached by title on save.
  assert.ok(SOURCE.includes('function stripAnchorLines(markdown)'))
  assert.ok(SOURCE.includes('function mergeAnchors(sections, previous)'))
  assert.ok(SOURCE.includes('mergeAnchors(parsePrdMarkdown(text, route.prd), route.prd)'))
})

test('P2-19: anchor tokens split on the document separators', () => {
  const tokenSource = SOURCE.slice(SOURCE.indexOf('function anchorSelectorAt'), SOURCE.indexOf('function PrdRichEditor'))
  assert.ok(tokenSource.includes('/[^,，、]+/g'))
  assert.ok(tokenSource.includes('/^[ \\t]*锚点[：:][ \\t]*(.+)$/'))
})

test('workbench clamps itself to one screen instead of scrolling globally', () => {
  assert.ok(SOURCE.includes("computed.overflowY === 'auto' || computed.overflowY === 'scroll'"))
  assert.ok(SOURCE.includes("rootEl.style.height = available + 'px'"))
  assert.ok(SOURCE.includes("rootEl.style.maxHeight = available + 'px'"))
  assert.ok(SOURCE.includes('.pw-work{display:grid;grid-template-rows:auto minmax(0,1fr);min-width:0;min-height:0;overflow:hidden'))
  assert.ok(SOURCE.includes('.pw-prdpane{box-sizing:border-box;display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden'))
  // Right pane scrolls, left pane zooms: the canvas keeps its own scroller behaviour.
  assert.ok(SOURCE.includes('.pw-richeditor .ql-container.ql-snow{border:0;flex:1 1 auto;min-height:0;overflow:auto'))
  assert.ok(SOURCE.includes('overscroll-behavior:contain'))
})

test('the wheel zooms from anywhere in the left column', () => {
  assert.ok(SOURCE.includes('var wheelHost = el.parentElement !== null ? el.parentElement : el'))
  assert.ok(SOURCE.includes("wheelHost.addEventListener('wheel', onHostWheel, { passive: false })"))
  assert.ok(SOURCE.includes("wheelHost.removeEventListener('wheel', onHostWheel)"))
  assert.ok(SOURCE.includes("event.target.closest('.pw-route-tree') !== null"))
})

test('the one-screen fit hook runs before every early return', () => {
  const effectAt = SOURCE.indexOf('var rootEl = rootRef.current')
  const loadingReturn = SOURCE.indexOf("if (snapshot.loading) return h('div', { className: 'pw-empty' }")
  assert.ok(effectAt > 0, 'fit effect body not found')
  assert.ok(loadingReturn > 0, 'loading early return not found')
  assert.ok(effectAt < loadingReturn, 'a hook after an early return breaks React hook order (blank screen)')
})

test('the one-screen clamp re-runs when the loading placeholder is replaced', () => {
  // The first render is `pw-empty` (no .pw-root yet), so a [] dependency list
  // would return early and the page would scroll globally again.
  const clamp = SOURCE.slice(SOURCE.indexOf('var rootEl = rootRef.current'), SOURCE.indexOf('var rootEl = rootRef.current') + 2600)
  assert.ok(clamp.includes('[snapshot.loading]'), 'the clamp must re-run when the document arrives')
  assert.ok(!clamp.includes('\n        [],'), 'a one-shot effect misses the first real render')
})

test('reveal fallback points at the readable index.json, not the legacy state.json', () => {
  assert.ok(SOURCE.includes("trimmed + separator + 'index.json'"))
  assert.ok(!SOURCE.includes("trimmed + separator + 'state.json'"))
  assert.ok(SOURCE.includes('layout.index'))
  assert.ok(SOURCE.includes("props.prefer === 'page' ? [pagePath, prdPath]"))
})

test('session-bound evidence URLs are a render-time rewrite, never a data rewrite', () => {
  assert.ok(SOURCE.includes("var prefix = '/prototype-workbench/evidence/'"))
  assert.ok(SOURCE.includes('evidenceSrc(src).replace'))
  // The Markdown pipeline itself must stay untouched: only markdownInline maps
  // a src through evidenceSrc, and prdToMarkdown never mentions the session.
  const toMarkdown = sliceFunction('prdToMarkdown')
  assert.ok(!toMarkdown.includes('evidenceSrc'))
  const inline = sliceFunction('markdownInline')
  assert.ok(inline.includes('evidenceSrc(src)'))
})

test('the clause-binding rail starts collapsed behind a disclosure button', () => {
  const rail = sliceFunction('PrdLinkRail')
  assert.ok(rail.includes('var openPair = useState(false)'), 'the rail must start collapsed')
  assert.ok(rail.includes("'aria-expanded': open ? 'true' : 'false'"))
  assert.ok(rail.includes('open ? h(\'div\', { className: \'pw-linkrailbody\' }, body) : null'), 'the rows only render when open')
  assert.ok(rail.includes("'data-open': open ? '1' : '0'"))
  assert.ok(!rail.includes('focusedId === section.id ?'), 'sanity: the rail body is still there')
})

test('nested headings survive the Markdown -> editor -> Markdown trip', () => {
  const markdown = '## 4. 事件与状态\n\n### 4.1 提交\n\n点击后进入加载态。\n\n#### 失败\n\n提示「保存失败，请重试」。\n'
  const sections = client.parsePrdMarkdown(markdown, [])
  assert.equal(sections.length, 1, '### and #### must not start a new chapter')
  assert.ok(sections[0].body.includes('### 4.1 提交'))
  assert.ok(sections[0].body.includes('#### 失败'))

  const html = client.markdownToEditorHtml(markdown)
  assert.ok(html.includes('<h3>4.1 提交</h3>'), 'h3 reaches the editor as a real heading')
  assert.ok(html.includes('<h4>失败</h4>'), 'h4 reaches the editor as a real heading')

  const back = sliceFunction('htmlToMarkdown')
  assert.ok(back.includes("headingStyle: 'atx'"), 'Turndown must emit ### instead of underlines')
  assert.ok(back.includes("codeBlockStyle: 'fenced'"))
})

test('the gesture shield never stops React events on its way to the host root', () => {
  const shield = SOURCE.slice(SOURCE.indexOf('function installGestureShield'), SOURCE.indexOf('function WorkbenchPage'))
  assert.ok(shield.length > 200, 'shield body not found')
  // React 18 delegates at the host root, which sits *outside* .pw-root: a
  // bubble-phase stopPropagation on the root silently kills every onMouseDown
  // (drag / resize / split) while onClick keeps working. That was the bug.
  assert.ok(!shield.includes('rootEl.addEventListener'), 'no listener may sit on .pw-root itself')
  // The host draws full-height strips beside the chat column and binds them
  // itself, so only that target is claimed — and only during capture.
  assert.ok(shield.includes("[data-width-handle]"))
  assert.ok(shield.includes('stopImmediatePropagation'))
  assert.ok(shield.includes("addEventListener('pointerdown', claim, true)"))
  assert.ok(shield.includes("addEventListener('mousedown', claim, true)"))
})

test('the gesture guard re-arms once the real DOM replaces the placeholder', () => {
  const at = SOURCE.indexOf('return installGestureShield(rootRef.current)')
  assert.ok(at > 0, 'shield effect not found')
  const effect = SOURCE.slice(at - 260, at + 140)
  assert.ok(effect.includes('[snapshot.loading]'), 'the first render has no root element')
})

test('the header refresh saves pending edits, reloads, and remounts the frame', () => {
  assert.ok(SOURCE.includes('function reloadState()'))
  assert.ok(SOURCE.includes("store.notice = '刷新成功 ' + dateTimeText()"))
  assert.ok(SOURCE.includes('function commitSave()'))
  assert.ok(SOURCE.includes('var refreshAll = function ()'))
  assert.ok(SOURCE.includes('reloadNonce: (view.reloadNonce || 0) + 1'))
  assert.ok(SOURCE.includes("'↻ 刷新'"))
  assert.ok(SOURCE.includes('className: \'pw-btn pw-refresh\''))
  assert.ok(SOURCE.includes('[route.html, props.reloadNonce]'), 'a new nonce must reload the iframe')
})

test('route width and height are editable as numbers on the canvas bar', () => {
  assert.ok(SOURCE.includes("className: 'pw-sizeedit'"))
  assert.ok(SOURCE.includes("className: 'pw-num'"))
  assert.ok(SOURCE.includes('props.onResizeRoute({ width: value, height: route.height })'))
  assert.ok(SOURCE.includes('props.onResizeRoute({ width: route.width, height: value })'))
  assert.ok(SOURCE.includes("type: 'number'"))
})

test('bullet lists keep their marker through the editor', () => {
  // Quill stores every list as <ol> and marks the style on the <li>. Without
  // this normalisation a PRD degrades into "1. 2. 3." on every save.
  assert.ok(SOURCE.includes('data-list="(?:bullet|checked|unchecked)"'))
  assert.ok(SOURCE.includes("? '<ul>' + inner + '</ul>' : whole"))
})

test('every save path refuses a document that guts its own structure', () => {
  // The field report: bullets vanished, headings duplicated, no dialog. The
  // line-count guard only ran for editor submissions, so Ctrl+S, the 30s flush
  // and addSection walked straight past it.
  assert.ok(SOURCE.includes('function structureRegression(before, after)'))
  assert.ok(SOURCE.includes("if (fromEditor !== 'force') {"))
  assert.ok(SOURCE.includes('confirmLossRef.current !== text'))
  assert.ok(SOURCE.includes('已阻止保存：这次修改让内容结构大幅缩水'))
  assert.ok(SOURCE.includes('scheduleCommit(next, true)'))
  assert.ok(SOURCE.includes('commit(next, fromEditor)'))
})

test('the external-update path cannot masquerade as a user edit', () => {
  // Quill 2 re-emits setContents(..., 'silent') through its mutation observer
  // with source "user", after the seeding flag was already cleared.
  assert.ok(SOURCE.includes('var programmaticUntilRef = useRef(0)'))
  assert.ok(SOURCE.includes('if (Date.now() < programmaticUntilRef.current) return'))
  assert.ok(SOURCE.includes('programmaticUntilRef.current = Date.now() + 1500'))
  // A save echo carries no change; rebuilding the DOM for it is what started
  // the phantom edit chain.
  assert.ok(SOURCE.includes('if (stripAnchorLines(next) === stripAnchorLines(shownRef.current)) return'))
})

test('structure regression flags a gutted body but not an ordinary edit', () => {
  const start = SOURCE.indexOf('function structureProfile(markdown)')
  const end = SOURCE.indexOf('function mergeAnchors(')
  assert.ok(start > 0 && end > start, 'helpers must sit between stripAnchorLines and mergeAnchors')
  const api = new Function(
    SOURCE.slice(start, end) + '; return { structureProfile, structureRegression, describeRegression }',
  )()
  const body = ['## 1. 流程'].concat(Array.from({ length: 8 }, (_v, i) => `- 步骤 ${i} 的说明文字`)).join('\n')
  assert.equal(api.structureRegression(body, body), null)
  assert.equal(api.structureRegression(body, body + '\n- 步骤 8 的说明文字'), null)
  const gutted = api.structureRegression(body, '## 1. 流程\n\n  \n')
  assert.ok(gutted !== null, 'losing every bullet must be flagged')
  assert.deepEqual(gutted.bullets, [8, 0])
})

test('an autosave echo cannot remount the editor or rewrite the document', () => {
  // The pane is keyed by route + explicit refresh only. Keying it by revision
  // remounted Quill on every save: the scroll position jumped to the top and
  // the unmount flush wrote the same text again, looping once per second.
  assert.ok(SOURCE.includes("key: route.id + ':' + (view.reloadNonce || 0)"))
  assert.ok(!/key: route\.id \+ ':' \+ state\.revision/.test(SOURCE))
  // Idempotent commit: identical canonical text must not touch the store.
  assert.ok(SOURCE.includes('if (canonical === lastCommitted.current && canonical === stripAnchorLines(prdToMarkdown(route.prd)))'))
  // Programmatic seeding is not an edit.
  assert.ok(SOURCE.includes('seedingRef.current = true'))
  assert.ok(SOURCE.includes('if (seedingRef.current) return'))
  // Unmount only rescues a dirty draft, never re-saves a clean pane.
  assert.ok(SOURCE.includes('if (!dirtyRef.current) return'))
})
