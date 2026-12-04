/**
 * Host-half tests for the per-workspace document, the paired PRD/prototype
 * tools, and the single-source-of-truth prompt section.
 *
 * Everything runs against a temporary workspace root; nothing touches the real
 * profile, and the fake Cordis context only implements what the plugin uses.
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, it } from 'node:test'

// Keep the install-wide fallback inside a temp directory: a fresh workspace must
// never claim the real profile's document while tests run.
process.env.DSH_HOME = await mkdtemp(join(tmpdir(), 'pw-home-'))

const { apply, applyAction, internals } = await import('../index.js')

const roots = [process.env.DSH_HOME]

/** @returns {Promise<string>} a fresh temporary workspace root. */
async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), 'pw-ws-'))
  roots.push(root)
  return root
}

/**
 * Minimal Cordis stand-in: `inject` hands back a scope whose `get` resolves the
 * same service table, and every registration is captured for assertions.
 */
function fakeContext(services) {
  const tools = new Map()
  const sections = []
  const routes = []
  const captured = { tools, sections, routes }
  const table = {
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
    systemPrompt: {
      section(definition) {
        sections.push(definition)
        return () => {}
      },
    },
    webServer: {
      register(definition) {
        routes.push(definition)
        return () => {}
      },
    },
    attachments: { async saveImage() { throw new Error('not used') } },
    ...services,
  }
  const scopeFor = () => ({
    get: (name) => table[name],
    effect: (fn) => fn(),
  })
  const ctx = {
    get: (name) => table[name],
    effect: (fn) => fn(),
    inject: (_names, callback) => callback(scopeFor()),
    logger: { info() {} },
  }
  return { ctx, captured }
}

/** @param {string} root - workspace root. @returns {string} its metadata file. */
function indexPath(root) {
  return join(root, internals.DATA_SUBDIR, 'index.json')
}

/**
 * Read `index.json` and resolve one route's readable file.
 * @param {string} root - workspace root.
 * @param {string} routeId - route to look up.
 * @param {'page'|'prd'} kind - which of the two route files.
 * @returns {Promise<{ index: any, dir: string, path: string }>} metadata plus absolute path.
 */
async function routeFile(root, routeId, kind) {
  const index = JSON.parse(await readFile(indexPath(root), 'utf8'))
  const entry = index.routes.find((route) => route.id === routeId)
  assert.ok(entry, `route ${routeId} must be listed in index.json`)
  return { index, dir: join(root, internals.DATA_SUBDIR, entry.dir), path: join(root, internals.DATA_SUBDIR, entry.files[kind]) }
}

after(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

describe('workspace document location', () => {
  it('keeps one document per workspace root', () => {
    const a = internals.workspacePaths('/repo/a')
    const b = internals.workspacePaths('/repo/b')
    assert.equal(a.index.startsWith(join('/repo/a', internals.DATA_SUBDIR)), true)
    assert.notEqual(a.index, b.index)
    assert.equal(a.index.endsWith('index.json'), true)
    assert.equal(a.legacy.endsWith('state.json'), true)
    assert.equal(a.pages, join('/repo/a', internals.DATA_SUBDIR, 'pages'))
  })

  it('applyAction writes into the given workspace only', async () => {
    const rootA = await makeRoot()
    const rootB = await makeRoot()
    const pathsA = internals.workspacePaths(rootA)
    const pathsB = internals.workspacePaths(rootB)

    await applyAction('create-route', { routeId: 'only-a', name: 'Only A' }, undefined, pathsA)

    const written = JSON.parse(await readFile(pathsA.index, 'utf8'))
    assert.equal(written.routes.some((route) => route.id === 'only-a'), true)
    assert.equal(JSON.stringify(written).includes('<!doctype'), false)
    const route = written.routes.find((item) => item.id === 'only-a')
    assert.match(await readFile(join(rootA, internals.DATA_SUBDIR, route.files.page), 'utf8'), /^<!doctype html>/i)
    await assert.rejects(() => readFile(pathsB.index, 'utf8'))
  })

  it('serves the bundled template when a workspace has no prototype folder, without writing files', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    const document = await internals.readDocument(paths)

    assert.equal(document.isTemplate, true)
    assert.equal(document.revision, 0)
    assert.deepEqual(document.routes.map((route) => route.id), ['welcome', 'settings'])
    assert.equal(document.home, 'welcome')
    assert.equal(document.activeRouteId, 'welcome')
    const templateIndex = JSON.parse(await readFile(join(internals.templatePaths().dir, 'index.json'), 'utf8'))
    for (const route of document.routes) {
      const files = templateIndex.routes.find((entry) => entry.id === route.id).files
      assert.match(route.html, /^<!doctype html>/i)
      assert.ok(route.prd.length >= 10, `${route.id} template should carry the full PRD family set`)
      const structure = route.prd.find((section) => section.title === '页面结构')
      assert.ok(structure && structure.anchors.length > 0,
        `${route.id} template structure section must bind to real selectors`)
      const pageHtml = await readFile(join(internals.templatePaths().dir, files.page), 'utf8')
      assert.match(pageHtml, /^<!doctype html>/i)
      for (const selector of structure.anchors) {
        const token = selector.startsWith('#') ? `id="${selector.slice(1)}"` : `class="${selector.slice(1)}"`
        if (selector.startsWith('#')) assert.ok(pageHtml.includes(token), `${route.id} missing ${selector}`)
        else assert.ok(pageHtml.includes(selector.slice(1)), `${route.id} missing ${selector}`)
      }
      assert.match(await readFile(join(internals.templatePaths().dir, files.prd), 'utf8'), /^## /m)
    }
    await assert.rejects(() => readFile(paths.index, 'utf8'))
    await assert.rejects(() => readFile(paths.dir, 'utf8'))
  })

  it('materialises a workspace copy on first write, then reads from that copy', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    const template = await internals.readTemplateDocument()
    assert.ok(template)

    const written = await applyAction('apply', { route: 'welcome', width: 1280, html: '<!doctype html><html><body>edited</body></html>' }, undefined, paths)
    assert.equal(written.document.isTemplate, undefined)
    assert.equal(written.document.routes.find((route) => route.id === 'welcome').width, 1280)

    const index = JSON.parse(await readFile(paths.index, 'utf8'))
    assert.equal(index.routes.some((route) => route.id === 'settings'), true)
    const stored = await internals.readDocument(paths)
    assert.equal(stored.isTemplate, undefined)
    assert.equal(stored.routes.find((route) => route.id === 'welcome').width, 1280)
    assert.match(await readFile(join(root, internals.DATA_SUBDIR, index.routes.find((route) => route.id === 'settings').files.prd), 'utf8'), /^## 业务场景/m)
  })

  it('keeps an existing workspace document instead of showing the template', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    await applyAction('create-route', { routeId: 'own', name: '自有页面', path: '/own' }, undefined, paths)
    // A real workspace starts from the template on first read, then edits are
    // layered on top of that copy — the two template routes stay present.

    const document = await internals.readDocument(paths)
    assert.equal(document.isTemplate, undefined)
    assert.ok(document.routes.some((route) => route.id === 'own'))
    assert.ok(document.routes.some((route) => route.id === 'welcome'))
  })
})

describe('PRD helpers', () => {
  it('parses Markdown sections and anchors', () => {
    const sections = internals.parsePrdMarkdown('## 需求规则\n\n按钮必须可点。\n锚点：button.primary, #hero\n\n## 验收要点\n\n不出现横向滚动。')
    assert.equal(sections.length, 2)
    assert.equal(sections[0].title, '需求规则')
    assert.deepEqual(sections[0].anchors, ['button.primary', '#hero'])
    assert.equal(sections[1].body, '不出现横向滚动。')
    assert.equal(new Set(sections.map((item) => item.id)).size, 2)
  })

  it('rejects content without any section', () => {
    assert.throws(() => internals.parsePrdMarkdown('没有标题的正文'), /at least one/)
  })

  it('renders back to Markdown that keeps anchors', () => {
    const markdown = internals.prdToMarkdown([{ id: 'a', title: '规则', body: '正文', anchors: ['#hero'] }])
    assert.match(markdown, /## 规则/)
    assert.match(markdown, /锚点：#hero/)
  })
})

describe('prototype HTML patching', () => {
  const page = '<!doctype html><html><body><div class="card" id="outer"><div id="inner">old</div></div><button class="primary">go</button></body></html>'

  it('replaces a nested element without swallowing its parent', () => {
    const next = internals.replaceElementInner(page, 'inner', 'new')
    assert.match(next, /<div id="inner">new<\/div>/)
    assert.match(next, /id="outer"/)
  })

  it('replaces a container that contains same-name children', () => {
    const nested = '<body><div id="wrap"><div>a</div><div>b</div></div></body>'
    const next = internals.replaceElementInner(nested, 'wrap', '<p>flat</p>')
    assert.equal(next, '<body><div id="wrap"><p>flat</p></div></body>')
  })

  it('reports a missing id and an unclosed element', () => {
    assert.throws(() => internals.replaceElementInner(page, 'ghost', 'x'), /not found/)
    assert.throws(() => internals.replaceElementInner('<body><div id="open">x</body>', 'open', 'y'), /not closed/)
  })

  it('accepts a full document but rejects a stray fragment', () => {
    assert.equal(internals.nextRouteHtml(page, { html: '<html><body>next</body></html>' }).includes('next'), true)
    assert.throws(() => internals.nextRouteHtml(page, { html: 'just text' }), /complete document/)
    assert.equal(internals.nextRouteHtml(page, { html_fragment: 'fresh', selector: 'body' }).includes('fresh'), true)
  })
})

describe('host tool registration', () => {
  it('registers the paired tools, the context reader and the policy', async () => {
    const root = await makeRoot()
    const { ctx, captured } = fakeContext({
      workingDirectory: {
        async ensure() { return root },
        get() { return root },
      },
      subagents: { startActivation() { return { dispose() {} } } },
    })
    apply(ctx)

    assert.deepEqual([...captured.tools.keys()].sort(), ['delegate_to_specialist', 'get_prototype_context', 'prototype_apply', 'prototype_link', 'update_prd', 'update_prototype'].sort())
    for (const definition of captured.tools.values()) {
      assert.equal(definition.output !== undefined, true, `${definition.name} must declare output`)
      assert.equal(typeof definition.output.render, 'function', `${definition.name} must render`)
    }
    assert.equal(captured.sections.length, 1)
    assert.equal(captured.sections[0].name, 'prototype-workbench:single-source')
    assert.equal(captured.sections[0].text({ agent: undefined }), '')
    assert.match(captured.sections[0].text({ agent: {} }), /update_prd/)
    assert.equal(captured.routes.length, 4)
    assert.deepEqual(
      captured.routes.map((route) => route.path).sort(),
      [`${'/prototype-workbench'}/api`, `${'/prototype-workbench'}/api/reveal`, `${'/prototype-workbench'}/vendor`, `${'/prototype-workbench'}/evidence`].sort(),
    )
  })

  it('skips delegate_to_specialist when the subagent service is absent', async () => {
    const root = await makeRoot()
    const { ctx, captured } = fakeContext({ workingDirectory: { async ensure() { return root }, get() { return root } } })
    apply(ctx)
    assert.deepEqual([...captured.tools.keys()].sort(), ['get_prototype_context', 'prototype_apply', 'prototype_link', 'update_prd', 'update_prototype'].sort())
  })

  it('update_prd then update_prototype write the same workspace document', async () => {
    const root = await makeRoot()
    const { ctx, captured } = fakeContext({
      workingDirectory: {
        async ensure() { return root },
        get() { return root },
      },
    })
    apply(ctx)
    const signal = new AbortController().signal
    const exec = { agent: { id: 'agent-1' }, signal }
    // A legacy install-wide document may be migrated into this fresh workspace,
    // so the absolute revision depends on the host: assert the delta instead.
    let before = 0
    try { before = JSON.parse(await readFile(indexPath(root), 'utf8')).revision } catch { before = 0 }

    const prd = await captured.tools.get('update_prd').execute({ content: '## 按钮状态\n\n主按钮默认蓝色，hover 加深。\n锚点：button.primary' }, exec)
    assert.equal(prd.ok, true)
    assert.equal(prd.sectionCount, 1)
    const prdFiles = (await routeFile(root, prd.routeId, 'prd')).index.routes.find((route) => route.id === prd.routeId)
    assert.equal(prd.prdPath, `${prdFiles.dir}/prd.md`)

    const html = '<!doctype html><html><body><button class="primary" id="cta">开始</button></body></html>'
    const prototype = await captured.tools.get('update_prototype').execute({ html }, exec)
    assert.equal(prototype.ok, true)
    assert.equal(prototype.routeId, prd.routeId)

    const context = await captured.tools.get('get_prototype_context').execute({}, exec)
    assert.match(context.prd, /按钮状态/)
    assert.match(context.html, /id="cta"/)
    assert.equal(context.routes.length >= 1, true)

    const stored = JSON.parse(await readFile(indexPath(root), 'utf8'))
    assert.equal(stored.revision, before + 2)
    assert.equal(JSON.stringify(stored).includes('<!doctype'), false)
    assert.equal(JSON.stringify(stored).includes('按钮状态'), false)
    const pagePath = join(root, internals.DATA_SUBDIR, prototype.pagePath)
    assert.equal(await readFile(pagePath, 'utf8'), html)
    const served = internals.parsePrdMarkdown(await readFile(pagePath.replace(/page\.html$/, 'prd.md'), 'utf8'))
    assert.equal(served[0].title, '按钮状态')
    assert.deepEqual(served[0].anchors, ['button.primary'])
  })

  it('migrates the install-wide document into a fresh workspace once', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    // Keep the legacy install-wide document inside the temp area too.
    const previousHome = process.env.DSH_HOME
    process.env.DSH_HOME = await makeRoot()
    const legacyFile = join(process.env.DSH_HOME, 'prototype-workbench', 'state.json')
    await mkdir(dirname(legacyFile), { recursive: true })
    const legacyDocument = { version: 2, revision: 7, activeRouteId: 'legacy', activeTab: 'demo', routes: [{ id: 'legacy', name: '旧文档', path: '/', width: 1280, height: 800, html: '<html><body>legacy</body></html>', prd: [] }], annotations: [] }
    await writeFile(legacyFile, JSON.stringify(legacyDocument), 'utf8')

    try {
      const { ctx, captured } = fakeContext({ workingDirectory: { async ensure() { return root }, get() { return root } } })
      apply(ctx)
      const context = await captured.tools.get('get_prototype_context').execute({}, { agent: {}, signal: new AbortController().signal })
      assert.equal(context.routeId, 'legacy')
      const migrated = JSON.parse(await readFile(paths.index, 'utf8'))
      assert.equal(migrated.routes[0].name, '旧文档')
      assert.equal(migrated.routes[0].dir, 'pages/home-legacy')
      assert.equal(await readFile(join(root, internals.DATA_SUBDIR, migrated.routes[0].files.page), 'utf8'), '<html><body>legacy</body></html>')
      // The install-wide starter document stays in place (read only).
      assert.equal(JSON.parse(await readFile(legacyFile, 'utf8')).revision, 7)
      const marker = JSON.parse(await readFile(paths.marker, 'utf8'))
      assert.equal(marker.source, legacyFile)
      assert.equal(paths.dir, join(root, 'prototype'))
    } finally {
      process.env.DSH_HOME = previousHome
    }
  })
})

describe('readable file tree', () => {
  const html = '<!doctype html><html><body><h1>落地页</h1><button class="primary" id="cta">开始</button></body></html>'
  const prd = [
    { id: 'hero', title: '首屏', body: '展示主标题。', anchors: ['h1'] },
    { id: 'cta', title: '行动点', body: '主按钮可点。', anchors: ['button.primary'] },
  ]

  it('writes a readable page.html and prd.md per route', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    await applyAction('create-route', { routeId: 'landing', name: '落地页', path: '/landing', html, prd }, undefined, paths)

    const page = await routeFile(root, 'landing', 'page')
    const markdown = await readFile((await routeFile(root, 'landing', 'prd')).path, 'utf8')
    assert.equal(page.path, join(root, internals.DATA_SUBDIR, 'pages', 'landing-landing', 'page.html'))
    assert.equal(await readFile(page.path, 'utf8'), html)
    assert.match(markdown, /^## 首屏$/m)
    assert.match(markdown, /锚点：button\.primary/)
    assert.deepEqual(
      internals.parsePrdMarkdown(markdown).map((section) => [section.title, section.body, section.anchors]),
      prd.map((section) => [section.title, section.body, section.anchors]),
    )
  })

  it('keeps the document readable from the index and the two files', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    await applyAction('create-route', { routeId: 'landing', name: '落地页', path: '/landing', html, prd }, undefined, paths)

    const index = JSON.parse(await readFile(paths.index, 'utf8'))
    assert.equal(JSON.stringify(index).includes('<!doctype'), false)
    assert.equal(JSON.stringify(index).includes('展示主标题'), false)
    assert.equal(index.routes.every((route) => typeof route.files.page === 'string' && typeof route.files.prd === 'string'), true)

    const reread = await internals.readDocument(paths)
    const route = reread.routes.find((item) => item.id === 'landing')
    assert.equal(route.html, html)
    assert.deepEqual(route.prd.map((section) => [section.title, section.body, section.anchors]), prd.map((section) => [section.title, section.body, section.anchors]))
    assert.equal(reread.revision, index.revision)
  })

  it('renames a migrated state.json to state.legacy.json without losing content', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    const legacy = {
      version: 2,
      revision: 4,
      activeRouteId: 'legacy',
      activeTab: 'demo',
      routes: [{ id: 'legacy', name: '旧页', path: '/', width: 1280, height: 800, html, prd: [{ id: 'p', title: '规则', body: '正文', anchors: ['body'] }] }],
      annotations: [],
    }
    await mkdir(paths.dir, { recursive: true })
    await writeFile(paths.legacy, JSON.stringify(legacy), 'utf8')

    const document = await internals.readDocument(paths)
    assert.equal(document.revision, 4)
    assert.equal(document.routes[0].html, html)
    assert.deepEqual(document.routes[0].prd.map((section) => [section.title, section.body, section.anchors]), [['规则', '正文', ['body']]])

    await assert.rejects(() => readFile(paths.legacy, 'utf8'))
    assert.equal(JSON.parse(await readFile(join(paths.dir, 'state.legacy.json'), 'utf8')).routes[0].name, '旧页')
    const index = JSON.parse(await readFile(paths.index, 'utf8'))
    assert.equal(index.revision, 4)
    assert.equal(JSON.stringify(index).includes('<!doctype'), false)
  })

  it('moves a hidden .prototype-workbench folder into the visible prototype folder', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    const hidden = join(root, '.prototype-workbench')
    await mkdir(join(hidden, 'pages', 'legacy'), { recursive: true })
    const hiddenIndex = {
      version: 2, revision: 9, home: 'legacy', activeRouteId: 'legacy', activeTab: 'demo', annotations: [],
      routes: [{ id: 'legacy', name: '隐藏旧页', path: '/', width: 1280, height: 800, dir: 'pages/legacy', files: { page: 'pages/legacy/page.html', prd: 'pages/legacy/prd.md' } }],
    }
    await writeFile(join(hidden, 'index.json'), JSON.stringify(hiddenIndex), 'utf8')
    await writeFile(join(hidden, 'pages', 'legacy', 'page.html'), '<!doctype html><html><body>hidden</body></html>', 'utf8')
    await writeFile(join(hidden, 'pages', 'legacy', 'prd.md'), '## 旧条款', 'utf8')

    const document = await internals.readDocument(paths)
    assert.equal(document.revision, 9)
    assert.equal(document.routes[0].html, '<!doctype html><html><body>hidden</body></html>')
    assert.equal(document.routes[0].prd[0].title, '旧条款')
    assert.equal(JSON.parse(await readFile(paths.index, 'utf8')).routes[0].id, 'legacy')
    assert.equal(paths.dir, join(root, 'prototype'))
    // The hidden folder is parked for rollback, not deleted.
    await assert.rejects(() => readFile(join(hidden, 'index.json'), 'utf8'))
    assert.equal(JSON.parse(await readFile(join(root, '.prototype-workbench.migrated', 'index.json'), 'utf8')).revision, 9)
  })

  it('degrades a missing page.html to a placeholder instead of failing', async () => {    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    await applyAction('create-route', { routeId: 'gone', name: 'Gone', path: '/gone', html }, undefined, paths)
    const page = await routeFile(root, 'gone', 'page')
    await rm(page.path)

    const document = await internals.readDocument(paths)
    assert.equal(document.routes.find((route) => route.id === 'gone').html, '<!doctype html><html><body></body></html>')
  })

  it('reports a corrupt index.json instead of overwriting it', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    await applyAction('create-route', { routeId: 'keep', name: 'Keep', path: '/keep' }, undefined, paths)
    await writeFile(paths.index, '{ not json', 'utf8')
    await assert.rejects(() => internals.readDocument(paths), /is not valid JSON/)
    assert.equal(await readFile(paths.index, 'utf8'), '{ not json')
  })
})

describe('PRD round-trip fidelity', () => {
  it('keeps anchors on the first line of a section and round-trips them', () => {
    const markdown = internals.prdToMarkdown([
      { id: 'a', title: '按钮规则', body: '默认蓝色。', anchors: ['#hero', 'button.primary'] },
    ])
    assert.equal(markdown, '## 按钮规则\n锚点：#hero, button.primary\n\n默认蓝色。')
    const parsed = internals.parsePrdMarkdown(markdown)
    assert.deepEqual(parsed[0].anchors, ['#hero', 'button.primary'])
    assert.equal(parsed[0].body, '默认蓝色。')

    // A body that already declares its anchor line must not gain a second copy.
    const declared = internals.prdToMarkdown([{ id: 'b', title: '已有锚点', body: '锚点：#a\n\n正文', anchors: ['#a'] }])
    assert.equal(declared.split('锚点：').length - 1, 1)
    assert.deepEqual(internals.parsePrdMarkdown(declared)[0].anchors, ['#a'])
  })

  it('derives the same section ids every time the same Markdown is read', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    await applyAction(
      'create-route',
      { routeId: 'stable', name: '稳定页', prd: [{ id: 'written-a', title: '标题一', body: 'A' }, { id: 'written-b', title: '标题二', body: 'B' }] },
      undefined,
      paths,
    )
    const ids = (document) => document.routes.find((route) => route.id === 'stable').prd.map((section) => section.id)
    const first = await internals.readDocument(paths)
    const second = await internals.readDocument(paths)
    assert.deepEqual(ids(first), ids(second))
    assert.equal(ids(first).length, 2)
    assert.equal(new Set(ids(first)).size, 2)
    for (const id of ids(first)) assert.match(id, /^prd-[0-9a-f]{6}$/)
  })

  it('round-trips an image URL in the body and never serialises the evidence list', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    const url = '/prototype-workbench/evidence/abc123def456.png?sessionId=s-1'
    const body = `区域截图说明\n\n![区域截图](${url})`
    await applyAction(
      'create-route',
      { routeId: 'shot', name: '截图页', prd: [{ id: 'p1', title: '证据', body, anchors: ['#shot'] }] },
      undefined,
      paths,
    )
    const document = await internals.readDocument(paths)
    assert.equal(document.routes.find((route) => route.id === 'shot').prd[0].body, body)

    const index = JSON.parse(await readFile(paths.index, 'utf8'))
    const entry = index.routes.find((route) => route.id === 'shot')
    const markdown = await readFile(join(root, internals.DATA_SUBDIR, entry.files.prd), 'utf8')
    assert.equal(markdown.startsWith('## 证据\n锚点：#shot\n\n'), true)
    assert.equal(markdown.includes(url), true)
    assert.equal(markdown.includes('attachmentId'), false)
    assert.equal(markdown.includes('"rect"'), false)
  })

  it('rejects an invalid "content" PRD through the same validation as "sections"', async () => {
    const root = await makeRoot()
    const { ctx, captured } = fakeContext({
      workingDirectory: {
        async ensure() { return root },
        get() { return root },
      },
    })
    apply(ctx)
    const exec = { agent: { id: 'agent-content' }, signal: new AbortController().signal }
    await captured.tools.get('update_prd').execute({ content: '## 正常\n\n正文' }, exec)
    const before = JSON.parse(await readFile(indexPath(root), 'utf8')).revision

    const hugeBody = 'x'.repeat(100_001)
    await assert.rejects(
      () => captured.tools.get('update_prd').execute({ content: `## 巨长节\n\n${hugeBody}` }, exec),
      /prd\[0\] title\/body is invalid/,
    )
    const after = JSON.parse(await readFile(indexPath(root), 'utf8')).revision
    assert.equal(after, before)
  })
})

describe('oversized PRD body guard', () => {
  const LONG = 'x'.repeat(25_000)

  /** @param {string} root - workspace root. @returns {Promise<string>} absolute prd.md path. */
  async function prdPathFor(root) {
    const index = JSON.parse(await readFile(indexPath(root), 'utf8'))
    return join(root, internals.DATA_SUBDIR, index.routes.find((route) => route.id === 'big').files.prd)
  }

  it('truncates on read, flags the section, and restores the full text on an unrelated write', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    await applyAction('create-route', { routeId: 'big', name: '大节', prd: [{ id: 'big-1', title: '长节', body: LONG }] }, undefined, paths)

    const guarded = await internals.readDocument(paths)
    const section = guarded.routes.find((route) => route.id === 'big').prd[0]
    assert.equal(section.oversized, true)
    assert.equal(section.body.length < 2200, true)
    assert.match(section.body, /请勿直接编辑/)
    assert.equal(guarded.warnings.length, 1)
    assert.equal(guarded.warnings[0].code, 'prd-body-oversized')
    assert.equal(guarded.warnings[0].chars, LONG.length)

    // An unrelated write (viewport width) must not clobber the stored section.
    await applyAction('apply', { route: 'big', width: 1280 }, undefined, paths)
    const stored = internals.parsePrdMarkdown(await readFile(await prdPathFor(root), 'utf8'))
    assert.equal(stored[0].body, LONG)
    assert.equal(stored[0].body.includes('请勿直接编辑'), false)
  })

  it('refuses to write a truncated body back as if it were the real text', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    await applyAction('create-route', { routeId: 'big', name: '大节', prd: [{ id: 'big-1', title: '长节', body: LONG }] }, undefined, paths)
    const guarded = await internals.readDocument(paths)
    const truncated = guarded.routes.find((route) => route.id === 'big').prd[0].body
    await assert.rejects(
      () => applyAction('apply', { route: 'big', prd: [{ id: 'replaced', title: '换了个标题', body: truncated }] }, undefined, paths),
      /truncated for display/,
    )
    const stored = internals.parsePrdMarkdown(await readFile(await prdPathFor(root), 'utf8'))
    assert.equal(stored[0].body, LONG)
  })
})
