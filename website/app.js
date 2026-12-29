(() => {
  "use strict";

  const REPO = "JessicaMalle/nooki";
  const RELEASE_FALLBACK_URL = `https://github.com/${REPO}/releases/latest`;
  const STORAGE_THEME = "nooki-color-scheme";
  const STORAGE_LANG = "nooki-lang";

  const I18N = {
    fr: {
      pageTitle: "Nooki — Git, Tickets Kanban, Terminal, SSH/SFTP, Docs & Notes dans un seul cocon local",
      pageDescription:
        "Arrête de jongler entre 7 outils au quotidien. Nooki réunit Git, tableau Kanban, terminal intégré, explorateur SSH/SFTP façon Finder, documentation, 24 thèmes, grimoire de notes et serveur MCP local dans une app native pour macOS, Windows et Linux.",
      skip: "Aller au contenu principal",
      navLabel: "Navigation principale",
      navWhy: "Pourquoi Nooki",
      navPreview: "Essayer",
      navGallery: "Aperçus",
      navFeatures: "Fonctionnalités",
      navFaq: "FAQ",
      cmdkOpenAria: "Rechercher dans Nooki (⌘K)",
      cmdkBtnLabel: "Rechercher…",
      langToggleAria: "Passer le site en anglais",
      langToggleText: "EN",
      themeToDark: "Passer en mode sombre",
      themeToLight: "Passer en mode clair",
      heroEyebrow: "macOS · Windows · Linux · Open-source",
      heroTitleStart: "Arrête de jongler entre",
      heroTitleAccent: "7 outils",
      heroTitleEnd: "pour tes projets.",
      heroLead:
        "<strong>Nooki</strong> réunit client Git, tableau Kanban, terminal intégré, explorateur SSH/SFTP façon Finder, documentation, 24 thèmes et serveur MCP local dans une seule application native rapide — 100\u00a0% en local, sans compte ni abonnement.",
      ctaDownloadOs: "Télécharger pour {os}",
      ctaDownloadOsVersion: "Télécharger Nooki {version} ({os})",
      ctaTry: "Essayer la démo interactive",
      releaseMetaDefault: "Gratuit · Open-source · Local-first",
      releaseMetaLoaded: "Version {version} · Gratuit & open-source · Local-first",
      platformLinksAria: "Téléchargements par plateforme",
      mascotAlt: "Mascotte Nooki, un petit raton laveur violet stylisé",
      mascotBoopAria: "Cliquer sur Nooki pour afficher une astuce",
      mascotQuotes: [
        "Repos Git, tickets Kanban, terminal, SSH et notes au même endroit.",
        "Laisse les agents IA claim et compléter les tickets via le skill nooki-tickets.",
        "Choisis parmi 24 thèmes clair/sombre synchronisés avec xterm et Mermaid.",
        "Ouvre un terminal scindé (⌘5 / ⌘D) isolé de l'IA et des secrets.",
        "Appuie sur ⌘K pour chercher projets, docs et tickets instantanément."
      ],
      dockGit: "Git",
      dockTerminal: "Terminal",
      dockSsh: "SSH",
      dockDocs: "Docs",
      dockTickets: "Tickets",
      dockGrimoire: "Grimoire",
      dockMcp: "MCP",
      whyKicker: "Le problème réel",
      whyTitle: "Pourquoi t'en as besoin ?",
      whyIntro:
        "Quand on travaille sur plusieurs projets, le vrai coût n'est pas le code : c'est de retrouver où sont passés notes, specs, tâches et quel dépôt a 7 commits à pousser.",
      compareGroupAria: "Comparer avant et avec Nooki",
      btnChaos: "Avant Nooki (5 outils)",
      btnCalm: "Avec Nooki (1 cocon)",
      deskUnifiedSub: "Git · Docs · Grimoire · Tâches · MCP — tout est synchronisé dans une seule fenêtre native.",
      beforeTitle: "Avant Nooki",
      before1: "Un client Git d'un côté, Notion ou Obsidian de l'autre, des tâches dans un troisième outil.",
      before2: "Des dossiers de projets éparpillés sur le disque, risqués à renommer sans casser tes configs.",
      before3: "Des apps Electron lourdes qui mangent ta RAM et exigent un compte cloud.",
      afterTitle: "Avec Nooki",
      after1: "Un seul rail pliable (groupes façon Discord + bibliothèque ⌘P) pour basculer entre tes projets.",
      after2: "Git, Docs et Tâches côte à côte pour chaque projet — plus un Grimoire global pour tes notes.",
      after3: "App native légère Rust + Tauri : renommage sécurisé avec rollback et 100 % local-first.",
      previewKicker: "Démo interactive",
      previewTitle: "Teste Nooki directement ici",
      previewIntro:
        "Change de projet dans le rail de gauche, génère un commit IA, filtre les docs ou coche des tâches — tout réagit en direct (au clic comme au clavier).",
      tabsLabel: "Vues d'un projet Nooki",
      railAria: "Projets de démonstration",
      tabGit: "Git",
      tabDocs: "Docs",
      tabTickets: "Tickets",
      tabTasks: "Grimoire & Tâches",
      ticketsStorageChip: ".nooki/ · Privé hors-Git",
      pgAgentClaim: "🤖 Claim Agent (MCP)",
      pgNewTicketLabel: "Créer un nouveau ticket dans le Backlog",
      pgNewTicketPlaceholder: "Nouveau ticket (ajouté automatiquement au Backlog)…",
      pgAddBacklogBtn: "+ Backlog",
      colBacklog: "Backlog",
      colInProgress: "En cours",
      colInReview: "En revue",
      announcedTicketAdded: "Ticket ajouté dans le Backlog.",
      announcedAgentStep: "Agent MCP mis à jour sur le ticket.",
      pgAiCommit: "✨ Commit IA",
      pgPush: "↑ Tout pousser",
      pgPushed: "✓ Synchronisé",
      pgCommitLabel: "Message de commit :",
      pgDocFilterLabel: "Filtrer la documentation",
      pgDocFilterPlaceholder: "Filtrer les docs (ex: spec, archi, release)…",
      docsLint: "✓ 0 lien cassé",
      tasksChip: "Grimoire lié",
      pgNewTaskLabel: "Ajouter une tâche ou note rapide",
      pgNewTaskPlaceholder: "Ajouter une tâche rapide dans le Grimoire…",
      pgAddBtn: "+ Ajouter",
      statusMod: "Modifié",
      statusAdd: "Ajouté",
      announcedPush: "Commits poussés vers origin et gitnook.",
      announcedAiCommit: "Message de commit IA généré.",
      announcedTaskAdded: "Tâche ajoutée au Grimoire.",
      galleryKicker: "Aperçus réels",
      galleryTitle: "Tour complet de l'application",
      galleryIntro:
        "Sept captures haute définition de l'interface native (avec des données de démonstration fictives) : Git, Kanban, documentation claire, terminal scindé, SSH/SFTP, Grimoire et 24 thèmes.",
      galleryTabsAria: "Vues de l'application",
      galleryThumbsAria: "Miniatures des captures",
      galleryZoom: "Agrandir la capture",
      galleryZoomShort: "Agrandir",
      galleryPrev: "Capture précédente",
      galleryNext: "Capture suivante",
      galleryClose: "Fermer l'aperçu",
      galleryPause: "Mettre en pause le défilement",
      galleryPlay: "Reprendre le défilement",
      galleryCarouselAria: "Galerie de captures Nooki",
      pillarsKicker: "Conçu pour durer",
      pillarsTitle: "Tout ce qu'il faut, rien de superflu",
      pillarsIntro:
        "Huit briques pensées pour travailler ensemble sans t'enfermer dans un format propriétaire.",
      p1Title: "Git avancé sans terminal & multi-remotes",
      p1Desc:
        "Diff lisible, branches, stash, réorganisation visuelle d'historique (renommer, réordonner, fusionner), cherry-pick, bisect guidé, résolution de conflits et push simultané vers GitHub, GitLab et GitNook.",
      p2Title: "Docs & recherche ⌘K",
      p2Desc:
        "Édite la doc Markdown, détecte les liens cassés et retrouve n'importe quelle spec en quelques millisecondes.",
      pTicketsTitle: "Tickets Kanban & Skill MCP (⌘3)",
      pTicketsDesc:
        "Tableau Kanban par projet avec création obligatoire dans le Backlog, limites WIP, vue Sprints/Backlog, drag-and-drop fluide, création de branche Git en 1 clic et stockage hybride (.nooki/ versionné ou privé hors-Git). Livre 8 outils MCP avec verrou agent et installation en 1 clic du skill nooki-tickets (.agents/, .claude/, .cursor/).",
      pTerminalTitle: "Terminal PTY intégré & sécurisé (⌘5)",
      pTerminalDesc:
        "Un vrai shell natif multi-onglets scindable (⌘D / ⌘⇧D) dans chaque projet, isolé de l'IA et des secrets Nooki, avec blocage OSC 52, liens ⌘+clic http(s) et confirmation anti-pastejacking.",
      pSshTitle: "Explorateur SSH/SFTP façon Finder & Git distant",
      pSshDesc:
        "Connecte des serveurs avec secrets dans le trousseau macOS, navigue en colonnes Miller, transfère en double panneau avec reprise, ouvre un terminal distant, gère systemd/Docker/logs/tunnels et pilote Git directement sur le serveur — le tout durci (TOFU, @revoked, KEX post-quantique, écritures atomiques).",
      p3Title: "Grimoire, tâches & fenêtres",
      p3Desc:
        "Capture notes et tâches liées à chaque dépôt (convertibles en ticket Kanban en 1 clic), organise les projets façon Discord et détache plusieurs fenêtres synchronisées.",
      pThemesTitle: "24 thèmes clair/sombre & icônes",
      pThemesDesc:
        "De Nooki Violet à Catppuccin, Dracula, Tokyo Night, Matcha ou Sunset Synth : palettes synchronisées avec xterm et Mermaid, typographie de lecture (Sans/Serif/Mono) et 6 icônes d'application dynamiques.",
      p4Title: "Serveur MCP local avec garde-fou vie privée",
      p4Desc:
        "Connecte Claude, Cursor, Codex ou Antigravity au RepoMap AST, à la doc, aux tâches et aux tickets Kanban (skill nooki-tickets). Clique ci-dessous pour tester le garde-fou vie privée :",
      mcpLocked: "Journal personnel : Privé 🔒 (bloqué pour l'IA)",
      mcpUnlocked: "Docs projet : Partagé MCP ✓ (accessible à l'IA)",
      promiseKicker: "Sérénité totale",
      promiseTitle: "Tes fichiers t'appartiennent. Point.",
      promiseDesc:
        "Nooki lit et écrit directement dépôts Git et fichiers Markdown sur le disque. Si tu fermes Nooki demain, 100\u00a0% du travail reste intact, lisible et portable.",
      statFree: "Gratuit & open-source",
      statAccount: "Compte obligatoire",
      statRust: "Natif & léger (Tauri v2)",
      faqKicker: "En bref",
      faqTitle: "Questions fréquentes",
      faq1Q: "Est-ce que Nooki est vraiment gratuit et sans compte ?",
      faq1A:
        "Oui. Nooki est gratuit, open-source et fonctionne entièrement en local sur ton ordinateur. Tu n'as aucun compte à créer et aucune télémétrie n'est envoyée.",
      faq2Q: "Sur quels systèmes fonctionne Nooki ?",
      faq2A:
        "Nooki est disponible sur macOS (Apple Silicon), Windows (x64) et Linux (AppImage, .deb et .rpm), avec les mises à jour automatiques intégrées directement dans l'application.",
      faq3Q: "Est-ce que Nooki modifie mes dépôts Git existants ?",
      faq3A:
        "Non. Nooki utilise Git normalement et stocke ses propres préférences dans <code>~/.config/nooki/</code> avec sauvegarde automatique avant chaque évolution de schéma.",
      faq4Q: "Comment fonctionne l'intégration avec mes agents IA (MCP) ?",
      faq4A:
        "Nooki inclut une CLI (<code>nooki</code> / <code>docnook</code>) avec un serveur MCP local de 17 outils (RepoMap AST, capteurs DocNook, tâches et 8 outils Kanban tickets comme <code>claim_ticket</code> / <code>complete_ticket</code>) plus le skill <code>nooki-tickets</code> installable en 1 clic, tout en bloquant l'accès aux espaces marqués privés.",
      footerTagline: "Nooki — Un cocon local pour tes projets.",
      footerNavLabel: "Liens utiles",
      footerReleases: "Versions",
      footerIssues: "Signaler un bug",
      finalTitle: "Prêt·e à retrouver le calme dans tes projets ?",
      finalDesc: "Installe Nooki en 10 secondes sur macOS, Windows ou Linux et réunis enfin Git, tickets Kanban, terminal, serveurs SSH, doc et Grimoire.",
      ctaGithub: "Voir sur GitHub",
      cmdkTitle: "Recherche rapide Nooki",
      cmdkInputLabel: "Rechercher dans Nooki",
      cmdkPlaceholder: "Tape un projet, une doc ou une action…",
      cmdkClose: "Fermer"
    },
    en: {
      pageTitle: "Nooki — Git, Kanban Tickets, Terminal, SSH/SFTP, Docs & Notes in one local studio",
      pageDescription:
        "Stop juggling 7 apps every day. Nooki brings Git, a local Kanban board, integrated terminal, Finder-style SSH/SFTP explorer, Markdown docs, 24 themes, Grimoire notes, and a local MCP server into one fast native app for macOS, Windows & Linux.",
      skip: "Skip to main content",
      navLabel: "Primary navigation",
      navWhy: "Why Nooki",
      navPreview: "Try it",
      navGallery: "Screenshots",
      navFeatures: "Features",
      navFaq: "FAQ",
      cmdkOpenAria: "Search in Nooki (⌘K)",
      cmdkBtnLabel: "Search…",
      langToggleAria: "Switch site to French",
      langToggleText: "FR",
      themeToDark: "Switch to dark theme",
      themeToLight: "Switch to light theme",
      heroEyebrow: "macOS · Windows · Linux · Open-source",
      heroTitleStart: "Stop juggling",
      heroTitleAccent: "7 apps",
      heroTitleEnd: "for your projects.",
      heroLead:
        "<strong>Nooki</strong> brings Git, a local Kanban board, integrated terminal, Finder-style SSH/SFTP explorer, documentation, 24 themes, and a local MCP server into one fast native app — 100% on your machine, no account and no subscription.",
      ctaDownloadOs: "Download for {os}",
      ctaDownloadOsVersion: "Download Nooki {version} ({os})",
      ctaTry: "Try the interactive demo",
      releaseMetaDefault: "Free · Open-source · Local-first",
      releaseMetaLoaded: "Version {version} · Free & open-source · Local-first",
      platformLinksAria: "Downloads by platform",
      mascotAlt: "Nooki mascot, a stylized purple raccoon",
      mascotBoopAria: "Click Nooki to cycle tips",
      mascotQuotes: [
        "Git repos, Kanban tickets, terminal, SSH servers, and notes in one place.",
        "Let AI agents claim and complete tickets with the nooki-tickets skill.",
        "Pick from 24 light/dark themes synced with xterm and Mermaid.",
        "Open a split terminal (⌘5 / ⌘D) isolated from AI and secrets.",
        "Press ⌘K to jump across projects, docs, and tickets in milliseconds."
      ],
      dockGit: "Git",
      dockTerminal: "Terminal",
      dockSsh: "SSH",
      dockDocs: "Docs",
      dockTickets: "Tickets",
      dockGrimoire: "Grimoire",
      dockMcp: "MCP",
      whyKicker: "The real problem",
      whyTitle: "Why do you need it?",
      whyIntro:
        "When you build across multiple repos, the real tax isn't writing code — it's remembering where your specs, notes, tasks, and unpushed commits live.",
      compareGroupAria: "Compare before and with Nooki",
      btnChaos: "Before Nooki (5 tools)",
      btnCalm: "With Nooki (1 studio)",
      deskUnifiedSub: "Git · Docs · Grimoire · Tasks · MCP — all synced in a single native window.",
      beforeTitle: "Before Nooki",
      before1: "A Git client in one window, Notion or Obsidian in another, tasks scattered in a third tool.",
      before2: "Project folders spread across disk, risky to rename without breaking local configs.",
      before3: "Heavy Electron apps draining RAM and requiring cloud accounts.",
      afterTitle: "With Nooki",
      after1: "One collapsible rail (Discord-style groups + ⌘P library) to switch across every project.",
      after2: "Git, Docs, and Tasks side by side per project — plus a global Grimoire for your notes.",
      after3: "Lightweight native Rust + Tauri app: safe renaming with rollback and 100% local-first.",
      previewKicker: "Interactive demo",
      previewTitle: "Try Nooki right here",
      previewIntro:
        "Switch projects in the left rail, draft an AI commit, filter docs, or check off tasks — everything works live by click or keyboard.",
      tabsLabel: "Nooki project views",
      railAria: "Demo projects",
      tabGit: "Git",
      tabDocs: "Docs",
      tabTickets: "Tickets",
      tabTasks: "Grimoire & Tasks",
      ticketsStorageChip: ".nooki/ · Private out-of-Git",
      pgAgentClaim: "🤖 Agent Claim (MCP)",
      pgNewTicketLabel: "Create a new ticket in Backlog",
      pgNewTicketPlaceholder: "New ticket (always added to Backlog)…",
      pgAddBacklogBtn: "+ Backlog",
      colBacklog: "Backlog",
      colInProgress: "In progress",
      colInReview: "In review",
      announcedTicketAdded: "Ticket added to Backlog.",
      announcedAgentStep: "MCP agent updated ticket status.",
      pgAiCommit: "✨ AI Commit",
      pgPush: "↑ Push all",
      pgPushed: "✓ Synced",
      pgCommitLabel: "Commit message:",
      pgDocFilterLabel: "Filter documentation",
      pgDocFilterPlaceholder: "Filter docs (e.g. spec, arch, release)…",
      docsLint: "✓ 0 broken links",
      tasksChip: "Linked Grimoire",
      pgNewTaskLabel: "Add a quick task or note",
      pgNewTaskPlaceholder: "Add a quick task to your Grimoire…",
      pgAddBtn: "+ Add",
      statusMod: "Modified",
      statusAdd: "Added",
      announcedPush: "Commits pushed to origin and gitnook.",
      announcedAiCommit: "AI commit message drafted.",
      announcedTaskAdded: "Task added to Grimoire.",
      galleryKicker: "Real screenshots",
      galleryTitle: "Full tour of the app",
      galleryIntro:
        "Seven high-resolution captures of the native UI (with 100% fake studio data): Git, Kanban, light-mode docs, split terminal, SSH/SFTP, Grimoire, and 24 themes.",
      galleryTabsAria: "Application views",
      galleryThumbsAria: "Screenshot thumbnails",
      galleryZoom: "Enlarge screenshot",
      galleryZoomShort: "Zoom",
      galleryPrev: "Previous screenshot",
      galleryNext: "Next screenshot",
      galleryClose: "Close preview",
      galleryPause: "Pause slideshow",
      galleryPlay: "Resume slideshow",
      galleryCarouselAria: "Nooki screenshot carousel",
      pillarsKicker: "Built to last",
      pillarsTitle: "Everything you need, nothing you don't",
      pillarsIntro:
        "Eight focused building blocks designed to work together without vendor lock-in.",
      p1Title: "Terminal-free advanced Git & multi-remotes",
      p1Desc:
        "Readable diffs, branches, stash, visual history organizer (reword, reorder, squash), cherry-pick, guided bisect, conflict resolution, and simultaneous push to GitHub, GitLab, and GitNook.",
      p2Title: "Docs & instant ⌘K search",
      p2Desc:
        "Edit Markdown docs, catch broken internal links, and find any spec in milliseconds.",
      pTicketsTitle: "Kanban tickets & MCP Skill (⌘3)",
      pTicketsDesc:
        "Per-project Kanban board with Backlog-first creation, WIP limits, Sprint/Backlog view, pointer drag-and-drop, 1-click Git branch creation, and hybrid storage (.nooki/ in Git or private out-of-Git). Ships 8 MCP tools with agent locking and 1-click nooki-tickets skill install (.agents/, .claude/, .cursor/).",
      pTerminalTitle: "Safe integrated PTY terminal (⌘5)",
      pTerminalDesc:
        "A real native multi-tab split terminal (⌘D / ⌘⇧D) inside each project, isolated from AI and Nooki secrets, with OSC 52 blocking, ⌘+click http(s)-only links, and anti-pastejacking confirmation.",
      pSshTitle: "Finder-style SSH/SFTP explorer & remote Git",
      pSshDesc:
        "Connect servers with Keychain secrets, browse Miller columns, transfer dual-pane with resume, open a remote terminal, manage systemd/Docker/logs/tunnels, and run remote Git — hardened end-to-end (TOFU, @revoked, post-quantum KEX, atomic writes).",
      p3Title: "Grimoire, tasks & windows",
      p3Desc:
        "Capture notes and tasks linked to every repo (1-click promote to Kanban ticket), group projects Discord-style, and detach synced windows.",
      pThemesTitle: "24 light/dark themes & app icons",
      pThemesDesc:
        "From Nooki Violet to Catppuccin, Dracula, Tokyo Night, Matcha, or Sunset Synth: palettes synced with xterm and Mermaid, reading typography (Sans/Serif/Mono), and 6 dynamic app icons.",
      p4Title: "Local MCP server with privacy guard",
      p4Desc:
        "Connect Claude, Cursor, Codex, or Antigravity to the AST RepoMap, docs, tasks, and Kanban tickets (nooki-tickets skill). Click below to test the privacy guard:",
      mcpLocked: "Personal Journal: Private 🔒 (blocked for AI)",
      mcpUnlocked: "Project Docs: MCP Shared ✓ (readable by AI)",
      promiseKicker: "Peace of mind",
      promiseTitle: "Your files stay yours. Period.",
      promiseDesc:
        "Nooki reads and writes directly to your Git repos and Markdown files on disk. Stop using Nooki tomorrow and 100% of your work remains intact and portable.",
      statFree: "Free & open-source",
      statAccount: "Accounts required",
      statRust: "Native & light (Tauri v2)",
      faqKicker: "Quick answers",
      faqTitle: "Frequently asked questions",
      faq1Q: "Is Nooki really free with no account required?",
      faq1A:
        "Yes. Nooki is free, open-source, and runs 100% locally on your computer. No sign-up, no subscription, and no telemetry.",
      faq2Q: "Which platforms does Nooki support?",
      faq2A:
        "Nooki ships for macOS (Apple Silicon), Windows (x64), and Linux (AppImage, .deb, and .rpm) with built-in automatic updates.",
      faq3Q: "Does Nooki alter my existing Git repositories?",
      faq3A:
        "No. Nooki uses standard Git and keeps its own preferences in <code>~/.config/nooki/</code> with automatic backups before any schema migration.",
      faq4Q: "How does AI agent integration (MCP) work?",
      faq4A:
        "Nooki includes a CLI (<code>nooki</code> / <code>docnook</code>) with a 17-tool local MCP server (AST RepoMap, DocNook sensors, tasks, and 8 Kanban ticket tools like <code>claim_ticket</code> / <code>complete_ticket</code>) plus the 1-click <code>nooki-tickets</code> skill, while blocking private spaces.",
      footerTagline: "Nooki — A local home for your projects.",
      footerNavLabel: "Useful links",
      footerReleases: "Releases",
      footerIssues: "Report a bug",
      finalTitle: "Ready to bring calm back to your projects?",
      finalDesc: "Install Nooki in 10 seconds on macOS, Windows, or Linux and bring Git, Kanban tickets, terminal, SSH servers, docs, and Grimoire together.",
      ctaGithub: "View on GitHub",
      cmdkTitle: "Nooki quick search",
      cmdkInputLabel: "Search in Nooki",
      cmdkPlaceholder: "Type a project, doc, or action…",
      cmdkClose: "Close"
    }
  };

  /* ---------------- Playground State ---------------- */
  const PROJECTS = {
    aetherloom: {
      name: "aetherloom",
      path: "~/Projects/godot/aetherloom",
      branch: "main",
      ahead: 3,
      aiMessages: [
        "feat(movement): smooth diagonal jump arc and coyote time",
        "docs(combat): document parry window timings",
        "fix(camera): clamp look-ahead near boss arena walls"
      ],
      aiIndex: 0,
      files: [
        { path: "src/player/movement.gd", status: "mod", stat: "+42 -8" },
        { path: "docs/combat-loop.md", status: "add", stat: "+96" },
        { path: "project.godot", status: "mod", stat: "+4 -1" }
      ],
      docs: [
        {
          title: "ARCHITECTURE.md",
          excerpt: "Decoupled Godot 4 scenes, typed signals, and deterministic state machine for combat."
        },
        {
          title: "SPEC-SAVE-SYSTEM.md",
          excerpt: "Atomic JSON save slots with schema version header and automatic backup on upgrade."
        },
        {
          title: "RELEASE-CHECKLIST.md",
          excerpt: "macOS universal export, controller mapping pass, and Steam deck UI scaling check."
        }
      ],
      tasks: [
        { text: "Ajuster la caméra sur les sauts en diagonale", done: true },
        { text: "Exporter le build de démo macOS", done: false },
        { text: "Écrire les notes de version v0.3", done: false }
      ],
      nextTicketNum: 15,
      tickets: [
        { id: "AETH-014", title: "Coyote time diagonal jumps", status: "backlog", agent: null },
        { id: "AETH-013", title: "Boss arena camera clamp", status: "in_progress", agent: "antigravity" },
        { id: "AETH-012", title: "Atomic save slots v2", status: "in_review", agent: null }
      ]
    },
    docnook: {
      name: "docnook",
      path: "~/Projects/apps/docnook",
      branch: "main",
      ahead: 2,
      aiMessages: [
        "feat(tickets): add local Kanban board and nooki-tickets skill",
        "feat(appearance): add 24 curated light/dark themes synced with xterm"
      ],
      aiIndex: 0,
      files: [
        { path: "crates/nooki-tickets/src/store.rs", status: "add", stat: "+1368" },
        { path: "src/components/tickets/TicketsWorkspace.tsx", status: "add", stat: "+585" }
      ],
      docs: [
        {
          title: "NOOKI-OVERVIEW.md",
          excerpt: "Unified Rust + Tauri v2 studio combining Git, Kanban Tickets, Terminal, SSH/SFTP, DocNook, NoteNook, and 17-tool local MCP."
        },
        {
          title: "MCP-PRIVACY-GUARD.md",
          excerpt: "Private spaces stay excluded from MCP search while projects expose RepoMap, docs, and Kanban ticket locking."
        }
      ],
      tasks: [
        { text: "Publier la release v0.7.1 sur GitHub", done: true },
        { text: "Mettre à jour le site vitrine GitHub Pages", done: false }
      ],
      nextTicketNum: 43,
      tickets: [
        { id: "DOCN-042", title: "Enforce Backlog on new tickets", status: "backlog", agent: null },
        { id: "DOCN-041", title: "24 light/dark themes + xterm sync", status: "in_progress", agent: "claude-code" },
        { id: "DOCN-040", title: "8 MCP ticket tools & agent lock", status: "in_review", agent: null }
      ]
    },
    kijewoku: {
      name: "kijewoku",
      path: "~/Projects/studio/kijewoku",
      branch: "design/v2",
      ahead: 1,
      aiMessages: [
        "style(brand): unify studio palette and YouTube banner templates"
      ],
      aiIndex: 0,
      files: [{ path: "brand/palette.json", status: "mod", stat: "+18 -6" }],
      docs: [
        {
          title: "BRAND-GUIDE.md",
          excerpt: "Minimalist studio identity, contrast tokens, and devlog thumbnail guidelines."
        },
        {
          title: "DEVLOG-04.md",
          excerpt: "Behind the scenes on building local-first developer tools in Rust."
        }
      ],
      tasks: [
        { text: "Finaliser la miniature du devlog #4", done: false },
        { text: "Archiver les assets v1", done: true }
      ],
      nextTicketNum: 9,
      tickets: [
        { id: "KIJE-008", title: "Devlog #4 YouTube thumbnail", status: "backlog", agent: null },
        { id: "KIJE-007", title: "Refresh landing page copy", status: "in_progress", agent: null }
      ]
    }
  };

  let currentLang = "fr";
  let currentProjectKey = "aetherloom";
  let selectedDocIndex = 0;
  let latestVersion = null;
  let quoteIndex = 0;

  const announcer = document.getElementById("live-announcer");
  function announce(msg) {
    if (!announcer) return;
    announcer.textContent = "";
    requestAnimationFrame(() => {
      announcer.textContent = msg;
    });
  }

  /* ---------------- Theme Toggle ---------------- */
  const colorMeta = document.querySelector('meta[name="color-scheme"]');
  const themeBtn = document.getElementById("theme-toggle");

  function getSystemScheme() {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function getStoredScheme() {
    try {
      const value = localStorage.getItem(STORAGE_THEME);
      return value === "light" || value === "dark" ? value : null;
    } catch {
      return null;
    }
  }

  function applyScheme(stored) {
    if (colorMeta) {
      colorMeta.content = stored ?? "light dark";
    }
  }

  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const rendered = getStoredScheme() ?? getSystemScheme();
      const target = rendered === "dark" ? "light" : "dark";
      const matchesSystem = target === getSystemScheme();
      const commit = () => {
        try {
          if (matchesSystem) {
            localStorage.removeItem(STORAGE_THEME);
          } else {
            localStorage.setItem(STORAGE_THEME, target);
          }
        } catch {}
        applyScheme(matchesSystem ? null : target);
      };

      if (typeof document.startViewTransition === "function" && prefersMotion()) {
        const rect = themeBtn.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const radius = Math.hypot(
          Math.max(x, window.innerWidth - x),
          Math.max(y, window.innerHeight - y)
        );
        const root = document.documentElement;
        root.style.setProperty("--vt-x", `${x.toFixed(1)}px`);
        root.style.setProperty("--vt-y", `${y.toFixed(1)}px`);
        root.style.setProperty("--vt-r", `${radius.toFixed(1)}px`);
        root.setAttribute("data-vt", "theme");
        const vt = document.startViewTransition(commit);
        vt.finished.finally(() => {
          root.removeAttribute("data-vt");
        });
      } else {
        commit();
      }
    });
  }

  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_THEME) applyScheme(getStoredScheme());
    if (event.key === STORAGE_LANG && (event.newValue === "fr" || event.newValue === "en")) {
      setLanguage(event.newValue, false);
    }
  });

  function prefersMotion() {
    return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /* ---------------- Mascot Interactive SVG (Eye Tracking + Happy Boop + Chip Reactions) ---------------- */
  const mascotStage = document.getElementById("mascot-stage");
  const nookiSvg = document.getElementById("nooki-svg");

  if (mascotStage) {
    mascotStage.addEventListener("pointermove", (event) => {
      if (!prefersMotion()) return;
      const rect = mascotStage.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width - 0.5;
      const y = (event.clientY - rect.top) / rect.height - 0.5;
      mascotStage.style.setProperty("--ry", `${(x * 7).toFixed(2)}deg`);
      mascotStage.style.setProperty("--rx", `${(-y * 7).toFixed(2)}deg`);
    });
    mascotStage.addEventListener("pointerleave", () => {
      mascotStage.style.setProperty("--rx", "0deg");
      mascotStage.style.setProperty("--ry", "0deg");
    });
  }

  // Live eye tracking across the hero viewport
  if (nookiSvg) {
    window.addEventListener("pointermove", (event) => {
      if (!prefersMotion()) {
        nookiSvg.style.setProperty("--eye-x", "0px");
        nookiSvg.style.setProperty("--eye-y", "0px");
        return;
      }
      const rect = nookiSvg.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height * 0.37;
      const dx = event.clientX - cx;
      const dy = event.clientY - cy;
      const angle = Math.atan2(dy, dx);
      const dist = Math.min(1, Math.hypot(dx, dy) / 260);
      const maxX = 5.2;
      const maxY = 3.4;
      nookiSvg.style.setProperty("--eye-x", `${(Math.cos(angle) * maxX * dist).toFixed(2)}px`);
      nookiSvg.style.setProperty("--eye-y", `${(Math.sin(angle) * maxY * dist).toFixed(2)}px`);
    });

    document.addEventListener("mouseleave", () => {
      nookiSvg.style.setProperty("--eye-x", "0px");
      nookiSvg.style.setProperty("--eye-y", "0px");
    });
  }

  const mascotBoop = document.getElementById("mascot-boop");
  const mascotSpeech = document.getElementById("mascot-speech");
  const mascotSpeechWrap = document.getElementById("mascot-speech-wrap");
  let happyTimer = null;

  function setSpeech(text) {
    if (!mascotSpeech) return;
    mascotSpeech.textContent = text;
    if (mascotSpeechWrap && prefersMotion()) {
      mascotSpeechWrap.classList.remove("is-popping");
      void mascotSpeechWrap.offsetWidth;
      mascotSpeechWrap.classList.add("is-popping");
    }
  }

  if (mascotBoop && mascotSpeech) {
    mascotBoop.addEventListener("click", () => {
      const quotes = I18N[currentLang].mascotQuotes;
      quoteIndex = (quoteIndex + 1) % quotes.length;
      setSpeech(quotes[quoteIndex]);

      mascotBoop.classList.remove("is-booped");
      void mascotBoop.offsetWidth;
      mascotBoop.classList.add("is-booped", "is-happy");
      spawnSparkleBurst(mascotBoop);

      if (happyTimer) clearTimeout(happyTimer);
      happyTimer = setTimeout(() => {
        mascotBoop.classList.remove("is-happy");
      }, 950);

      announce(quotes[quoteIndex]);
    });
  }

  // Nooki reacts gently when hovering/focusing the studio dock items
  const DOCK_REACTIONS = {
    fr: {
      "tab-git": "Multi-remotes et commits IA en un clic.",
      terminal: "Terminal PTY natif scindable (⌘5 / ⌘D), isolé de l'IA.",
      ssh: "Explorateur SSH/SFTP façon Finder, monitoring et Git distant.",
      "tab-docs": "Toute la doc Markdown indexée avec ⌘K.",
      "tab-tickets": "Tableau Kanban (⌘3) : tout nouveau ticket arrive dans le Backlog.",
      mcp: "17 outils MCP + skill nooki-tickets, carnets privés protégés."
    },
    en: {
      "tab-git": "Multi-remotes and AI commits in one click.",
      terminal: "Native split PTY terminal (⌘5 / ⌘D), isolated from AI.",
      ssh: "Finder-style SSH/SFTP explorer, monitoring, and remote Git.",
      "tab-docs": "All your Markdown docs indexed with ⌘K.",
      "tab-tickets": "Kanban board (⌘3): every new ticket lands in Backlog first.",
      mcp: "17 MCP tools + nooki-tickets skill, private notes shielded."
    }
  };

  document.querySelectorAll(".dock-item").forEach((item) => {
    const key =
      item.getAttribute("data-jump-tab") || item.getAttribute("data-dock-key") || "mcp";
    const react = () => {
      if (DOCK_REACTIONS[currentLang]?.[key]) {
        setSpeech(DOCK_REACTIONS[currentLang][key]);
      }
    };
    item.addEventListener("mouseenter", react);
    item.addEventListener("focus", react);
  });

  /* ---------------- Accessible Tabs + Gliding Spring Indicator ---------------- */
  const tablist = document.querySelector('[role="tablist"]');
  const tabs = tablist ? Array.from(tablist.querySelectorAll('[role="tab"]')) : [];
  const tabIndicator = document.getElementById("tab-indicator");

  function positionTabIndicator(activeTab) {
    if (!tablist || !tabIndicator || !activeTab) return;
    tablist.style.setProperty("--tab-x", `${activeTab.offsetLeft}px`);
    tablist.style.setProperty("--tab-w", `${activeTab.offsetWidth}px`);
    tablist.classList.add("has-indicator");
  }

  function activateTab(nextTab, moveFocus) {
    for (const tab of tabs) {
      const selected = tab === nextTab;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      const panelId = tab.getAttribute("aria-controls");
      const panel = panelId ? document.getElementById(panelId) : null;
      if (panel) panel.hidden = !selected;
    }
    positionTabIndicator(nextTab);
    if (moveFocus) nextTab.focus();
  }

  window.addEventListener("resize", () => {
    const active = tabs.find((t) => t.getAttribute("aria-selected") === "true");
    if (active) positionTabIndicator(active);
  });
  requestAnimationFrame(() => {
    const active = tabs.find((t) => t.getAttribute("aria-selected") === "true");
    if (active) positionTabIndicator(active);
  });

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => activateTab(tab, false));
    tab.addEventListener("keydown", (event) => {
      let nextIndex = null;
      if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
      if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
      if (event.key === "Home") nextIndex = 0;
      if (event.key === "End") nextIndex = tabs.length - 1;
      if (nextIndex !== null) {
        event.preventDefault();
        activateTab(tabs[nextIndex], true);
      }
    });
  });

  document.querySelectorAll("[data-jump-tab]").forEach((link) => {
    link.addEventListener("click", () => {
      const targetTab = document.getElementById(link.getAttribute("data-jump-tab"));
      if (targetTab) activateTab(targetTab, false);
    });
  });

  /* ---------------- Playable Mini-Nooki Renderer ---------------- */
  const docFilterInput = document.getElementById("pg-doc-filter");

  function renderPlayground() {
    const project = PROJECTS[currentProjectKey];
    const dict = I18N[currentLang];

    document.getElementById("pg-project-name").textContent = project.name;
    document.getElementById("pg-project-path").textContent = project.path;
    document.getElementById("pg-branch").textContent = project.branch;

    const originChip = document.getElementById("pg-remote-origin");
    const gitnookChip = document.getElementById("pg-remote-gitnook");
    const pushBtn = document.getElementById("btn-push");
    const badge = document.getElementById(`badge-${currentProjectKey}`);

    if (project.ahead > 0) {
      originChip.textContent = `origin ↑${project.ahead}`;
      gitnookChip.textContent = `gitnook ↑${project.ahead}`;
      originChip.classList.remove("chip-ok");
      gitnookChip.classList.remove("chip-ok");
      pushBtn.textContent = `${dict.pgPush} (${project.ahead})`;
      if (badge) {
        badge.textContent = String(project.ahead);
        badge.hidden = false;
      }
    } else {
      originChip.textContent = "origin ✓";
      gitnookChip.textContent = "gitnook ✓";
      originChip.classList.add("chip-ok");
      gitnookChip.classList.add("chip-ok");
      pushBtn.textContent = dict.pgPushed;
      if (badge) badge.hidden = true;
    }

    document.getElementById("pg-commit-msg").textContent =
      project.aiMessages[project.aiIndex % project.aiMessages.length];

    // Git files
    const filesUl = document.getElementById("pg-git-files");
    filesUl.innerHTML = "";
    for (const file of project.files) {
      const li = document.createElement("li");
      const code = document.createElement("code");
      code.textContent = file.path;
      const meta = document.createElement("span");
      meta.className = "file-meta";
      if (file.stat) {
        const statSpan = document.createElement("span");
        statSpan.className = "diff-stat";
        statSpan.textContent = file.stat;
        meta.append(statSpan);
      }
      const pill = document.createElement("span");
      pill.className = file.status === "add" ? "badge-add" : "badge-mod";
      pill.textContent = file.status === "add" ? dict.statusAdd : dict.statusMod;
      meta.append(pill);
      li.append(code, meta);
      filesUl.append(li);
    }

    // Docs list + preview
    renderDocs();

    // Kanban tickets
    renderTickets();

    // Tasks list
    renderTasks();

    // Rail selection state
    document.querySelectorAll(".rail-project").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.getAttribute("data-project") === currentProjectKey));
    });
  }

  function renderDocs() {
    const project = PROJECTS[currentProjectKey];
    const query = (docFilterInput?.value || "").trim().toLowerCase();
    const filtered = project.docs.filter(
      (doc) =>
        doc.title.toLowerCase().includes(query) || doc.excerpt.toLowerCase().includes(query)
    );

    const docsUl = document.getElementById("pg-docs-list");
    docsUl.innerHTML = "";
    if (selectedDocIndex >= filtered.length) selectedDocIndex = 0;

    filtered.forEach((doc, idx) => {
      const li = document.createElement("li");
      li.style.padding = "0";
      li.style.border = "none";
      li.style.background = "transparent";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "doc-item-btn";
      btn.textContent = doc.title;
      if (idx === selectedDocIndex) btn.setAttribute("aria-current", "true");
      btn.addEventListener("click", () => {
        selectedDocIndex = idx;
        renderDocs();
      });

      li.append(btn);
      docsUl.append(li);
    });

    const activeDoc = filtered[selectedDocIndex];
    document.getElementById("pg-doc-title").textContent = activeDoc ? activeDoc.title : "—";
    document.getElementById("pg-doc-excerpt").textContent = activeDoc ? activeDoc.excerpt : "";
  }

  function renderTickets() {
    const board = document.getElementById("pg-kanban-board");
    const countEl = document.getElementById("pg-tickets-count");
    if (!board) return;
    const project = PROJECTS[currentProjectKey];
    const dict = I18N[currentLang];
    const cols = [
      { id: "backlog", label: dict.colBacklog },
      { id: "in_progress", label: dict.colInProgress },
      { id: "in_review", label: dict.colInReview }
    ];
    if (countEl) {
      countEl.textContent = `${project.tickets.length} ticket${project.tickets.length > 1 ? "s" : ""}`;
    }

    board.innerHTML = "";
    const nextMap = { backlog: "in_progress", in_progress: "in_review", in_review: "backlog" };

    for (const col of cols) {
      const colEl = document.createElement("div");
      colEl.className = "mini-col";
      const items = project.tickets.filter((t) => t.status === col.id);

      const head = document.createElement("div");
      head.className = "mini-col-head";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = col.label;
      const numSpan = document.createElement("span");
      numSpan.className = "mini-col-count";
      numSpan.textContent = String(items.length);
      head.append(nameSpan, numSpan);
      colEl.append(head);

      for (const ticket of items) {
        const card = document.createElement("button");
        card.type = "button";
        card.className = `mini-ticket${ticket.agent ? " is-locked" : ""}`;
        card.addEventListener("click", () => {
          ticket.status = nextMap[ticket.status] || "backlog";
          if (ticket.status !== "in_progress") ticket.agent = null;
          renderTickets();
        });

        const top = document.createElement("span");
        top.className = "mini-ticket-top";
        const keySpan = document.createElement("span");
        keySpan.className = "mini-ticket-key";
        keySpan.textContent = ticket.id;
        top.append(keySpan);
        if (ticket.agent) {
          const lock = document.createElement("span");
          lock.className = "mini-ticket-agent";
          const dot = document.createElement("span");
          dot.className = "mini-ticket-lock";
          lock.append(dot, document.createTextNode(ticket.agent));
          top.append(lock);
        }

        const titleSpan = document.createElement("span");
        titleSpan.className = "mini-ticket-title";
        titleSpan.textContent = ticket.title;

        card.append(top, titleSpan);
        colEl.append(card);
      }
      board.append(colEl);
    }
  }

  document.getElementById("btn-agent-claim")?.addEventListener("click", (event) => {
    const project = PROJECTS[currentProjectKey];
    const locked = project.tickets.find((t) => t.status === "in_progress" && t.agent);
    if (locked) {
      locked.status = "in_review";
      locked.agent = null;
      spawnSparkleBurst(event.currentTarget);
    } else {
      const next = project.tickets.find((t) => t.status === "backlog");
      if (next) {
        next.status = "in_progress";
        next.agent = "antigravity";
      } else if (project.tickets[0]) {
        project.tickets[0].status = "in_progress";
        project.tickets[0].agent = "antigravity";
      }
    }
    renderTickets();
    announce(I18N[currentLang].announcedAgentStep);
  });

  document.getElementById("pg-add-ticket-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("pg-new-ticket");
    const value = input.value.trim();
    if (!value) {
      input.focus();
      return;
    }
    const project = PROJECTS[currentProjectKey];
    const prefix = project.name.slice(0, 4).toUpperCase();
    const num = String(project.nextTicketNum).padStart(3, "0");
    project.nextTicketNum += 1;
    project.tickets.unshift({
      id: `${prefix}-${num}`,
      title: value,
      status: "backlog",
      agent: null
    });
    input.value = "";
    renderTickets();
    announce(I18N[currentLang].announcedTicketAdded);
  });

  function renderTasks() {
    const project = PROJECTS[currentProjectKey];
    const tasksUl = document.getElementById("pg-tasks-list");
    tasksUl.innerHTML = "";

    const doneCount = project.tasks.filter((t) => t.done).length;
    document.getElementById("pg-tasks-count").textContent = `${doneCount} / ${project.tasks.length}`;

    project.tasks.forEach((task, idx) => {
      const li = document.createElement("li");
      li.className = "task-row";

      const label = document.createElement("label");
      label.className = `task-label${task.done ? " is-done" : ""}`;

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = task.done;
      checkbox.addEventListener("change", () => {
        project.tasks[idx].done = checkbox.checked;
        renderTasks();
      });

      const span = document.createElement("span");
      span.textContent = task.text;

      label.append(checkbox, span);
      li.append(label);
      tasksUl.append(li);
    });
  }

  document.querySelectorAll(".rail-project").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentProjectKey = btn.getAttribute("data-project");
      selectedDocIndex = 0;
      if (docFilterInput) docFilterInput.value = "";
      renderPlayground();
    });
  });

  let typingTimer = null;
  function typeCommitMessage(targetText) {
    const el = document.getElementById("pg-commit-msg");
    if (!el) return;
    if (typingTimer) clearInterval(typingTimer);
    if (!prefersMotion()) {
      el.textContent = targetText;
      return;
    }
    el.textContent = "";
    let i = 0;
    typingTimer = setInterval(() => {
      i += 2;
      el.textContent = targetText.slice(0, i);
      if (i >= targetText.length) {
        clearInterval(typingTimer);
        typingTimer = null;
      }
    }, 18);
  }

  function spawnSparkleBurst(anchorEl) {
    if (!prefersMotion() || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const colors = ["#7c3aed", "#ec4899", "#14b8a6", "#f59e0b"];
    for (let i = 0; i < 12; i += 1) {
      const dot = document.createElement("span");
      dot.className = "sparkle-burst";
      const angle = (Math.PI * 2 * i) / 12;
      const dist = 34 + (i % 3) * 14;
      dot.style.left = `${cx}px`;
      dot.style.top = `${cy}px`;
      dot.style.background = colors[i % colors.length];
      dot.style.setProperty("--sx", `${Math.cos(angle) * dist}px`);
      dot.style.setProperty("--sy", `${Math.sin(angle) * dist}px`);
      document.body.append(dot);
      setTimeout(() => dot.remove(), 660);
    }
  }

  document.getElementById("btn-ai-commit")?.addEventListener("click", () => {
    const project = PROJECTS[currentProjectKey];
    project.aiIndex = (project.aiIndex + 1) % project.aiMessages.length;
    const nextMsg = project.aiMessages[project.aiIndex];
    typeCommitMessage(nextMsg);
    announce(I18N[currentLang].announcedAiCommit);
  });

  document.getElementById("btn-push")?.addEventListener("click", (event) => {
    const project = PROJECTS[currentProjectKey];
    const wasAhead = project.ahead > 0;
    project.ahead = wasAhead ? 0 : 2;
    renderPlayground();
    if (wasAhead) spawnSparkleBurst(event.currentTarget);
    announce(I18N[currentLang].announcedPush);
  });

  docFilterInput?.addEventListener("input", () => {
    selectedDocIndex = 0;
    renderDocs();
  });

  document.getElementById("pg-add-task-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("pg-new-task");
    const value = input.value.trim();
    if (!value) {
      input.focus();
      return;
    }
    PROJECTS[currentProjectKey].tasks.push({ text: value, done: false });
    input.value = "";
    renderTasks();
    announce(I18N[currentLang].announcedTaskAdded);
  });

  /* ---------------- Interactive MCP Privacy Toggle ---------------- */
  const mcpBtn = document.getElementById("mcp-privacy-toggle");
  const mcpText = document.getElementById("mcp-shield-text");
  const mcpLog = document.getElementById("mcp-log");

  function renderMcpState() {
    if (!mcpBtn || !mcpText || !mcpLog) return;
    const locked = mcpBtn.getAttribute("aria-pressed") === "true";
    mcpText.textContent = locked ? I18N[currentLang].mcpLocked : I18N[currentLang].mcpUnlocked;
    mcpLog.textContent = locked
      ? 'MCP → access_denied: space "Journal" is marked private'
      : 'MCP → 200 OK: 17 tools active (RepoMap, docs & Kanban tickets)';
  }

  mcpBtn?.addEventListener("click", () => {
    const next = mcpBtn.getAttribute("aria-pressed") !== "true";
    mcpBtn.setAttribute("aria-pressed", String(next));
    renderMcpState();
    announce(mcpText.textContent);
  });

  /* ---------------- Native <dialog> ⌘K Command Palette ---------------- */
  const cmdkDialog = document.getElementById("cmdk-dialog");
  const cmdkInput = document.getElementById("cmdk-input");
  const cmdkResults = document.getElementById("cmdk-results");

  const CMDK_ITEMS = [
    { label: "aetherloom", kind: "Projet", action: () => jumpToProject("aetherloom", "tab-git") },
    { label: "docnook", kind: "Projet", action: () => jumpToProject("docnook", "tab-git") },
    { label: "kijewoku", kind: "Projet", action: () => jumpToProject("kijewoku", "tab-git") },
    { label: "ARCHITECTURE.md", kind: "Doc", action: () => jumpToProject("aetherloom", "tab-docs") },
    { label: "MCP-PRIVACY-GUARD.md", kind: "Doc", action: () => jumpToProject("docnook", "tab-docs") },
    { label: "Tickets Kanban (⌘3)", kind: "Board", action: () => jumpToProject(currentProjectKey, "tab-tickets") },
    { label: "Grimoire & Tâches", kind: "Espace", action: () => jumpToProject(currentProjectKey, "tab-tasks") }
  ];

  function jumpToProject(projectKey, tabId) {
    currentProjectKey = projectKey;
    renderPlayground();
    const tab = document.getElementById(tabId);
    if (tab) activateTab(tab, false);
    cmdkDialog?.close();
    document.getElementById("playground")?.scrollIntoView();
  }

  function renderCmdkList() {
    if (!cmdkResults) return;
    const q = (cmdkInput?.value || "").trim().toLowerCase();
    const matches = CMDK_ITEMS.filter(
      (item) => item.label.toLowerCase().includes(q) || item.kind.toLowerCase().includes(q)
    );
    cmdkResults.innerHTML = "";
    for (const item of matches) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cmdk-item-btn";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = item.label;
      const kindSpan = document.createElement("span");
      kindSpan.className = "cmdk-kind";
      kindSpan.textContent = item.kind;
      btn.append(nameSpan, kindSpan);
      btn.addEventListener("click", item.action);
      li.append(btn);
      cmdkResults.append(li);
    }
  }

  function openCmdk() {
    if (!cmdkDialog) return;
    if (cmdkInput) cmdkInput.value = "";
    renderCmdkList();
    cmdkDialog.showModal();
    cmdkInput?.focus();
  }

  document.getElementById("open-cmdk-btn")?.addEventListener("click", openCmdk);
  document.getElementById("rail-open-cmdk")?.addEventListener("click", openCmdk);
  document.getElementById("cmdk-close")?.addEventListener("click", () => cmdkDialog?.close());
  cmdkInput?.addEventListener("input", renderCmdkList);

  cmdkDialog?.addEventListener("click", (event) => {
    if (event.target === cmdkDialog) cmdkDialog.close();
  });

  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (cmdkDialog?.open) {
        cmdkDialog.close();
      } else {
        openCmdk();
      }
    }
  });

  /* ---------------- Progressive Scroll Reveals ---------------- */
  if (
    "IntersectionObserver" in window &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    const revealEls = document.querySelectorAll(".reveal");
    revealEls.forEach((el) => el.classList.add("is-waiting"));
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.remove("is-waiting");
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12 }
    );
    revealEls.forEach((el) => observer.observe(el));
  }

  /* ---------------- Bilingual FR / EN Switch ---------------- */
  const HTML_KEYS = new Set(["heroLead", "faq3A", "faq4A"]);
  const langToggle = document.getElementById("lang-toggle");
  const langLabel = document.getElementById("lang-label");

  /* ---------------- OS Detection & Multi-Platform GitHub Releases ---------------- */
  function detectPlatform() {
    const raw = (
      navigator.userAgentData?.platform ||
      navigator.platform ||
      navigator.userAgent ||
      ""
    ).toLowerCase();
    if (raw.includes("win")) return "windows";
    if (raw.includes("linux") && !raw.includes("android")) return "linux";
    return "macos";
  }

  const OS_LABELS = {
    macos: "macOS",
    windows: "Windows",
    linux: "Linux"
  };

  const detectedOs = detectPlatform();
  const platformUrls = {
    macos: RELEASE_FALLBACK_URL,
    windows: RELEASE_FALLBACK_URL,
    linux: RELEASE_FALLBACK_URL
  };

  function renderReleaseCopy() {
    const dict = I18N[currentLang];
    const osName = OS_LABELS[detectedOs];
    const cta = document.getElementById("download-cta");
    const footerCta = document.getElementById("download-cta-footer");
    const ctaText = document.getElementById("download-cta-text");
    const ctaFooterText = document.getElementById("download-cta-footer-text");
    const releaseMeta = document.getElementById("release-meta");

    const label = latestVersion
      ? dict.ctaDownloadOsVersion.replace("{version}", latestVersion).replace("{os}", osName)
      : dict.ctaDownloadOs.replace("{os}", osName);

    if (ctaText) ctaText.textContent = label;
    if (ctaFooterText) ctaFooterText.textContent = label;
    if (cta) cta.href = platformUrls[detectedOs];
    if (footerCta) footerCta.href = platformUrls[detectedOs];

    if (releaseMeta) {
      releaseMeta.textContent = latestVersion
        ? dict.releaseMetaLoaded.replace("{version}", latestVersion)
        : dict.releaseMetaDefault;
    }

    for (const os of ["macos", "windows", "linux"]) {
      const link = document.getElementById(`dl-${os}`);
      if (!link) continue;
      link.href = platformUrls[os];
      if (os === detectedOs) {
        link.setAttribute("aria-current", "true");
      } else {
        link.removeAttribute("aria-current");
      }
    }
  }

  function setLanguage(lang, persist = true) {
    currentLang = lang === "en" ? "en" : "fr";
    const dict = I18N[currentLang];

    document.documentElement.lang = currentLang;
    document.title = dict.pageTitle;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc && dict.pageDescription) {
      metaDesc.setAttribute("content", dict.pageDescription);
    }

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (!key || !(key in dict)) return;
      if (HTML_KEYS.has(key)) {
        el.innerHTML = dict[key];
      } else {
        el.textContent = dict[key];
      }
    });

    document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
      const key = el.getAttribute("data-i18n-aria");
      if (key && key in dict) el.setAttribute("aria-label", dict[key]);
    });

    document.querySelectorAll("[data-i18n-alt]").forEach((el) => {
      const key = el.getAttribute("data-i18n-alt");
      if (key && key in dict) el.setAttribute("alt", dict[key]);
    });

    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const key = el.getAttribute("data-i18n-placeholder");
      if (key && key in dict) el.setAttribute("placeholder", dict[key]);
    });

    if (mascotSpeech) {
      mascotSpeech.textContent = dict.mascotQuotes[quoteIndex % dict.mascotQuotes.length];
    }

    if (langToggle) langToggle.setAttribute("aria-label", dict.langToggleAria);
    if (langLabel) langLabel.textContent = dict.langToggleText;

    renderReleaseCopy();
    renderPlayground();
    renderMcpState();
    renderGallery();
    requestAnimationFrame(() => {
      const active = tabs.find((t) => t.getAttribute("aria-selected") === "true");
      if (active) positionTabIndicator(active);
    });

    if (persist) {
      try {
        localStorage.setItem(STORAGE_LANG, currentLang);
      } catch {}
    }
  }

  function normalizeLang(value) {
    if (typeof value !== "string") return null;
    const lower = value.trim().toLowerCase();
    if (lower === "en" || lower.startsWith("en-")) return "en";
    if (lower === "fr" || lower.startsWith("fr-")) return "fr";
    return null;
  }

  function resolveInitialLanguage() {
    try {
      const paramLang = normalizeLang(new URLSearchParams(window.location.search).get("lang"));
      if (paramLang) return paramLang;
    } catch {}

    try {
      const savedLang = normalizeLang(localStorage.getItem(STORAGE_LANG));
      if (savedLang) return savedLang;
    } catch {}

    const browserLangs =
      Array.isArray(navigator.languages) && navigator.languages.length > 0
        ? navigator.languages
        : [navigator.language || ""];

    for (const candidate of browserLangs) {
      const matched = normalizeLang(candidate);
      if (matched) return matched;
    }

    return "en";
  }

  langToggle?.addEventListener("click", () => {
    const nextLang = currentLang === "fr" ? "en" : "fr";
    setLanguage(nextLang, true);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("lang")) {
        url.searchParams.set("lang", nextLang);
        window.history.replaceState(null, "", url.toString());
      }
    } catch {}
  });

  /* ---------------- Real App 3D Coverflow Gallery & Animated Lightbox ---------------- */
  const AUTOPLAY_MS = 5500;
  const GALLERY_SLIDES = [
    {
      id: "git",
      src: "assets/screenshots/git.png",
      webp: "assets/screenshots/git.webp",
      glow: "rgba(124, 58, 237, 0.36)",
      glow2: "rgba(236, 72, 153, 0.22)",
      fr: {
        label: "Git",
        title: "Git & multi-remotes",
        desc: "Diff lisible, commits IA, historique réorganisable et push simultané vers GitHub, GitLab et GitNook.",
        alt: "Interface Nooki — Client Git avec diff et push multi-remotes"
      },
      en: {
        label: "Git",
        title: "Git & multi-remotes",
        desc: "Readable diffs, AI-assisted commits, visual history organizer, and simultaneous push to GitHub, GitLab, and GitNook.",
        alt: "Nooki UI — Git client with diff and multi-remote push"
      }
    },
    {
      id: "tickets",
      src: "assets/screenshots/tickets.png",
      webp: "assets/screenshots/tickets.webp",
      glow: "rgba(245, 158, 11, 0.30)",
      glow2: "rgba(124, 58, 237, 0.24)",
      fr: {
        label: "Tickets Kanban",
        title: "Tickets Kanban & verrou agent MCP (⌘3)",
        desc: "Cinq colonnes avec limites WIP, création obligatoire dans le Backlog, sprint actif et verrouillage par les agents IA via le skill nooki-tickets.",
        alt: "Interface Nooki — Tableau Kanban à 5 colonnes avec ticket verrouillé par un agent MCP"
      },
      en: {
        label: "Kanban Tickets",
        title: "Kanban tickets & MCP agent lock (⌘3)",
        desc: "Five columns with WIP limits, Backlog-first creation, active sprint filter, and AI agent locking via the nooki-tickets skill.",
        alt: "Nooki UI — 5-column Kanban board with an MCP agent-locked ticket"
      }
    },
    {
      id: "docs",
      src: "assets/screenshots/docs.png",
      webp: "assets/screenshots/docs.webp",
      glow: "rgba(99, 102, 241, 0.26)",
      glow2: "rgba(20, 184, 166, 0.22)",
      fr: {
        label: "Docs (clair)",
        title: "Documentation vivante (mode clair)",
        desc: "Lecture et édition Markdown, callouts, tableaux, blocs de code, wikilinks et contrôle de fraîcheur par rapport au code.",
        alt: "Interface Nooki en mode clair — Documentation Markdown avec callout, tableau et bloc Rust"
      },
      en: {
        label: "Docs (light)",
        title: "Living documentation (light mode)",
        desc: "Markdown reading & editing, callouts, tables, code blocks, wikilinks, and freshness checks linked to source code.",
        alt: "Nooki UI in light mode — Markdown documentation with callout, table, and Rust block"
      }
    },
    {
      id: "terminal",
      src: "assets/screenshots/terminal.png",
      webp: "assets/screenshots/terminal.webp",
      glow: "rgba(56, 189, 248, 0.30)",
      glow2: "rgba(139, 92, 246, 0.24)",
      fr: {
        label: "Terminal",
        title: "Terminal PTY scindé (Tokyo Night · ⌘5)",
        desc: "Shell natif multi-onglets scindable (⌘D / ⌘⇧D), thèmes synchronisés, blocage OSC 52 et isolation stricte de l'IA et des secrets.",
        alt: "Interface Nooki en thème Tokyo Night — Terminal PTY scindé en deux volets"
      },
      en: {
        label: "Terminal",
        title: "Split PTY terminal (Tokyo Night · ⌘5)",
        desc: "Native multi-tab split shell (⌘D / ⌘⇧D), synced palettes, OSC 52 blocking, and strict isolation from AI and secrets.",
        alt: "Nooki UI in Tokyo Night theme — Side-by-side split PTY terminal"
      }
    },
    {
      id: "ssh",
      src: "assets/screenshots/ssh.png",
      webp: "assets/screenshots/ssh.webp",
      glow: "rgba(168, 85, 247, 0.32)",
      glow2: "rgba(14, 165, 233, 0.20)",
      fr: {
        label: "SSH / SFTP",
        title: "Explorateur SSH/SFTP façon Finder",
        desc: "Colonnes Miller, favoris distants, édition atomique, transferts avec reprise, monitoring systemd/Docker et Git distant durci.",
        alt: "Interface Nooki — Explorateur SSH/SFTP en colonnes Miller"
      },
      en: {
        label: "SSH / SFTP",
        title: "Finder-style SSH/SFTP explorer",
        desc: "Miller columns, pinned remote paths, atomic edits, resumable transfers, systemd/Docker monitoring, and hardened remote Git.",
        alt: "Nooki UI — SSH/SFTP explorer with Miller columns"
      }
    },
    {
      id: "grimoire",
      src: "assets/screenshots/grimoire.png",
      webp: "assets/screenshots/grimoire.webp",
      glow: "rgba(132, 204, 22, 0.26)",
      glow2: "rgba(16, 185, 129, 0.24)",
      fr: {
        label: "Grimoire",
        title: "Grimoire Markdown & tâches (Everforest)",
        desc: "Notes liées aux projets avec wikilinks, backlinks, checklists convertibles en tickets Kanban et 4 modes d'édition.",
        alt: "Interface Nooki en thème Everforest — Grimoire de notes Markdown avec checklists"
      },
      en: {
        label: "Grimoire",
        title: "Markdown Grimoire & tasks (Everforest)",
        desc: "Project-linked notes with wikilinks, backlinks, checklists promotable to Kanban tickets, and 4 editing modes.",
        alt: "Nooki UI in Everforest theme — Markdown Grimoire notebook with checklists"
      }
    },
    {
      id: "themes",
      src: "assets/screenshots/themes.png",
      webp: "assets/screenshots/themes.webp",
      glow: "rgba(236, 72, 153, 0.30)",
      glow2: "rgba(56, 189, 248, 0.22)",
      fr: {
        label: "24 thèmes",
        title: "24 thèmes clair/sombre & icônes",
        desc: "Aperçu en direct de palettes Classiques, Dev et Fun, synchronisées avec xterm et Mermaid, plus 6 icônes d'application dynamiques.",
        alt: "Interface Nooki — Paramètres Apparence avec 24 thèmes clair et sombre"
      },
      en: {
        label: "24 themes",
        title: "24 light/dark themes & app icons",
        desc: "Live preview of Classic, Dev, and Fun palettes synced with xterm and Mermaid, plus 6 dynamic app icons.",
        alt: "Nooki UI — Appearance settings displaying 24 light and dark themes"
      }
    }
  ];

  let activeSlideIndex = 0;
  let userPaused = false;
  let galleryHovered = false;
  let galleryFocused = false;
  let galleryInView = false;
  let isDragging = false;
  let dragSuppressedClick = false;
  let autoplayTimer = null;
  let slideEls = [];
  let tabEls = [];
  let thumbEls = [];
  const preloadedWebp = new Set();

  const galleryShell = document.getElementById("gallery-shell");
  const galleryTabsEl = document.getElementById("gallery-tabs");
  const galleryThumbsEl = document.getElementById("gallery-thumbs");
  const coverflowViewport = document.getElementById("coverflow-viewport");
  const coverflowTrack = document.getElementById("coverflow-track");
  const galleryPlayBtn = document.getElementById("gallery-play-btn");
  const galleryCaptionText = document.getElementById("gallery-caption-text");
  const galleryCaptionTitle = document.getElementById("gallery-caption-title");
  const galleryCaptionDesc = document.getElementById("gallery-caption-desc");
  const galleryCounter = document.getElementById("gallery-counter");
  const lightboxDialog = document.getElementById("gallery-lightbox");
  const lightboxWebp = document.getElementById("lightbox-webp");
  const lightboxImg = document.getElementById("lightbox-img");
  const lightboxTitle = document.getElementById("lightbox-title");
  const lightboxDesc = document.getElementById("lightbox-desc");
  const lightboxCounter = document.getElementById("lightbox-counter");

  // Top-layer exit animation detection (per Modern Web Guidance)
  let supportsDisplayTransition;
  function canTransitionDisplay() {
    if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
    if (!window.CSS?.supports?.("transition-behavior", "allow-discrete") || !document.body) {
      return false;
    }
    const probe = document.createElement("div");
    probe.style.cssText = "transition: display 1s allow-discrete !important; display: block;";
    document.body.appendChild(probe);
    getComputedStyle(probe).display;
    probe.style.display = "none";
    supportsDisplayTransition = getComputedStyle(probe).display === "block";
    probe.remove();
    return supportsDisplayTransition;
  }

  function supportsTopLayerExit() {
    return Boolean(window.CSS?.supports?.("overlay", "auto") && canTransitionDisplay());
  }

  async function closeTopLayer(dialog) {
    if (!dialog || !dialog.open) return;
    if (!supportsTopLayerExit()) {
      dialog.setAttribute("data-closing", "");
      const animations = typeof dialog.getAnimations === "function"
        ? dialog.getAnimations({ subtree: true })
        : [];
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, 420))
        ]);
      }
      if (!dialog.hasAttribute("data-closing")) return;
      dialog.removeAttribute("data-closing");
    }
    dialog.close();
    syncAutoplay();
  }

  function getRelativePos(idx) {
    const len = GALLERY_SLIDES.length;
    let delta = (idx - activeSlideIndex) % len;
    if (delta > len / 2) delta -= len;
    if (delta < -len / 2) delta += len;
    if (delta >= -2 && delta <= 2) return String(delta);
    return "hidden";
  }

  function preloadNeighborSlide() {
    if (!galleryInView || typeof Image !== "function") return;
    const nextIdx = (activeSlideIndex + 1) % GALLERY_SLIDES.length;
    const url = GALLERY_SLIDES[nextIdx].webp;
    if (preloadedWebp.has(url)) return;
    preloadedWebp.add(url);
    const img = new Image();
    img.src = url;
  }

  function isAutoplayPaused() {
    return (
      userPaused ||
      galleryHovered ||
      galleryFocused ||
      isDragging ||
      !galleryInView ||
      document.hidden ||
      Boolean(lightboxDialog?.open) ||
      !prefersMotion()
    );
  }

  function restartProgressBar() {
    tabEls.forEach((tab, idx) => {
      const bar = tab.querySelector(".gallery-tab-progress");
      if (!bar) return;
      bar.classList.remove("is-running");
      if (idx === activeSlideIndex && !userPaused && prefersMotion()) {
        void bar.offsetWidth;
        bar.classList.add("is-running");
      }
    });
  }

  function syncAutoplay() {
    if (autoplayTimer) {
      clearTimeout(autoplayTimer);
      autoplayTimer = null;
    }
    const paused = isAutoplayPaused();
    galleryShell?.classList.toggle("is-paused", paused);
    if (galleryPlayBtn) {
      galleryPlayBtn.setAttribute("aria-pressed", String(userPaused));
      galleryPlayBtn.setAttribute(
        "aria-label",
        userPaused ? I18N[currentLang].galleryPlay : I18N[currentLang].galleryPause
      );
    }
    if (!paused) {
      autoplayTimer = setTimeout(() => {
        setGallerySlide(activeSlideIndex + 1, { animateCaption: true });
      }, AUTOPLAY_MS);
    }
  }

  function mountGalleryOnce() {
    if (!coverflowTrack || !galleryTabsEl || !galleryThumbsEl || slideEls.length > 0) return;

    GALLERY_SLIDES.forEach((item, idx) => {
      // Coverflow slide card
      const card = document.createElement("button");
      card.type = "button";
      card.className = "coverflow-slide";
      card.dataset.index = String(idx);

      const chrome = document.createElement("span");
      chrome.className = "coverflow-chrome";
      chrome.setAttribute("aria-hidden", "true");
      const dots = document.createElement("span");
      dots.className = "coverflow-dots";
      dots.innerHTML = "<span></span><span></span><span></span>";
      const chromeLabel = document.createElement("span");
      chromeLabel.className = "coverflow-chrome-label";
      chrome.append(dots, chromeLabel);

      const media = document.createElement("span");
      media.className = "coverflow-media";
      const picture = document.createElement("picture");
      const source = document.createElement("source");
      source.srcset = item.webp;
      source.type = "image/webp";
      const img = document.createElement("img");
      img.src = item.src;
      img.width = 1680;
      img.height = 1050;
      img.decoding = "async";
      img.loading = idx <= 1 || idx === GALLERY_SLIDES.length - 1 ? "eager" : "lazy";
      picture.append(source, img);

      const zoomPill = document.createElement("span");
      zoomPill.className = "gallery-zoom-pill";
      zoomPill.setAttribute("aria-hidden", "true");
      zoomPill.innerHTML =
        '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.3-4.3"></path><path d="M11 8v6"></path><path d="M8 11h6"></path></svg><span class="zoom-label"></span>';
      media.append(picture, zoomPill);

      card.append(chrome, media);
      card.addEventListener("click", () => {
        if (dragSuppressedClick) {
          dragSuppressedClick = false;
          return;
        }
        if (idx === activeSlideIndex) {
          openLightbox();
        } else {
          setGallerySlide(idx, { animateCaption: true });
        }
      });
      coverflowTrack.append(card);
      slideEls.push(card);

      // Tab pill with embedded progress bar
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "gallery-tab";
      tab.setAttribute("role", "tab");
      const labelSpan = document.createElement("span");
      labelSpan.className = "gallery-tab-label";
      const progress = document.createElement("span");
      progress.className = "gallery-tab-progress";
      progress.setAttribute("aria-hidden", "true");
      tab.append(labelSpan, progress);
      tab.addEventListener("click", () => setGallerySlide(idx, { animateCaption: true }));
      galleryTabsEl.append(tab);
      tabEls.push(tab);

      // Thumbnail
      const thumb = document.createElement("button");
      thumb.type = "button";
      thumb.className = "gallery-thumb";
      const tPic = document.createElement("picture");
      const tSrc = document.createElement("source");
      tSrc.srcset = item.webp;
      tSrc.type = "image/webp";
      const tImg = document.createElement("img");
      tImg.src = item.src;
      tImg.alt = "";
      tImg.width = 1680;
      tImg.height = 1050;
      tImg.loading = "lazy";
      tImg.decoding = "async";
      tPic.append(tSrc, tImg);
      thumb.append(tPic);
      thumb.addEventListener("click", () => setGallerySlide(idx, { animateCaption: true }));
      galleryThumbsEl.append(thumb);
      thumbEls.push(thumb);
    });
  }

  function openLightbox() {
    renderGallery();
    if (lightboxDialog && typeof lightboxDialog.showModal === "function") {
      lightboxDialog.removeAttribute("data-closing");
      lightboxDialog.showModal();
      syncAutoplay();
    }
  }

  function setGallerySlide(idx, { animateCaption = false } = {}) {
    activeSlideIndex = ((idx % GALLERY_SLIDES.length) + GALLERY_SLIDES.length) % GALLERY_SLIDES.length;
    renderGallery({ animateCaption });
    restartProgressBar();
    syncAutoplay();
    preloadNeighborSlide();
  }

  function renderGallery({ animateCaption = false } = {}) {
    mountGalleryOnce();
    if (!coverflowTrack) return;

    const slide = GALLERY_SLIDES[activeSlideIndex];
    const copy = slide[currentLang];
    const counterText = `${activeSlideIndex + 1} / ${GALLERY_SLIDES.length}`;

    if (galleryShell) {
      galleryShell.style.setProperty("--slide-glow", slide.glow);
      galleryShell.style.setProperty("--slide-glow-2", slide.glow2);
    }

    if (galleryCaptionTitle) galleryCaptionTitle.textContent = copy.title;
    if (galleryCaptionDesc) galleryCaptionDesc.textContent = copy.desc;
    if (galleryCounter) galleryCounter.textContent = counterText;
    if (animateCaption && galleryCaptionText && prefersMotion()) {
      galleryCaptionText.classList.remove("is-switching");
      void galleryCaptionText.offsetWidth;
      galleryCaptionText.classList.add("is-switching");
    }

    if (lightboxWebp) lightboxWebp.setAttribute("srcset", slide.webp);
    if (lightboxImg) {
      lightboxImg.src = slide.src;
      lightboxImg.alt = copy.alt;
    }
    if (lightboxTitle) lightboxTitle.textContent = copy.title;
    if (lightboxDesc) lightboxDesc.textContent = copy.desc;
    if (lightboxCounter) lightboxCounter.textContent = counterText;

    GALLERY_SLIDES.forEach((item, idx) => {
      const itemCopy = item[currentLang];
      const isActive = idx === activeSlideIndex;

      const card = slideEls[idx];
      if (card) {
        const pos = getRelativePos(idx);
        card.setAttribute("data-pos", pos);
        card.setAttribute(
          "aria-label",
          isActive ? `${I18N[currentLang].galleryZoom}: ${itemCopy.title}` : itemCopy.title
        );
        card.tabIndex = pos === "0" || pos === "-1" || pos === "1" ? 0 : -1;
        const chromeLabel = card.querySelector(".coverflow-chrome-label");
        if (chromeLabel) chromeLabel.textContent = itemCopy.title;
        const img = card.querySelector("img");
        if (img) img.alt = isActive ? itemCopy.alt : "";
        const zoomLabel = card.querySelector(".zoom-label");
        if (zoomLabel) zoomLabel.textContent = I18N[currentLang].galleryZoomShort;
      }

      const tab = tabEls[idx];
      if (tab) {
        tab.setAttribute("aria-selected", String(isActive));
        const labelSpan = tab.querySelector(".gallery-tab-label");
        if (labelSpan) labelSpan.textContent = itemCopy.label;
      }

      const thumb = thumbEls[idx];
      if (thumb) {
        thumb.setAttribute("aria-label", itemCopy.title);
        if (isActive) thumb.setAttribute("aria-current", "true");
        else thumb.removeAttribute("aria-current");
      }
    });

    if (galleryPlayBtn) {
      galleryPlayBtn.setAttribute("aria-pressed", String(userPaused));
      galleryPlayBtn.setAttribute(
        "aria-label",
        userPaused ? I18N[currentLang].galleryPlay : I18N[currentLang].galleryPause
      );
    }
  }

  document.getElementById("gallery-prev-btn")?.addEventListener("click", () => setGallerySlide(activeSlideIndex - 1, { animateCaption: true }));
  document.getElementById("gallery-next-btn")?.addEventListener("click", () => setGallerySlide(activeSlideIndex + 1, { animateCaption: true }));
  document.getElementById("lightbox-prev")?.addEventListener("click", () => setGallerySlide(activeSlideIndex - 1, { animateCaption: true }));
  document.getElementById("lightbox-next")?.addEventListener("click", () => setGallerySlide(activeSlideIndex + 1, { animateCaption: true }));
  document.getElementById("lightbox-close")?.addEventListener("click", () => void closeTopLayer(lightboxDialog));

  galleryPlayBtn?.addEventListener("click", () => {
    userPaused = !userPaused;
    restartProgressBar();
    syncAutoplay();
  });

  galleryShell?.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") {
      galleryHovered = true;
      syncAutoplay();
    }
  });
  galleryShell?.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse") {
      galleryHovered = false;
      syncAutoplay();
    }
  });
  galleryShell?.addEventListener("focusin", () => {
    galleryFocused = true;
    syncAutoplay();
  });
  galleryShell?.addEventListener("focusout", (event) => {
    if (!galleryShell.contains(event.relatedTarget)) {
      galleryFocused = false;
      syncAutoplay();
    }
  });

  document.addEventListener("visibilitychange", syncAutoplay);

  if (galleryShell && "IntersectionObserver" in window) {
    const galleryObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          galleryInView = entry.isIntersecting;
          if (galleryInView) {
            preloadNeighborSlide();
            restartProgressBar();
          }
          syncAutoplay();
        }
      },
      { threshold: 0.25 }
    );
    galleryObserver.observe(galleryShell);
  } else {
    galleryInView = true;
  }

  // Pointer drag / swipe for 3D Coverflow
  if (coverflowViewport) {
    let startX = 0;
    let startY = 0;
    let deltaX = 0;
    let startTime = 0;
    let axisLocked = false;
    let activePointerId = null;
    let rafDrag = 0;

    const flushDrag = () => {
      rafDrag = 0;
      coverflowViewport.style.setProperty("--drag-x", `${deltaX.toFixed(1)}px`);
    };

    const endDrag = () => {
      if (activePointerId === null) return;
      const elapsed = Math.max(1, Date.now() - startTime);
      const velocity = Math.abs(deltaX) / elapsed;
      const moved = axisLocked;
      const finalDx = deltaX;

      activePointerId = null;
      isDragging = false;
      axisLocked = false;
      deltaX = 0;
      if (rafDrag) {
        cancelAnimationFrame(rafDrag);
        rafDrag = 0;
      }
      coverflowViewport.classList.remove("is-dragging");
      coverflowViewport.style.setProperty("--drag-x", "0px");

      if (moved && (Math.abs(finalDx) > 52 || velocity > 0.45)) {
        dragSuppressedClick = true;
        setGallerySlide(finalDx < 0 ? activeSlideIndex + 1 : activeSlideIndex - 1, {
          animateCaption: true
        });
      } else {
        if (moved) dragSuppressedClick = true;
        syncAutoplay();
      }
    };

    coverflowViewport.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      startX = event.clientX;
      startY = event.clientY;
      deltaX = 0;
      startTime = Date.now();
      axisLocked = false;
      dragSuppressedClick = false;
      activePointerId = event.pointerId;
      isDragging = true;
      syncAutoplay();
    });

    coverflowViewport.addEventListener("pointermove", (event) => {
      if (event.pointerId !== activePointerId) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (!axisLocked) {
        if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
          axisLocked = true;
          coverflowViewport.classList.add("is-dragging");
          try { coverflowViewport.setPointerCapture(event.pointerId); } catch {}
        } else if (Math.abs(dy) > 12) {
          endDrag();
          return;
        }
      }
      if (axisLocked) {
        deltaX = Math.max(-240, Math.min(240, dx));
        if (!rafDrag) rafDrag = requestAnimationFrame(flushDrag);
      }
    });

    coverflowViewport.addEventListener("pointerup", endDrag);
    coverflowViewport.addEventListener("pointercancel", endDrag);
  }

  // Lightbox top-layer cancel, backdrop dismiss, and touch swipe
  lightboxDialog?.addEventListener("cancel", (event) => {
    event.preventDefault();
    void closeTopLayer(lightboxDialog);
  });

  lightboxDialog?.addEventListener("click", (event) => {
    if (event.target === lightboxDialog) void closeTopLayer(lightboxDialog);
  });

  lightboxDialog?.addEventListener("close", syncAutoplay);

  const lightboxBody = lightboxDialog?.querySelector(".lightbox-body");
  if (lightboxBody) {
    let lbStartX = 0;
    lightboxBody.addEventListener("pointerdown", (event) => {
      lbStartX = event.clientX;
    });
    lightboxBody.addEventListener("pointerup", (event) => {
      const dx = event.clientX - lbStartX;
      if (Math.abs(dx) > 54) {
        setGallerySlide(dx < 0 ? activeSlideIndex + 1 : activeSlideIndex - 1, {
          animateCaption: true
        });
      }
    });
  }

  const handleGalleryKeys = (event) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setGallerySlide(activeSlideIndex - 1, { animateCaption: true });
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setGallerySlide(activeSlideIndex + 1, { animateCaption: true });
    }
  };
  galleryShell?.addEventListener("keydown", handleGalleryKeys);
  lightboxDialog?.addEventListener("keydown", handleGalleryKeys);

  /* ---------------- Desktop-only Tactile Bento Spotlight, Micro-Tilt & Magnetic CTAs ---------------- */
  document.querySelectorAll(".bento-card").forEach((card, idx) => {
    card.style.setProperty("--stagger", String(idx % 6));
  });

  const hasFinePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (hasFinePointer && prefersMotion()) {
    document.querySelectorAll(".bento-card").forEach((card) => {
      let rafId = 0;
      let lastEvent = null;
      const update = () => {
        rafId = 0;
        if (!lastEvent) return;
        const rect = card.getBoundingClientRect();
        const x = lastEvent.clientX - rect.left;
        const y = lastEvent.clientY - rect.top;
        const nx = (x / Math.max(1, rect.width)) - 0.5;
        const ny = (y / Math.max(1, rect.height)) - 0.5;
        card.style.setProperty("--mx", `${x.toFixed(1)}px`);
        card.style.setProperty("--my", `${y.toFixed(1)}px`);
        card.style.setProperty("--ty", `${(nx * 4.5).toFixed(2)}deg`);
        card.style.setProperty("--tx", `${(-ny * 4.5).toFixed(2)}deg`);
      };
      card.addEventListener("pointermove", (event) => {
        lastEvent = event;
        if (!rafId) rafId = requestAnimationFrame(update);
      });
      card.addEventListener("pointerleave", () => {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        card.style.setProperty("--tx", "0deg");
        card.style.setProperty("--ty", "0deg");
      });
    });

    document.querySelectorAll("[data-magnetic]").forEach((btn) => {
      btn.addEventListener("pointermove", (event) => {
        const rect = btn.getBoundingClientRect();
        const dx = ((event.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 12;
        const dy = ((event.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 9;
        btn.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
      });
      btn.addEventListener("pointerleave", () => {
        btn.style.transform = "";
      });
    });
  }

  const initialLang = resolveInitialLanguage();
  if (initialLang !== currentLang) {
    setLanguage(initialLang, false);
  } else {
    renderReleaseCopy();
    renderPlayground();
    renderMcpState();
    renderGallery();
  }
  restartProgressBar();
  syncAutoplay();

  /* ---------------- Dynamic GitHub Latest Release CTA ---------------- */
  async function fetchLatestRelease() {
    try {
      const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { Accept: "application/vnd.github+json" }
      });
      if (!response.ok) return;
      const release = await response.json();
      if (!release || typeof release.tag_name !== "string") return;

      latestVersion = release.tag_name;
      const fallback = release.html_url || RELEASE_FALLBACK_URL;
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const findAsset = (pred) => assets.find((a) => typeof a.name === "string" && pred(a.name));

      const macAsset =
        findAsset((n) => n.endsWith(".dmg")) ??
        findAsset((n) => n.endsWith(".app.tar.gz"));
      const winAsset =
        findAsset((n) => n.endsWith("-setup.exe")) ??
        findAsset((n) => n.endsWith(".msi")) ??
        findAsset((n) => n.endsWith(".exe"));
      const linuxAsset =
        findAsset((n) => n.endsWith(".AppImage")) ??
        findAsset((n) => n.endsWith(".deb")) ??
        findAsset((n) => n.endsWith(".rpm"));

      platformUrls.macos = macAsset?.browser_download_url || fallback;
      platformUrls.windows = winAsset?.browser_download_url || fallback;
      platformUrls.linux = linuxAsset?.browser_download_url || fallback;

      renderReleaseCopy();
    } catch {}
  }

  fetchLatestRelease();
})();
