import { useEffect, useState } from 'react'
import { Check, Copy, FileDiff, RotateCcw, Save, Sparkles } from 'lucide-react'
import type { AgentImprovement, Book, Info, RunDetail } from '../shared/types.js'
import { request } from './api.js'
import { readAgentInfo, stripAgentHeader, writeAgent } from './agents.js'
import { DiffView } from './diff.js'
import { Dialog, ModelPicker } from './ui.js'

export function ImproveAgentModal({
  book,
  detail,
  info,
  close,
  applyInline,
  onFileSaved,
  rerunFailed,
}: {
  book: Book
  detail: RunDetail
  info: Info
  close: () => void
  applyInline: (instructions: string) => Promise<void>
  onFileSaved: () => void
  rerunFailed: (ids: string[]) => void
}) {
  const failed = detail.outcomes.filter((o) => o.status === 'failed')
  const passed = detail.outcomes.filter((o) => o.status === 'passed')
  const [selected, setSelected] = useState<string[]>(() => failed.slice(0, 10).map((o) => o.id))
  const [model, setModel] = useState(book.judges.find(Boolean) || book.model)
  const [note, setNote] = useState('')
  const [loading, setLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState('')
  const [base, setBase] = useState<{ text: string; hash?: string; hasFrontmatter: boolean }>()
  const [proposal, setProposal] = useState<AgentImprovement>()
  const [edited, setEdited] = useState('')
  const [view, setView] = useState<'diff' | 'edit'>('diff')
  const [applied, setApplied] = useState(false)
  const catalog = info.catalogs[book.provider]

  useEffect(() => {
    let active = true
    if (book.source) {
      readAgentInfo(book.source).then(
        (res) => {
          if (active) setBase({ text: res.agent, hash: res.hash, hasFrontmatter: true })
        },
        (e) => {
          if (active) setError((e as Error).message)
        },
      )
    } else {
      setBase({ text: book.instructions, hasFrontmatter: false })
    }
    return () => {
      active = false
    }
  }, [book.source, book.instructions])

  async function analyze() {
    if (!base) return
    setLoading(true)
    setError('')
    try {
      const failures = failed
        .filter((o) => selected.includes(o.id))
        .slice(0, 10)
        .map((o) => {
          const task = detail.book.scenarios.find((s) => s.id === o.id)
          const trial = o.trials.find((t) => t.status !== 'passed') ?? o.trials[0]
          return {
            name: o.name,
            prompt: task?.prompt ?? '',
            response: (trial?.response ?? '').slice(0, 12000),
            verdicts: (trial?.verdicts ?? []).map((v) => ({
              name: v.name,
              type: v.type,
              passed: v.passed,
              feedback: v.feedback.slice(0, 2000),
            })),
          }
        })
      const result = await request<AgentImprovement>('improve-agent', 'POST', {
        provider: book.provider,
        model,
        agent: base.text,
        hasFrontmatter: base.hasFrontmatter,
        note: note.trim() || undefined,
        passedNames: passed.map((o) => o.name).slice(0, 50),
        failures,
      })
      setProposal(result)
      setEdited(result.agent)
      setView('diff')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  async function apply(mode: 'file' | 'inline') {
    setApplying(true)
    setError('')
    try {
      if (mode === 'file' && book.source && base?.hash) {
        await writeAgent(book.source, edited, base.hash)
        onFileSaved()
      } else {
        await applyInline(base?.hasFrontmatter ? stripAgentHeader(edited) : edited)
      }
      setApplied(true)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setApplying(false)
    }
  }

  return (
    <Dialog title="Améliorer l’agent avec l’IA" close={close} wide>
      {applied ? (
        <div className="stack">
          <div className="row">
            <span className="pill ok">
              <Check /> Modifications appliquées
            </span>
          </div>
          <p>
            Vous pouvez maintenant relancer les {failed.length} scénario{failed.length > 1 ? 's' : ''} en échec
            pour mesurer immédiatement l’effet de votre modification.
          </p>
          <footer>
            <button className="btn" onClick={close}>
              Fermer
            </button>
            <button
              className="btn primary"
              onClick={() => {
                close()
                rerunFailed(failed.map((o) => o.id))
              }}
            >
              Relancer les échecs ({failed.length})
            </button>
          </footer>
        </div>
      ) : proposal && base ? (
        <div className="stack">
          <div className="call-plan single">
            <div>
              <strong>Diagnostic</strong>
              <p>{proposal.summary}</p>
            </div>
            <div>
              <strong>Changements proposés</strong>
              <ul className="bullet-list">
                {proposal.changes.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          </div>
          <div className="row wrap">
            <strong>Révision proposée</strong>
            <div className="row end actions">
              <button
                type="button"
                className={'btn' + (view === 'diff' ? ' primary' : '')}
                onClick={() => setView('diff')}
              >
                <FileDiff />
                Diff
              </button>
              <button
                type="button"
                className={'btn' + (view === 'edit' ? ' primary' : '')}
                onClick={() => setView('edit')}
              >
                Modifier le texte
              </button>
            </div>
          </div>
          {view === 'diff' ? (
            <DiffView before={base.text} after={edited} />
          ) : (
            <textarea
              className="mono-input"
              aria-label="Texte proposé pour l’agent"
              rows={14}
              value={edited}
              onChange={(e) => setEdited(e.target.value)}
            />
          )}
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
          <footer>
            <button className="btn" onClick={() => setProposal(undefined)} disabled={applying}>
              Retour
            </button>
            {book.source ? (
              <>
                <button className="btn" disabled={applying || !edited.trim()} onClick={() => void apply('inline')}>
                  <Copy />
                  Copier en brouillon
                </button>
                <button
                  className="btn primary"
                  disabled={applying || !edited.trim() || edited === base.text}
                  onClick={() => void apply('file')}
                >
                  <Save />
                  Enregistrer dans {book.source}
                </button>
              </>
            ) : (
              <button
                className="btn primary"
                disabled={applying || !edited.trim() || edited === base.text}
                onClick={() => void apply('inline')}
              >
                <Check />
                Appliquer aux instructions
              </button>
            )}
          </footer>
        </div>
      ) : (
        <div className="stack">
          <fieldset className="stack generation-fields" disabled={loading}>
            <div>
              <div className="field-label">Échecs à analyser (max 10)</div>
              <div className="check-list">
                {failed.map((o) => {
                  const checked = selected.includes(o.id)
                  const trial = o.trials.find((t) => t.status !== 'passed') ?? o.trials[0]
                  const firstFail = trial?.verdicts.find((v) => !v.passed)
                  return (
                    <label className="preview" key={o.id}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!checked && selected.length >= 10}
                        onChange={(e) =>
                          setSelected(e.target.checked ? [...selected, o.id] : selected.filter((id) => id !== o.id))
                        }
                      />
                      <span>
                        {o.name}
                        {firstFail?.feedback && <p>{firstFail.feedback}</p>}
                      </span>
                    </label>
                  )
                })}
              </div>
            </div>
            <label>
              Consignes complémentaires (facultatif)
              <textarea
                rows={2}
                maxLength={4000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ex. Rester très concis, ne pas toucher au ton, renforcer la règle de confidentialité…"
              />
            </label>
            <div>
              <div className="field-label">Modèle d’analyse</div>
              <ModelPicker label="Modèle d’analyse" catalog={catalog} value={model} choose={setModel} />
            </div>
          </fieldset>
          <p>
            Le SDK Copilot local enverra {book.source ? `le fichier ${book.source}` : 'les instructions actuelles'} et
            les {selected.length} scénario{selected.length > 1 ? 's' : ''} cochés (messages, réponses et verdicts) à{' '}
            {book.provider === 'ollama' ? 'Ollama sur cette machine' : 'GitHub Copilot'}. Aucune modification n’est
            appliquée sans votre validation.
          </p>
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
          <footer>
            <button className="btn" onClick={close}>
              Annuler
            </button>
            <button
              className="btn primary"
              disabled={loading || !selected.length || !model || !base}
              onClick={() => void analyze()}
            >
              <Sparkles />
              {loading ? 'Analyse en cours…' : 'Proposer une révision'}
            </button>
          </footer>
        </div>
      )}
    </Dialog>
  )
}

export function RestoreAgentModal({
  book,
  detail,
  close,
  applyInline,
  onFileSaved,
}: {
  book: Book
  detail: RunDetail
  close: () => void
  applyInline: (instructions: string) => Promise<void>
  onFileSaved: () => void
}) {
  const [base, setBase] = useState<{ text: string; hash?: string }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const target = book.source ? detail.agent : stripAgentHeader(detail.agent)

  useEffect(() => {
    let active = true
    if (book.source) {
      readAgentInfo(book.source).then(
        (res) => {
          if (active) setBase({ text: res.agent, hash: res.hash })
        },
        (e) => {
          if (active) setError((e as Error).message)
        },
      )
    } else {
      setBase({ text: book.instructions })
    }
    return () => {
      active = false
    }
  }, [book.source, book.instructions])

  async function restore(mode: 'file' | 'inline') {
    setBusy(true)
    setError('')
    try {
      if (mode === 'file' && book.source && base?.hash) {
        await writeAgent(book.source, detail.agent, base.hash)
        onFileSaved()
      } else {
        await applyInline(stripAgentHeader(detail.agent))
      }
      close()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title={'Restaurer l’agent ' + detail.run.agentHash} close={close} wide>
      <div className="stack">
        <p>
          Comparez la version actuelle avec l’instantané capturé lors de cette exécution avant de restaurer.
        </p>
        {base && (
          <DiffView
            before={base.text}
            after={target}
            emptyLabel="La version actuelle est déjà identique à cet instantané."
          />
        )}
        {error && (
          <p role="alert" className="danger">
            {error}
          </p>
        )}
        <footer>
          <button className="btn" onClick={close} disabled={busy}>
            Annuler
          </button>
          {book.source ? (
            <>
              <button className="btn" disabled={busy} onClick={() => void restore('inline')}>
                <Copy />
                Copier en brouillon
              </button>
              <button
                className="btn primary"
                disabled={busy || !base || base.text === target}
                onClick={() => void restore('file')}
              >
                <RotateCcw />
                Restaurer dans le fichier
              </button>
            </>
          ) : (
            <button
              className="btn primary"
              disabled={busy || !base || base.text === target}
              onClick={() => void restore('inline')}
            >
              <RotateCcw />
              Restaurer les instructions
            </button>
          )}
        </footer>
      </div>
    </Dialog>
  )
}
