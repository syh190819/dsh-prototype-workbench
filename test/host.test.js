import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = await mkdtemp(join(tmpdir(), 'prototype-workbench-test-'))
const { applyAction, internals, normaliseDocument } = await import('../index.js')
const stateFile = join(process.env.DSH_HOME, 'prototype-workbench', 'index.json')

async function state() {
  return JSON.parse(await readFile(stateFile, 'utf8'))
}

test('v1 migration retains valid evidence image refs and rect-only regions', () => {
  const migrated = normaliseDocument({
    version: 1,
    routes: [{
      id: 'r', name: 'R', path: '/r', width: 800, height: 600, html: '<html></html>',
      prd: [{ id: 'p', title: 'P', body: 'B', anchors: [], evidence: [
        { rect: { x: 1, y: 2, width: 30, height: 40 }, image: { attachmentId: 'sha256:x', mediaType: 'image/png', bytes: 42, width: 3, height: 4 } },
        { rect: { x: 3, y: 4, width: 10, height: 20 }, region: true, note: 'region', createdAt: '2026-01-01T00:00:00.000Z' },
      ] }],
    }],
    annotations: [{ id: 'a', rect: { x: 9, y: 8, width: 7, height: 6 } }],
  })
  assert.equal(migrated.version, 2)
  assert.equal(migrated.revision, 0)
  assert.equal(migrated.routes[0].prd[0].evidence.length, 2)
  assert.equal(migrated.routes[0].prd[0].evidence[0].image.attachmentId, 'sha256:x')
  assert.deepEqual(migrated.routes[0].prd[0].evidence[1].rect, { x: 3, y: 4, width: 10, height: 20 })
  assert.deepEqual(migrated.annotations[0].rect, { x: 9, y: 8, width: 7, height: 6 })
})

test('shared actions create routes, attach regions/images, and advance revisions', async () => {
  const created = await applyAction('create-route', {
    routeId: 'checkout', name: 'Checkout', path: '/checkout', width: 900, height: 700,
    html: '<!doctype html><html></html>', prd: [{ id: 'checkout-prd', title: 'Checkout', body: 'Form', anchors: [] }],
  })
  assert.equal(created.document.version, 2)
  assert.equal(created.document.revision, 1)
  let parentRouteId = 'checkout'
  for (let depth = 2; depth <= 10; depth += 1) {
    const childId = `checkout-level-${depth}`
    const nested = await applyAction('create-route', { routeId: childId, parentRouteId, name: childId, path: `/checkout/${depth}` })
    assert.equal(nested.document.routes.find((route) => route.id === childId).parentRouteId, parentRouteId)
    parentRouteId = childId
  }
  await assert.rejects(applyAction('create-route', { routeId: 'checkout-level-11', parentRouteId, path: '/checkout/11' }), /limited to 10 levels/)

  // Section ids are derived from titles when the Markdown is parsed back, so read
  // the stored document to learn the id the rest of the flow must use.
  const storedDocument = await internals.readDocument(internals.workspacePaths(undefined))
  const prdId = storedDocument.routes.find((route) => route.id === 'checkout').prd[0].id

  const region = await applyAction('attach-region', {
    routeId: 'checkout', prdId, rect: { x: 4, y: 5, width: 40, height: 20 }, note: 'selected region',
  })
  assert.equal(region.document.revision, 11)
  assert.equal(region.document.routes.find((route) => route.id === 'checkout').prd[0].evidence[0].region, true)

  let received
  const image = await applyAction('attach-image', {
    routeId: 'checkout', prdId, rect: { x: 1, y: 2, width: 30, height: 20 },
    image: { mediaType: 'image/png', dataBase64: Buffer.from('image bytes').toString('base64'), name: 'screen.png' },
  }, { saveImage: async (input) => { received = input; return { attachmentId: 'sha256:image', mediaType: input.mediaType, bytes: input.data.length, width: 1, height: 1, name: input.name } } })
  assert.equal(received.data.toString(), 'image bytes')
  assert.equal(image.document.revision, 12)
  assert.equal(image.document.routes.find((route) => route.id === 'checkout').prd[0].evidence[1].image.attachmentId, 'sha256:image')
})

test('invalid action does not partially persist, and concurrent writes serialize', async () => {
  const before = await state()
  await assert.rejects(applyAction('apply', { route: 'checkout', width: 20000, html: '<html>mutated</html>' }), /width must be between/)
  assert.deepEqual(await state(), before)

  const [a, b] = await Promise.all([
    applyAction('apply', { route: 'checkout', width: 901 }),
    applyAction('apply', { route: 'checkout', height: 701 }),
  ])
  assert.ok(a.document.revision < b.document.revision || b.document.revision < a.document.revision)
  assert.equal((await state()).revision, 14)
})

test.after(async () => {
  await rm(process.env.DSH_HOME, { recursive: true, force: true })
})

test('prdAuthoringWarnings flags the three shapes the policy forbids', () => {
  const empty = internals.prdAuthoringWarnings([
    { id: 'a', title: '空章', body: '', anchors: [] },
  ])
  assert.ok(empty.some((line) => line.includes('空章') && line.includes('无')))
  assert.ok(empty.some((line) => line.includes('只有 1 章')), 'missing chapters must be reported')

  const prose = internals.prdAuthoringWarnings([
    { id: 'a', title: '长段', body: '这一章把触发、过程、成功、失败全写在一段里。'.repeat(30), anchors: [] },
  ])
  assert.ok(prose.some((line) => line.includes('长段') && line.includes('###')))

  const good = ['一', '二', '三', '四', '五'].map((name) => ({
    id: name,
    title: name,
    body: '### 触发\n\n点按钮。\n\n#### 失败\n\n提示原文。',
    anchors: [],
  }))
  assert.deepEqual(internals.prdAuthoringWarnings(good), [], 'a chapter with ### subsections is fine')
})

test('the shipped policy demands every chapter and allows h3 under h4 rules', () => {
  const policy = internals.PROMPT_POLICY
  assert.ok(policy.includes('### Document shape: chapter → section → rule'))
  assert.ok(policy.includes('`####` is one finer point'))
  assert.ok(policy.includes('write `无` or `/`'), 'the 无 rule must be spelled out')
  assert.ok(policy.includes('Write what was actually built'))
  assert.ok(policy.includes('待确认'))
})
