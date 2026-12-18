import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Plus,
  PanelLeft,
  BookOpen,
  ChevronRight,
  CloudCheck,
  FileCode2,
  Play,
  Pencil,
  Layers3,
  Bot,
  ChartNoAxesColumn,
  History,
  Copy,
  Check,
  Trash2,
  CircleHelp,
  Search,
  X,
  Download,
  Upload,
  AlertCircle,
  SquareTerminal,
  FileText,
  LoaderCircle,
  ListChecks,
  FolderOpen,
  Sparkles,
  Scale,
} from 'lucide-react'
import { definitions } from '../shared/graders.js'
import {
  activeScenarios,
  evaluationPlan,
  isEnabled,
  problem,
  scenarioProblem,
  type Book,
  type Run,
  type RunDetail,
  type Saved,
} from '../shared/types.js'
import { newBook } from '../shared/examples.js'
import { request, useWorkspace } from './api.js'
import { Configuration, Dialog, Menu, FormError, ModelPicker } from './ui.js'
import { Agent, AgentPicker, useAgents } from './agents.js'
import { Generator, PlaybookGenerator, Scenarios } from './editor.js'
import { ImproveAgentModal, RestoreAgentModal } from './improve.js'
import { Results, useRuns } from './results.js'
import './style.css'

const tabs = [
  ['Scénarios', ListChecks],
  ['Agent', Bot],
  ['Résultats', ChartNoAxesColumn],
  ['Historique', History],
] as const
type Tab = (typeof tabs)[number][0]
type Modal =
  | 'new'
  | 'edit'
  | 'delete'
  | 'generate'
  | 'generate-playbook'
  | 'run'
  | 'regrade'
  | 'improve'
  | 'restore'
  | 'files'
  | 'guide'
  | 'duplicate'

interface RunIntent {
  ids?: string[]
  single?: string
  label?: string
  includeDisabled?: boolean
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function BookForm({
  title,
  initial,
  catalog,
  close,
  save,
  busy,
  onGenerate,
}: {
  title: string
  initial?: Book
  catalog: ReturnType<typeof useAgents>
  close: () => void
  save: (name: string, description: string, source: string | null) => void
  busy: boolean
  onGenerate?: () => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [selection, setSelection] = useState(initial?.source)
  const source = selection === undefined ? (catalog.data?.linked ?? null) : selection
  return (
    <Dialog title={title} close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) save(name.trim(), description, source)
        }}
      >
        <label>
          Nom du playbook
          <input
            required
            autoFocus
            maxLength={100}
            placeholder="Ex. Assistant de réservation"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Description
          <input
            maxLength={240}
            placeholder="Quel comportement voulez-vous évaluer ?"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        {!initial && <AgentPicker catalog={catalog} source={source} choose={setSelection} />}
        <footer>
          {!initial && onGenerate && (
            <button type="button" className="btn violet" style={{ marginRight: 'auto' }} onClick={onGenerate}>
              <Sparkles />
              Générer avec l’IA
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            Annuler
          </button>
          <button className="btn primary" disabled={!name.trim() || busy}>
            {initial ? 'Enregistrer' : 'Créer le playbook'}
          </button>
        </footer>
      </form>
    </Dialog>
  )
}

function Files({ files, book, close }: { files: Record<string, string>; book: Book; close: () => void }) {
  const [path, setPath] = useState('eval.yaml')
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(files[path] ?? '')
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {}
  }
  return (
    <Dialog title="Fichiers Waza" close={close} wide>
      <div className="stack">
        <div className="row">
          <FileText />
          <select aria-label="Fichier" value={path} onChange={(e) => setPath(e.target.value)}>
            {Object.keys(files).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <button type="button" className="btn" onClick={() => void copy()}>
            {copied ? <Check /> : <Copy />}
            {copied ? 'Copié' : 'Copier'}
          </button>
        </div>
        <pre>{files[path]}</pre>
        <p>
          Après extraction, exécutez <code>waza run eval.yaml -o results.json</code>.
        </p>
        {book.provider === 'ollama' && (
          <p>
            Pour utiliser Ollama, définissez <code>COPILOT_BASE_URL=http://127.0.0.1:11434/v1</code> et{' '}
            <code>COPILOT_PROVIDER=openai</code> dans le terminal.
          </p>
        )}
        <footer>
          <a className="btn primary" href={'/api/books/' + book.id + '/files?zip=1'}>
            <Download />
            Télécharger le ZIP
          </a>
        </footer>
      </div>
    </Dialog>
  )
}

function App() {
  const [error, notify] = useState('')
  const ws = useWorkspace(notify)
  const catalog = useAgents()
  const { book, edit, active, setActive, queue, latest, syncBooks, info, list, busy, perform, flush } = ws
  const [tab, setTab] = useState<Tab>('Scénarios')
  const [modal, changeModal] = useState<Modal>()
  function setModal(value?: Modal) {
    notify('')
    changeModal(value)
  }
  const [suggestion, setSuggestion] = useState<number>()
  const [runIntent, setRunIntent] = useState<RunIntent>({})
  const [runLabel, setRunLabel] = useState('')
  const [extraModels, setExtraModels] = useState<string[]>([])
  const [addingModel, setAddingModel] = useState(false)
  const [modalDetail, setModalDetail] = useState<RunDetail>()
  const [files, setFiles] = useState<Record<string, string>>({})
  const [open, setOpen] = useState('')
  const [search, setSearch] = useState(false)
  const [query, setQuery] = useState('')
  const [sidebar, setSidebar] = useState(() => window.innerWidth >= 960)
  const [infoBanner, setInfoBanner] = useState('')
  const importRef = useRef<HTMLInputElement>(null)

  const finished = useCallback(
    (detail?: RunDetail) => {
      setActive(undefined)
      if (detail && detail.run.status !== 'cancelled') {
        ws.setLatest((prev) => ({ ...prev, [detail.book.id]: detail.run }))
      }
      // Check shortly in case the server immediately promoted the next queued run of a batch.
      window.setTimeout(() => void syncBooks(), 150)
    },
    [setActive, syncBooks],
  )
  const state = useRuns(book?.id, active, finished, notify)

  function close() {
    setModal(undefined)
    setAddingModel(false)
  }
  function dismissNav() {
    if (window.innerWidth < 960) setSidebar(false)
  }
  useEffect(() => {
    setOpen(book?.scenarios[0]?.id ?? '')
    setTab(active?.bookId === book?.id && active ? 'Résultats' : 'Scénarios')
    notify('')
  }, [book?.id])
  useEffect(() => {
    const narrow = window.matchMedia('(max-width:959px)')
    const onChange = () => setSidebar(!narrow.matches)
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !modal) dismissNav()
    }
    window.addEventListener('keydown', escape)
    narrow.addEventListener('change', onChange)
    return () => {
      narrow.removeEventListener('change', onChange)
      window.removeEventListener('keydown', escape)
    }
  }, [modal])

  function invalid(selection: Book, includeDisabled = false) {
    const message = problem(selection, includeDisabled)
    if (message) {
      notify(message)
      if (!selection.source && !selection.instructions.trim()) setTab('Agent')
      else {
        const row = selection.scenarios.find(
          (s) => (includeDisabled || isEnabled(s)) && scenarioProblem(s, !!selection.graders?.length),
        )
        if (row) setOpen(row.id)
        setTab('Scénarios')
      }
    }
    return !!message
  }
  function showRun(id?: string) {
    if (!book) return
    const selection = id ? { ...book, scenarios: book.scenarios.filter((s) => s.id === id) } : book
    const includeDisabled = !!id
    if (invalid(selection, includeDisabled)) return
    setRunIntent(id ? { single: id, includeDisabled: true } : {})
    setRunLabel('')
    setExtraModels([])
    setAddingModel(false)
    setModal('run')
  }
  function showRunMany(ids: string[], label?: string) {
    if (!book) return
    const set = new Set(ids)
    const selection = { ...book, scenarios: book.scenarios.filter((s) => set.has(s.id)) }
    if (invalid(selection, true)) return
    setRunIntent({ ids, label, includeDisabled: true })
    setRunLabel(label ?? '')
    setExtraModels([])
    setAddingModel(false)
    setModal('run')
  }
  function openFiles() {
    if (!book || invalid(book)) return
    void perform(async () => {
      await flush()
      setFiles(await request('books/' + book.id + '/files'))
      setModal('files')
    })
  }
  function view(id: string, compareWith = '') {
    state.choose(id, compareWith)
    setTab('Résultats')
  }
  async function handleImport(file: File) {
    if (file.size > 2_500_000) {
      notify('L’archive ZIP dépasse 2,5 Mo.')
      return
    }
    await perform(async () => {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const fallback = file.name.replace(/\.zip$/i, '').slice(0, 100) || 'Playbook importé'
      const { saved, warnings } = await request<{ saved: Saved; warnings: string[] }>('books/import', 'POST', {
        name: fallback,
        data: bytesToBase64(bytes),
      })
      ws.adopt(saved)
      setTab('Scénarios')
      if (warnings.length) setInfoBanner('Import terminé avec avertissements : ' + warnings.join(' '))
      else setInfoBanner('Playbook « ' + saved.book.name + ' » importé.')
    })
  }

  const currentTask = book?.scenarios.find((s) => s.id === runIntent.single)
  const selectedTasks = book
    ? runIntent.single
      ? book.scenarios.filter((s) => s.id === runIntent.single)
      : runIntent.ids
        ? book.scenarios.filter((s) => runIntent.ids!.includes(s.id))
        : activeScenarios(book)
    : []
  const disabledExcluded =
    book && !runIntent.single && !runIntent.ids ? book.scenarios.filter((s) => !isEnabled(s)).length : 0
  const reference = book?.scenarios.find((s) => s.id === open)
  const plan = book && evaluationPlan(book, selectedTasks)
  const allRunModels = book ? [book.model, ...extraModels].filter(Boolean) : []
  const modelCount = Math.max(1, allRunModels.length)
  const running = active?.bookId === book?.id && active
  const shown = list.filter((b) => b.book.name.toLowerCase().includes(query.trim().toLowerCase()))
  const activeCount = book ? activeScenarios(book).length : 0

  const regradeTasks =
    book && modalDetail
      ? modalDetail.outcomes.map(
          (o) =>
            book.scenarios.find((s) => s.id === o.id) ??
            modalDetail.book.scenarios.find((s) => s.id === o.id)!,
        )
      : []
  const regradePlan =
    book && modalDetail
      ? evaluationPlan({ ...book, trials: modalDetail.book.trials }, regradeTasks)
      : undefined
  const regradeHasFiles =
    regradePlan && (regradePlan.types.includes('file') || regradePlan.types.includes('diff'))

  return (
    <div className={'shell' + (sidebar ? ' nav-open' : '')}>
      <input
        ref={importRef}
        type="file"
        accept=".zip,application/zip"
        className="sr-only"
        aria-label="Importer une archive Waza ZIP"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void handleImport(file)
        }}
      />
      {sidebar && (
        <>
          <div className="scrim" onClick={dismissNav} />
          <aside className="sidebar">
            <div className="brand">
              <img src="/mark.svg" alt="" />
              Playbook
              <button className="icon end mobile" aria-label="Fermer le menu" onClick={dismissNav}>
                <X />
              </button>
            </div>
            <button
              className="btn create"
              onClick={() => {
                dismissNav()
                setModal('new')
              }}
            >
              <Plus />
              Nouveau playbook
            </button>
            <div className="row nav-title">
              Mes playbooks
              <button
                className="icon end"
                title="Importer une archive Waza ZIP"
                aria-label="Importer un playbook ZIP"
                disabled={busy}
                onClick={() => importRef.current?.click()}
              >
                <Upload />
              </button>
              <button
                className="icon"
                aria-label="Rechercher un playbook"
                onClick={() => {
                  setSearch(!search)
                  setQuery('')
                }}
              >
                {search ? <X /> : <Search />}
              </button>
            </div>
            {search && (
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Rechercher…"
              />
            )}
            <nav>
              {shown.map((item) => {
                const last = latest[item.book.id]
                const isRunning = active?.bookId === item.book.id
                return (
                  <button
                    key={item.book.id}
                    className={item.book.id === book?.id ? 'chosen' : ''}
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
                        if (book?.id !== item.book.id) {
                          await flush()
                          ws.select(item)
                        }
                        dismissNav()
                      })
                    }
                  >
                    <BookOpen />
                    <span className="truncate">{item.book.name}</span>
                    {isRunning ? (
                      <LoaderCircle className="spin end" />
                    ) : (
                      last &&
                      ['passed', 'failed'].includes(last.status) && (
                        <span
                          className={'nav-badge end ' + last.status}
                          title={`Dernière exécution : ${last.passed}/${last.total}`}
                        >
                          {last.passed}/{last.total}
                        </span>
                      )
                    )}
                  </button>
                )
              })}
              {!shown.length && <small>{query ? 'Aucun résultat' : 'Aucun playbook'}</small>}
            </nav>
            <svg className="waves" viewBox="0 0 260 148" aria-hidden>
              {Array.from({ length: 18 }, (_, i) => (
                <path
                  key={i}
                  d={
                    'M-10 ' +
                    (38 + i * 6) +
                    ' C70 ' +
                    (-38 + i * 7) +
                    ' 140 ' +
                    (156 - i * 4) +
                    ' 270 ' +
                    (30 + i * 5)
                  }
                />
              ))}
            </svg>
            <button
              className="help"
              onClick={() => {
                dismissNav()
                setModal('guide')
              }}
            >
              <CircleHelp />
              Guide d’utilisation
            </button>
            <div className="session row">
              <SquareTerminal />
              <div>
                Serveur local<small>Waza {info?.waza}</small>
              </div>
              <i className="end" />
            </div>
          </aside>
        </>
      )}
      <main>
        <header>
          <button className="icon" aria-label="Basculer le menu" onClick={() => setSidebar(!sidebar)}>
            <PanelLeft />
          </button>
          <div className="row crumb">
            <span>Playbooks</span>
            <ChevronRight />
            <strong className="truncate">{book?.name}</strong>
          </div>
          {book && (
            <>
              <div className={'row end saved' + (ws.status === 'Non enregistré' ? ' danger' : '')}>
                <CloudCheck />
                {ws.status}
              </div>
              <button className="btn yaml" onClick={openFiles} disabled={busy}>
                <FileCode2 />
                YAML
              </button>
              {running ? (
                <button className="btn primary" onClick={() => view(running.id)}>
                  <LoaderCircle className="spin" />
                  En cours{queue.length > 0 ? ` (+${queue.length})` : ''}
                </button>
              ) : (
                <button
                  className="btn primary"
                  disabled={!!active || busy}
                  onClick={() => showRun()}
                  title={active ? 'Une autre évaluation est en cours' : ''}
                >
                  <Play fill="currentColor" />
                  Exécuter
                </button>
              )}
            </>
          )}
        </header>
        {error && !modal && (
          <div role="alert" className="notice row">
            <AlertCircle />
            {error}
            <button className="icon end" aria-label="Fermer la notification" onClick={() => notify('')}>
              <X />
            </button>
          </div>
        )}
        {infoBanner && !modal && !error && (
          <div role="status" className="notice info row">
            <Check />
            {infoBanner}
            <button className="icon end" aria-label="Fermer le message" onClick={() => setInfoBanner('')}>
              <X />
            </button>
          </div>
        )}
        {book ? (
          <div className="page">
            <div className="row title">
              <div className="emblem">
                <Layers3 />
              </div>
              <div className="grow">
                <div className="row">
                  <h1>{book.name}</h1>
                  <button
                    className="icon"
                    aria-label="Modifier le nom et la description"
                    onClick={() => setModal('edit')}
                  >
                    <Pencil />
                  </button>
                </div>
                {book.description && <p>{book.description}</p>}
              </div>
              <Menu label="Options du playbook">
                <button onClick={() => setModal('edit')}>
                  <Pencil />
                  Renommer
                </button>
                <button onClick={() => setModal('duplicate')}>
                  <Copy />
                  Dupliquer
                </button>
                <button className="danger" disabled={!!running} onClick={() => setModal('delete')}>
                  <Trash2 />
                  Supprimer
                </button>
              </Menu>
            </div>
            <div className="tabs">
              {tabs.map(([name, Icon]) => (
                <button key={name} className={tab === name ? 'selected' : ''} onClick={() => setTab(name)}>
                  <Icon />
                  {name}
                  {name === 'Scénarios' && (
                    <span>
                      {activeCount < book.scenarios.length
                        ? `${activeCount}/${book.scenarios.length}`
                        : book.scenarios.length}
                    </span>
                  )}
                  {name === 'Historique' && state.runs.length > 0 && <span>{state.runs.length}</span>}
                </button>
              ))}
            </div>
            {tab === 'Agent' || tab === 'Scénarios' ? (
              <div className="columns" key={book.id}>
                {tab === 'Agent' ? (
                  <Agent
                    {...{ book, edit, catalog, notify }}
                    lastRunHash={state.runs.find((r) => r.status !== 'cancelled')?.agentHash}
                  />
                ) : (
                  <Scenarios
                    {...{ book, edit, open, setOpen }}
                    run={showRun}
                    runMany={showRunMany}
                    statuses={state.lastStatuses}
                    jumpToResult={() => {
                      if (state.latestDetail) view(state.latestDetail.run.id)
                      else setTab('Résultats')
                    }}
                    generate={(index) => {
                      if (!info) return notify('Attendez le chargement des modèles.')
                      if (index !== undefined && !reference?.prompt.trim())
                        return notify(
                          'Saisissez un message utilisateur pour obtenir des conditions adaptées, ou utilisez Générer pour créer un scénario complet.',
                        )
                      setSuggestion(index)
                      setModal('generate')
                    }}
                  />
                )}
                <Configuration {...{ book, edit, info }} refresh={ws.refresh} refreshing={ws.refreshing} />
              </div>
            ) : (
              <Results
                history={tab === 'Historique'}
                {...{ view, state, notify, queue, busy }}
                hasActive={!!active}
                onRerun={(ids, label) => (ids ? showRunMany(ids, label) : showRun())}
                onRegrade={(detail) => {
                  setModalDetail(detail)
                  setRunLabel('Ré-évaluation')
                  setModal('regrade')
                }}
                onImprove={(detail) => {
                  if (!info) return notify('Attendez le chargement des modèles.')
                  setModalDetail(detail)
                  setModal('improve')
                }}
                onRestore={(detail) => {
                  setModalDetail(detail)
                  setModal('restore')
                }}
                onRunsChanged={() => void syncBooks()}
              />
            )}
          </div>
        ) : ws.loaded ? (
          <div className="empty">
            <FolderOpen />
            <h1>Mes playbooks</h1>
            <div className="row wrap">
              <button className="btn primary" onClick={() => setModal('new')}>
                <Plus />
                Créer un playbook
              </button>
              <button className="btn" onClick={() => importRef.current?.click()}>
                <Upload />
                Importer un ZIP
              </button>
            </div>
          </div>
        ) : (
          <div className="empty">
            <LoaderCircle className="spin" />
          </div>
        )}
      </main>
      <FormError value={error}>
        {(modal === 'new' || modal === 'edit' || modal === 'duplicate') && (
          <BookForm
            title={
              modal === 'new'
                ? 'Nouveau playbook'
                : modal === 'edit'
                  ? 'Modifier le playbook'
                  : 'Dupliquer le playbook'
            }
            initial={
              modal === 'new'
                ? undefined
                : modal === 'duplicate' && book
                  ? { ...book, name: (book.name + ' (copie)').slice(0, 100) }
                  : book
            }
            catalog={catalog}
            close={close}
            busy={busy}
            onGenerate={
              modal === 'new' && info ? () => setModal('generate-playbook') : undefined
            }
            save={(name, description, source) =>
              void perform(async () => {
                if (modal === 'edit') {
                  edit({ name, description })
                  await flush()
                } else {
                  const base =
                    modal === 'duplicate' && book
                      ? { ...book, id: crypto.randomUUID() }
                      : newBook(name, source)
                  await ws.create({ ...base, name, description })
                  setQuery('')
                  setSearch(false)
                }
                close()
              })
            }
          />
        )}
        {modal === 'generate-playbook' && info && (
          <PlaybookGenerator
            info={info}
            agents={catalog}
            close={close}
            create={async (draft) => {
              const hasPrompt = [...draft.graders, ...draft.scenarios.flatMap((s) => s.graders)].some(
                (g) => g.type === 'prompt',
              )
              const base = newBook(draft.name, draft.source)
              await ws.create({
                ...base,
                name: draft.name,
                description: draft.description,
                instructions: draft.instructions,
                provider: draft.provider,
                model: draft.model,
                judges: hasPrompt ? [draft.model] : [],
                ...(draft.graders.length ? { graders: draft.graders } : {}),
                scenarios: draft.scenarios,
              })
              setTab('Scénarios')
            }}
          />
        )}
        {book && modal === 'delete' && (
          <Dialog title="Supprimer le playbook ?" close={close}>
            <p>
              Le playbook « {book.name} » et toutes ses exécutions seront supprimés définitivement. Les
              fichiers externes seront conservés.
            </p>
            <footer>
              <button className="btn" onClick={close}>
                Annuler
              </button>
              <button
                className="btn destructive"
                disabled={busy}
                onClick={() =>
                  void perform(async () => {
                    await ws.remove()
                    close()
                  })
                }
              >
                Supprimer
              </button>
            </footer>
          </Dialog>
        )}
        {book && modal === 'files' && <Files {...{ book, files, close }} />}
        {book && modal === 'generate' && info && (
          <Generator
            {...{ book, info, close, reference }}
            index={suggestion}
            insert={(rows) => {
              if (suggestion !== undefined && reference) {
                const graders = reference.graders.map((g, i) => (i === suggestion ? rows[0].graders[0] : g))
                edit({ scenarios: book.scenarios.map((s) => (s.id === open ? { ...s, graders } : s)) })
              } else {
                const empty = reference && !reference.prompt && !reference.name
                const scenarios = empty
                  ? book.scenarios.flatMap((s) =>
                      s.id === reference.id ? [{ ...rows[0], id: s.id }, ...rows.slice(1)] : [s],
                    )
                  : [...book.scenarios, ...rows]
                edit({ scenarios })
                setOpen(empty ? reference.id : rows[0].id)
              }
              close()
            }}
          />
        )}
        {book && plan && modal === 'run' && (
          <Dialog
            title={
              currentTask
                ? 'Exécuter le scénario'
                : runIntent.ids
                  ? `Exécuter ${selectedTasks.length} scénarios`
                  : 'Exécuter le playbook'
            }
            close={close}
          >
            <div className="stack">
              <strong>{currentTask?.name || book.name}</strong>
              <div className="call-plan">
                <span>Session Copilot SDK</span>
                <strong>{book.provider === 'ollama' ? 'Ollama local' : 'GitHub Copilot'}</strong>
                <span>{modelCount > 1 ? 'Modèles de l’agent' : 'Agent'}</span>
                <strong>{allRunModels.join(', ')}</strong>
                <span>Graders</span>
                <strong>{plan.types.map((t) => definitions[t].title).join(', ')}</strong>
                <span>Vérifications sans IA</span>
                <strong>{plan.automatic * modelCount}</strong>
                <span>Évaluateurs IA</span>
                <strong>{plan.judges.join(', ') || 'Aucun'}</strong>
                {book.parallel && (
                  <>
                    <span>Exécution</span>
                    <strong>Parallèle ({book.workers ?? 3} tâches)</strong>
                  </>
                )}
              </div>
              <label>
                Étiquette (facultatif)
                <input
                  maxLength={80}
                  placeholder="Ex. v2 — règle de retour clarifiée"
                  value={runLabel}
                  onChange={(e) => setRunLabel(e.target.value)}
                />
              </label>
              <div>
                <div className="field-label">Comparer avec d’autres modèles (facultatif)</div>
                {extraModels.map((m, i) => (
                  <div className="row judge" key={m}>
                    <ModelPicker
                      label={'Modèle supplémentaire ' + (i + 1)}
                      catalog={info?.catalogs[book.provider] ?? { models: [] }}
                      value={m}
                      exclude={allRunModels.filter((x) => x !== m)}
                      choose={(next) =>
                        setExtraModels(extraModels.map((v, j) => (j === i ? next : v)))
                      }
                    />
                    <button
                      type="button"
                      className="icon"
                      aria-label="Retirer ce modèle"
                      onClick={() => setExtraModels(extraModels.filter((_, j) => j !== i))}
                    >
                      <X />
                    </button>
                  </div>
                ))}
                {addingModel ? (
                  <div className="row judge">
                    <ModelPicker
                      label="Modèle à comparer"
                      catalog={info?.catalogs[book.provider] ?? { models: [] }}
                      value=""
                      exclude={allRunModels}
                      choose={(m) => {
                        setExtraModels([...extraModels, m])
                        setAddingModel(false)
                      }}
                    />
                    <button type="button" className="icon" aria-label="Annuler" onClick={() => setAddingModel(false)}>
                      <X />
                    </button>
                  </div>
                ) : (
                  extraModels.length < 3 && (
                    <button type="button" className="link" onClick={() => setAddingModel(true)}>
                      <Plus />
                      Ajouter un modèle à comparer
                    </button>
                  )
                )}
              </div>
              <p>
                {plan.trials * modelCount} essai{plan.trials * modelCount > 1 ? 's' : ''} et{' '}
                {plan.judgments * modelCount} jugement{plan.judgments * modelCount > 1 ? 's' : ''} IA prévus
                {modelCount > 1 ? ` (lot de ${modelCount} modèles exécutés à la suite)` : ''}. Chaque session
                peut effectuer plusieurs requêtes au modèle.{' '}
                {book.provider === 'copilot' ? 'GitHub Copilot peut décompter des crédits.' : ''}
              </p>
              {disabledExcluded > 0 && (
                <p className="hint">
                  {disabledExcluded} scénario{disabledExcluded > 1 ? 's' : ''} désactivé
                  {disabledExcluded > 1 ? 's' : ''} exclu{disabledExcluded > 1 ? 's' : ''}.
                </p>
              )}
              {book.source && <p>Waza utilisera les outils autorisés par {book.source}.</p>}
              {info?.catalogs[book.provider].error && (
                <p className="warning">{info.catalogs[book.provider].error}</p>
              )}
              <footer>
                <button className="btn" onClick={close}>
                  Annuler
                </button>
                <button
                  className="btn primary"
                  disabled={busy || !!active}
                  onClick={() =>
                    void perform(async () => {
                      const saved = await flush()
                      const run = await request<Run>('books/' + book.id + '/runs', 'POST', {
                        revision: saved!.revision,
                        ...(runIntent.single ? { scenario: runIntent.single } : {}),
                        ...(runIntent.ids ? { scenarios: runIntent.ids } : {}),
                        ...(extraModels.length ? { models: allRunModels } : {}),
                        ...(runLabel.trim() ? { label: runLabel.trim() } : {}),
                      })
                      setActive(run)
                      if (extraModels.length) void syncBooks()
                      view(run.id)
                      close()
                    })
                  }
                >
                  <Play />
                  Lancer l’évaluation
                </button>
              </footer>
            </div>
          </Dialog>
        )}
        {book && modal === 'regrade' && modalDetail && regradePlan && (
          <Dialog title="Ré-évaluer sans relancer l’agent" close={close}>
            <div className="stack">
              <p>
                <code>waza grade</code> ré-appliquera les graders et évaluateurs IA actuels du playbook sur les
                réponses déjà enregistrées (agent <code>{modalDetail.run.agentHash}</code>, modèle{' '}
                <code>{modalDetail.run.model}</code>). L’exécution d’origine est conservée.
              </p>
              <div className="call-plan">
                <span>Essais agent</span>
                <strong>0 (réponses réutilisées)</strong>
                <span>Vérifications sans IA</span>
                <strong>{regradePlan.automatic}</strong>
                <span>Jugements IA prévus</span>
                <strong>{regradePlan.judgments}</strong>
                <span>Évaluateurs IA</span>
                <strong>{regradePlan.judges.join(', ') || 'Aucun'}</strong>
              </div>
              {regradeHasFiles && (
                <p className="warning">
                  Attention : les graders de fichiers (<code>file</code> / <code>diff</code>) ne peuvent pas
                  inspecter l’espace de travail supprimé après une exécution passée.
                </p>
              )}
              <label>
                Étiquette (facultatif)
                <input
                  maxLength={80}
                  value={runLabel}
                  onChange={(e) => setRunLabel(e.target.value)}
                />
              </label>
              <footer>
                <button className="btn" onClick={close}>
                  Annuler
                </button>
                <button
                  className="btn primary"
                  disabled={busy || !!active}
                  onClick={() =>
                    void perform(async () => {
                      const saved = await flush()
                      const run = await request<Run>('runs/' + modalDetail.run.id + '/regrade', 'POST', {
                        revision: saved!.revision,
                        ...(runLabel.trim() ? { label: runLabel.trim() } : {}),
                      })
                      setActive(run)
                      view(run.id)
                      close()
                    })
                  }
                >
                  <Scale />
                  Lancer la ré-évaluation
                </button>
              </footer>
            </div>
          </Dialog>
        )}
        {book && modal === 'improve' && modalDetail && info && (
          <ImproveAgentModal
            book={book}
            detail={modalDetail}
            info={info}
            close={close}
            applyInline={async (instructions) => {
              edit({ source: null, instructions })
              await flush()
            }}
            onFileSaved={() => void catalog.refresh()}
            rerunFailed={(ids) => showRunMany(ids, 'Après amélioration IA')}
          />
        )}
        {book && modal === 'restore' && modalDetail && (
          <RestoreAgentModal
            book={book}
            detail={modalDetail}
            close={close}
            applyInline={async (instructions) => {
              edit({ source: null, instructions })
              await flush()
            }}
            onFileSaved={() => void catalog.refresh()}
          />
        )}
        {modal === 'guide' && (
          <Dialog title="Guide d’utilisation" close={close}>
            <div className="stack guide">
              <div>
                <strong>Créer, générer ou importer un playbook</strong>
                <p>
                  Cliquez sur <strong>Nouveau playbook</strong> pour partir d’une page blanche ou utiliser{' '}
                  <strong>Générer avec l’IA</strong> à partir d’un fichier <code>.agent.md</code> ou de vos
                  consignes. L’icône d’import dans la barre latérale recharge un ZIP Waza exporté.
                </p>
              </div>
              <div>
                <strong>Modifier et versionner l’agent</strong>
                <p>
                  Dans <strong>Agent</strong>, choisissez un fichier <code>.agent.md</code> du dépôt (modifiable
                  directement avec sauvegarde explicite et protection contre les conflits) ou écrivez vos
                  instructions locales. Vous pouvez aussi copier un fichier en brouillon ou restaurer la version
                  d’une exécution passée.
                </p>
              </div>
              <div>
                <strong>Règles globales, tags et filtres</strong>
                <p>
                  Ajoutez des <strong>Règles globales</strong> pour imposer un grader à toute la suite. Classez
                  vos scénarios par tags, désactivez-les temporairement ou filtrez par dernier statut pour lancer
                  uniquement un sous-ensemble.
                </p>
              </div>
              <div>
                <strong>Exécuter, comparer des modèles et ré-évaluer</strong>
                <p>
                  Activez l’exécution parallèle dans <strong>Configuration</strong> pour accélérer les suites.
                  Dans la fenêtre d’exécution, ajoutez jusqu’à 3 modèles supplémentaires pour obtenir une matrice
                  comparative. <strong>Ré-évaluer</strong> utilise <code>waza grade</code> pour re-noter des
                  réponses déjà capturées sans relancer l’agent.
                </p>
              </div>
              <div>
                <strong>Mesurer les changements et améliorer</strong>
                <p>
                  Épinglez une exécution comme <strong>Référence</strong>, annotez vos essais et consultez la
                  courbe d’évolution dans <strong>Historique</strong>. La comparaison affiche le diff exact de
                  l’agent, le diff mot à mot des réponses, les instabilités et les désaccords entre juges.{' '}
                  <strong>Améliorer l’agent</strong> analyse les échecs via le SDK Copilot local et propose une
                  révision vérifiable en diff.
                </p>
              </div>
              <div>
                <strong>Ligne de commande</strong>
                <p>
                  <code>playbook serve --open</code> · <code>playbook list</code> ·{' '}
                  <code>playbook run &quot;Nom&quot; --tag nominal</code>
                </p>
              </div>
              <div>
                <strong>Données locales</strong>
                <p>{info?.dir}</p>
                <small>
                  Playbook {info?.version} · Waza {info?.waza}
                </small>
              </div>
            </div>
          </Dialog>
        )}
      </FormError>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
