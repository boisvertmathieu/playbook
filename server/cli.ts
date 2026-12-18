import { parseArgs } from 'node:util'
import { resolve, join } from 'node:path'
import { open, mkdir, access, writeFile, realpath } from 'node:fs/promises'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { examples, newBook } from '../shared/examples.js'
import { activeScenarios } from '../shared/types.js'
import { ensureWaza } from './setup.js'
import { Runner } from './runner.js'
import { Store } from './storage.js'
import { createApp, VERSION } from './api.js'
import { AgentCatalog } from './agents.js'
import { modelId } from './schema.js'

const help = `Playbook ${VERSION} — Éditeur web local pour Waza

  playbook serve [--port 4321] [--dir .playbook] [--agent fichier.agent.md] [--open]
  playbook list  [--dir .playbook] [--json]
  playbook run   <nom-ou-id> [--dir .playbook] [--agent fichier.agent.md]
                 [--model id] [--tag tag] [--label texte] [--json]
  playbook setup       Installer ou vérifier Waza
  playbook --version   Afficher la version

Le serveur écoute sur 127.0.0.1. Le port 0 choisit un port libre.
serve recherche les fichiers .agent.md dans le répertoire courant et ses sous-dossiers.
--open ouvre l’interface dans le navigateur par défaut (xdg-open).
--dir choisit le dossier des données. --agent présélectionne un fichier de confiance.
WAZA_BIN indique le chemin d’un exécutable Waza 0.42.6 déjà installé.`

async function acquireLock(dir: string) {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const lock = await open(join(dir, '.lock'), 'a', 0o600)
  try {
    // flock operates on the same open file description as this process.
    execFileSync('flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'ignore', lock.fd] })
    return lock
  } catch {
    await lock.close()
    throw new Error('Dossier déjà utilisé ou utilitaire flock indisponible.')
  }
}

async function openStore(dir: string, linked: string | null) {
  const store = new Store(dir)
  await store.init()
  const marker = join(dir, '.initialized')
  if (
    !(await access(marker).then(
      () => true,
      () => false,
    ))
  ) {
    if (!store.list().length) {
      for (const book of examples().reverse()) await store.save(book, 0)
      if (linked) await store.save(newBook('Mon agent', linked), 0)
    }
    await writeFile(marker, '')
  }
  return store
}

function openBrowser(url: string) {
  try {
    const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' })
    child.on('error', () => {})
    child.unref()
  } catch {}
}

export async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      dir: { type: 'string', default: '.playbook' },
      port: { type: 'string', default: '4321', short: 'p' },
      agent: { type: 'string' },
      open: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      model: { type: 'string' },
      tag: { type: 'string' },
      label: { type: 'string' },
    },
  })
  if (values.help) {
    console.log(help)
    return
  }
  if (values.version) {
    console.log(VERSION)
    return
  }
  const cmd = positionals[0] ?? 'serve'
  if (!['serve', 'setup', 'list', 'run'].includes(cmd)) throw new Error(help)
  if (cmd !== 'run' && positionals.length > 1) throw new Error(help)
  if (cmd === 'run' && positionals.length !== 2) throw new Error(help)

  const dir = resolve(values.dir)
  const dataDir = await realpath(dir).catch(() => dir)
  const agents = new AgentCatalog(process.cwd(), dataDir, values.agent ? resolve(values.agent) : null)
  const { linked } = agents
  if (linked) {
    if (!linked.endsWith('.agent.md')) throw new Error('Fichier .agent.md attendu.')
    await agents.read(linked)
  }

  if (cmd === 'list') {
    const store = new Store(dir)
    await store.init()
    const latest = store.latestByBook()
    const rows = store.list().map(({ book }) => {
      const last = latest[book.id]
      return {
        id: book.id,
        name: book.name,
        scenarios: book.scenarios.length,
        activeScenarios: activeScenarios(book).length,
        model: book.model,
        provider: book.provider,
        source: book.source,
        lastStatus: last?.status ?? null,
        lastPassed: last?.passed ?? null,
        lastTotal: last?.total ?? null,
      }
    })
    if (values.json) {
      console.log(JSON.stringify(rows, null, 2))
      return
    }
    if (!rows.length) {
      console.log('Aucun playbook dans ' + dir)
      return
    }
    for (const row of rows) {
      const last = row.lastStatus ? ` · ${row.lastStatus} (${row.lastPassed}/${row.lastTotal})` : ''
      console.log(`${row.name}  [${row.id.slice(0, 8)}]  ${row.activeScenarios}/${row.scenarios} scénarios · ${row.model}${last}`)
    }
    return
  }

  const { bin, version } = await ensureWaza()
  if (cmd === 'setup') {
    console.log('Waza ' + version + '  ' + bin)
    return
  }

  if (cmd === 'run') {
    const query = positionals[1].trim()
    const lock = await acquireLock(dir)
    try {
      const store = await openStore(dir, linked)
      const list = store.list()
      const matches = list.filter(
        ({ book }) =>
          book.id === query ||
          book.id.startsWith(query) ||
          book.name.toLowerCase() === query.toLowerCase(),
      )
      if (!matches.length) {
        process.exitCode = 2
        throw new Error('Playbook introuvable : ' + query)
      }
      if (matches.length > 1) {
        process.exitCode = 2
        throw new Error(
          'Plusieurs playbooks correspondent : ' + matches.map((m) => m.book.name + ' (' + m.book.id.slice(0, 8) + ')').join(', '),
        )
      }
      let book = matches[0].book
      if (values.model) {
        modelId.parse(values.model)
        book = { ...book, model: values.model }
      }
      const suiteTotal = book.scenarios.length
      let scenarios = activeScenarios(book)
      if (values.tag) {
        const needle = values.tag.trim().toLowerCase()
        scenarios = scenarios.filter((s) => s.tags?.some((t) => t.toLowerCase() === needle))
        if (!scenarios.length) {
          process.exitCode = 2
          throw new Error('Aucun scénario actif avec le tag « ' + values.tag + ' ».')
        }
      }
      const runner = new Runner(store, bin, agents)
      const started = await runner.start(
        { ...book, scenarios },
        {
          label: values.label?.trim().slice(0, 80) || undefined,
          partial: scenarios.length < suiteTotal,
          suiteTotal,
          includeDisabled: false,
        },
      )
      const abort = () => {
        if (runner.activeRun?.id === started.id) runner.stop(started.id, true)
      }
      process.once('SIGINT', abort)
      process.once('SIGTERM', abort)
      const seen = new Set<string>()
      while (runner.activeRun?.id === started.id || runner.activeBook === book.id) {
        const live = runner.activeRun?.progress
        if (!values.json && live) {
          for (const task of live.tasks) {
            if (!seen.has(task.id) && ['passed', 'failed', 'error'].includes(task.status)) {
              seen.add(task.id)
              const mark = task.status === 'passed' ? '✓' : task.status === 'failed' ? '✗' : '!'
              console.log(`  ${mark} ${task.name}`)
            }
          }
        }
        await sleep(200)
      }
      process.off('SIGINT', abort)
      process.off('SIGTERM', abort)
      const detail = await store.readRun(started.id)
      if (values.json) {
        console.log(JSON.stringify(detail.run, null, 2))
      } else {
        const score = typeof detail.run.score === 'number' ? ` · score ${Math.round(detail.run.score * 100)} %` : ''
        console.log(
          `${book.name}  [${detail.run.status}]  ${detail.run.passed}/${detail.run.total}${score} · agent ${detail.run.agentHash} · ${detail.run.model}`,
        )
        if (detail.run.error) console.error(detail.run.error)
      }
      process.exitCode = detail.run.status === 'passed' ? 0 : detail.run.status === 'failed' ? 1 : 2
      return
    } finally {
      await lock.close()
    }
  }

  const port = Number(values.port)
  if (!/^\d+$/.test(values.port) || port > 65535) throw new Error('Port invalide.')
  const lock = await acquireLock(dir)
  const store = await openStore(dir, linked)
  const runner = new Runner(store, bin, agents)
  const app = createApp(store, runner, version)
  const server = app.listen(port, '127.0.0.1', () => {
    const address = server.address()
    if (address && typeof address === 'object') {
      const url = 'http://127.0.0.1:' + address.port
      console.log(
        'Playbook  ' +
          url +
          '\nAgents    ' +
          process.cwd() +
          '\nDonnées   ' +
          dir +
          '\nWaza      ' +
          version +
          '\nCtrl+C pour arrêter.',
      )
      if (values.open) openBrowser(url)
    }
  })
  server.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code === 'EADDRINUSE')
      console.error(`Le port ${port} est déjà occupé. Essayez --port 0 ou --port ${port + 1}.`)
    else console.error(e.message)
    process.exitCode = 1
    void lock.close()
  })
  function close() {
    const active = runner.activeRun
    if (active && active.status === 'running') runner.stop(active.id, true)
    server.close(() => void lock.close())
  }
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
}
