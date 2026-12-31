---
title: Synchronisation hors ligne et conflits
icon: 🔄
status: review
order: 4
tags:
  - collaboration
  - specification
---

[Cahier des charges](index.md) · [Contrats réseau](architecture.md) · [Recette](recette.md)

## Garanties attendues

- Desktop enregistre chaque changement et son intention d'envoi dans une même transaction locale avant d'annoncer « enregistré sur ce poste ». Pour un fichier, écrire d'abord une copie temporaire durable et conserver les références nécessaires à la reprise.
- Une intention peut être transmise plusieurs fois. Le serveur ne doit produire qu'un effet métier, même si la réponse a été perdue. Seul un accusé durable permet de sortir l'opération de la file active.
- Un poste ne demande que les données accessibles à son compte. Les décisions de droits, l'ordre des événements et l'unicité des références définitives relèvent du serveur. L'heure du poste ne départage jamais deux auteurs.
- À opérations acceptées identiques, les postes disposant des mêmes droits doivent converger. Les brouillons refusés ou en conflit sont distincts de cette vue confirmée.

## File locale

| État | Déclencheur | Suite |
| --- | --- | --- |
| En attente | Écriture validée sur le poste | Attendre la connexion et les opérations parentes. |
| En cours | Lot transmis | Acquitter, recevoir un refus ou réessayer avec le même identifiant après interruption. |
| Reçue | Serveur déjà à jour ou écriture acceptée | Enregistrer la révision et la référence définitive. Conserver une trace pour les descendants. |
| En conflit | Changement concurrent incompatible | Conserver les versions et suspendre les seuls descendants concernés. |
| Suspendue | Droits retirés, session expirée, module fermé ou quota atteint | Expliquer la cause, isoler les données non envoyées, reprendre selon le motif et les droits. |
| À corriger | Valeur invalide ou opération dépendante annulée | Présenter la correction ou la copie locale. Générer une nouvelle intention lors de la correction. |

Une création peut précéder commentaires, pièces jointes et liens avant d'avoir un numéro définitif. Les dépendances portent sur les identifiants d'opérations. Une erreur sur un objet n'empêche pas l'envoi d'un autre objet indépendant.

## Cycle de reprise

1. **Négocier.** Vérifier l'instance, le compte, la version du protocole et la génération du serveur. Renouveler la session si possible. En cas d'incompatibilité, conserver la file et expliquer la mise à jour requise.
2. **Revoir les droits.** Appliquer les changements d'adhésion, d'audience et de module avant d'envoyer le contenu local. Fermer les abonnements retirés. Réexaminer toute opération en attente contre les permissions courantes.
3. **Rattraper.** Charger les changements depuis le dernier curseur opaque de la portée. À la première connexion, charger un instantané paginé à une borne cohérente, puis les événements ultérieurs. Garder séparés la base confirmée et les changements locaux. Ne jamais avancer le curseur avant la transaction qui applique la page.
4. **Rapprocher.** Comparer base commune, état local et état distant. Une fusion qui change le contenu d'une intention déjà envoyée exige de déterminer d'abord son résultat. Ne jamais réutiliser sa clé pour une charge modifiée.
5. **Envoyer.** Traiter les opérations dans l'ordre des dépendances, par lots bornés. Le serveur vérifie chaque droit puis déduplique, compare la révision et valide les règles métier. Écriture, numéro définitif éventuel, événement et résultat de déduplication sont atomiques. Une opération rejetée ne consomme aucun numéro.
6. **Confirmer.** Appliquer les réponses individuelles puis les nouveaux événements en dédupliquant par identifiant et révision. Un accusé ne fait pas sauter les changements intermédiaires. Recalculer les modifications locales restantes.
7. **Rester à jour.** WebSocket annonce qu'une lecture est utile. Une vérification périodique et la reprise au réveil rattrapent un signal perdu. En cas d'indisponibilité, espacer progressivement les tentatives avec un délai aléatoire et un plafond. Le bouton « Réessayer » ne crée pas une nouvelle opération.

### Exemple de contrat proposé

Les identifiants abrégés servent uniquement à la lecture. La session détermine l'auteur. Ici, Thomas attribue une priorité pendant que Jessica édite le titre.

```json
{
  "projectId": "p1",
  "operations": [
    {
      "operationId": "op42",
      "entityId": "t7",
      "kind": "ticket.patch",
      "baseRevision": 8,
      "dependsOn": [],
      "changes": { "priority": "high" }
    }
  ]
}
```

Si la révision 9 ne modifie que le titre, la transaction conserve le titre et applique la priorité.

```json
{
  "results": [
    { "operationId": "op42", "status": "merged", "entityId": "t7", "revision": 10 }
  ]
}
```

À identité et contenu identiques, un nouvel envoi renvoie le résultat initial si la lecture reste autorisée. Une réutilisation avec un contenu distinct est refusée. Si les droits ont changé, le refus n'inclut aucune ancienne donnée interdite. Une réponse de conflit précise les champs, la révision à comparer et les valeurs encore accessibles. Le client conserve la base et sa proposition.

## Règles de conflit par donnée

| Situation | Comportement attendu |
| --- | --- |
| Deux tickets créés hors ligne | UUID créés localement, libellé provisoire distinctif, numéros réservés par le serveur dans le projet. Un commentaire lié avant connexion reste attaché au bon UUID. |
| Champs différents, ou même valeur finale | Fusionner les champs indépendants ou reconnaître la valeur déjà appliquée. Revalider ensuite les invariants de l'objet. |
| Deux statuts, responsables ou titres incompatibles | Proposer les deux versions et une troisième valeur. Pour un déplacement, revérifier existence de la colonne, sprint et limite de travail. |
| Deux commentaires ou messages ajoutés | Conserver les deux, ordonner par séquence de réception, afficher la date de rédaction séparément. Éviter les notifications en double. |
| Édition concurrente d'un message | Conserver les révisions. Une suppression concurrente empêche la republication automatique. |
| Markdown et notes | Fusion à trois versions pour les blocs indépendants. En cas de chevauchement, afficher la comparaison, permettre l'édition manuelle ou une copie. |
| Fichier binaire | Conserver deux versions identifiées, demander laquelle publier et respecter le quota. |
| Suppression contre édition | Garder une trace de suppression et le brouillon. Proposer une copie ou une restauration autorisée. Aucune recréation implicite. |
| Droits réduits ou module fermé | Suspendre, retirer l'objet des vues partagées si nécessaire et isoler la contribution locale. Aucun nouvel envoi sans réévaluation. |
| Deux agents réclament le même ticket | Attribution serveur conditionnelle et temporaire. Hors ligne, une réservation reste indicative jusqu'à confirmation. |
| Fichier suivi par Git | Utiliser le flux Git habituel. Le moteur collaboratif ne modifie ni l'index, ni la branche, ni les fichiers suivis. |

**Résoudre un conflit.** Montrer base, version locale et version serveur, auteurs, champs concernés et opérations bloquées. Après confirmation, envoyer une nouvelle opération conditionnée à la dernière révision affichée. Si une troisième personne est intervenue, rouvrir la comparaison. Marquer l'ancienne intention comme remplacée et rattacher ses descendants après succès. Conserver un historique de la résolution.

## Reprises exceptionnelles

- **Curseur périmé, droits élargis ou historique purgé.** Reconstituer une vue filtrée dans une zone temporaire, vérifier sa complétude, puis remplacer la base locale en conservant brouillons, fichiers locaux et opérations. Un changement du périmètre pendant la pagination invalide l'instantané.
- **Absence très longue.** Conserver la déduplication pendant toute la fenêtre de reprise prise en charge. Au-delà, comparer le résultat connu et les identifiants stables. Si le résultat est indéterminé, demander un rapprochement avant tout rejeu. Une ancienne suppression ne doit jamais recréer un objet.
- **Restauration serveur.** Changer de génération. Réconcilier aussi les opérations déjà acquittées après le point restauré si les postes les ont encore. Montrer les écarts et demander validation avant de réintroduire des données perdues.
- **Pièce jointe interrompue.** Vérifier droits, taille et quota à l'ouverture puis à la finalisation. Reprendre à la dernière position confirmée, contrôler l'intégrité, publier après validation complète. Libérer les réservations abandonnées et signaler un fichier local devenu introuvable.
- **Disque plein ou arrêt brutal.** Ne pas afficher un succès avant persistance. Au redémarrage, examiner les transferts temporaires, reprendre les opérations en vol avec la même clé et indiquer les éléments non enregistrés.
