import { useEffect, useState } from 'react'
import {
  Bot,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileDiff,
  FileText,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Wrench,
  X,
} from 'lucide-react'
import type { AgentList, Book } from '../shared/types.js'
import { request, type Edit, type Notify } from './api.js'
import { DiffView } from './diff.js'
import { usePopup } from './ui.js'

export interface AgentPayload {
  agent: string
  hash: string
  name?: string
  description?: string
  tools?: unknown
}

export function useAgents() {
  const [data, setData] = useState<AgentList>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  async function refresh() {
    setLoading(true)
    setError('')
    try {
      setData(await request<AgentList>('agents'))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => void refresh(), [])
  return { data, loading, error, refresh }
}
export type AgentState = ReturnType<typeof useAgents>

export async function readAgentInfo(source: string) {
  return request<AgentPayload>('agent?source=' + encodeURIComponent(source))
}

export async function readAgent(source: string) {
  return (await readAgentInfo(source)).agent
}

export async function writeAgent(source: string, text: string, expectedHash: string) {
  return request<AgentPayload>('agent', 'PUT', { source, text, expectedHash })
}

export function stripAgentHeader(text: string) {
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').replace(/^\r?\n/, '')
}

export function formatInlineAgent(instructions: string) {
  return [
    '---',
    'name: assistant',
    'description: Agent conversationnel du playbook',
    'tools: []',
    '---',
    instructions,
    '',
  ].join('\n')
}

export async function shortHash(text: string) {
  if (!globalThis.crypto?.subtle) return ''
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 10)
}

function downloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function TextMetrics({
  text,
  tools,
  hash,
  lastRunHash,
}: {
  text: string
  tools?: string[] | null
  hash?: string
  lastRunHash?: string
}) {
  const lines = text ? text.split(/\r?\n/).length : 0
  const chars = text.length
  const tokens = Math.max(1, Math.round(chars / 4))
  const changed = !!(hash && lastRunHash && hash !== lastRunHash)
  return (
    <div className="row wrap agent-meta">
      {hash && <span className="pill mono">{hash}</span>}
      {changed && <span className="pill warn">Modifié depuis la dernière exécution</span>}
      <small>
        {lines} ligne{lines > 1 ? 's' : ''} · {chars} car. · ~{tokens} jetons
      </small>
      {tools !== undefined && (
        <span className="row wrap agent-tools end">
          <Wrench />
          {tools === null ? (
            <small>Outils par défaut</small>
          ) : tools.length === 0 ? (
            <small>Aucun outil</small>
          ) : (
            tools.map((t) => (
              <span className="pill" key={t}>
                {t}
              </span>
            ))
          )}
        </span>
      )}
    </div>
  )
}

export function AgentPicker({
  catalog: { data, loading, error, refresh },
  source,
  choose,
}: {
  catalog: AgentState
  source: string | null
  choose: (source: string | null) => void
}) {
  const { open, setOpen, ref } = usePopup()
  const [query, setQuery] = useState('')
  const agents = data?.agents ?? []
  const selected = agents.find((agent) => agent.source === source)
  const search = query.trim().toLowerCase()
  const matches = !search
    ? agents
    : agents.filter((agent) =>
        [agent.name, agent.source, agent.description].some((value) => value.toLowerCase().includes(search)),
      )
  function pick(value: string | null) {
    choose(value)
    setOpen(false)
    ref.current?.querySelector('button')?.focus()
  }
  return (
    <div className="agent-picker">
      <div className="row field-label">
        Source de l’agent
        <small className="end">
          {loading ? 'Recherche…' : data && agents.length + (agents.length === 1 ? ' fichier' : ' fichiers')}
        </small>
        <button
          type="button"
          className="icon"
          disabled={loading}
          title="Actualiser les agents"
          aria-label="Actualiser les agents"
          onClick={refresh}
        >
          <RefreshCw className={loading ? 'spin' : ''} />
        </button>
      </div>
      <div className="popup model" ref={ref}>
        <button
          type="button"
          aria-label="Source de l’agent"
          aria-expanded={open}
          className="select"
          onClick={() => {
            setQuery('')
            setOpen(!open)
          }}
        >
          {source ? <FileText /> : <Bot />}
          <span className="grow break">
            {source ? selected?.name || 'Fichier lié' : 'Instructions du playbook'}
            {source && <small>{source}</small>}
          </span>
          <ChevronDown />
        </button>
        {open && (
          <div className="options">
            <div className="search">
              <Search />
              <input
                autoFocus
                aria-label="Rechercher un agent"
                placeholder="Nom, chemin ou description"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (search && matches.length) pick(matches[0].source)
                  }
                }}
              />
            </div>
            {!search && (
              <button type="button" onClick={() => pick(null)}>
                Instructions du playbook
                {!source && <Check />}
              </button>
            )}
            {matches.map((agent) => (
              <button type="button" key={agent.source} onClick={() => pick(agent.source)}>
                <span>
                  {agent.name}
                  <small>{agent.source}</small>
                  {agent.description && <small className="agent-description">{agent.description}</small>}
                </span>
                {source === agent.source && <Check />}
              </button>
            ))}
            {!loading && !matches.length && (
              <small>{search ? 'Aucun agent trouvé.' : 'Aucun fichier .agent.md trouvé.'}</small>
            )}
          </div>
        )}
      </div>
      {error && (
        <p className="danger" role="alert">
          {error}
        </p>
      )}
      {!!data?.skipped.length && (
        <details className="agent-issues">
          <summary>
            {data.skipped.length === 1 ? '1 élément ignoré' : data.skipped.length + ' éléments ignorés'}
          </summary>
          {data.skipped.map(({ source, message }) => (
            <p key={source}>
              <code>{source}</code> {message}
            </p>
          ))}
        </details>
      )}
    </div>
  )
}

function AgentPreview({
  source,
  data,
  lastRunHash,
  onFork,
  onSaved,
  notify,
}: {
  source: string
  data?: AgentList
  lastRunHash?: string
  onFork: (instructions: string) => void
  onSaved: () => void
  notify?: Notify
}) {
  const [payload, setPayload] = useState<AgentPayload>()
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [showDiff, setShowDiff] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [justSaved, setJustSaved] = useState(false)

  useEffect(() => {
    let current = true
    setError('')
    setSaveError('')
    readAgentInfo(source).then(
      (value) => {
        if (current) {
          setPayload(value)
          if (!editing) setDraft(value.agent)
        }
      },
      (e) => {
        if (current) setError(e.message)
      },
    )
    return () => {
      current = false
    }
  }, [source, data])

  if (error)
    return (
      <p role="alert" className="danger">
        {error}
      </p>
    )
  if (!payload) return <pre>Lecture du fichier…</pre>

  const tools = Array.isArray(payload.tools)
    ? payload.tools.filter((t): t is string => typeof t === 'string')
    : payload.tools == null
      ? null
      : []
  const dirty = editing && draft !== payload.agent

  async function saveFile() {
    if (!payload) return
    setSaving(true)
    setSaveError('')
    try {
      const updated = await writeAgent(source, draft, payload.hash)
      setPayload(updated)
      setDraft(updated.agent)
      setEditing(false)
      setShowDiff(false)
      setJustSaved(true)
      window.setTimeout(() => setJustSaved(false), 2500)
      onSaved()
    } catch (e) {
      const msg = (e as Error).message
      setSaveError(msg)
      notify?.(msg)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="stack compact">
      <div className="row wrap agent-bar">
        <p className="grow">
          Waza relit ce fichier à chaque exécution et applique ses permissions. Utilisez un fichier de confiance.
        </p>
        {!editing ? (
          <div className="row wrap actions">
            {justSaved && <span className="pill ok">Enregistré</span>}
            <button
              type="button"
              className="btn"
              onClick={() => {
                setDraft(payload.agent)
                setShowDiff(false)
                setSaveError('')
                setEditing(true)
              }}
            >
              <Pencil />
              Modifier le fichier
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => onFork(stripAgentHeader(payload.agent))}
              title="Copier le contenu dans les instructions du playbook pour tester sans modifier le dépôt"
            >
              <Copy />
              Copier en brouillon
            </button>
          </div>
        ) : (
          <div className="row wrap actions">
            <button
              type="button"
              className="btn"
              disabled={!dirty}
              onClick={() => setShowDiff(!showDiff)}
            >
              <FileDiff />
              {showDiff ? 'Éditer' : 'Diff'}
            </button>
            <button
              type="button"
              className="btn"
              disabled={saving}
              onClick={() => {
                setEditing(false)
                setShowDiff(false)
                setDraft(payload.agent)
                setSaveError('')
              }}
            >
              <X />
              Annuler
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={!dirty || saving}
              onClick={() => void saveFile()}
            >
              <Save />
              {saving ? 'Enregistrement…' : 'Enregistrer le fichier'}
            </button>
          </div>
        )}
      </div>
      <TextMetrics
        text={editing ? draft : payload.agent}
        tools={tools}
        hash={payload.hash}
        lastRunHash={lastRunHash}
      />
      {saveError && (
        <p role="alert" className="danger">
          {saveError}
        </p>
      )}
      {editing ? (
        showDiff ? (
          <DiffView before={payload.agent} after={draft} />
        ) : (
          <label>
            <span className="sr-only">Contenu du fichier agent</span>
            <textarea
              className="mono-input"
              aria-label="Contenu du fichier agent"
              rows={16}
              maxLength={128000}
              spellCheck={false}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <small className="hint">
              L’enregistrement écrit directement dans <code>{source}</code> après vérification de l’en-tête YAML
              et absence de modification externe concurrente.
            </small>
          </label>
        )
      ) : (
        <pre>{payload.agent}</pre>
      )}
    </div>
  )
}

export function Agent({
  book,
  edit,
  catalog,
  lastRunHash,
  notify,
}: {
  book: Book
  edit: Edit
  catalog: AgentState
  lastRunHash?: string
  notify?: Notify
}) {
  const [inlineHash, setInlineHash] = useState('')
  useEffect(() => {
    if (book.source) return
    let active = true
    void shortHash(formatInlineAgent(book.instructions)).then((h) => {
      if (active) setInlineHash(h)
    })
    return () => {
      active = false
    }
  }, [book.source, book.instructions])

  const slug = (book.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'assistant') + '.agent.md'

  return (
    <div className="editor">
      <div className="row section-head">
        <h2>Agent à évaluer</h2>
      </div>
      <div className="card panel stack">
        <AgentPicker catalog={catalog} source={book.source} choose={(source) => edit({ source })} />
        {book.source ? (
          <AgentPreview
            key={book.source}
            source={book.source}
            data={catalog.data}
            lastRunHash={lastRunHash}
            onFork={(instructions) => edit({ source: null, instructions })}
            onSaved={() => void catalog.refresh()}
            notify={notify}
          />
        ) : (
          <>
            <div>
              <div className="row field-label" style={{ marginBottom: 8 }}>
                <label htmlFor="agent-instructions" className="row" style={{ gap: 8 }}>
                  <Bot />
                  Instructions de l’agent
                </label>
                {book.instructions.trim() && (
                  <button
                    type="button"
                    className="link end"
                    style={{ marginTop: 0 }}
                    onClick={() => downloadText(slug, formatInlineAgent(book.instructions))}
                  >
                    <Download />
                    Exporter .agent.md
                  </button>
                )}
              </div>
              <textarea
                id="agent-instructions"
                rows={12}
                maxLength={64000}
                placeholder="Décrivez le rôle, les règles et les limites de votre agent…"
                value={book.instructions}
                onChange={(e) => edit({ instructions: e.target.value })}
              />
            </div>
            <TextMetrics text={book.instructions} tools={[]} hash={inlineHash} lastRunHash={lastRunHash} />
            <p>
              Ces instructions sont exportées sans outils. Pour utiliser un agent du dépôt, sélectionnez son
              fichier <code>.agent.md</code> dans la liste ci-dessus.
            </p>
          </>
        )}
      </div>
    </div>
  )
}
