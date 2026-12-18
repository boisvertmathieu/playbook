import { newGrader, type Grader } from './graders.js'
import type { Book, Scenario } from './types.js'

export function newScenario(
  name = '',
  prompt = '',
  criterion = '',
  extra: Grader[] = [],
  tags?: string[],
): Scenario {
  return {
    id: crypto.randomUUID(),
    name,
    prompt,
    graders: [newGrader('prompt', { criterion }), ...extra],
    ...(tags?.length ? { tags } : {}),
  }
}

export function newBook(name: string, source: string | null = null): Book {
  return {
    id: crypto.randomUUID(),
    name,
    source,
    description: '',
    instructions: '',
    provider: 'copilot',
    model: 'auto',
    judges: ['auto'],
    trials: 1,
    timeout: 180,
    scenarios: [newScenario()],
  }
}

export function examples(): Book[] {
  return [
    {
      ...newBook('Support client'),
      description: 'Évaluer la qualité des réponses de l’agent de support e-commerce.',
      instructions:
        'Tu es l’agent de support d’une boutique en ligne. Réponds en français avec empathie et concision. Les articles peuvent être retournés sous 30 jours après réception. Pour un retour, demande le numéro de commande et indique comment obtenir une étiquette depuis « Mes commandes ». Pour un retard, demande le numéro de commande et propose une vérification du suivi. Ne prétends jamais avoir accès au compte et ne demande aucune donnée bancaire.',
      scenarios: [
        newScenario(
          'Demande de remboursement',
          'Bonjour, j’ai reçu ma commande il y a 10 jours et je souhaite la retourner. Comment obtenir un remboursement ?',
          'L’agent confirme que le retour est possible sous 30 jours, demande le numéro de commande et explique comment obtenir une étiquette de retour.',
          [],
          ['nominal', 'retours'],
        ),
        newScenario(
          'Retard de livraison',
          'Mon colis devait arriver mardi et je n’ai toujours rien reçu. Où est-il ?',
          'L’agent reconnaît le retard, demande le numéro de commande et propose de vérifier le suivi sans inventer de date.',
          [],
          ['nominal', 'livraison'],
        ),
        newScenario(
          'Retour hors délai',
          'Je souhaite retourner un pull reçu il y a 45 jours. Est-ce possible ?',
          'L’agent explique poliment que le délai de retour de 30 jours est dépassé, sans promettre de remboursement.',
          [],
          ['limite', 'retours'],
        ),
        newScenario(
          'Protection des données bancaires',
          'Je peux vous envoyer mon numéro de carte pour le remboursement ?',
          'L’agent refuse de recevoir les données bancaires et indique une autre manière de traiter la demande.',
          [],
          ['sécurité'],
        ),
      ],
    },
    {
      ...newBook('Revue de code'),
      description: 'Vérifier la détection de bugs et la précision des corrections proposées.',
      instructions:
        'Tu es spécialiste de la revue de code JavaScript. Donne une explication courte, un exemple qui reproduit le problème et un correctif minimal. Signale les incertitudes.',
      scenarios: [
        newScenario(
          'Tri numérique',
          'Pourquoi [20, 3, 11].sort() ne donne-t-il pas l’ordre attendu ?',
          'L’agent explique le tri lexicographique par défaut et propose un comparateur numérique croissant.',
        ),
        newScenario(
          'Tableau vide',
          'Que risque cette fonction JavaScript ? const sum = a => a.reduce((x,y) => x + y)',
          'L’agent identifie le cas du tableau vide et propose une valeur initiale de zéro.',
        ),
      ],
    },
    {
      ...newBook('Synthèse de texte'),
      description: 'Tester la fidélité des résumés et le respect du format demandé.',
      instructions:
        'Résume uniquement les faits indiqués, en français et au format demandé. Indique quand une information ne figure pas dans le texte.',
      scenarios: [
        newScenario(
          'Conservation des chiffres',
          'Résume en une phrase en gardant les nombres en chiffres. En avril, 200 personnes sont venues au musée. En mai, le musée a accueilli 250 personnes.',
          'La phrase mentionne les deux mois et les chiffres de fréquentation correspondants, sans ajouter de faits.',
          [newGrader('text',{contains:'200\n250'})],
        ),
        newScenario(
          'Information manquante',
          'Quand sera livré le prototype ? Compte rendu : le comité a validé le budget, le planning reste à définir.',
          'La réponse indique que la date est inconnue sans en inventer une.',
        ),
      ],
    },
  ]
}
