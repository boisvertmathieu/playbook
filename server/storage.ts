import { mkdir, readFile, rename, writeFile, readdir, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Book, Saved, Run, RunDetail } from '../shared/types.js'
import { AppError, bookSchema, id, writeSchema } from './schema.js'

export async function writeJson(path: string, data: unknown) {
  const temp = path + '.' + randomUUID()
  await writeFile(temp, JSON.stringify(data, null, 2), { mode: 0o600, flag: 'wx' })
  await rename(temp, path)
}

async function readJson(file: string) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new AppError('Fichier introuvable.', 404)
    throw e
  }
}

export class Store {
  private readonly books = new Map<string, Saved>()
  private readonly history = new Map<string, Run>()
  private readonly writing = new Set<string>()
  constructor(readonly dir: string) {}
  private bookPath(key: string) {
    return join(this.dir, 'books', id.parse(key) + '.json')
  }
  runPath(key: string) {
    return join(this.dir, 'runs', id.parse(key))
  }

  async init() {
    await mkdir(join(this.dir, 'books'), { recursive: true, mode: 0o700 })
    await mkdir(join(this.dir, 'runs'), { recursive: true, mode: 0o700 })
    for (const file of await readdir(join(this.dir, 'books'))) {
      if (!file.endsWith('.json')) continue
      const data = await readJson(this.bookPath(file.slice(0, -5)))
      const parsed = writeSchema.parse(data)
      this.books.set(parsed.book.id, { ...parsed, updated: data.updated })
    }
    for (const key of await readdir(join(this.dir, 'runs'))) {
      if (!id.safeParse(key).success) continue
      const file = join(this.runPath(key), 'run.json')
      let run: Run
      try {
        run = await readJson(file)
      } catch (e) {
        if (e instanceof AppError && e.status === 404) continue
        throw e
      }
      if (run.status === 'running') {
        run.status = 'error'
        run.error = 'Le serveur a été interrompu pendant cette exécution.'
        delete run.progress
        await writeJson(file, run)
      }
      this.history.set(key, run)
    }
  }
  list() {
    return [...this.books.values()].sort((a, b) => b.updated.localeCompare(a.updated))
  }
  get(key: string) {
    const saved = this.books.get(key)
    if (!saved) throw new AppError('Ce playbook n’existe plus.', 404)
    return saved
  }
  private checkRevision(key: string, revision: number) {
    if (this.writing.has(key) || (this.books.get(key)?.revision ?? 0) !== revision)
      throw new AppError(
        'Ce playbook a changé dans une autre fenêtre. Rechargez la page avant de continuer.',
        409,
      )
  }
  async save(book: Book, revision: number) {
    this.checkRevision(book.id, revision)
    this.writing.add(book.id)
    try {
      const last = Math.max(0, ...[...this.books.values()].map((b) => Date.parse(b.updated)))
      const data = {
        book,
        revision: revision + 1,
        updated: new Date(Math.max(last + 1, Date.now())).toISOString(),
      }
      await writeJson(this.bookPath(book.id), data)
      this.books.set(book.id, data)
      return data
    } finally {
      this.writing.delete(book.id)
    }
  }
  async remove(key: string, revision: number) {
    this.checkRevision(key, revision)
    this.writing.add(key)
    try {
      await rm(this.bookPath(key))
      this.books.delete(key)
      for (const run of this.runs(key)) {
        await rm(this.runPath(run.id), { recursive: true, force: true })
        this.history.delete(run.id)
      }
    } finally {
      this.writing.delete(key)
    }
  }
  runs(bookId: string) {
    return [...this.history.values()]
      .filter((r) => r.bookId === bookId)
      .sort((a, b) => b.started.localeCompare(a.started))
  }
  latestByBook() {
    const map: Record<string, Run> = {}
    for (const run of this.history.values()) {
      if (run.status === 'cancelled') continue
      const prev = map[run.bookId]
      if (!prev || run.started.localeCompare(prev.started) > 0) map[run.bookId] = run
    }
    return map
  }
  async record(detail: RunDetail) {
    const dir = this.runPath(detail.run.id)
    await writeJson(join(dir, 'detail.json'), detail)
    await writeJson(join(dir, 'run.json'), detail.run)
    this.history.set(detail.run.id, detail.run)
  }
  async readRun(key: string): Promise<RunDetail> {
    const run = this.history.get(key)
    if (!run) throw new AppError('Exécution introuvable.', 404)
    const detail = await readJson(join(this.runPath(key), 'detail.json'))
    return { ...detail, book: bookSchema.parse(detail.book), run }
  }
  async patchRun(key: string, patch: { label?: string | null; note?: string | null; pinned?: boolean }) {
    const existing = this.history.get(id.parse(key))
    if (!existing) throw new AppError('Exécution introuvable.', 404)
    const next: Run = { ...existing }
    if (patch.label !== undefined) {
      if (patch.label) next.label = patch.label
      else delete next.label
    }
    if (patch.note !== undefined) {
      if (patch.note?.trim()) next.note = patch.note.trim()
      else delete next.note
    }
    if (patch.pinned !== undefined) {
      if (patch.pinned) {
        if (!['passed', 'failed'].includes(existing.status))
          throw new AppError('Seule une exécution terminée peut être définie comme référence.', 400)
        for (const other of this.runs(existing.bookId)) {
          if (other.id !== existing.id && other.pinned) {
            const unpinned = { ...other }
            delete unpinned.pinned
            await writeJson(join(this.runPath(other.id), 'run.json'), unpinned)
            this.history.set(other.id, unpinned)
          }
        }
        next.pinned = true
      } else {
        delete next.pinned
      }
    }
    await writeJson(join(this.runPath(existing.id), 'run.json'), next)
    this.history.set(existing.id, next)
    return next
  }
  async removeRun(key: string) {
    const run = this.history.get(id.parse(key))
    if (!run) throw new AppError('Exécution introuvable.', 404)
    await rm(this.runPath(run.id), { recursive: true, force: true })
    this.history.delete(run.id)
  }
}
