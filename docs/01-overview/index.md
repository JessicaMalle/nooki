---
title: Vision & Vue d'ensemble
icon: ✨
status: done
order: 1
tags:
  - vision
  - nook
---

**DocNook** est le studio de documentation de la suite **Nook** (`GitNook`, `GitNook Desktop`, `NoteNook`, `DocNook`).

> [!NOTE]
> Ce dépôt utilise lui-même la nomenclature DocNook (*dogfooding*) : tu peux ajouter ce dossier directement dans DocNook pour parcourir et éditer sa propre documentation.

## Projet en conception

[Nooki Collaboration](collaboration/index.md) décrit les espaces d'équipe auto-hébergés, le travail hors ligne et l'accès web. Consulter la [feuille de route](collaboration/feuille-de-route.md) et les [tickets de réalisation](collaboration/tickets.md).

## Pourquoi DocNook ?

1. **Une nomenclature propre et uniforme** dans chaque projet (`docs/docnook.json`, sections `01-overview` → `05-reference`, `docs/assets/`, frontmatter YAML, sous-pages `index.md`).
2. **Une lecture et une édition façon Notion** (slash menu `/`, bubble menu, callouts GitHub, tableaux, code coloré, sommaire, en-tête de page) qui écrit du **Markdown GFM 100% propre** sur disque.
3. **Un versionning Git scopé à la documentation** qui ne touche jamais à ton code en cours, avec historique par page, résolution de conflits et intégration native **GitNook** + **GitHub**.
