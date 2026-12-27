---
title: Git avancé sans terminal
icon: 🌿
status: done
order: 2
tags:
  - git
  - rebase
  - cherry-pick
  - bisect
  - branches
---

Nooki intègre des opérations Git avancées directement dans l'interface graphique — **sans terminal** et avec des garde-fous clairs pour éviter les fausses manipulations.

## Branches & Stash

- **Gérer les branches** : clique sur le bouton **Branches** (dans la vue d'ensemble ou dans la barre supérieure `main ▾`) pour **créer** une branche, **basculer** vers une autre branche, **supprimer** une branche (avec option `-D` si elle n'est pas encore fusionnée) ou **inspecter ses commits** sans quitter ta branche active.
- **Stash (mettre de côté)** : clique sur l'icône **Stash** en haut à gauche pour sauvegarder temporairement tes modifications en cours (y compris les fichiers non suivis `-u`), puis les restaurer en un clic (**Pop**, **Appliquer** ou **Supprimer**).

## Actions sur un commit

Dans l'onglet **Historique**, sélectionne un commit pour afficher la barre d'actions contextuelle au-dessus du diff :

- **Renommer** : modifie le message du commit (`--amend --only` sur `HEAD`, réécriture non-interactive sur un commit antérieur).
- **Cherry-pick** : en consultant les commits d'une autre branche (via le sélecteur de branche de l'historique ou `Branches → Commits`), clique sur **Cherry-pick sur `<branche>`** pour rapatrier uniquement ce commit.
- **Revert** : crée un commit d'annulation sûr sur une branche partagée.
- **Défaire (soft)** : disponible sur `HEAD` pour annuler le dernier commit tout en conservant tes fichiers modifiés dans l'espace de travail (`git reset --soft HEAD~1`).

## Organiser l'historique visuellement

Clique sur **Organiser** dans l'onglet **Historique** pour ouvrir l'éditeur visuel de rebase :

1. **Réordonne** tes commits par glisser-déposer ou via les flèches `↑` / `↓` (ordre chronologique du plus ancien en haut au plus récent en bas).
2. Choisis une action par commit : **Garder**, **Renommer**, **Fusionner ↑ (Squash)** (avec message combiné optionnel) ou **Supprimer (Drop)**.
3. Si des modifications locales sont en cours, active l'option **`--autostash`** pour les mettre de côté automatiquement le temps de la réorganisation.

> [!IMPORTANT]
> Par sécurité, seuls les **commits locaux non poussés** sont listés par défaut. Tu peux activer l'option **Inclure les commits déjà poussés** si besoin ; Nooki te proposera ensuite un **Force Push sécurisé (`--force-with-lease`)** avec confirmation explicite.

## Trouver un bug avec Bisect

1. Clique sur **Bisect** dans l'onglet **Historique** (ou **Bisect ici** sur un commit connu comme fonctionnel).
2. Sélectionne un commit **Mauvais** (par défaut `HEAD`) et un commit **Bon**.
3. Un bandeau guidé s'affiche en haut de la vue : teste ton code puis clique **Bon**, **Mauvais**, **Ignorer** ou **Arrêter**.
4. Dès que Git identifie le commit coupable, Nooki l'affiche avec un accès direct à son diff et un bouton **Terminer Bisect** qui te ramène proprement sur ta branche d'origine.

## Résolution visuelle des conflits

Si une réorganisation, un cherry-pick, un revert ou un stash rencontre un conflit, une bannière d'état apparaît en haut de la vue Git :

- Clique sur **Résoudre les conflits** pour comparer côte à côte **Notre version (Ours)** et **Version entrante (Theirs)**, puis choisir **Garder notre version**, **Garder la version entrante** ou **Garder les deux**.
- Clique ensuite sur **Continuer** (ou **Abandonner** à tout moment pour revenir à l'état initial).
