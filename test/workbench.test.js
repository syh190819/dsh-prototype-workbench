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

import { apply, applyAction, internals } from '../index.js'

const roots = []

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

/** @param {string} root - workspace root. @returns {Promise<string>} its document path. */
function documentPath(root) {
  return join(root, internals.DATA_SUBDIR, 'state.json')
}

after(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

describe('workspace document location', () => {
  it('keeps one document per workspace root', () => {
    const a = internals.workspacePaths('/repo/a')
    const b = internals.workspacePaths('/repo/b')
    assert.equal(a.file.startsWith(join('/repo/a', internals.DATA_SUBDIR)), true)
    assert.notEqual(a.file, b.file)
    assert.equal(a.file.endsWith('state.json'), true)
  })

  it('applyAction writes into the given workspace only', async () => {
    const rootA = await makeRoot()
    const rootB = await makeRoot()
    const pathsA = internals.workspacePaths(rootA)
    const pathsB = internals.workspacePaths(rootB)

    await applyAction('create-route', { routeId: 'only-a', name: 'Only A' }, undefined, pathsA)

    const written = JSON.parse(await readFile(pathsA.file, 'utf8'))
    assert.equal(written.routes.some((route) => route.id === 'only-a'), true)
    await assert.rejects(() => readFile(pathsB.file, 'utf8'))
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

    assert.deepEqual([...captured.tools.keys()].sort(), ['delegate_to_specialist', 'get_prototype_context', 'prototype_apply', 'update_prd', 'update_prototype'].sort())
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
    assert.deepEqual([...captured.tools.keys()].sort(), ['get_prototype_context', 'prototype_apply', 'update_prd', 'update_prototype'].sort())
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
    try { before = JSON.parse(await readFile(documentPath(root), 'utf8')).revision } catch { before = 0 }

    const prd = await captured.tools.get('update_prd').execute({ content: '## 按钮状态\n\n主按钮默认蓝色，hover 加深。\n锚点：button.primary' }, exec)
    assert.equal(prd.ok, true)
    assert.equal(prd.sectionCount, 1)

    const html = '<!doctype html><html><body><button class="primary" id="cta">开始</button></body></html>'
    const prototype = await captured.tools.get('update_prototype').execute({ html }, exec)
    assert.equal(prototype.ok, true)
    assert.equal(prototype.routeId, prd.routeId)

    const context = await captured.tools.get('get_prototype_context').execute({}, exec)
    assert.match(context.prd, /按钮状态/)
    assert.match(context.html, /id="cta"/)
    assert.equal(context.routes.length >= 1, true)

    const stored = JSON.parse(await readFile(documentPath(root), 'utf8'))
    const route = stored.routes.find((item) => item.id === prd.routeId)
    assert.equal(route.prd[0].title, '按钮状态')
    assert.deepEqual(route.prd[0].anchors, ['button.primary'])
    assert.equal(route.html.includes('id="cta"'), true)
    assert.equal(stored.revision, before + 2)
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
      const migrated = JSON.parse(await readFile(paths.file, 'utf8'))
      assert.equal(migrated.routes[0].name, '旧文档')
    } finally {
      process.env.DSH_HOME = previousHome
    }
  })
})
