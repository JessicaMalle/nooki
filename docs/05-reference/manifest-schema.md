---
title: Schéma du manifeste docnook.json
icon: 📖
status: done
order: 1
tags:
  - schema
  - reference
---

Le fichier `docs/docnook.json` est optionnel pour la lecture, mais recommandé pour déclarer officiellement la structure DocNook d'un dépôt.

## Champs supportés

| Champ | Type | Description |
| --- | --- | --- |
| `version` | `number` | Version du schéma (actuellement `1`). |
| `name` | `string` | Nom affiché du projet dans DocNook. |
| `icon` | `string` | Emoji ou icône du projet dans la Bibliothèque et le rail. |
| `description` | `string` | Courte description affichée sur la carte projet. |
| `rootFiles` | `string[]` | Fichiers Markdown racine exposés sans frontmatter (défaut : `README.md`, `CHANGELOG.md`, `SECURITY.md`). |
| `docsDir` | `string` | Dossier racine de la documentation (défaut : `docs`). |
| `assetsDir` | `string` | Dossier cible des images collées (défaut : `docs/assets`). |
| `sections` | `Section[]` | Liste ordonnée des sections `{ id, title, icon }`. |

## Exemple minimal

```json
{
  "version": 1,
  "name": "Mon Projet",
  "icon": "📘",
  "rootFiles": ["README.md", "CHANGELOG.md", "SECURITY.md"],
  "docsDir": "docs",
  "assetsDir": "docs/assets",
  "sections": [
    { "id": "01-overview", "title": "Overview", "icon": "✨" },
    { "id": "02-architecture", "title": "Architecture", "icon": "🏗️" },
    { "id": "03-guides", "title": "Guides", "icon": "🧭" }
  ]
}
```
