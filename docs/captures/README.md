# Playbook en images

La boutique fictive Atelier Nord accepte les retours jusqu’au 30ᵉ jour inclus. Comment vérifier que son agent accepte un retour le dernier jour et le refuse après 45 jours ?

Ces captures montrent l’interface de Playbook avec des données de démonstration. Les réponses, les verdicts, les scores et les durées sont simulés.

## Préparer les tests

Le playbook **Support client** regroupe huit scénarios. Les filtres permettent de retrouver les cas limites ou de relancer les deux échecs.

![Liste des huit scénarios avec leurs tags et le statut du dernier test](scenarios.png)

Les consignes de l’agent précisent la procédure de retour, le suivi des colis et les règles de confidentialité.

![Instructions de l’agent et choix des modèles pour les réponses et les évaluations](agent.png)

Pour la veste reçue il y a 45 jours, le juge vérifie que l’agent explique le délai de 30 jours sans promettre de remboursement.

![Message du client et critère d’évaluation du scénario « Retour hors délai »](retour-hors-delai.png)

## Comparer les résultats

La matrice affiche le verdict et la durée de chaque scénario pour quatre modèles.

![Huit scénarios évalués sur quatre modèles, avec une exécution épinglée comme référence](modeles.png)

Après modification des consignes, l’agent réussit six scénarios sur huit, contre quatre pour la référence. La comparaison met en évidence la disparition de la promesse de remboursement.

![Réponses avant et après modification des consignes pour le retour hors délai](comparaison.png)

## Comprendre un échec

Le client demande à retourner ses bottes exactement 30 jours après les avoir reçues. Le juge relève que l’agent refuse le retour un jour trop tôt.

![Message, critère, réponse et verdict du juge pour le retour au 30ᵉ jour](verdict.png)

La révision proposée précise que le 30ᵉ jour est inclus. Elle traite aussi le second échec, celui du colis introuvable.

![Modifications proposées pour les retours et les enquêtes auprès du transporteur](revision.png)

## Suivre les progrès

L’historique présente le taux de réussite et le score moyen des sept exécutions. Le point entouré correspond à la référence.

![Courbes et historique des évaluations du 14 au 16 décembre](historique.png)
