import { useState } from 'react'
import { Plus, Sparkles, Target, Trash2, Undo2 } from 'lucide-react'
import {
  definitions,
  graderTypes,
  graderProblem,
  graderSummary,
  newGrader,
  type Field,
  type Grader,
  type GraderType,
} from '../shared/graders.js'

const groups = [...new Set(graderTypes.map((type) => definitions[type].group))]

function GraderField({
  field,
  value,
  change,
}: {
  field: Field
  value?: string
  change: (value: string) => void
}) {
  const { label, kind, example, options } = field
  const props = {
    'aria-label': label,
    value: value ?? (options ? example : ''),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      change(e.target.value),
  }
  return (
    <label className={'grader-field ' + kind}>
      {label}
      {options ? (
        <select {...props}>
          {Object.entries(options).map(([key, title]) => (
            <option key={key} value={key}>
              {title}
            </option>
          ))}
        </select>
      ) : kind === 'number' || kind === 'path' ? (
        <input
          {...props}
          inputMode={kind === 'number' ? 'numeric' : 'text'}
          maxLength={kind === 'number' ? 15 : 4096}
          placeholder={'Ex. ' + example}
        />
      ) : (
        <textarea
          {...props}
          maxLength={16000}
          placeholder={kind === 'json' ? example : 'Ex. ' + example}
          spellCheck={kind === 'criterion'}
          rows={kind === 'json' ? 7 : kind === 'criterion' ? 3 : 2}
        />
      )}
    </label>
  )
}

export function GraderFields({
  grader,
  change,
  template = false,
}: {
  grader: Grader
  change: (grader: Grader) => void
  template?: boolean
}) {
  const { type, config } = grader
  const { help, fields } = definitions[type]
  const issue = graderProblem(grader)
  const render = (field: Field) => (
    <GraderField
      key={field.key}
      field={field}
      value={config[field.key]}
      change={(value) => {
        const next = { ...config }
        if (value) next[field.key] = value
        else delete next[field.key]
        change({ type, config: next })
      }}
    />
  )
  const advanced = fields.filter((f) => type === 'text' && f.kind === 'regex')
  return (
    <>
      <p className="grader-help">{help}</p>
      <div className="grader-fields">{fields.filter((f) => !advanced.includes(f)).map(render)}</div>
      {advanced.length > 0 && (
        <details open={advanced.some((f) => !!config[f.key]) || undefined} className="patterns">
          <summary>Expressions régulières</summary>
          <div className="grader-fields">{advanced.map(render)}</div>
        </details>
      )}
      {type === 'json_schema' && !config.schema && (
        <button
          className="link"
          onClick={() => change({ type, config: { ...config, schema: fields[0].example } })}
        >
          Insérer un exemple de schéma
        </button>
      )}
      {!template && issue && (
        <p className="grader-help warning" aria-live="polite">
          {issue}
        </p>
      )}
    </>
  )
}

export function GraderList({
  graders,
  change,
  suggest,
  source,
  template: forceTemplate,
  allowEmpty = false,
  heading,
  labelPrefix = 'Grader ',
}: {
  graders: Grader[]
  change: (graders: Grader[]) => void
  suggest?: (index: number) => void
  source?: string | null
  template?: boolean
  allowEmpty?: boolean
  heading?: string
  labelPrefix?: string
}) {
  const [undo, setUndo] = useState<Grader[]>()
  const template = forceTemplate ?? !suggest
  function replace(next: Grader[], remember = false) {
    setUndo(remember ? graders : undefined)
    change(next)
  }
  function update(index: number, value: Grader) {
    const current = graders[index]
    replace(
      graders.map((g, i) => (index === i ? value : g)),
      value.type !== current.type && !!Object.keys(current.config).length,
    )
  }
  const additional = graders.some((g) => g.type === 'prompt') ? 'text' : 'prompt'
  return (
    <div className="rules">
      <div className="row wrap rules-heading">
        <span className="field-label">
          <Target className="purple" />
          {heading ?? (template ? 'Graders à utiliser' : 'Évaluation')}
        </span>
        <button
          className="link end"
          disabled={graders.length >= 12}
          onClick={() => replace([...graders, newGrader(additional)])}
        >
          <Plus />
          Ajouter un grader
        </button>
      </div>
      {undo && (
        <button className="link" onClick={() => replace(undo)}>
          <Undo2 />
          Annuler la modification
        </button>
      )}
      {graders.map((g, i) => {
        const { group } = definitions[g.type]
        const form = <GraderFields grader={g} template={template} change={(value) => update(i, value)} />
        return (
          <section key={i + '-' + g.type} className="rule">
            <div className="row rule-bar">
              <select
                aria-label={labelPrefix + (i + 1)}
                value={g.type}
                onChange={(e) => update(i, newGrader(e.target.value as GraderType))}
              >
                {groups.map((title) => (
                  <optgroup label={title} key={title}>
                    {graderTypes
                      .filter((t) => definitions[t].group === title)
                      .map((type) => (
                        <option key={type} value={type}>
                          {definitions[type].title} · {type}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
              {suggest && (
                <button
                  className="btn violet"
                  onClick={() => suggest(i)}
                  title="Proposer des conditions pour ce grader avec le SDK Copilot"
                >
                  <Sparkles /> Aide IA
                </button>
              )}
              {(allowEmpty || graders.length > 1) && (
                <button
                  type="button"
                  className="icon"
                  aria-label={labelPrefix === 'Grader ' ? 'Retirer le grader ' + (i + 1) : 'Retirer ' + labelPrefix.toLowerCase().trim() + ' ' + (i + 1)}
                  onClick={() =>
                    replace(
                      graders.filter((_, j) => j !== i),
                      true,
                    )
                  }
                >
                  <Trash2 />
                </button>
              )}
            </div>
            {template ? (
              <details className="template-settings">
                <summary>
                  Réglages de départ{Object.keys(g.config).length ? ' du scénario' : ' (facultatif)'}
                </summary>
                {form}
              </details>
            ) : (
              form
            )}
            {!template &&
              !source &&
              (group === 'Fichiers produits' ||
                ['action_sequence', 'skill_invocation'].includes(g.type) ||
                g.config.required_tools ||
                g.config.expect_tools ||
                g.config.min_calls) && (
                <p className="grader-help warning">
                  L’agent saisi ici ne dispose d’aucun outil. Vérifiez les permissions dans l’onglet Agent.
                </p>
              )}
          </section>
        )
      })}
      {graders.length > 1 && (
        <p className="grader-help">Chaque grader doit réussir pour valider le scénario.</p>
      )}
    </div>
  )
}

export function Criteria({ graders }: { graders: Grader[] }) {
  return (
    <div className="criteria">
      {graders.map((g, i) => (
        <div key={i}>
          <strong>
            {graders.length > 1 ? i + 1 + '. ' : ''}
            {definitions[g.type].title}
          </strong>
          <p>{graderSummary(g)}</p>
        </div>
      ))}
    </div>
  )
}
