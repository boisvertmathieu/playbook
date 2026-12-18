import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { copyFile, readFile } from 'node:fs/promises'
import {
  activeScenarios,
  evaluationPlan,
  isEnabled,
  type Book,
  type QueuedRun,
  type RunDetail,
  type RunProgress,
} from '../shared/types.js'
import type { AgentCatalog } from './agents.js'
import { Store } from './storage.js'
import { AppError } from './schema.js'
import {
  compileSuite,
  parseReport,
  parseSummary,
  preflight,
  reportedUsage,
  wazaEnv,
  writeSuite,
} from './waza.js'

export interface StartOptions {
  label?: string
  batchId?: string
  partial?: boolean
  suiteTotal?: number
  includeDisabled?: boolean
}

interface PendingJob {
  book: Book
  options: StartOptions
}

export function applyProgressLine(progress: RunProgress, line: string) {
  const startMatch = line.match(/^\s*\[\d+\/\d+\]\s+Running test:\s+(.+?)\s*$/)
  if (startMatch) {
    const name = startMatch[1]
    const task = progress.tasks.find((t) => t.name === name && t.status === 'pending')
    if (task) task.status = 'running'
    progress.currentTask = name
    progress.currentTrial = 1
    return
  }
  const runMatch = line.match(/^\s*Run\s+(\d+)\/(\d+)\.\.\./)
  if (runMatch) {
    progress.currentTrial = Number(runMatch[1])
    progress.trials = Number(runMatch[2])
    return
  }
  const doneMatch = line.match(/^\s*Test\s+(.+?):\s+(passed|failed|error)\s*$/)
  if (doneMatch) {
    const name = doneMatch[1]
    const status = doneMatch[2] as 'passed' | 'failed' | 'error'
    const task =
      progress.tasks.find((t) => t.name === name && t.status === 'running') ??
      progress.tasks.find((t) => t.name === name && t.status === 'pending')
    if (task) task.status = status
    progress.completed = progress.tasks.filter((t) => ['passed', 'failed', 'error'].includes(t.status)).length
  }
}

export class Runner {
  private current?: RunDetail
  private child?: ChildProcess
  private starting?: string
  private pending: PendingJob[] = []
  constructor(
    private store: Store,
    private bin: string,
    readonly agents: AgentCatalog,
  ) {}
  get activeBook() {
    return this.starting ?? this.current?.book.id
  }
  get activeRun() {
    return this.current?.run
  }
  get queue(): QueuedRun[] {
    return this.pending.map(({ book, options }) => ({
      bookId: book.id,
      model: book.model,
      total: book.scenarios.length,
      ...(options.batchId ? { batchId: options.batchId } : {}),
      ...(options.label ? { label: options.label } : {}),
    }))
  }
  async details(id: string) {
    return this.current?.run.id === id ? this.current : this.store.readRun(id)
  }
  async files(book: Book, includeDisabled = false) {
    const files = await compileSuite(book, this.agents, includeDisabled)
    await preflight(this.bin, files, book)
    return files
  }
  async startBatch(book: Book, models: string[], options: StartOptions = {}) {
    if (this.activeBook || this.pending.length) throw new AppError('Une évaluation est déjà en cours.', 409)
    const uniqueModels = models.length ? models : [book.model]
    const batchId = uniqueModels.length > 1 ? randomUUID() : options.batchId
    const first = { ...book, model: uniqueModels[0] }
    const queued: PendingJob[] = uniqueModels.slice(1).map((model) => ({
      book: { ...book, model },
      options: { ...options, batchId },
    }))
    this.pending = queued
    try {
      const run = await this.start(first, { ...options, batchId }, true)
      return { run, queued: this.queue }
    } catch (e) {
      this.pending = []
      throw e
    }
  }
  async start(book: Book, options: StartOptions = {}, allowQueue = false) {
    if (this.activeBook || (!allowQueue && this.pending.length))
      throw new AppError('Une évaluation est déjà en cours.', 409)
    this.starting = book.id
    try {
      const includeDisabled = !!options.includeDisabled
      const targets = includeDisabled ? book.scenarios : activeScenarios(book)
      const effective: Book = { ...book, scenarios: targets }
      const files = await this.files(effective, includeDisabled)
      const id = randomUUID()
      const dir = this.store.runPath(id)
      await writeSuite(dir, files)
      const agent = files['agent/assistant.agent.md']
      const progress: RunProgress = {
        completed: 0,
        total: targets.length,
        trials: effective.trials,
        tasks: targets.map((s) => ({ id: s.id, name: s.name, status: 'pending' })),
      }
      const detail: RunDetail = {
        run: {
          id,
          bookId: book.id,
          started: new Date().toISOString(),
          status: 'running',
          model: effective.model,
          judges: evaluationPlan(effective, targets).judges,
          total: targets.length,
          passed: 0,
          agentHash: createHash('sha256').update(agent).digest('hex').slice(0, 10),
          progress,
          ...(options.label ? { label: options.label } : {}),
          ...(options.batchId ? { batchId: options.batchId } : {}),
          ...(options.partial ? { partial: true } : {}),
          ...(options.suiteTotal !== undefined ? { suiteTotal: options.suiteTotal } : {}),
        },
        book: effective,
        agent,
        log: '',
        outcomes: [],
      }
      await this.store.record(detail)
      this.current = detail
      void this.execute(detail, dir, [
        'run',
        'eval.yaml',
        '-v',
        '--no-update-check',
        '--no-telemetry',
        '--no-cache',
        '-o',
        'results.json',
      ]).catch((e) => console.error('Sauvegarde du résultat impossible', e))
      return detail.run
    } finally {
      this.starting = undefined
    }
  }
  async regrade(sourceRunId: string, currentBook: Book, label?: string) {
    if (this.activeBook || this.pending.length) throw new AppError('Une évaluation est déjà en cours.', 409)
    const source = await this.store.readRun(sourceRunId)
    if (source.book.id !== currentBook.id) throw new AppError('Cette exécution appartient à un autre playbook.', 400)
    if (!['passed', 'failed'].includes(source.run.status))
      throw new AppError('Seule une exécution terminée peut être ré-évaluée.', 400)
    const prevResults = join(this.store.runPath(sourceRunId), 'results.json')
    await readFile(prevResults, 'utf8').catch(() => {
      throw new AppError('Le fichier results.json de cette exécution est introuvable.', 404)
    })
    const scenarios = source.outcomes.map((o) => {
      const updated = currentBook.scenarios.find((s) => s.id === o.id)
      const fallback = source.book.scenarios.find((s) => s.id === o.id)!
      return updated ? { ...updated, enabled: true } : { ...fallback, enabled: true }
    })
    if (!scenarios.length) throw new AppError('Aucun résultat à ré-évaluer.', 400)
    const effective: Book = {
      ...currentBook,
      model: source.book.model,
      trials: source.book.trials,
      scenarios,
    }
    this.starting = currentBook.id
    try {
      const files = await this.files(effective, true)
      files['agent/assistant.agent.md'] = source.agent
      const id = randomUUID()
      const dir = this.store.runPath(id)
      await writeSuite(dir, files)
      await copyFile(prevResults, join(dir, 'source-results.json'))
      const detail: RunDetail = {
        run: {
          id,
          bookId: currentBook.id,
          started: new Date().toISOString(),
          status: 'running',
          model: source.run.model,
          judges: evaluationPlan(effective, scenarios).judges,
          total: scenarios.length,
          passed: 0,
          agentHash: source.run.agentHash,
          regradedFrom: sourceRunId,
          ...(source.run.partial ? { partial: true } : {}),
          ...(source.run.suiteTotal !== undefined ? { suiteTotal: source.run.suiteTotal } : {}),
          ...(label ? { label } : {}),
        },
        book: effective,
        agent: source.agent,
        log: '',
        outcomes: [],
      }
      await this.store.record(detail)
      this.current = detail
      void this.execute(
        detail,
        dir,
        [
          'grade',
          'eval.yaml',
          '--results',
          'source-results.json',
          '-o',
          'results.json',
          '--no-update-check',
          '--no-telemetry',
        ],
        true,
      ).catch((e) => console.error('Sauvegarde du résultat impossible', e))
      return detail.run
    } finally {
      this.starting = undefined
    }
  }
  stop(id: string, all = false) {
    const child = this.child
    if (all) this.pending = []
    if (!this.current || this.current.run.id !== id || !child?.pid)
      throw new AppError('Aucune exécution en cours.', 409)
    this.current.run.status = 'cancelled'
    const group = -child.pid
    process.kill(group, 'SIGTERM')
    const timer = setTimeout(() => {
      try {
        process.kill(group, 'SIGKILL')
      } catch {}
    }, 3000)
    timer.unref()
    child.once('close', () => clearTimeout(timer))
  }
  private async execute(detail: RunDetail, dir: string, args: string[], isRegrade = false) {
    const { run, book } = detail
    try {
      const child = spawn(this.bin, args, {
        cwd: dir,
        env: wazaEnv(book),
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      this.child = child
      let lineBuf = ''
      const log = (chunk: string) => {
        detail.log = (detail.log + chunk).slice(-48000)
        if (run.progress) {
          lineBuf += chunk
          const parts = lineBuf.split(/\r?\n/)
          lineBuf = parts.pop() ?? ''
          for (const part of parts) applyProgressLine(run.progress, part)
        }
      }
      child.stdout.setEncoding('utf8').on('data', log)
      child.stderr.setEncoding('utf8').on('data', log)
      const code = await new Promise<number | null>((resolve, reject) => {
        child.once('error', reject)
        child.once('close', resolve)
      })
      this.child = undefined
      if (run.status === 'cancelled') return
      if (isRegrade && code !== 0)
        throw new Error('Waza grade s’est arrêté avec le code ' + code + '. Consultez le journal.')
      const raw = await readFile(join(dir, 'results.json'), 'utf8').catch(() => null)
      if (!raw) throw new Error('Waza n’a pas produit de rapport (code ' + code + '). Consultez le journal.')
      const data = JSON.parse(raw)
      detail.outcomes = parseReport(data, book)
      detail.usage = reportedUsage(data)
      const summary = parseSummary(data)
      if (summary) {
        run.summary = summary
        if (typeof summary.score === 'number') run.score = summary.score
      }
      run.passed = detail.outcomes.filter((t) => t.status === 'passed').length
      if (detail.outcomes.some((t) => t.status === 'error' || t.trials.some((r) => r.error)))
        throw new Error('Une erreur est survenue pendant une évaluation.')
      if (run.passed === run.total && code !== 0)
        throw new Error('Waza s’est arrêté avec le code ' + code + '.')
      run.status = run.passed === run.total ? 'passed' : 'failed'
    } catch (e) {
      run.status = 'error'
      run.error = e instanceof Error ? e.message : String(e)
    } finally {
      run.ended = new Date().toISOString()
      delete run.progress
      this.child = undefined
      try {
        await this.store.record(detail)
      } finally {
        this.current = undefined
        const next = this.pending.shift()
        if (next) {
          void this.start(next.book, next.options, true).catch((e) => {
            console.error('Impossible de démarrer l’exécution suivante du lot', e)
            this.pending = []
          })
        }
      }
    }
  }
}

export function selectRunTargets(book: Book, scenarioId?: string, scenarioIds?: string[]) {
  const enabledCount = book.scenarios.filter(isEnabled).length
  if (scenarioId) {
    const selected = book.scenarios.filter((s) => s.id === scenarioId)
    return {
      scenarios: selected,
      partial: book.scenarios.length > 1,
      suiteTotal: book.scenarios.length,
      includeDisabled: true,
    }
  }
  if (scenarioIds?.length) {
    const set = new Set(scenarioIds)
    const selected = book.scenarios.filter((s) => set.has(s.id))
    return {
      scenarios: selected,
      partial: selected.length < book.scenarios.length,
      suiteTotal: book.scenarios.length,
      includeDisabled: true,
    }
  }
  return {
    scenarios: book.scenarios.filter(isEnabled),
    partial: enabledCount < book.scenarios.length,
    suiteTotal: book.scenarios.length,
    includeDisabled: false,
  }
}
