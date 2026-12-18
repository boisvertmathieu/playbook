import express from 'express'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { z } from 'zod'
import {
  agentWriteSchema,
  AppError,
  generatePlaybookSchema,
  generateSchema,
  id,
  importSchema,
  improveAgentSchema,
  regradeSchema,
  runPatchSchema,
  runStartSchema,
  writeSchema,
} from './schema.js'
import { hostedModels, localModels, generate, generatePlaybook, improveAgent } from './copilot.js'
import { importSuiteZip } from './waza.js'
import { newBook } from '../shared/examples.js'
import type { Grader } from '../shared/graders.js'
import type { Store } from './storage.js'
import { selectRunTargets, type Runner } from './runner.js'

export const VERSION = '0.2.0'

function needsWazaCheck(graders: Grader[]) {
  return graders.some(
    (g) =>
      g.type === 'json_schema' ||
      g.type === 'tool_constraint' ||
      g.config.regex_match ||
      g.config.regex_not_match,
  )
}

export function createApp(store: Store, runner: Runner, waza: string) {
  const { agents } = runner
  const app = express()
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    const host = req.headers.host,
      origin = req.headers.origin
    const port = req.socket.localPort
    if (
      !['127.0.0.1:' + port, 'localhost:' + port].includes(host ?? '') ||
      (origin && origin !== 'http://' + host) ||
      (req.path.startsWith('/api/') && req.headers['sec-fetch-site'] === 'cross-site')
    ) {
      res.status(403).end()
      return
    }
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    })
    next()
  })
  app.use(
    '/api',
    (req, res, next) => {
      res.set('Cache-Control', 'no-store')
      if (req.method !== 'GET' && !req.is('application/json')) throw new AppError('Corps JSON requis.', 415)
      next()
    },
    express.json({ limit: '5mb' }),
  )
  app.get('/api/info', async (_req, res) => {
    const [copilot, ollama] = await Promise.all([hostedModels(), localModels()])
    res.json({ catalogs: { copilot, ollama }, linked: agents.linked, waza, version: VERSION, dir: store.dir })
  })
  app.get('/api/books', (_req, res) => {
    res.json({
      books: store.list(),
      active: runner.activeRun,
      queue: runner.queue,
      latest: store.latestByBook(),
    })
  })
  app.put('/api/books', async (req, res) => {
    const { book, revision } = writeSchema.parse(req.body)
    if (book.source) await agents.read(book.source)
    res.json(await store.save(book, revision))
  })
  app.post('/api/books/import', async (req, res) => {
    const { name, data } = importSchema.parse(req.body)
    let bytes: Buffer
    try {
      bytes = Buffer.from(data, 'base64')
    } catch {
      throw new AppError('Données d’archive invalides.', 400)
    }
    const { book, warnings } = importSuiteZip(bytes, name)
    const saved = await store.save(book, 0)
    res.status(201).json({ saved, warnings })
  })
  app.delete('/api/books/:key', async (req, res) => {
    const key = id.parse(req.params.key)
    if (runner.activeBook === key || runner.queue.some((q) => q.bookId === key))
      throw new AppError('Arrêtez d’abord l’évaluation en cours.', 409)
    await store.remove(key, z.int().positive().parse(req.body.revision))
    res.json({ ok: true })
  })
  app.get('/api/agents', async (_req, res) => {
    res.json(await agents.list())
  })
  app.get('/api/agent', async (req, res) => {
    const source = z
      .string()
      .min(1)
      .max(4096)
      .parse(req.query.source ?? agents.linked)
    const parsed = await agents.read(source)
    res.json({ agent: parsed.text, hash: parsed.hash, name: parsed.name, description: parsed.description, tools: parsed.tools })
  })
  app.put('/api/agent', async (req, res) => {
    const { source, text, expectedHash } = agentWriteSchema.parse(req.body)
    const parsed = await agents.write(source, text, expectedHash)
    res.json({ agent: parsed.text, hash: parsed.hash, name: parsed.name, description: parsed.description, tools: parsed.tools })
  })
  app.get('/api/books/:key/files', async (req, res) => {
    const files = await runner.files(store.get(req.params.key).book)
    if (req.query.zip === '1') {
      const entries = Object.entries(files).map(([key, value]) => [key, strToU8(value)])
      res
        .attachment('playbook-waza.zip')
        .type('application/zip')
        .send(Buffer.from(zipSync({ ...Object.fromEntries(entries), 'fixtures/': {} })))
    } else res.json(files)
  })
  let generating = false
  async function withGeneration<T>(task: () => Promise<T>, label = 'Génération impossible.') {
    if (generating) throw new AppError('Une génération est déjà en cours.', 409)
    generating = true
    try {
      return await task()
    } catch (e) {
      if (e instanceof AppError) throw e
      throw new AppError(
        label + ' Vérifiez le modèle et la connexion. ' + (e as Error).message.slice(0, 300),
        502,
      )
    } finally {
      generating = false
    }
  }
  app.post('/api/generate', async (req, res) => {
    const input = generateSchema.parse(req.body)
    const scenarios = await withGeneration(async () => {
      const rows = await generate(input)
      // Ask Waza to compile generated RE2 patterns and schemas before showing a proposal.
      if (rows.some((s) => needsWazaCheck(s.graders))) {
        await runner.files({ ...newBook('Propositions'), instructions: 'Validation hors ligne', scenarios: rows })
      }
      return rows
    })
    res.json(scenarios)
  })
  app.post('/api/generate-playbook', async (req, res) => {
    const input = generatePlaybookSchema.parse(req.body)
    const draft = await withGeneration(async () => {
      const generated = await generatePlaybook(input)
      const allGraders = [...generated.graders, ...generated.scenarios.flatMap((s) => s.graders)]
      if (needsWazaCheck(allGraders)) {
        await runner.files({
          ...newBook(generated.name),
          instructions: 'Validation hors ligne',
          graders: generated.graders,
          scenarios: generated.scenarios,
        })
      }
      return generated
    }, 'Impossible de générer le playbook.')
    res.json(draft)
  })
  app.post('/api/improve-agent', async (req, res) => {
    const input = improveAgentSchema.parse(req.body)
    const proposal = await withGeneration(
      () => improveAgent(input),
      'Impossible de proposer une amélioration.',
    )
    res.json(proposal)
  })
  app.get('/api/books/:key/runs', (req, res) => {
    res.json(store.runs(req.params.key))
  })
  app.post('/api/books/:key/runs', async (req, res) => {
    const { book, revision } = store.get(req.params.key)
    const payload = runStartSchema.parse(req.body)
    if (revision !== payload.revision) throw new AppError('Le playbook a changé. Rechargez la page.', 409)
    const { scenarios, partial, suiteTotal, includeDisabled } = selectRunTargets(
      book,
      payload.scenario,
      payload.scenarios,
    )
    const selection = { ...book, scenarios }
    const options = { label: payload.label, partial, suiteTotal, includeDisabled }
    if (payload.models && payload.models.length > 1) {
      const result = await runner.startBatch(selection, payload.models, options)
      res.status(202).json(result.run)
    } else {
      const chosen = payload.models?.[0] ? { ...selection, model: payload.models[0] } : selection
      res.status(202).json(await runner.start(chosen, options))
    }
  })
  app.get('/api/runs/:key', async (req, res) => {
    res.json(await runner.details(id.parse(req.params.key)))
  })
  app.patch('/api/runs/:key', async (req, res) => {
    const key = id.parse(req.params.key)
    if (runner.activeRun?.id === key) throw new AppError('Attendez la fin de l’exécution.', 409)
    const patch = runPatchSchema.parse(req.body)
    res.json(await store.patchRun(key, patch))
  })
  app.delete('/api/runs/:key', async (req, res) => {
    const key = id.parse(req.params.key)
    if (runner.activeRun?.id === key) throw new AppError('Arrêtez d’abord l’exécution en cours.', 409)
    await store.removeRun(key)
    res.json({ ok: true })
  })
  app.post('/api/runs/:key/regrade', async (req, res) => {
    const key = id.parse(req.params.key)
    const { revision, label } = regradeSchema.parse(req.body)
    const source = await store.readRun(key)
    const saved = store.get(source.book.id)
    if (saved.revision !== revision) throw new AppError('Le playbook a changé. Rechargez la page.', 409)
    res.status(202).json(await runner.regrade(key, saved.book, label))
  })
  app.get('/api/runs/:key/report', async (req, res) => {
    const dir = store.runPath(req.params.key)
    res.download(join(dir, 'results.json'), 'results.json')
  })
  app.post('/api/runs/:key/stop', (req, res) => {
    const { all } = z.object({ all: z.boolean().optional() }).parse(req.body ?? {})
    runner.stop(req.params.key, !!all)
    res.json({ ok: true })
  })
  app.use(express.static(fileURLToPath(new URL('../web/', import.meta.url))))
  app.use((_req, res) => {
    res.status(404).json({ error: 'Page introuvable.' })
  })
  const errors: express.ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof z.ZodError) {
      const issue = err.issues[0]
      res.status(400).json({ error: 'Valeur incorrecte (' + issue.path.join('.') + '). ' + issue.message })
    } else if (err instanceof AppError) res.status(err.status).json({ error: err.message })
    else if (err.status === 400 || err.status === 413 || err.status === 404)
      res.status(err.status).json({ error: 'Requête incorrecte, trop volumineuse ou fichier absent.' })
    else {
      console.error(err)
      res.status(500).json({ error: 'Erreur du serveur local. Consultez le terminal.' })
    }
  }
  app.use(errors)
  return app
}
