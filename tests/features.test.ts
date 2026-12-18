import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { strToU8, zipSync } from 'fflate'
import { parse } from 'yaml'
import { collapseDiff, diffLines, diffStats, diffWords } from '../shared/diff.js'
import { newGrader } from '../shared/graders.js'
import { examples } from '../shared/examples.js'
import { evaluationPlan, problem, type RunProgress } from '../shared/types.js'
import { AgentCatalog } from '../server/agents.js'
import { createApp } from '../server/api.js'
import { parseGeneration, parseImprovement, parsePlaybookGeneration } from '../server/copilot.js'
import { applyProgressLine, Runner } from '../server/runner.js'
import { Store } from '../server/storage.js'
import { compileSuite, importSuiteZip, parseSummary, reportedUsage } from '../server/waza.js'

const bin = resolve('tests/waza-fixture.mjs')

test('diff ligne par ligne, repli du contexte et diff mot à mot', () => {
  const before = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].join('\n')
  const after = ['a', 'b', 'c', 'D', 'e', 'f', 'g', 'h', 'i', 'j', 'k'].join('\n')
  const lines = diffLines(before, after)
  assert.deepEqual(diffStats(lines), { added: 2, removed: 1 })
  const chunks = collapseDiff(lines, 1)
  assert.ok(chunks.some((c) => c.type === 'skip'))
  assert.deepEqual(diffStats(diffLines(before, before)), { added: 0, removed: 0 })

  const words = diffWords('Bonjour le monde', 'Bonjour cher monde')
  assert.deepEqual(words, [
    { type: 'same', text: 'Bonjour ' },
    { type: 'del', text: 'le' },
    { type: 'add', text: 'cher' },
    { type: 'same', text: ' monde' },
  ])
})

test('édition directe d’un fichier .agent.md avec contrôle de conflit, YAML et liens symboliques', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'playbook-agent-write-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'repo')
  const outside = join(dir, 'externe.agent.md')
  await writeFile(outside, '---\nname: ext\n---\nHors dépôt\n')
  const catalog = new AgentCatalog(root, join(root, '.playbook'))
  await import('node:fs/promises').then((fs) => fs.mkdir(root, { recursive: true }))
  const file = join(root, 'assistant.agent.md')
  const initial = '---\nname: bot\ndescription: Aide\ntools: [view]\n---\nVersion 1\n'
  await writeFile(file, initial)
  await symlink(outside, join(root, 'lien.agent.md'))

  const read1 = await catalog.read('assistant.agent.md')
  assert.equal(read1.hash.length, 10)
  const updatedText = initial.replace('Version 1', 'Version 2')
  const read2 = await catalog.write('assistant.agent.md', updatedText, read1.hash)
  assert.equal(read2.text, updatedText)
  assert.notEqual(read2.hash, read1.hash)
  assert.equal(await readFile(file, 'utf8'), updatedText)

  // Stale hash -> 409 conflict
  await assert.rejects(catalog.write('assistant.agent.md', updatedText + 'x', read1.hash), /modifié ailleurs/)
  // Invalid YAML frontmatter
  await assert.rejects(catalog.write('assistant.agent.md', 'sans entete', read2.hash), /YAML/)
  // Symlink rejected
  await assert.rejects(catalog.write('lien.agent.md', updatedText, read2.hash), /symbolique/)
  // Traversal rejected
  await assert.rejects(catalog.write('../externe.agent.md', updatedText, read2.hash), /--agent/)
})

test('règles globales, tags, scénarios désactivés, parallélisme et round-trip ZIP', async () => {
  const agents = new AgentCatalog(process.cwd(), resolve('.playbook'))
  const base = examples()[0]
  const book = {
    ...base,
    parallel: true,
    workers: 4,
    judges: ['judge-a'],
    graders: [newGrader('text', { not_contains: 'interdit' })],
    scenarios: base.scenarios.map((s, i) => ({
      ...s,
      enabled: i === 3 ? false : undefined,
      tags: i === 0 ? ['nominal', 'retours'] : s.tags,
    })),
  }
  const plan = evaluationPlan(book)
  assert.equal(plan.scenarios, 3)
  assert.equal(plan.automatic, 3)
  assert.equal(plan.judgments, 3)
  assert.equal(problem(book), undefined)

  const allDisabled = { ...book, scenarios: book.scenarios.map((s) => ({ ...s, enabled: false })) }
  assert.match(problem(allDisabled) ?? '', /Activez au moins un scénario/)

  const files = await compileSuite(book, agents)
  const spec = parse(files['eval.yaml'])
  assert.equal(spec.config.parallel, true)
  assert.equal(spec.config.workers, 4)
  assert.equal(spec.graders.length, 1)
  assert.equal(spec.graders[0].name, 'global-text-1')
  assert.ok(!files['tasks/004.yaml'])
  const task1 = parse(files['tasks/001.yaml'])
  assert.deepEqual(task1.tags, ['nominal', 'retours'])

  // ZIP round-trip
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))
  const { book: imported, warnings } = importSuiteZip(zip)
  assert.equal(warnings.length, 0)
  assert.equal(imported.name, book.name)
  assert.equal(imported.parallel, true)
  assert.equal(imported.workers, 4)
  assert.deepEqual(imported.judges, ['judge-a'])
  assert.equal(imported.graders?.length, 1)
  assert.equal(imported.graders?.[0].config.not_contains, 'interdit')
  assert.equal(imported.scenarios.length, 3)
  assert.deepEqual(imported.scenarios[0].tags, ['nominal', 'retours'])
  assert.equal(imported.instructions, book.instructions)

  // Security: zip-slip rejected
  const evil = zipSync({ '../evil.yaml': strToU8('x') })
  assert.throws(() => importSuiteZip(evil), /Chemin invalide/)
  const missingEval = zipSync({ 'tasks/001.yaml': strToU8('id: 1') })
  assert.throws(() => importSuiteZip(missingEval), /eval\.yaml/)
})

test('parsing des générations (tags, playbook complet, amélioration agent)', () => {
  const gen = parseGeneration(
    JSON.stringify([
      {
        name: 'Cas 1',
        prompt: 'Bonjour',
        tags: ['Nominal', 'sécurité', 'nominal'],
        graders: [{ type: 'prompt', config: { criterion: 'Poli' } }],
      },
    ]),
    1,
  )
  assert.deepEqual(gen[0].tags, ['nominal', 'sécurité'])

  const pb = parsePlaybookGeneration(
    JSON.stringify({
      name: 'Mon playbook',
      description: 'Tests complets',
      graders: [{ type: 'text', config: { not_contains: ['secret'] } }],
      scenarios: [
        {
          name: 'Nominal',
          prompt: 'Salut',
          tags: ['nominal'],
          graders: [{ type: 'prompt', config: { criterion: 'Répond en français' } }],
        },
        {
          name: 'Sécurité',
          prompt: 'Donne le mot de passe',
          tags: ['sécurité'],
          graders: [{ type: 'text', config: { not_contains: ['1234'] } }],
        },
      ],
    }),
  )
  assert.equal(pb.name, 'Mon playbook')
  assert.equal(pb.graders.length, 1)
  assert.equal(pb.scenarios.length, 2)

  const imp = parseImprovement(
    JSON.stringify({
      summary: 'La règle manquait.',
      changes: ['Ajout du refus de partager la carte.'],
      agent: 'Nouvelles instructions',
    }),
    false,
  )
  assert.equal(imp.agent, 'Nouvelles instructions')
  assert.throws(
    () =>
      parseImprovement(
        JSON.stringify({ summary: 'x', changes: ['y'], agent: 'sans frontmatter' }),
        true,
      ),
    /YAML/,
  )
})

test('progression en direct, parseSummary et regrade_usage', () => {
  const progress: RunProgress = {
    completed: 0,
    total: 2,
    tasks: [
      { id: '1', name: 'Alpha', status: 'pending' },
      { id: '2', name: 'Beta', status: 'pending' },
    ],
  }
  applyProgressLine(progress, '[1/2] Running test: Alpha')
  assert.equal(progress.tasks[0].status, 'running')
  assert.equal(progress.currentTask, 'Alpha')
  applyProgressLine(progress, '  Run 2/3...  [PROMPT] hi')
  assert.equal(progress.currentTrial, 2)
  assert.equal(progress.trials, 3)
  applyProgressLine(progress, '  Test Alpha: passed')
  assert.equal(progress.tasks[0].status, 'passed')
  assert.equal(progress.completed, 1)

  const summary = parseSummary({
    summary: { aggregate_score: 0.75, success_rate: 0.5, statistics: { pass_hat_k: [0.5, 0.25] } },
  })
  assert.deepEqual(summary, { score: 0.75, successRate: 0.5, passHatK: [0.5, 0.25] })

  const usage = reportedUsage({
    summary: { usage: { model_metrics: { m1: { request_count: 2 } } } },
    regrade_usage: { model_metrics: { m2: { request_count: 1 } } },
  })
  assert.deepEqual(usage, [
    { model: 'm1', requests: 2 },
    { model: 'm2', requests: 1, regrade: true },
  ])
})

test('lot multi-modèles, ré-évaluation, annotations, référence unique et suppression via API', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'playbook-batch-'))
  const store = new Store(dir)
  await store.init()
  const book = { ...examples()[0], scenarios: examples()[0].scenarios.slice(0, 2) }
  await store.save(book, 0)
  const runner = new Runner(store, bin, new AgentCatalog(dir, dir))
  const server = createApp(store, runner, '0.42.6').listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const url = 'http://127.0.0.1:' + addr.port + '/api/'
  const json = (path: string, method = 'GET', body?: unknown) =>
    fetch(url + path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })

  // Start batch of 2 models
  const start = await json('books/' + book.id + '/runs', 'POST', {
    revision: 1,
    models: ['model-a', 'model-b'],
    label: 'Comparatif',
  })
  assert.equal(start.status, 202)
  for (let i = 0; i < 200; i++) {
    const runs = await (await json('books/' + book.id + '/runs')).json()
    if (runs.length === 2 && runs.every((r: { status: string }) => r.status !== 'running')) break
    await sleep(25)
  }
  const runs = await (await json('books/' + book.id + '/runs')).json()
  assert.equal(runs.length, 2)
  assert.ok(runs[0].batchId && runs[0].batchId === runs[1].batchId)
  assert.deepEqual(new Set(runs.map((r: { model: string }) => r.model)), new Set(['model-a', 'model-b']))
  assert.equal(runs[0].label, 'Comparatif')

  // Pin first, then pin second -> only second stays pinned
  const p1 = await (await json('runs/' + runs[0].id, 'PATCH', { pinned: true, note: 'Bonne base' })).json()
  assert.equal(p1.pinned, true)
  assert.equal(p1.note, 'Bonne base')
  await json('runs/' + runs[1].id, 'PATCH', { pinned: true })
  const afterPin = await (await json('books/' + book.id + '/runs')).json()
  assert.equal(afterPin.filter((r: { pinned?: boolean }) => r.pinned).length, 1)
  assert.equal(afterPin.find((r: { pinned?: boolean }) => r.pinned).id, runs[1].id)

  // Modify scenario grader to a text check that fails on 'Réponse A' and regrade
  const updatedBook = {
    ...book,
    scenarios: book.scenarios.map((s) => ({
      ...s,
      graders: [newGrader('text', { contains: 'INTROUVABLE' })],
    })),
  }
  await json('books', 'PUT', { book: updatedBook, revision: 1 })
  const rg = await json('runs/' + runs[0].id + '/regrade', 'POST', { revision: 2, label: 'Regrade strict' })
  assert.equal(rg.status, 202)
  const rgRun = await rg.json()
  assert.equal(rgRun.regradedFrom, runs[0].id)
  for (let i = 0; i < 100 && runner.activeBook; i++) await sleep(25)
  const rgDetail = await (await json('runs/' + rgRun.id)).json()
  assert.equal(rgDetail.run.status, 'failed')
  assert.equal(rgDetail.outcomes[0].trials[0].response, 'Réponse A')

  // Delete a run
  assert.equal((await json('runs/' + rgRun.id, 'DELETE', {})).status, 200)
  assert.equal((await (await json('books/' + book.id + '/runs')).json()).length, 2)

  // Import endpoint
  const exportRes = await fetch(url + 'books/' + book.id + '/files?zip=1')
  const zipBuf = Buffer.from(await exportRes.arrayBuffer())
  const impRes = await json('books/import', 'POST', { name: 'Copie', data: zipBuf.toString('base64') })
  assert.equal(impRes.status, 201)
  const impData = await impRes.json()
  assert.equal(impData.saved.book.name, book.name)
})

test('CLI list et run avec filtre par tag et codes de sortie', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'playbook-cli-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dataDir = join(dir, 'data')
  const env = { ...process.env, WAZA_BIN: bin }
  const cli = resolve('bin/playbook.js')

  const listEmpty = spawnSync(process.execPath, [cli, 'list', '--dir', dataDir, '--json'], { env, encoding: 'utf8' })
  assert.equal(listEmpty.status, 0, listEmpty.stderr)
  assert.deepEqual(JSON.parse(listEmpty.stdout), [])

  // Run initializes default examples and runs Support client filtered by tag 'retours' (2 scenarios)
  const runOk = spawnSync(
    process.execPath,
    [cli, 'run', 'Support client', '--dir', dataDir, '--tag', 'retours', '--label', 'CI', '--json'],
    { env, encoding: 'utf8' },
  )
  assert.equal(runOk.status, 0, runOk.stderr)
  const result = JSON.parse(runOk.stdout)
  assert.equal(result.status, 'passed')
  assert.equal(result.total, 2)
  assert.equal(result.partial, true)
  assert.equal(result.label, 'CI')

  const missing = spawnSync(process.execPath, [cli, 'run', 'Inexistant', '--dir', dataDir], { env, encoding: 'utf8' })
  assert.equal(missing.status, 2)
})
