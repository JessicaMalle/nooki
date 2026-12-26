import type { Locale } from '@/types';

export function buildDocNookAiPrompt(repoName: string, locale: Locale): string {
  if (locale === 'en') {
    return `# DocNook Documentation Convention (${repoName})

When creating or updating documentation in this repository, strictly follow the **DocNook** structure:

1. **Root files (NO YAML frontmatter)**: keep \`README.md\`, \`CHANGELOG.md\`, and \`SECURITY.md\` at the repository root as clean Markdown without frontmatter.
2. **Manifest**: keep \`docs/docnook.json\` up to date with sections and project metadata.
3. **Canonical folders inside \`docs/\`**:
   - \`docs/01-overview/\` — vision, roadmap, product specs
   - \`docs/02-architecture/\` — technical architecture, stack, diagrams
   - \`docs/03-guides/\` — setup, development, deployment guides
   - \`docs/04-decisions/\` — ADRs (Architecture Decision Records)
   - \`docs/05-reference/\` — schemas, APIs, CLI, configuration reference
   - \`docs/assets/\` — screenshots and embedded images
4. **File naming & nested pages**:
   - Use \`kebab-case.md\` filenames (e.g. \`getting-started.md\`).
   - For parent pages with sub-pages, create \`folder-name/index.md\` plus sibling \`.md\` files inside \`folder-name/\`.
5. **YAML frontmatter (for files inside \`docs/\` only)**:
   \`\`\`yaml
   ---
   title: Page Title
   icon: 📄
   status: draft # draft | review | done
   order: 10
   tags:
     - topic
   ---
   \`\`\`
6. **GitHub-native Markdown & Mermaid**: use standard GFM tables, fenced code blocks with language tags, **Mermaid diagrams** (\`\`\`mermaid) for architecture and data flows, and GitHub alerts (\`> [!NOTE]\`, \`> [!TIP]\`, \`> [!IMPORTANT]\`, \`> [!WARNING]\`, \`> [!CAUTION]\`).`;
  }

  return `# Convention de documentation DocNook (${repoName})

Lorsque tu crées ou mets à jour la documentation dans ce dépôt, suis strictement la nomenclature **DocNook** :

1. **Fichiers racine (SANS frontmatter YAML)** : garde \`README.md\`, \`CHANGELOG.md\` et \`SECURITY.md\` à la racine en Markdown pur sans frontmatter.
2. **Manifeste** : maintiens \`docs/docnook.json\` à jour avec les sections et métadonnées du projet.
3. **Sections canoniques dans \`docs/\`** :
   - \`docs/01-overview/\` — vision, roadmap, spécifications produit
   - \`docs/02-architecture/\` — architecture technique, stack, schémas
   - \`docs/03-guides/\` — installation, développement, déploiement
   - \`docs/04-decisions/\` — ADRs (Architecture Decision Records)
   - \`docs/05-reference/\` — schémas, API, CLI, configuration
   - \`docs/assets/\` — captures d'écran et images intégrées
4. **Nommage & sous-pages** :
   - Utilise des noms \`kebab-case.md\` (ex: \`getting-started.md\`).
   - Pour une page parente avec sous-pages, crée \`nom-dossier/index.md\` et place les sous-pages dans \`nom-dossier/\`.
5. **Frontmatter YAML (uniquement pour les fichiers dans \`docs/\`)** :
   \`\`\`yaml
   ---
   title: Titre de la page
   icon: 📄
   status: draft # draft | review | done
   order: 10
   tags:
     - sujet
   ---
   \`\`\`
6. **Markdown compatible GitHub / GitNook & Mermaid** : utilise les tableaux GFM, les blocs de code avec langage, les **schémas Mermaid** (\`\`\`mermaid) pour visualiser l'architecture et les flux, et les callouts GitHub (\`> [!NOTE]\`, \`> [!TIP]\`, \`> [!IMPORTANT]\`, \`> [!WARNING]\`, \`> [!CAUTION]\`).`;
}
