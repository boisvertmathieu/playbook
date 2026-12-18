// Keep unfinished form values as text so an incomplete rule can be autosaved.
// The same field definitions drive the editor, the SDK contract and the YAML conversion.
export interface Field {
  key: string
  label: string
  kind: 'criterion' | 'list' | 'regex' | 'number' | 'choice' | 'json' | 'paths' | 'path'
  example: string
  options?: Record<string, string>
}
interface Definition {
  title: string
  group: string
  help: string
  fields: Field[]
}

const field = (key: string, label: string, kind: Field['kind'], example: string): Field => ({
  key,
  label,
  kind,
  example,
})
function choice(key: string, label: string, options: Record<string, string>): Field {
  return { ...field(key, label, 'choice', Object.keys(options)[0]), options }
}
const tools = [
  field('required_tools', 'Outils requis', 'list', 'view'),
  field('forbidden_tools', 'Outils interdits', 'list', 'bash'),
]

export const definitions = {
  prompt: {
    title: 'Juge IA',
    group: 'Réponse',
    help: 'Pour vérifier le sens ou le ton. Chaque modèle évaluateur lit le message et la réponse.',
    fields: [
      field(
        'criterion',
        'Critère d’évaluation',
        'criterion',
        'La réponse précise le délai de 30 jours et explique comment demander un retour.',
      ),
    ],
  },
  text: {
    title: 'Texte et expressions régulières',
    group: 'Réponse',
    help: 'Pour imposer ou exclure des mots et des motifs. Chaque ligne est une condition à respecter.',
    fields: [
      field('contains', 'Texte obligatoire', 'list', '30 jours'),
      field('not_contains', 'Texte interdit', 'list', 'remboursement garanti'),
      choice('case', 'Majuscules et minuscules du texte', {
        ignore: 'Ignorer la casse',
        exact: 'Respecter la casse',
      }),
      field('regex_match', 'Motifs requis (RE2)', 'regex', '\\b[A-Z]{2}-[0-9]{4}\\b'),
      field('regex_not_match', 'Motifs interdits (RE2)', 'regex', '(?i)erreur|échec'),
    ],
  },
  json_schema: {
    title: 'Schéma JSON',
    group: 'Réponse',
    help: 'Pour vérifier la structure d’une réponse JSON. Déclarez les clés indispensables dans « required ».',
    fields: [
      field(
        'schema',
        'Schéma JSON attendu',
        'json',
        JSON.stringify(
          { type: 'object', required: ['statut'], properties: { statut: { type: 'string' } } },
          null,
          2,
        ),
      ),
      choice('extract_json', 'Format accepté', {
        false: 'JSON seul',
        true: 'Un objet ou tableau dans du texte ou du Markdown',
      }),
    ],
  },
  behavior: {
    title: 'Limites de consommation',
    group: 'Exécution',
    help: 'Pour fixer un budget par essai. Renseignez uniquement les limites utiles, avec des entiers positifs.',
    fields: [
      field('max_tokens', 'Jetons maximum', 'number', '4000'),
      field('max_duration_ms', 'Durée maximale (ms)', 'number', '30000'),
      field('max_tool_calls', 'Appels d’outils maximum', 'number', '5'),
    ],
  },
  tool_calls: {
    title: 'Appels d’outils',
    group: 'Exécution',
    help: 'Pour vérifier les noms exacts des outils utilisés ou le nombre total d’appels. Un nom par ligne.',
    fields: [
      ...tools,
      field('min_calls', 'Nombre minimal d’appels', 'number', '1'),
      field('max_calls', 'Nombre maximal d’appels', 'number', '5'),
    ],
  },
  tool_constraint: {
    title: 'Contraintes sur les outils',
    group: 'Exécution',
    help: 'Pour tester les noms des outils avec des expressions régulières RE2. Un motif par ligne.',
    fields: [
      field('expect_tools', 'Motifs d’outils requis', 'regex', '^view$'),
      field('reject_tools', 'Motifs d’outils interdits', 'regex', '^(bash|edit)$'),
    ],
  },
  action_sequence: {
    title: 'Séquence d’actions',
    group: 'Exécution',
    help: 'Pour vérifier les étapes suivies par l’agent. Indiquez un nom d’outil par ligne, dans l’ordre attendu.',
    fields: [
      field('expected_actions', 'Actions attendues', 'list', 'view\nedit'),
      choice('matching_mode', 'Ordre des appels', {
        in_order_match: 'Dans l’ordre, avec étapes intermédiaires',
        exact_match: 'Séquence exacte',
        any_order_match: 'Ordre libre',
      }),
    ],
  },
  skill_invocation: {
    title: 'Compétences invoquées',
    group: 'Exécution',
    help: 'Pour vérifier quelles compétences Copilot l’agent utilise. Indiquez un identifiant par ligne.',
    fields: [
      field('required_skills', 'Compétences requises', 'list', 'code-review'),
      field('forbidden_skills', 'Compétences interdites', 'list', 'deploy'),
      choice('mode', 'Ordre des invocations', {
        any_order: 'Ordre libre',
        in_order: 'Dans l’ordre',
        exact_match: 'Séquence exacte',
      }),
      choice('allow_extra', 'Autres compétences', { true: 'Accepter', false: 'Pénaliser' }),
    ],
  },
  file: {
    title: 'Présence de fichiers',
    group: 'Fichiers produits',
    help: 'Pour vérifier quels fichiers existent après l’exécution. Un chemin relatif par ligne.',
    fields: [
      field('must_exist', 'Fichiers requis', 'paths', 'rapport.md'),
      field('must_not_exist', 'Fichiers interdits', 'paths', '.env'),
    ],
  },
  diff: {
    title: 'Contenu d’un fichier',
    group: 'Fichiers produits',
    help: 'Pour contrôler les fragments présents ou absents dans un fichier produit. Un fragment par ligne.',
    fields: [
      field('path', 'Chemin relatif du fichier', 'path', 'rapport.md'),
      field('contains', 'Fragments requis', 'list', '# Résultats'),
      field('not_contains', 'Fragments interdits', 'list', 'À compléter'),
    ],
  },
} satisfies Record<string, Definition>

export type GraderType = keyof typeof definitions
export const graderTypes = Object.keys(definitions) as GraderType[]
export interface Grader {
  type: GraderType
  config: Record<string, string>
}

export function newGrader(type: GraderType, config: Grader['config'] = {}): Grader {
  return { type, config }
}

export function lines(value = '') {
  return value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function graderSummary({ type, config }: Grader) {
  return definitions[type].fields
    .flatMap(({ key, label, options, example }) => {
      const value = config[key]?.trim() || (options ? example : '')
      if (
        !value ||
        (type === 'text' &&
          key === 'case' &&
          !lines(config.contains).length &&
          !lines(config.not_contains).length)
      )
        return []
      if (type === 'skill_invocation' && options && !config.required_skills?.trim()) return []
      const display = options?.[value] ?? value
      return [type === 'prompt' ? display : label + ' · ' + display]
    })
    .join('\n')
}

// Compare actual settings, independent of translated labels and JSON key order in the draft.
export function sameGraders(before: Grader[], after: Grader[]) {
  return (
    before.length === after.length &&
    before.every(({ type, config }, index) => {
      const current = after[index]
      if (type !== current.type) return false
      return definitions[type].fields.every(({ key, kind, example }) => {
        const fallback = kind === 'choice' ? example : ''
        return (config[key]?.trim() || fallback) === (current.config[key]?.trim() || fallback)
      })
    })
  )
}

function schemaProblem(text: string) {
  try {
    const schema = JSON.parse(text)
    if (!schema || typeof schema !== 'object' || Array.isArray(schema) || !Object.keys(schema).length)
      return 'Utilisez un objet JSON Schema non vide.'
    const queue = [schema]
    while (queue.length) {
      const part = queue.pop()
      for (const [key, value] of Object.entries(part)) {
        if (
          ['$ref', '$dynamicRef', '$recursiveRef'].includes(key) &&
          (typeof value !== 'string' || !value.startsWith('#'))
        )
          return 'Le schéma doit être autonome, sans référence externe.'
        if (value && typeof value === 'object') queue.push(value)
      }
    }
  } catch {
    return 'Vérifiez la syntaxe du schéma JSON.'
  }
}

export function graderProblem({ type, config }: Grader): string | undefined {
  const fields = definitions[type].fields
  for (const { key, kind, label } of fields) {
    const value = config[key]?.trim()
    if (!value) continue
    if (kind === 'number' && (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))))
      return 'Saisissez un entier positif pour « ' + label + ' ».'
    if (kind === 'json') {
      const issue = schemaProblem(value)
      if (issue) return issue
    }
    if (kind === 'path' || kind === 'paths') {
      if (
        (kind === 'path' && /[\r\n]/.test(value)) ||
        lines(value).some(
          (p) =>
            /^(?:\/|[a-z]:)/i.test(p) ||
            /[\\\x00-\x1f]/.test(p) ||
            p.split('/').some((part) => !part || part === '..' || part === '.'),
        )
      )
        return 'Utilisez des chemins relatifs, par exemple rapport.md ou docs/rapport.md.'
    }
  }
  if (type === 'prompt' && !config.criterion?.trim()) return 'Précisez ce que le juge doit vérifier.'
  if (type === 'diff' && !config.path?.trim()) return 'Indiquez le chemin du fichier à vérifier.'
  if (!fields.some((f) => f.kind !== 'choice' && f.kind !== 'path' && config[f.key]?.trim()))
    return 'Renseignez au moins une condition.'
  if (type === 'tool_calls' && Number(config.max_calls) < Number(config.min_calls))
    return 'Le maximum d’appels doit être supérieur ou égal au minimum.'
  for (const [yes, no] of [
    ['contains', 'not_contains'],
    ['regex_match', 'regex_not_match'],
    ['must_exist', 'must_not_exist'],
    ['required_tools', 'forbidden_tools'],
    ['required_skills', 'forbidden_skills'],
    ['expect_tools', 'reject_tools'],
  ]) {
    const normalize = (v: string) =>
      type === 'text' && yes === 'contains' && config.case !== 'exact' ? v.toLowerCase() : v
    const excluded = new Set(lines(config[no]).map(normalize))
    if (lines(config[yes]).some((v) => excluded.has(normalize(v))))
      return 'Une même valeur est à la fois requise et interdite.'
  }
}
