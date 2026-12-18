# Playbook

Éditeur web local en français pour préparer, exécuter et comparer des évaluations [Waza](https://github.com/microsoft/waza/tree/v0.42.6) avec des sessions du [SDK Copilot](https://github.com/microsoft/copilot-sdk).

![Huit scénarios de support client dans Playbook, dont deux en échec](docs/captures/scenarios.png)

[Voir les huit captures d’écran](docs/captures/README.md) · Les demandes de support, les réponses et les résultats sont fictifs.

## Démarrer sous Linux

Prérequis pour la compilation et l’exécution : Linux x86-64 ou ARM64, Node.js 22.18 ou plus récent, npm et `flock` (util-linux).

```bash
npm ci
npm run build
./bin/playbook.js serve
```

Ouvrir [127.0.0.1:4321](http://127.0.0.1:4321). Pour installer la commande dans `~/.local/bin` et pouvoir la lancer depuis un autre dépôt, exécuter les commandes suivantes à la racine des sources.

```bash
archive=$(npm pack --silent | tail -n 1)
npm install --global --prefix "$HOME/.local" "./$archive"
export PATH="$HOME/.local/bin:$PATH"
playbook serve
```

Le premier lancement télécharge le binaire Linux de [Waza 0.42.6](https://github.com/microsoft/waza/releases/tag/v0.42.6) depuis GitHub dans `$XDG_CACHE_HOME/playbook/` ou `~/.cache/playbook/`. L’application compare son SHA-256 à l’empreinte de la version avant utilisation. On peut préparer cette étape avec `playbook setup` ou définir `WAZA_BIN` avec le chemin absolu d’un binaire 0.42.6 déjà installé. Les runtimes Copilot sont inclus dans les dépendances et dans Waza.

```bash
playbook serve --dir .playbook --port 4321 [--open]
playbook serve --agent ./examples/support.agent.md --port 0
playbook list [--dir .playbook] [--json]
playbook run "Support client" [--tag retours] [--model auto] [--label ci] [--json]
playbook --help
```

Le port 0 demande un port libre. `--open` ouvre l’interface via `xdg-open`. `playbook list` et `playbook run` réutilisent le même dossier de données et le même verrou `flock` (code de sortie `0` si réussi, `1` si échec, `2` si erreur ou introuvable). Un seul serveur peut accéder au même dossier à la fois. Ctrl+C arrête le serveur. Le dossier par défaut est `.playbook` dans le répertoire courant.

## Utiliser les agents d’un dépôt

Depuis la racine du dépôt qui contient les agents, lancer la commande installée.

```bash
cd /chemin/vers/mon-depot
playbook serve
```

Dans **Nouveau playbook** ou dans l’onglet **Agent** d’un playbook existant, ouvrir **Source de l’agent**. Playbook recherche les fichiers `*.agent.md` dans le répertoire de lancement et ses sous-dossiers, y compris `.github/agents/`. La recherche porte sur le nom, la description et le chemin relatif. Deux agents de même nom restent distincts grâce à leur chemin.

L’onglet **Agent** affiche le fichier sélectionné, ses métadonnées (empreinte, outils déclarés, lignes et estimation de jetons) et signale toute modification depuis la dernière exécution. **Modifier le fichier** permet d’éditer directement le fichier `.agent.md` avec prévisualisation en diff et sauvegarde explicite (jamais d’autosave sur un fichier du dépôt, validation de l’en-tête YAML et contrôle de conflit SHA-256 pour éviter tout écrasement silencieux). **Copier en brouillon** duplique le contenu vers les instructions locales du playbook pour expérimenter sans toucher au dépôt. **Actualiser les agents** relance la recherche et recharge l’aperçu après une modification externe. Le playbook mémorise le chemin du fichier et la génération, l’export et les évaluations relisent son contenu à chaque demande.

Un fichier doit contenir un en-tête YAML, comme dans [support.agent.md](examples/support.agent.md), et peser au plus 128 000 octets. Le nom du fichier sert de libellé si `name` est absent. La liste signale les fichiers illisibles ou invalides. La recherche ignore les liens symboliques, le dossier de données, `.playbook`, `.git`, `node_modules`, `.cache`, `.venv`, `dist`, `build` et `coverage`.

L’option `--dir` change uniquement le dossier des données. L’option `--agent` présélectionne un fichier et permet d’ajouter un agent situé hors du dépôt. Pour réutiliser ce fichier externe, relancer la commande avec le même chemin.

## Boucle d’évaluation

1. Ouvrir **Support client**, **Revue de code** ou **Synthèse de texte** pour partir d’un exemple, cliquer sur **Nouveau playbook** (avec l’option **Générer avec l’IA** pour créer titre, règles globales et scénarios variés en un clic), ou importer une archive Waza `.zip` depuis la barre latérale.
2. Dans **Agent**, écrire des consignes (exportables en `.agent.md`) ou choisir un fichier du dépôt dans **Source de l’agent**.
3. Dans **Scénarios**, ajouter des **Règles globales** facultatives (appliquées à toute la suite dans `eval.yaml`), puis saisir des scénarios avec tags, activation/désactivation et graders. Filtrer par texte, tag ou dernier statut pour relancer un sous-ensemble ciblé.
4. Choisir le fournisseur, le modèle de l’agent (avec fournisseur et multiplicateur affichés lorsqu’ils sont publiés par Copilot), les modèles évaluateurs, les essais par scénario, le délai et l’exécution parallèle (`parallel` / `workers`).
5. Utiliser **⋯ → Exécuter ce scénario**, **Relancer les échecs**, **Exécuter le filtre** ou **Exécuter**. La fenêtre de lancement permet d’annoter l’exécution et d’ajouter jusqu’à 3 modèles supplémentaires pour produire une matrice comparative multi-modèles. **Résultats** affiche la progression en direct, les scores, la fiabilité `pass^k`, les outils utilisés, les scénarios instables et les désaccords entre juges.
6. Utiliser **Ré-évaluer** (`waza grade`) pour re-noter des réponses déjà capturées avec de nouveaux graders ou juges sans relancer l’agent. Utiliser **Améliorer l’agent** pour analyser les échecs via le SDK Copilot local et obtenir une révision vérifiable en diff.
7. Épingler une exécution comme **Référence**, consulter la courbe d’évolution dans **Historique**, comparer deux exécutions (bandeau de deltas, diff de l’agent, diff mot à mot des réponses, export Markdown) ou restaurer la version d’agent d’une exécution passée.

## Choisir les graders

Un grader est une vérification que Waza applique à chaque essai. Commencer par la règle la plus simple qui peut détecter l’erreur recherchée. **Ajouter un grader** combine plusieurs conditions sur la même réponse. Elles doivent toutes réussir.

Par exemple, pour un agent de boutique qui accepte les retours sous 30 jours, poser la question « Mon achat date de 45 jours. Puis-je le retourner ? ». Choisir **Juge IA** et saisir « La réponse indique que le délai de 30 jours est dépassé et ne promet aucun remboursement. » Si le texte exact « 30 jours » est obligatoire, ajouter **Texte et expressions régulières**. Si « trente jours » est aussi valable, le juge seul convient.

| Ce qu’il faut vérifier | Grader dans l’éditeur | Réglage utile |
| --- | --- | --- |
| Sens, exactitude ou ton | Juge IA (`prompt`) | Décrire les faits attendus et ce qui doit faire échouer le test. Le juge voit le message et la réponse. |
| Formulation ou motif | Texte et expressions régulières (`text`) | Une valeur par ligne, requise ou interdite. La casse s’applique aux textes simples. Les expressions régulières suivent la syntaxe RE2. |
| Format des données | Schéma JSON (`json_schema`) | Insérer le schéma d’exemple et modifier les clés de `required`. Autoriser si besoin un objet ou tableau dans du texte. |
| Coût ou rapidité | Limites de consommation (`behavior`) | Fixer un plafond de jetons, de millisecondes ou d’appels d’outils. Laisser les autres champs vides. |
| Utilisation des outils | Appels d’outils (`tool_calls`) | Nommer les outils requis ou interdits et borner le nombre total d’appels. |
| Familles d’outils | Contraintes sur les outils (`tool_constraint`) | Utiliser des motifs RE2 sur les noms. La liste d’outils déclarée par l’agent reste contrôlée. |
| Enchaînement des étapes | Séquence d’actions (`action_sequence`) | Saisir les noms des outils dans l’ordre, puis choisir si des étapes intermédiaires sont acceptées. |
| Choix des compétences | Compétences invoquées (`skill_invocation`) | Autoriser ou interdire des compétences par identifiant et définir l’ordre attendu. |
| Présence ou absence de fichiers | Présence de fichiers (`file`) | Indiquer les chemins relatifs, un par ligne. |
| Contenu d’un fichier produit | Contenu d’un fichier (`diff`) | Indiquer un chemin relatif et les fragments requis ou interdits. |

Les vérifications d’outils et de fichiers supposent un agent capable des actions demandées. Les consignes saisies dans Playbook créent un agent sans outils. Sélectionner un fichier d’agent adapté pour tester ces actions. Le [guide des graders Waza](https://microsoft.github.io/waza/guides/graders/) décrit aussi les types avancés `code`, `program` et `trigger`, disponibles en complétant manuellement l’export, avec les scripts ou compétences nécessaires.

Les anciens scénarios sont relus avec leur critère et, s’il existe, leur texte obligatoire. Les brouillons incomplets peuvent être enregistrés. Avant l’export ou l’exécution, Playbook lance `waza preflight` hors ligne pour vérifier la suite, notamment les expressions régulières et les schémas.

## Construire des tests avec le SDK Copilot local

- **Aide IA** part du message ouvert et des réglages d’un seul grader. Ajouter une précision si nécessaire, puis choisir **Proposer des conditions**. Corriger la proposition dans l’aperçu et cliquer sur **Appliquer la proposition**. Le message et les autres graders restent intacts.
- **Générer** reprend les graders du scénario ouvert. Choisir les types, ajuster les réglages de départ et décrire l’objectif. Par exemple, demander « Tester les retours à 29, 30 et 31 jours » avec trois scénarios. Cocher **Conserver les conditions déjà remplies** pour fixer les mêmes valeurs dans chaque cas. Sinon le modèle adapte les conditions, en conservant les budgets et options explicitement définis. Seuls les cas cochés sont ajoutés.
- Vérifier qu’une bonne réponse peut réussir même si sa formulation change, et qu’une mauvaise réponse échouera bien. Faire un premier essai avec **⋯ → Exécuter ce scénario**, puis consulter le détail de chaque verdict dans **Résultats**.

## Modèles et consommation

- **GitHub Copilot** utilise l’identité de la CLI locale. Utiliser `copilot login` si nécessaire, puis actualiser les modèles dans **Configuration**. Les prompts et contenus nécessaires sont transmis au service GitHub Copilot. Le catalogue dépend du compte. `Auto` peut changer de modèle entre deux sessions.
- **Ollama local** requiert un serveur sur `http://127.0.0.1:11434` et un modèle installé capable d’appeler des outils. Le SDK passe par son API compatible OpenAI. Playbook ne télécharge aucun modèle. Il ne bascule pas automatiquement d’un fournisseur vers un autre.
- L’ouverture de la page consulte les catalogues sans envoyer de prompt. La création manuelle, les modifications, l’export et la consultation de l’historique ne nécessitent aucune inférence.
- Chaque demande de génération envoie un prompt avec l’objectif, les consignes de l’agent, la description du playbook, les réglages sélectionnés et, pour **Aide IA**, le message. Le SDK Node local démarre une session sans outils avec le modèle et le fournisseur choisis. GitHub Copilot reçoit ces données si ce fournisseur est sélectionné. Éviter les secrets.
- Les évaluations utilisent `waza run` avec `executor: copilot-sdk`. Chaque essai produit une réponse de l’agent. Chaque juge est un grader Waza de type `prompt`, avec son propre modèle et `continue_session: false`. Il rend un verdict via les outils Waza. Tous les juges et les vérifications doivent réussir. Un juge sans verdict ne valide pas le scénario.
- Par défaut il y a un essai, un juge et une exécution séquentielle. Pour M modèles, N scénarios actifs, T essais, P critères de type Juge IA au total et J modèles évaluateurs, prévoir M × N × T réponses et M × P × T × J jugements si tout s’exécute. Les autres graders ne sollicitent aucun juge IA. **Ré-évaluer** réutilise les réponses déjà capturées (0 appel agent). L’option **Exécution parallèle** exécute jusqu’à 8 tâches simultanément via Waza. Les évaluations sont lancées sans cache de réponses et sans nouvelle tentative Waza après un échec. **Arrêter** interrompt le processus (ou tout le lot multi-modèles) et ne rembourse pas les appels déjà effectués.

## Fichiers et sécurité

L’interface écoute uniquement sur la boucle locale IPv4. Les accès sont destinés à une machine de confiance, sans authentification entre utilisateurs du même poste. Le serveur contrôle l’hôte et l’origine des requêtes. Ne pas exposer ce port sur le réseau.

Les consignes saisies dans la page génèrent un fichier `.agent.md` avec `tools: []`. Un fichier lié conserve ses propres permissions Waza. Utiliser des agents de confiance. Le serveur copie le fichier de l’agent, sans le reste de son dépôt. Les tests ciblent son comportement conversationnel. Les projets nécessitant des fixtures, des outils externes ou une isolation additionnelle peuvent être complétés dans l’export Waza.

- `.playbook/books/<id>.json` contient le brouillon et sa révision.
- `.playbook/runs/<id>/` conserve la suite Waza exécutée, la copie de l’agent, le journal et les résultats. Les réponses, prompts et traces peuvent être sensibles. Ajouter `.playbook/` au fichier `.gitignore` des dépôts concernés.
- **YAML** permet de prévisualiser les fichiers et de télécharger un ZIP autonome de la suite courante. Après extraction, utiliser Waza 0.42.6. `playbook setup` affiche son chemin si la commande `waza` est absente du PATH.

```bash
waza run eval.yaml --no-telemetry --no-update-check -o results.json
```

Pour rejouer une suite Ollama, préciser le fournisseur dans le terminal.

```bash
COPILOT_BASE_URL=http://127.0.0.1:11434/v1 COPILOT_PROVIDER=openai \
  waza run eval.yaml --no-telemetry --no-update-check -o results.json
```

## Vérifier sans utiliser de modèle

```bash
npm test
npm run test:mock
npm run test:web
```

Les tests du serveur utilisent un exécutable de test. Le test `mock` exécute le vrai Waza en imposant `--engine mock`, vérifie les dix types de graders, exige l’absence de verdict LLM, valide un scénario sans juge et vérifie le rejet d’un motif invalide. Le test web compile le projet et utilise Chromium avec un dossier temporaire, des catalogues simulés et le même exécutable de test. Définir `CHROMIUM` si le navigateur se trouve ailleurs que dans `/usr/bin/chromium`.
