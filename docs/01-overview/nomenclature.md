---
title: Nomenclature DocNook
icon: 📐
status: done
order: 2
tags:
  - convention
  - spec
---

La **nomenclature DocNook** définit comment structurer la documentation d'un dépôt Git afin qu'elle soit immédiatement navigable dans DocNook tout en restant parfaitement lisible sur GitHub, GitNook et dans n'importe quel IDE.

## Structure canonique

```text
mon-projet/
├── README.md                  # Page d'accueil (jamais de frontmatter injecté)
├── CHANGELOG.md               # Historique des versions (sans frontmatter)
├── SECURITY.md                # Politique de sécurité (sans frontmatter)
└── docs/
    ├── docnook.json           # Manifeste léger du projet
    ├── assets/                # Images collées depuis l'éditeur
    ├── 01-overview/           # Vision, roadmap, spécifications produit
    ├── 02-architecture/       # Architecture technique, stack, flux de données
    ├── 03-guides/             # Installation, développement, déploiement
    ├── 04-decisions/          # ADRs (Architecture Decision Records)
    └── 05-reference/          # Schémas, API, variables d'environnement, CLI
```

## Règles clés

- **Fichiers racine intacts** : `README.md`, `CHANGELOG.md` et `SECURITY.md` sont exposés en haut de la sidebar sans jamais injecter de frontmatter YAML.
- **Nommage `kebab-case.md`** : tous les fichiers dans `docs/` utilisent des noms en minuscules séparés par des tirets (ex: `getting-started.md`).
- **Sous-pages façon Notion** : tout dossier contenant un fichier `index.md` devient une page parente éditable pouvant contenir des sous-pages.
- **Frontmatter YAML dans `docs/`** : chaque page dans `docs/` peut déclarer `title`, `icon`, `status` (`draft` | `review` | `done`), `order`, et `tags`.
- **Callouts compatibles GitHub** : utilisation native de la syntaxe `> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]` et `> [!CAUTION]`.

> [!TIP]
> Depuis DocNook, clique sur **Copier le prompt IA** dans la barre du projet pour donner automatiquement cette convention à tes agents de code.
