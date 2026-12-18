import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { newScenario } from '../shared/examples.js'

const dir = await mkdtemp(join(tmpdir(), 'playbook-browser-'))
const nested = '.github/agents/équipe SAV/support & retours.agent.md'
const agent = (body: string) => '---\nname: Support\ndescription: Délais de retour\ntools: []\n---\n' + body
await mkdir(join(dir, '.github/agents/équipe SAV'), { recursive: true })
await writeFile(join(dir, nested), agent('Version du dépôt'))
await writeFile(join(dir, 'support.agent.md'), agent('Version racine'))
const server = spawn(
  process.execPath,
  [resolve('bin/playbook.js'), 'serve', '--port', '0', '--dir', 'données'],
  {
    cwd: dir,
    env: { ...process.env, WAZA_BIN: resolve('tests/waza-fixture.mjs') },
    stdio: ['ignore', 'pipe', 'inherit'],
  },
)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
  args: ['--disable-gpu'],
})
const page = await browser.newPage({ viewport: { width: 1366, height: 850 } })
page.setDefaultTimeout(5000)
try {
  const address = String((await once(server.stdout, 'data'))[0]).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
  assert.ok(address)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const models = ['test-one', 'test-two'].map((id) => ({ name: id, id }))
  await page.route('**/api/info', (route) =>
    route.fulfill({ json: { waza: '0.42.6', catalogs: { copilot: { models }, ollama: { models } } } }),
  )
  let calls = 0
  let generatedFrom = ''
  await page.route('**/api/generate', (route) => {
    calls++
    const input = route.request().postDataJSON()
    generatedFrom = input.instructions
    if (input.message) {
      assert.equal(input.graders[0].type, 'text')
      assert.equal(input.message, 'Bonjour !')
      return route.fulfill({
        json: [
          {
            ...newScenario('Proposition', input.message),
            graders: [{ type: 'text', config: { contains: 'Bonjour' } }],
          },
        ],
      })
    }
    assert.equal(input.graders[0].type, 'prompt')
    return route.fulfill({ json: [newScenario('Proposition', 'Bonjour !', 'Répond en français')] })
  })
  await page.route('**/api/generate-playbook', (route) =>
    route.fulfill({
      json: {
        name: 'Playbook IA',
        description: 'Généré automatiquement',
        graders: [{ type: 'text', config: { not_contains: 'erreur' } }],
        scenarios: [
          newScenario('Cas nominal IA', 'Bonjour', 'Salue poliment', [], ['nominal']),
          newScenario('Cas limite IA', 'Aide urgente', 'Gère la priorité', [], ['limite']),
        ],
      },
    }),
  )
  await page.route('**/api/improve-agent', (route) =>
    route.fulfill({
      json: {
        summary: 'Ajout d’une consigne claire.',
        changes: ['Clarifier la réponse attendue.'],
        agent: 'Consignes améliorées',
      },
    }),
  )
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const label = (value: string) => page.getByLabel(value, { exact: true })
  const text = (value: string) => page.getByText(value, { exact: true }).first()
  await page.goto(address)
  await text('Demande de remboursement').or(label('Titre du scénario')).first().waitFor()
  await button('Nouveau playbook').click()
  await label('Nom du playbook').fill('Service après-vente')
  await button('Source de l’agent').click()
  await text('support.agent.md').waitFor()
  await label('Rechercher un agent').fill('équipe SAV')
  await text(nested).click()
  await button('Créer le playbook').click()
  await button('Agent').click()
  await page.getByText(/Version du dépôt/).waitFor()
  await button('Source de l’agent').click()
  await button('Instructions du playbook').click()
  await page.getByRole('textbox', { name: 'Instructions de l’agent' }).fill('Réponds en français')
  await button('Source de l’agent').click()
  await text('support.agent.md').click()
  await page.getByText(/Version racine/).waitFor()
  await writeFile(join(dir, 'aide.agent.md'), agent('Nouvel agent'))
  await writeFile(join(dir, 'support.agent.md'), agent('Fichier relu'))
  await button('Actualiser les agents').click()
  await text('3 fichiers').waitFor()
  await page.getByText(/Fichier relu/).waitFor()
  // Direct inline editing of linked .agent.md file with explicit save
  await button('Modifier le fichier').click()
  await label('Contenu du fichier agent').fill(agent('Fichier édité depuis l’UI'))
  await button('Diff').click()
  await page.getByText('Fichier édité depuis l’UI').waitFor()
  await button('Enregistrer le fichier').click()
  await page.getByText(/Fichier édité depuis l’UI/).waitFor()
  await page.getByRole('button', { name: /Scénarios/ }).click()
  await label('Titre du scénario').fill('Langue de réponse')
  await label('Message utilisateur').fill('Hello')
  await label('Critère d’évaluation').fill('La réponse est en français.')
  await label('Fournisseur').selectOption('ollama')
  await button('Modèle évaluateur 1').click()
  await button('test-two').click()
  await button('Ajouter un évaluateur').click()
  await button('Évaluateur supplémentaire').click()
  await button('test-one').click()
  await button('Retirer cet évaluateur').last().click()
  await text('Enregistré').waitFor()
  await page.reload()
  await label('Titre du scénario').waitFor()
  assert.equal(await label('Titre du scénario').inputValue(), 'Langue de réponse')
  assert.equal(await button('Modèle évaluateur 1').textContent(), 'test-two')
  await writeFile(join(dir, 'support.agent.md'), agent('Consignes de génération'))
  await button('Générer').click()
  await label('Comportement à tester').fill('Prise de contact')
  assert.equal(calls, 0)
  await button('Générer les scénarios').click()
  await button('Ajouter la sélection (1)').click()
  assert.equal(calls, 1)
  assert.equal(generatedFrom, agent('Consignes de génération'))
  await writeFile(join(dir, 'support.agent.md'), agent('Version exportée'))
  await button('YAML').click()
  await label('Fichier').selectOption('agent/assistant.agent.md')
  assert.equal(await page.locator('dialog pre').textContent(), agent('Version exportée'))
  await label('Fichier').selectOption('tasks/001.yaml')
  await page.getByText(/model: test-two/).waitFor()
  const download = page.waitForEvent('download')
  await page.getByText('Télécharger le ZIP').click()
  assert.equal((await download).suggestedFilename(), 'playbook-waza.zip')
  await button('Fermer').click()
  await button('Options du scénario 1').click()
  await button('Exécuter ce scénario').click()
  await page.getByText(/1 essai et 1 jugement/).waitFor()
  await button('Lancer l’évaluation').click()
  await text('Réponse A').waitFor()
  await button('Agent').click()
  await button('Source de l’agent').click()
  await button('Instructions du playbook').click()
  assert.equal(
    await page.getByRole('textbox', { name: 'Instructions de l’agent' }).inputValue(),
    'Réponds en français',
  )
  await page.getByRole('textbox', { name: 'Instructions de l’agent' }).fill('TEST_FAIL')
  await button('Exécuter').click()
  await page.getByText(/2 essais et 2 jugements/).waitFor()
  await button('Lancer l’évaluation').click()
  await text('Réponse B').waitFor()
  await page.getByLabel('Comparer avec').selectOption({ index: 1 })
  await text('Régression').waitFor()
  await text('Réponse A').waitFor()
  assert.equal(await page.locator('.result').count(), 2)
  // Agent diff, response diff toggle, baseline pin, and AI agent improvement
  await page.getByText(/Diff de l’agent/).click()
  await page.locator('.diff-code').waitFor()
  await button('Diff réponses').click()
  await page.locator('.word-diff').first().waitFor()
  await button('Épingler').click()
  await button('Épinglé').waitFor()
  await button('Améliorer l’agent').click()
  await button('Proposer une révision').click()
  await page.getByText('Ajout d’une consigne claire.').waitFor()
  await button('Appliquer aux instructions').click()
  await page.getByText('Modifications appliquées').waitFor()
  await button('Fermer').last().click()
  await page.getByRole('button', { name: /Historique/ }).click()
  await page.locator('.trend-svg').waitFor()
  assert.equal(await page.locator('.history').count(), 2)
  await page.locator('.history').last().click()
  await text('Réponse A').waitFor()
  await page.setViewportSize({ width: 375, height: 830 })
  await button('Agent').click()
  await button('Source de l’agent').click()
  await text(nested).click()
  await page.getByText(/Version du dépôt/).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
  await page.getByRole('button', { name: /Scénarios/ }).click()
  await label('Grader 1').selectOption('text')
  await label('Texte obligatoire').fill('Avant')
  await button('Aide IA').click()
  await button('Proposer des conditions').click()
  await button('Appliquer la proposition').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await label('Texte obligatoire').inputValue(), 'Avant')
  await button('Aide IA').click()
  await button('Proposer des conditions').click()
  await button('Appliquer la proposition').waitFor()
  await page.locator('dialog').getByLabel('Texte obligatoire').fill('Bonjour !')
  await button('Appliquer la proposition').click()
  assert.equal(await label('Texte obligatoire').inputValue(), 'Bonjour !')
  await button('Ajouter un grader').click()
  await label('Grader 2').selectOption('behavior')
  await label('Jetons maximum').fill('500')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
  await button('Options du scénario 2').click()
  await button('Exécuter ce scénario').click()
  await page.getByText(/1 essai et 0 jugement IA/).waitFor()
  await button('Annuler').click()
  await button('YAML').click()
  await label('Fichier').selectOption('tasks/002.yaml')
  await page.getByText(/max_tokens: 500/).waitFor()
  assert.ok(!(await page.locator('dialog pre').innerText()).includes('type: prompt'))
  await button('Fermer').click()
  await button('Ajouter').click()
  await label('Titre du scénario').fill('Petit écran')
  await button('Options du scénario 3').click()
  await button('Supprimer').click()
  await button('Supprimer').click()
  await button('Options du playbook').click()
  await button('Supprimer').click()
  await button('Supprimer').click()
  await page.getByRole('heading', { name: 'Support client' }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
  // Full playbook generation, global rules, tags, filtering, parallel toggle
  await page.setViewportSize({ width: 1366, height: 850 })
  await button('Nouveau playbook').click()
  await button('Générer avec l’IA').click()
  await button('Source de l’agent').click()
  await text('support.agent.md').click()
  await button('Générer le brouillon').click()
  await button('Créer le playbook (2 scénarios)').click()
  await page.getByRole('heading', { name: 'Playbook IA' }).waitFor()
  await page.getByRole('button', { name: /Règles globales/ }).click()
  await label('Texte interdit').waitFor()
  await page.getByRole('button', { name: /Règles globales/ }).click()
  await label('Ajouter un tag').fill('urgent')
  await label('Ajouter un tag').press('Enter')
  await label('Filtrer les scénarios').fill('limite')
  assert.equal(await page.locator('article.case').count(), 1)
  await label('Filtrer les scénarios').fill('')
  await label('Exécution parallèle').click()
  await button('Options du playbook').click()
  await button('Supprimer').click()
  await button('Supprimer').click()
  await page.getByRole('heading', { name: 'Support client' }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Chromium OK · création, détection et sélection des agents, choix des modèles, génération simulée, sauvegarde, export, exécutions simulées, comparaison, suppression et mobile',
  )
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-1400))
  throw e
} finally {
  server.kill()
  await browser.close()
  await rm(dir, { recursive: true, force: true })
}
