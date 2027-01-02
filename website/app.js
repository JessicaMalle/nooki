(() => {
  "use strict";

  const REPO = "JessicaMalle/nooki";
  const RELEASE_FALLBACK_URL = `https://github.com/${REPO}/releases/latest`;
  const STORAGE_THEME = "nooki-color-scheme";
  const STORAGE_PRESET = "nooki-site-preset";
  const STORAGE_LANG = "nooki-lang";
  const AUTOPLAY_MS = 5500;

  const PRESET_META = {
    nooki: { label: "Nooki Violet" },
    tokyo: { label: "Tokyo Night" },
    everforest: { label: "Everforest" },
    dracula: { label: "Dracula" },
    sakura: { label: "Sakura" },
    matcha: { label: "Matcha" }
  };

  const I18N = {
    fr: {
      pageTitle: "Nooki — Git, Tickets Kanban, Terminal, SSH/SFTP, Docs & Notes dans un seul cocon local",
      pageDescription:
        "Arrête de jongler entre 7 outils au quotidien. Nooki réunit Git, tableau Kanban, terminal intégré, explorateur SSH/SFTP façon Finder, documentation, 24 thèmes, grimoire de notes et serveur MCP local dans une app native pour macOS, Windows et Linux.",
      skip: "Aller au contenu principal",
      navLabel: "Navigation principale",
      navShowcase: "Aperçus",
      navFeatures: "Fonctionnalités",
      navThemes: "Thèmes",
      navFaq: "FAQ",
      cmdkOpenAria: "Rechercher dans Nooki (⌘K)",
      cmdkBtnLabel: "Rechercher…",
      langToggleAria: "Passer le site en anglais",
      langToggleText: "EN",
      themeToDark: "Passer en mode sombre",
      themeToLight: "Passer en mode clair",
      heroEyebrow: "macOS · Windows · Linux · Open-source · Rust + Tauri",
      heroTitleStart: "Arrête de jongler entre",
      heroTitleAccent: "7 outils",
      heroTitleEnd: ".",
      heroLead:
        "<strong>Nooki</strong> réunit Git, Kanban, terminal, SSH/SFTP, documentation, 24 thèmes et serveur MCP local dans une app native rapide — 100\u00a0% sur disque, sans compte ni abonnement.",
      ctaDownloadOs: "Télécharger pour {os}",
      ctaDownloadOsVersion: "Télécharger Nooki {version} ({os})",
      ctaExplore: "Explorer les 7 vues",
      releaseMetaDefault: "Gratuit · Open-source · Local-first",
      releaseMetaLoaded: "Version {version} · Gratuit & open-source · Local-first",
      platformLinksAria: "Téléchargements par plateforme",
      mascotBoopAria: "Cliquer sur Nooki pour afficher une astuce",
      mascotQuotes: [
        "macOS · Windows · Linux · Open-source · Rust + Tauri",
        "Clique une pastille dans la carte « 24 thèmes » pour recolorer le site !",
        "Glisse ou utilise ← / → pour parcourir les 7 vraies vues de l'app.",
        "Terminal PTY scindé (⌘5 / ⌘D), strictement isolé de l'IA.",
        "Appuie sur ⌘K pour sauter vers n'importe quelle vue ou thème."
      ],
      galleryCarouselAria: "Vues réelles de l'application Nooki",
      galleryTabsAria: "Vues de l'application",
      galleryZoom: "Agrandir la capture en plein écran",
      galleryZoomShort: "Plein écran",
      galleryPrev: "Capture précédente",
      galleryNext: "Capture suivante",
      galleryClose: "Fermer l'aperçu",
      galleryPause: "Mettre en pause le défilement",
      galleryPlay: "Reprendre le défilement",
      pillarsKicker: "Conçu pour durer",
      pillarsTitle: "Huit briques. Zéro superflu.",
      pillarsIntro:
        "Pensées pour fonctionner ensemble — sur disque, sans format propriétaire.",
      p1Title: "Git intégré dès le premier projet",
      p1Desc: "Recherche tes dépôts GitHub ou GitNook par nom ou propriétaire. Clone le bon projet, consulte les différences et publie sur plusieurs serveurs.",
      p2Title: "Docs & recherche ⌘K",
      p2Desc: "Markdown vivant, liens vérifiés et score de fraîcheur face au code.",
      pTerminalTitle: "Multi-vues & Étage Terminal",
      pTerminalDesc: "Scinde Docs, Git et Kanban (⌥+clic), ouvre l'Étage Terminal (⌃`) et choisis zsh ou bash par onglet.",
      pTicketsTitle: "Kanban & Collaboration Équipe (⌘3 / ⌘7)",
      pTicketsDesc: "Tableau local ou partagé en temps réel, portail Web client auto-hébergé, rôles simples et verrou agent MCP.",
      pSshTitle: "Explorateur SSH/SFTP façon Finder",
      pSshDesc: "Colonnes Miller, édition atomique, transferts avec reprise, Docker, systemd, tunnels et Git distant durci.",
      p3Title: "Grimoire & fenêtres",
      p3Desc: "Notes et tâches convertibles en tickets, groupes façon Discord et multi-fenêtres.",
      pThemesTitle: "24 thèmes — teste en direct",
      pThemesDesc: "Clique une pastille pour recolorer tout le site instantanément.",
      liveThemesAria: "Tester un thème en direct",
      p4Title: "MCP local & garde-fou vie privée",
      p4Desc: "Branche Claude, Cursor, Codex ou Antigravity au RepoMap AST et aux tickets. Carnets privés bloqués.",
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
      faq1A: "Oui. Nooki est gratuit, open-source et fonctionne entièrement en local sur l'ordinateur. Aucun compte à créer et aucune télémétrie envoyée.",
      faq2Q: "Sur quels systèmes fonctionne Nooki ?",
      faq2A: "Nooki est disponible sur macOS (Apple Silicon), Windows (x64) et Linux (AppImage, .deb et .rpm), avec mises à jour automatiques intégrées.",
      faqSetupQ: "Faut-il installer Git ou GitHub CLI ?",
      faqSetupA: "Git est inclus sur les trois plateformes. Choisis Dev Studio ou Suite Complète pour ouvrir, créer ou cloner un projet. Tu peux passer cette étape et retrouver l’assistant de clonage dans « Ajouter un projet ». GitHub CLI est facultatif.",
      faqGithubQ: "Comment retrouver mes dépôts GitHub ?",
      faqGithubA: "Dans « Ajouter un projet → Cloner », choisis GitHub et confirme ton compte GitHub CLI, un identifiant Git ou un jeton personnel. La version 0.8.0 ne propose pas encore la connexion GitHub par navigateur. Recherche ensuite le nom du dépôt ou de son propriétaire, puis choisis le dossier de destination.",
      faqGitnookQ: "Nooki héberge-t-il mes dépôts GitNook ?",
      faqGitnookA: "Non. GitNook est exclusivement auto-hébergé. Indique l’adresse HTTPS de ton serveur ou de celui de ton équipe. Le serveur contrôle les accès aux dépôts privés. Pour te connecter par navigateur, installe la mise à jour serveur. Un jeton personnel fonctionne aussi sur les anciennes instances.",
      faq3Q: "Est-ce que Nooki modifie mes dépôts Git existants ?",
      faq3A: "Non. Nooki utilise Git normalement et stocke ses propres préférences dans <code>~/.config/nooki/</code> avec sauvegarde automatique avant chaque évolution de schéma.",
      faq4Q: "Comment fonctionne l'intégration avec les agents IA (MCP) ?",
      faq4A: "Nooki inclut une CLI (<code>nooki</code> / <code>docnook</code>) avec un serveur MCP local de 17 outils (RepoMap AST, capteurs DocNook, tâches et 8 outils Kanban comme <code>claim_ticket</code> / <code>complete_ticket</code>) plus le skill <code>nooki-tickets</code> installable en 1 clic, tout en bloquant les espaces marqués privés.",
      footerTagline: "Nooki — Un cocon local pour les projets.",
      footerNavLabel: "Liens utiles",
      footerGuide: "Premiers pas",
      footerReleases: "Versions",
      footerIssues: "Signaler un bug",
      finalTitle: "Prêt·e à retrouver le calme dans tes projets ?",
      finalDesc: "Git est inclus. Ouvre ton premier projet sur macOS, Windows ou Linux, même sans compte.",
      ctaGithub: "Voir sur GitHub",
      cmdkTitle: "Recherche rapide Nooki",
      cmdkInputLabel: "Rechercher dans Nooki",
      cmdkPlaceholder: "Tape une vue, un thème ou une action…",
      cmdkClose: "Fermer",
      presetAnnounce: "Thème du site changé vers {name}."
    },
    en: {
      pageTitle: "Nooki — Git, Kanban Tickets, Terminal, SSH/SFTP, Docs & Notes in one local studio",
      pageDescription:
        "Stop juggling 7 apps every day. Nooki brings Git, a local Kanban board, integrated terminal, Finder-style SSH/SFTP explorer, Markdown docs, 24 themes, Grimoire notes, and a local MCP server into one fast native app for macOS, Windows & Linux.",
      skip: "Skip to main content",
      navLabel: "Primary navigation",
      navShowcase: "Showcase",
      navFeatures: "Features",
      navThemes: "Themes",
      navFaq: "FAQ",
      cmdkOpenAria: "Search in Nooki (⌘K)",
      cmdkBtnLabel: "Search…",
      langToggleAria: "Switch site to French",
      langToggleText: "FR",
      themeToDark: "Switch to dark theme",
      themeToLight: "Switch to light theme",
      heroEyebrow: "macOS · Windows · Linux · Open-source · Rust + Tauri",
      heroTitleStart: "Stop juggling",
      heroTitleAccent: "7 apps",
      heroTitleEnd: ".",
      heroLead:
        "<strong>Nooki</strong> unites Git, Kanban, terminal, SSH/SFTP, documentation, 24 themes, and a local MCP server in one fast native app — 100% on disk, no account and no subscription.",
      ctaDownloadOs: "Download for {os}",
      ctaDownloadOsVersion: "Download Nooki {version} ({os})",
      ctaExplore: "Explore all 7 views",
      releaseMetaDefault: "Free · Open-source · Local-first",
      releaseMetaLoaded: "Version {version} · Free & open-source · Local-first",
      platformLinksAria: "Downloads by platform",
      mascotBoopAria: "Click Nooki to cycle tips",
      mascotQuotes: [
        "macOS · Windows · Linux · Open-source · Rust + Tauri",
        "Click a swatch in the 24 themes card to recolor this whole page live!",
        "Swipe or press ← / → to browse all 7 real app views.",
        "Split PTY terminal (⌘5 / ⌘D), strictly isolated from AI.",
        "Press ⌘K to jump to any view or live theme."
      ],
      galleryCarouselAria: "Real views of the Nooki desktop app",
      galleryTabsAria: "Application views",
      galleryZoom: "Enlarge screenshot fullscreen",
      galleryZoomShort: "Fullscreen",
      galleryPrev: "Previous screenshot",
      galleryNext: "Next screenshot",
      galleryClose: "Close preview",
      galleryPause: "Pause slideshow",
      galleryPlay: "Resume slideshow",
      pillarsKicker: "Built to last",
      pillarsTitle: "Eight blocks. Zero bloat.",
      pillarsIntro: "Designed to work together — directly on disk, no vendor lock-in.",
      p1Title: "Built-in Git from your first project",
      p1Desc: "Search GitHub or GitNook by owner or repository name. Clone your project, review diffs and push to multiple remotes.",
      p2Title: "Docs & instant ⌘K search",
      p2Desc: "Living Markdown, verified internal links, and code freshness scoring.",
      pTerminalTitle: "Multi-view splits & Terminal dock",
      pTerminalDesc: "Split Docs, Git, and Kanban side by side (⌥+click), toggle the bottom terminal dock (⌃`), and pick zsh or bash per tab.",
      pTicketsTitle: "Kanban & Team Collaboration (⌘3 / ⌘7)",
      pTicketsDesc: "Local or real-time shared board, self-hosted Web client portal, role presets, and MCP agent lock.",
      pSshTitle: "Finder-style SSH/SFTP explorer",
      pSshDesc: "Miller columns, atomic edits, resumable transfers, Docker, systemd, tunnels, and hardened remote Git.",
      p3Title: "Grimoire & windows",
      p3Desc: "Notes & checklists promotable to tickets, Discord-style groups, and multi-window sync.",
      pThemesTitle: "24 themes — try live",
      pThemesDesc: "Click any swatch to recolor this entire site instantly.",
      liveThemesAria: "Try a live theme",
      p4Title: "Local MCP & privacy guard",
      p4Desc: "Connect Claude, Cursor, Codex, or Antigravity to the AST RepoMap and tickets. Private notes stay blocked.",
      mcpLocked: "Personal Journal: Private 🔒 (blocked for AI)",
      mcpUnlocked: "Project Docs: MCP Shared ✓ (readable by AI)",
      promiseKicker: "Peace of mind",
      promiseTitle: "Your files stay yours. Period.",
      promiseDesc:
        "Nooki reads and writes directly to your Git repos and Markdown files on disk. Stop using Nooki tomorrow and 100% of your work stays intact and portable.",
      statFree: "Free & open-source",
      statAccount: "Accounts required",
      statRust: "Native & light (Tauri v2)",
      faqKicker: "Quick answers",
      faqTitle: "Frequently asked questions",
      faq1Q: "Is Nooki really free with no account required?",
      faq1A: "Yes. Nooki is free, open-source, and runs 100% locally. No sign-up, no subscription, and no telemetry.",
      faq2Q: "Which platforms does Nooki support?",
      faq2A: "Nooki ships for macOS (Apple Silicon), Windows (x64), and Linux (AppImage, .deb, and .rpm) with built-in automatic updates.",
      faqSetupQ: "Do I need to install Git or GitHub CLI?",
      faqSetupA: "Git is included on all three platforms. Choose Dev Studio or Suite Complète to open, create or clone a project. You can skip this step and return through Add project. GitHub CLI is optional.",
      faqGithubQ: "How do I find my GitHub repositories?",
      faqGithubA: "Under Add project → Clone, select GitHub and confirm a GitHub CLI account, a saved Git credential or a personal token. GitHub browser sign-in is unavailable in 0.8.0. Search by owner or repository name, then choose a local folder.",
      faqGitnookQ: "Does Nooki host my GitNook repositories?",
      faqGitnookA: "No. GitNook is self-hosted only. Enter the HTTPS address of your own server or your team’s instance. That server controls access to private repositories. Browser pairing requires the server update. Older instances accept a personal token.",
      faq3Q: "Does Nooki alter my existing Git repositories?",
      faq3A: "No. Nooki uses standard Git and stores its own preferences in <code>~/.config/nooki/</code> with automatic backups before any schema migration.",
      faq4Q: "How does AI agent integration (MCP) work?",
      faq4A: "Nooki includes a CLI (<code>nooki</code> / <code>docnook</code>) with a 17-tool local MCP server (AST RepoMap, DocNook sensors, tasks, and 8 Kanban tools like <code>claim_ticket</code> / <code>complete_ticket</code>) plus the 1-click <code>nooki-tickets</code> skill, while blocking private spaces.",
      footerTagline: "Nooki — A local home for your projects.",
      footerNavLabel: "Useful links",
      footerGuide: "Getting started",
      footerReleases: "Releases",
      footerIssues: "Report a bug",
      finalTitle: "Ready to bring calm back to your projects?",
      finalDesc: "Git is included. Open your first project on macOS, Windows or Linux, even without an account.",
      ctaGithub: "View on GitHub",
      cmdkTitle: "Nooki quick search",
      cmdkInputLabel: "Search in Nooki",
      cmdkPlaceholder: "Type a view, theme, or action…",
      cmdkClose: "Close",
      presetAnnounce: "Site theme switched to {name}."
    }
  };

  const HTML_KEYS = new Set(["heroLead", "faq3A", "faq4A"]);

  const CINEMA_SLIDES = [
    {
      id: "git",
      shortcut: "⌘1",
      src: "assets/screenshots/git.png",
      webp: "assets/screenshots/git.webp",
      glow: "rgba(139, 92, 246, 0.38)",
      glow2: "rgba(236, 72, 153, 0.24)",
      icon: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"></circle><circle cx="6" cy="6" r="3"></circle><path d="M6 21V9a9 9 0 0 0 9 9"></path></svg>',
      fr: {
        label: "Git",
        title: "Git & multi-remotes",
        desc: "Diff lisible, commits IA, historique réorganisable et push simultané vers GitHub, GitLab et GitNook.",
        alt: "Interface Nooki — Client Git avec diff et push multi-remotes"
      },
      en: {
        label: "Git",
        title: "Git & multi-remotes",
        desc: "Readable diffs, AI commits, visual history organizer, and simultaneous push to GitHub, GitLab, and GitNook.",
        alt: "Nooki UI — Git client with diff and multi-remote push"
      }
    },
    {
      id: "tickets",
      shortcut: "⌘3",
      src: "assets/screenshots/tickets.png",
      webp: "assets/screenshots/tickets.webp",
      glow: "rgba(245, 158, 11, 0.32)",
      glow2: "rgba(139, 92, 246, 0.26)",
      icon: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M6 5v11"></path><path d="M12 5v6"></path><path d="M18 5v14"></path></svg>',
      fr: {
        label: "Tickets",
        title: "Tickets Kanban & verrou agent MCP",
        desc: "Cinq colonnes avec limites WIP, Backlog obligatoire, sprint actif et skill nooki-tickets.",
        alt: "Interface Nooki — Tableau Kanban à 5 colonnes avec ticket verrouillé par un agent MCP"
      },
      en: {
        label: "Tickets",
        title: "Kanban tickets & MCP agent lock",
        desc: "Five columns with WIP limits, Backlog-first creation, active sprint filter, and nooki-tickets skill.",
        alt: "Nooki UI — 5-column Kanban board with an MCP agent-locked ticket"
      }
    },
    {
      id: "docs",
      shortcut: "⌘2",
      src: "assets/screenshots/docs.png",
      webp: "assets/screenshots/docs.webp",
      glow: "rgba(99, 102, 241, 0.28)",
      glow2: "rgba(20, 184, 166, 0.24)",
      icon: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"></path></svg>',
      fr: {
        label: "Docs",
        title: "Documentation vivante (mode clair)",
        desc: "Callouts, tableaux, blocs Rust, wikilinks et contrôle de fraîcheur face au code source.",
        alt: "Interface Nooki en mode clair — Documentation Markdown avec callout, tableau et bloc Rust"
      },
      en: {
        label: "Docs",
        title: "Living documentation (light mode)",
        desc: "Callouts, tables, Rust blocks, wikilinks, and freshness checks tied to source code.",
        alt: "Nooki UI in light mode — Markdown documentation with callout, table, and Rust block"
      }
    },
    {
      id: "terminal",
      shortcut: "⌘5",
      src: "assets/screenshots/terminal.png",
      webp: "assets/screenshots/terminal.webp",
      glow: "rgba(56, 189, 248, 0.34)",
      glow2: "rgba(139, 92, 246, 0.24)",
      icon: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"></polyline><line x1="12" y1="19" x2="20" y2="19"></line></svg>',
      fr: {
        label: "Terminal",
        title: "Terminal PTY scindé (Tokyo Night)",
        desc: "Multi-onglets scindables (⌘D / ⌘⇧D), palettes synchronisées et isolation stricte de l'IA.",
        alt: "Interface Nooki en thème Tokyo Night — Terminal PTY scindé en deux volets"
      },
      en: {
        label: "Terminal",
        title: "Split PTY terminal (Tokyo Night)",
        desc: "Split multi-tab shell (⌘D / ⌘⇧D), synced palettes, and strict isolation from AI.",
        alt: "Nooki UI in Tokyo Night theme — Side-by-side split PTY terminal"
      }
    },
    {
      id: "ssh",
      shortcut: "SSH",
      src: "assets/screenshots/ssh.png",
      webp: "assets/screenshots/ssh.webp",
      glow: "rgba(168, 85, 247, 0.34)",
      glow2: "rgba(14, 165, 233, 0.24)",
      icon: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2" ry="2"></rect><rect x="2" y="14" width="20" height="8" rx="2" ry="2"></rect><line x1="6" y1="6" x2="6.01" y2="6"></line><line x1="6" y1="18" x2="6.01" y2="18"></line></svg>',
      fr: {
        label: "SSH",
        title: "Explorateur SSH/SFTP façon Finder",
        desc: "Colonnes Miller, édition atomique, transferts avec reprise, Docker, systemd et Git distant.",
        alt: "Interface Nooki — Explorateur SSH/SFTP en colonnes Miller"
      },
      en: {
        label: "SSH",
        title: "Finder-style SSH/SFTP explorer",
        desc: "Miller columns, atomic edits, resumable transfers, Docker, systemd, and remote Git.",
        alt: "Nooki UI — SSH/SFTP explorer with Miller columns"
      }
    },
    {
      id: "grimoire",
      shortcut: "Notes",
      src: "assets/screenshots/grimoire.png",
      webp: "assets/screenshots/grimoire.webp",
      glow: "rgba(132, 204, 22, 0.28)",
      glow2: "rgba(16, 185, 129, 0.26)",
      icon: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>',
      fr: {
        label: "Grimoire",
        title: "Grimoire Markdown & tâches (Everforest)",
        desc: "Notes liées aux projets avec wikilinks, backlinks et checklists convertibles en tickets.",
        alt: "Interface Nooki en thème Everforest — Grimoire de notes Markdown avec checklists"
      },
      en: {
        label: "Grimoire",
        title: "Markdown Grimoire & tasks (Everforest)",
        desc: "Project-linked notes with wikilinks, backlinks, and checklists promotable to tickets.",
        alt: "Nooki UI in Everforest theme — Markdown Grimoire notebook with checklists"
      }
    },
    {
      id: "themes",
      shortcut: "24",
      src: "assets/screenshots/themes.png",
      webp: "assets/screenshots/themes.webp",
      glow: "rgba(236, 72, 153, 0.34)",
      glow2: "rgba(56, 189, 248, 0.24)",
      icon: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"></circle><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"></circle><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"></circle><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"></circle><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"></path></svg>',
      fr: {
        label: "24 thèmes",
        title: "24 thèmes clair/sombre & icônes",
        desc: "Palettes Classiques, Dev et Fun synchronisées avec xterm et Mermaid, plus 6 icônes d'app.",
        alt: "Interface Nooki — Paramètres Apparence avec 24 thèmes clair et sombre"
      },
      en: {
        label: "24 themes",
        title: "24 light/dark themes & icons",
        desc: "Classic, Dev, and Fun palettes synced with xterm and Mermaid, plus 6 dynamic app icons.",
        alt: "Nooki UI — Appearance settings displaying 24 light and dark themes"
      }
    }
  ];

  let currentLang = "fr";
  let latestVersion = null;
  let quoteIndex = 0;
  let activeSlideIndex = 0;
  let userPaused = false;
  let cinemaHovered = false;
  let cinemaFocused = false;
  let cinemaInView = false;
  let isDragging = false;
  let autoplayTimer = null;
  let tabEls = [];
  const preloadedWebp = new Set();

  const prefersMotion = () =>
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const announcer = document.getElementById("live-announcer");
  function announce(msg) {
    if (!announcer) return;
    announcer.textContent = "";
    requestAnimationFrame(() => {
      announcer.textContent = msg;
    });
  }

  /* ---------------- Shared Circular View Transition Helper ---------------- */
  function runThemeTransition(originEl, mutate) {
    if (typeof document.startViewTransition === "function" && prefersMotion()) {
      const rect = originEl?.getBoundingClientRect();
      const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
      const y = rect ? rect.top + rect.height / 2 : 0;
      const radius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y)
      );
      const root = document.documentElement;
      root.style.setProperty("--vt-x", `${x.toFixed(1)}px`);
      root.style.setProperty("--vt-y", `${y.toFixed(1)}px`);
      root.style.setProperty("--vt-r", `${radius.toFixed(1)}px`);
      root.setAttribute("data-vt", "theme");
      const vt = document.startViewTransition(mutate);
      vt.finished.finally(() => root.removeAttribute("data-vt"));
    } else {
      mutate();
    }
  }

  /* ---------------- Color Scheme & Live 6-Theme Preset Switcher ---------------- */
  const colorMeta = document.querySelector('meta[name="color-scheme"]');
  const themeBtn = document.getElementById("theme-toggle");
  const activePresetTag = document.getElementById("active-preset-tag");

  function getSystemScheme() {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function getStoredScheme() {
    try {
      const val = localStorage.getItem(STORAGE_THEME);
      return val === "light" || val === "dark" ? val : null;
    } catch {
      return null;
    }
  }

  function applyScheme(stored) {
    if (colorMeta) colorMeta.content = stored ?? "light dark";
  }

  function applyPreset(presetId, persist = true) {
    const valid = Object.hasOwn(PRESET_META, presetId) ? presetId : "nooki";
    if (valid === "nooki") {
      delete document.documentElement.dataset.preset;
    } else {
      document.documentElement.dataset.preset = valid;
    }
    if (activePresetTag) activePresetTag.textContent = PRESET_META[valid].label;
    document.querySelectorAll("[data-site-preset]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.sitePreset === valid));
    });
    if (persist) {
      try {
        localStorage.setItem(STORAGE_PRESET, valid);
      } catch {}
    }
  }

  themeBtn?.addEventListener("click", () => {
    const rendered = getStoredScheme() ?? getSystemScheme();
    const target = rendered === "dark" ? "light" : "dark";
    const matchesSystem = target === getSystemScheme();
    runThemeTransition(themeBtn, () => {
      try {
        if (matchesSystem) localStorage.removeItem(STORAGE_THEME);
        else localStorage.setItem(STORAGE_THEME, target);
      } catch {}
      applyScheme(matchesSystem ? null : target);
    });
  });

  document.querySelectorAll("[data-site-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextPreset = btn.dataset.sitePreset || "nooki";
      runThemeTransition(btn, () => {
        applyPreset(nextPreset, true);
      });
      announce(
        I18N[currentLang].presetAnnounce.replace("{name}", PRESET_META[nextPreset]?.label || nextPreset)
      );
    });
  });

  try {
    const savedPreset = localStorage.getItem(STORAGE_PRESET);
    if (savedPreset) applyPreset(savedPreset, false);
  } catch {}

  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_THEME) applyScheme(getStoredScheme());
    if (event.key === STORAGE_PRESET) applyPreset(event.newValue || "nooki", false);
    if (event.key === STORAGE_LANG && (event.newValue === "fr" || event.newValue === "en")) {
      setLanguage(event.newValue, false);
    }
  });

  /* ---------------- Top-Layer Dialog Exit Animation Helper ---------------- */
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
      const anims = typeof dialog.getAnimations === "function"
        ? dialog.getAnimations({ subtree: true })
        : [];
      if (anims.length > 0) {
        await Promise.race([
          Promise.allSettled(anims.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, 420))
        ]);
      }
      if (!dialog.hasAttribute("data-closing")) return;
      dialog.removeAttribute("data-closing");
    }
    dialog.close();
    syncAutoplay();
  }

  /* ---------------- Sparkle Burst & Mascot Companion ---------------- */
  function spawnSparkleBurst(anchorEl) {
    if (!prefersMotion() || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const colors = ["var(--accent)", "var(--accent-2)", "var(--accent-3)", "#facc15"];
    for (let i = 0; i < 12; i += 1) {
      const dot = document.createElement("span");
      dot.className = "sparkle-burst";
      const angle = (Math.PI * 2 * i) / 12;
      const dist = 36 + (i % 3) * 16;
      dot.style.left = `${cx}px`;
      dot.style.top = `${cy}px`;
      dot.style.background = colors[i % colors.length];
      dot.style.setProperty("--sx", `${Math.cos(angle) * dist}px`);
      dot.style.setProperty("--sy", `${Math.sin(angle) * dist}px`);
      document.body.append(dot);
      setTimeout(() => dot.remove(), 660);
    }
  }

  const mascotBoop = document.getElementById("mascot-boop");
  const mascotSpeech = document.getElementById("mascot-speech");
  const mascotSpeechWrap = document.getElementById("mascot-speech-wrap");
  const nookiSvg = document.getElementById("nooki-svg");
  let happyTimer = null;

  mascotBoop?.addEventListener("click", () => {
    const quotes = I18N[currentLang].mascotQuotes;
    quoteIndex = (quoteIndex + 1) % quotes.length;
    if (mascotSpeech) mascotSpeech.textContent = quotes[quoteIndex];
    if (mascotSpeechWrap && prefersMotion()) {
      mascotSpeechWrap.classList.remove("is-popping");
      void mascotSpeechWrap.offsetWidth;
      mascotSpeechWrap.classList.add("is-popping");
    }
    mascotBoop.classList.remove("is-booped");
    void mascotBoop.offsetWidth;
    mascotBoop.classList.add("is-booped", "is-happy");
    spawnSparkleBurst(mascotBoop);
    if (happyTimer) clearTimeout(happyTimer);
    happyTimer = setTimeout(() => mascotBoop.classList.remove("is-happy"), 950);
    announce(quotes[quoteIndex]);
  });

  const hasFinePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const heroEl = document.getElementById("hero");

  if (hasFinePointer && prefersMotion()) {
    // Hero architectural grid cursor spotlight + mascot eye tracking
    if (heroEl) {
      let heroRaf = 0;
      let heroEv = null;
      const updateHeroPointer = () => {
        heroRaf = 0;
        if (!heroEv) return;
        const rect = heroEl.getBoundingClientRect();
        heroEl.style.setProperty("--grid-x", `${(heroEv.clientX - rect.left).toFixed(1)}px`);
        heroEl.style.setProperty("--grid-y", `${(heroEv.clientY - rect.top).toFixed(1)}px`);
        if (nookiSvg) {
          const nRect = nookiSvg.getBoundingClientRect();
          if (nRect.bottom > 0 && nRect.top < window.innerHeight) {
            const dx = heroEv.clientX - (nRect.left + nRect.width / 2);
            const dy = heroEv.clientY - (nRect.top + nRect.height * 0.37);
            const angle = Math.atan2(dy, dx);
            const dist = Math.min(1, Math.hypot(dx, dy) / 280);
            nookiSvg.style.setProperty("--eye-x", `${(Math.cos(angle) * 5.2 * dist).toFixed(2)}px`);
            nookiSvg.style.setProperty("--eye-y", `${(Math.sin(angle) * 3.4 * dist).toFixed(2)}px`);
          }
        }
      };
      heroEl.addEventListener("pointermove", (ev) => {
        heroEv = ev;
        if (!heroRaf) heroRaf = requestAnimationFrame(updateHeroPointer);
      });
    }

    // Bento cards spotlight & subtle 3D micro-tilt
    document.querySelectorAll(".bento-card").forEach((card) => {
      let rafId = 0;
      let lastEv = null;
      const flush = () => {
        rafId = 0;
        if (!lastEv) return;
        const rect = card.getBoundingClientRect();
        const x = lastEv.clientX - rect.left;
        const y = lastEv.clientY - rect.top;
        const nx = x / Math.max(1, rect.width) - 0.5;
        const ny = y / Math.max(1, rect.height) - 0.5;
        card.style.setProperty("--mx", `${x.toFixed(1)}px`);
        card.style.setProperty("--my", `${y.toFixed(1)}px`);
        card.style.setProperty("--ty", `${(nx * 4.5).toFixed(2)}deg`);
        card.style.setProperty("--tx", `${(-ny * 4.5).toFixed(2)}deg`);
      };
      card.addEventListener("pointermove", (ev) => {
        lastEv = ev;
        if (!rafId) rafId = requestAnimationFrame(flush);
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

    // Magnetic CTAs
    document.querySelectorAll("[data-magnetic]").forEach((btn) => {
      btn.addEventListener("pointermove", (ev) => {
        const rect = btn.getBoundingClientRect();
        const dx = ((ev.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 12;
        const dy = ((ev.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 9;
        btn.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
      });
      btn.addEventListener("pointerleave", () => {
        btn.style.transform = "";
      });
    });
  }

  /* ---------------- Reveal Cascade (IntersectionObserver) ---------------- */
  document.querySelectorAll(".bento-card").forEach((card, idx) => {
    card.style.setProperty("--stagger", String(idx % 6));
  });

  if (prefersMotion() && "IntersectionObserver" in window) {
    const revealEls = document.querySelectorAll(".reveal");
    revealEls.forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.top > window.innerHeight * 0.92) el.classList.add("is-waiting");
    });
    const revObs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.remove("is-waiting");
            revObs.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12 }
    );
    revealEls.forEach((el) => revObs.observe(el));
  }

  /* ---------------- Cinema Showcase: Directional Curtain + Parallax Zoom ---------------- */
  const galleryShell = document.getElementById("gallery-shell");
  const galleryTabsEl = document.getElementById("gallery-tabs");
  const galleryPlayBtn = document.getElementById("gallery-play-btn");
  const cinemaViewport = document.getElementById("cinema-viewport");
  const cinemaActive = document.getElementById("cinema-active");
  const cinemaOutgoing = document.getElementById("cinema-outgoing");
  const cinemaActWebp = document.getElementById("cinema-act-webp");
  const cinemaActImg = document.getElementById("cinema-act-img");
  const cinemaOutWebp = document.getElementById("cinema-out-webp");
  const cinemaOutImg = document.getElementById("cinema-out-img");
  const cinemaGlint = document.getElementById("cinema-glint");
  const cinemaChromeTitle = document.getElementById("cinema-chrome-title");
  const cinemaShortcutChip = document.getElementById("cinema-shortcut-chip");
  const captionText = document.getElementById("gallery-caption-text");
  const captionTitle = document.getElementById("gallery-caption-title");
  const captionDesc = document.getElementById("gallery-caption-desc");
  const counterEl = document.getElementById("gallery-counter");
  const lightboxDialog = document.getElementById("gallery-lightbox");
  const lightboxWebp = document.getElementById("lightbox-webp");
  const lightboxImg = document.getElementById("lightbox-img");
  const lightboxTitle = document.getElementById("lightbox-title");
  const lightboxDesc = document.getElementById("lightbox-desc");
  const lightboxCounter = document.getElementById("lightbox-counter");

  function preloadNeighborSlide() {
    if (typeof Image !== "function") return;
    const nextIdx = (activeSlideIndex + 1) % CINEMA_SLIDES.length;
    const url = CINEMA_SLIDES[nextIdx].webp;
    if (preloadedWebp.has(url)) return;
    preloadedWebp.add(url);
    const img = new Image();
    img.src = url;
  }

  function isAutoplayPaused() {
    return (
      userPaused ||
      cinemaHovered ||
      cinemaFocused ||
      isDragging ||
      !cinemaInView ||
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
        setSlide(activeSlideIndex + 1, "next");
      }, AUTOPLAY_MS);
    }
  }

  function mountTabsOnce() {
    if (!galleryTabsEl || tabEls.length > 0) return;
    CINEMA_SLIDES.forEach((slide, idx) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "gallery-tab";
      tab.setAttribute("role", "tab");
      tab.innerHTML = `${slide.icon}<span class="gallery-tab-label"></span><span class="gallery-tab-progress" aria-hidden="true"></span>`;
      tab.addEventListener("click", () => {
        if (idx === activeSlideIndex) return;
        const dir = idx > activeSlideIndex ? "next" : "prev";
        setSlide(idx, dir);
      });
      galleryTabsEl.append(tab);
      tabEls.push(tab);
    });
  }

  function renderCinema() {
    mountTabsOnce();
    const slide = CINEMA_SLIDES[activeSlideIndex];
    const copy = slide[currentLang];
    const counterText = `${activeSlideIndex + 1} / ${CINEMA_SLIDES.length}`;

    if (galleryShell) {
      galleryShell.style.setProperty("--slide-glow", slide.glow);
      galleryShell.style.setProperty("--slide-glow-2", slide.glow2);
    }
    if (cinemaChromeTitle) cinemaChromeTitle.textContent = copy.title;
    if (cinemaShortcutChip) cinemaShortcutChip.textContent = slide.shortcut;
    if (cinemaActWebp) cinemaActWebp.setAttribute("srcset", slide.webp);
    if (cinemaActImg) {
      cinemaActImg.src = slide.src;
      cinemaActImg.alt = copy.alt;
    }
    if (captionTitle) captionTitle.textContent = copy.title;
    if (captionDesc) captionDesc.textContent = copy.desc;
    if (counterEl) counterEl.textContent = counterText;

    if (lightboxWebp) lightboxWebp.setAttribute("srcset", slide.webp);
    if (lightboxImg) {
      lightboxImg.src = slide.src;
      lightboxImg.alt = copy.alt;
    }
    if (lightboxTitle) lightboxTitle.textContent = copy.title;
    if (lightboxDesc) lightboxDesc.textContent = copy.desc;
    if (lightboxCounter) lightboxCounter.textContent = counterText;

    tabEls.forEach((tab, idx) => {
      tab.setAttribute("aria-selected", String(idx === activeSlideIndex));
      const label = tab.querySelector(".gallery-tab-label");
      if (label) label.textContent = CINEMA_SLIDES[idx][currentLang].label;
    });
  }

  function setSlide(idx, dir = "next") {
    const prevSlide = CINEMA_SLIDES[activeSlideIndex];
    activeSlideIndex = ((idx % CINEMA_SLIDES.length) + CINEMA_SLIDES.length) % CINEMA_SLIDES.length;

    if (cinemaOutWebp) cinemaOutWebp.setAttribute("srcset", prevSlide.webp);
    if (cinemaOutImg) cinemaOutImg.src = prevSlide.src;

    renderCinema();

    if (prefersMotion() && cinemaActive && cinemaOutgoing) {
      cinemaActive.classList.remove("is-entering-next", "is-entering-prev");
      cinemaOutgoing.classList.remove("is-leaving-next", "is-leaving-prev");
      cinemaGlint?.classList.remove("is-sweeping");
      captionText?.classList.remove("is-switching");
      void cinemaActive.offsetWidth;
      cinemaActive.classList.add(dir === "prev" ? "is-entering-prev" : "is-entering-next");
      cinemaOutgoing.classList.add(dir === "prev" ? "is-leaving-prev" : "is-leaving-next");
      cinemaGlint?.classList.add("is-sweeping");
      captionText?.classList.add("is-switching");
    }

    restartProgressBar();
    syncAutoplay();
    preloadNeighborSlide();
  }

  function openLightbox() {
    renderCinema();
    if (lightboxDialog && typeof lightboxDialog.showModal === "function") {
      lightboxDialog.removeAttribute("data-closing");
      lightboxDialog.showModal();
      syncAutoplay();
    }
  }

  document.getElementById("gallery-prev-btn")?.addEventListener("click", () => setSlide(activeSlideIndex - 1, "prev"));
  document.getElementById("gallery-next-btn")?.addEventListener("click", () => setSlide(activeSlideIndex + 1, "next"));
  document.getElementById("cinema-zoom-btn")?.addEventListener("click", openLightbox);
  document.getElementById("lightbox-prev")?.addEventListener("click", () => setSlide(activeSlideIndex - 1, "prev"));
  document.getElementById("lightbox-next")?.addEventListener("click", () => setSlide(activeSlideIndex + 1, "next"));
  document.getElementById("lightbox-close")?.addEventListener("click", () => void closeTopLayer(lightboxDialog));

  galleryPlayBtn?.addEventListener("click", () => {
    userPaused = !userPaused;
    restartProgressBar();
    syncAutoplay();
  });

  galleryShell?.addEventListener("pointerenter", (ev) => {
    if (ev.pointerType === "mouse") {
      cinemaHovered = true;
      syncAutoplay();
    }
  });
  galleryShell?.addEventListener("pointerleave", (ev) => {
    if (ev.pointerType === "mouse") {
      cinemaHovered = false;
      syncAutoplay();
    }
  });
  galleryShell?.addEventListener("focusin", () => {
    cinemaFocused = true;
    syncAutoplay();
  });
  galleryShell?.addEventListener("focusout", (ev) => {
    if (!galleryShell.contains(ev.relatedTarget)) {
      cinemaFocused = false;
      syncAutoplay();
    }
  });
  document.addEventListener("visibilitychange", syncAutoplay);

  if (galleryShell && "IntersectionObserver" in window) {
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          cinemaInView = entry.isIntersecting;
          if (cinemaInView) {
            preloadNeighborSlide();
            restartProgressBar();
          }
          syncAutoplay();
        }
      },
      { threshold: 0.2 }
    );
    obs.observe(galleryShell);
  } else {
    cinemaInView = true;
  }

  // Pointer drag / swipe on cinema viewport
  if (cinemaViewport) {
    let startX = 0;
    let startY = 0;
    let dx = 0;
    let startTime = 0;
    let axisLocked = false;
    let activePid = null;
    let dragRaf = 0;

    const flushDrag = () => {
      dragRaf = 0;
      cinemaViewport.style.setProperty("--drag-x", `${dx.toFixed(1)}px`);
    };

    const endDrag = () => {
      if (activePid === null) return;
      const elapsed = Math.max(1, Date.now() - startTime);
      const velocity = Math.abs(dx) / elapsed;
      const moved = axisLocked;
      const finalDx = dx;

      activePid = null;
      isDragging = false;
      axisLocked = false;
      dx = 0;
      if (dragRaf) {
        cancelAnimationFrame(dragRaf);
        dragRaf = 0;
      }
      cinemaViewport.classList.remove("is-dragging");
      cinemaViewport.style.setProperty("--drag-x", "0px");

      if (moved && (Math.abs(finalDx) > 48 || velocity > 0.45)) {
        setSlide(finalDx < 0 ? activeSlideIndex + 1 : activeSlideIndex - 1, finalDx < 0 ? "next" : "prev");
      } else {
        syncAutoplay();
      }
    };

    cinemaViewport.addEventListener("pointerdown", (ev) => {
      if (ev.target.closest("button")) return;
      if (ev.button !== 0 && ev.pointerType === "mouse") return;
      startX = ev.clientX;
      startY = ev.clientY;
      dx = 0;
      startTime = Date.now();
      axisLocked = false;
      activePid = ev.pointerId;
      isDragging = true;
      syncAutoplay();
    });

    cinemaViewport.addEventListener("pointermove", (ev) => {
      if (ev.pointerId !== activePid) return;
      const curDx = ev.clientX - startX;
      const curDy = ev.clientY - startY;
      if (!axisLocked) {
        if (Math.abs(curDx) > 8 && Math.abs(curDx) > Math.abs(curDy)) {
          axisLocked = true;
          cinemaViewport.classList.add("is-dragging");
          try { cinemaViewport.setPointerCapture(ev.pointerId); } catch {}
        } else if (Math.abs(curDy) > 12) {
          endDrag();
          return;
        }
      }
      if (axisLocked) {
        dx = Math.max(-180, Math.min(180, curDx * 0.65));
        if (!dragRaf) dragRaf = requestAnimationFrame(flushDrag);
      }
    });

    cinemaViewport.addEventListener("pointerup", endDrag);
    cinemaViewport.addEventListener("pointercancel", endDrag);
  }

  // Lightbox cancel, backdrop dismiss, swipe & keyboard
  lightboxDialog?.addEventListener("cancel", (ev) => {
    ev.preventDefault();
    void closeTopLayer(lightboxDialog);
  });
  lightboxDialog?.addEventListener("click", (ev) => {
    if (ev.target === lightboxDialog) void closeTopLayer(lightboxDialog);
  });
  lightboxDialog?.addEventListener("close", syncAutoplay);

  const lightboxBody = lightboxDialog?.querySelector(".lightbox-body");
  if (lightboxBody) {
    let lbX = 0;
    lightboxBody.addEventListener("pointerdown", (ev) => { lbX = ev.clientX; });
    lightboxBody.addEventListener("pointerup", (ev) => {
      const d = ev.clientX - lbX;
      if (Math.abs(d) > 54) setSlide(d < 0 ? activeSlideIndex + 1 : activeSlideIndex - 1, d < 0 ? "next" : "prev");
    });
  }

  const handleSlideKeys = (ev) => {
    if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      setSlide(activeSlideIndex - 1, "prev");
    } else if (ev.key === "ArrowRight") {
      ev.preventDefault();
      setSlide(activeSlideIndex + 1, "next");
    }
  };
  galleryShell?.addEventListener("keydown", handleSlideKeys);
  lightboxDialog?.addEventListener("keydown", handleSlideKeys);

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
      : "MCP → 200 OK: 17 tools active (RepoMap, docs & Kanban tickets)";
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

  function jumpToSlide(idx) {
    setSlide(idx, idx > activeSlideIndex ? "next" : "prev");
    void closeTopLayer(cmdkDialog);
    document.getElementById("vitrine")?.scrollIntoView({ behavior: prefersMotion() ? "smooth" : "auto", block: "center" });
  }

  const CMDK_ITEMS = [
    ...CINEMA_SLIDES.map((s, idx) => ({
      label: s.fr.title,
      enLabel: s.en.title,
      kind: s.shortcut,
      action: () => jumpToSlide(idx)
    })),
    ...Object.entries(PRESET_META).map(([id, meta]) => ({
      label: `Thème : ${meta.label}`,
      enLabel: `Theme: ${meta.label}`,
      kind: "Theme",
      action: () => {
        void closeTopLayer(cmdkDialog);
        runThemeTransition(null, () => applyPreset(id, true));
      }
    })),
    {
      label: "Questions fréquentes (FAQ)",
      enLabel: "FAQ",
      kind: "Section",
      action: () => {
        void closeTopLayer(cmdkDialog);
        document.getElementById("faq")?.scrollIntoView({ behavior: prefersMotion() ? "smooth" : "auto" });
      }
    }
  ];

  function renderCmdkList() {
    if (!cmdkResults) return;
    const q = (cmdkInput?.value || "").trim().toLowerCase();
    cmdkResults.innerHTML = "";
    const filtered = CMDK_ITEMS.filter((item) => {
      const label = currentLang === "en" ? item.enLabel : item.label;
      return !q || label.toLowerCase().includes(q) || item.kind.toLowerCase().includes(q);
    });
    filtered.forEach((item) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cmdk-item-btn";
      const labelSpan = document.createElement("span");
      labelSpan.textContent = currentLang === "en" ? item.enLabel : item.label;
      const kindSpan = document.createElement("span");
      kindSpan.className = "cmdk-kind";
      kindSpan.textContent = item.kind;
      btn.append(labelSpan, kindSpan);
      btn.addEventListener("click", item.action);
      li.append(btn);
      cmdkResults.append(li);
    });
  }

  function openCmdk() {
    if (!cmdkDialog || typeof cmdkDialog.showModal !== "function") return;
    if (cmdkInput) cmdkInput.value = "";
    renderCmdkList();
    cmdkDialog.removeAttribute("data-closing");
    cmdkDialog.showModal();
    cmdkInput?.focus();
  }

  document.getElementById("open-cmdk-btn")?.addEventListener("click", openCmdk);
  document.getElementById("bento-open-cmdk")?.addEventListener("click", openCmdk);
  document.getElementById("cmdk-close")?.addEventListener("click", () => void closeTopLayer(cmdkDialog));
  cmdkInput?.addEventListener("input", renderCmdkList);
  cmdkDialog?.addEventListener("cancel", (ev) => {
    ev.preventDefault();
    void closeTopLayer(cmdkDialog);
  });
  cmdkDialog?.addEventListener("click", (ev) => {
    if (ev.target === cmdkDialog) void closeTopLayer(cmdkDialog);
  });

  document.addEventListener("keydown", (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "k") {
      ev.preventDefault();
      if (cmdkDialog?.open) void closeTopLayer(cmdkDialog);
      else openCmdk();
    }
  });

  /* ---------------- Platform Detection & GitHub Releases CTA ---------------- */
  function detectPlatform() {
    const ua = (navigator.userAgent || "").toLowerCase();
    if (ua.includes("win")) return "windows";
    if (ua.includes("linux") && !ua.includes("android")) return "linux";
    return "macos";
  }

  const OS_LABELS = { macos: "macOS", windows: "Windows", linux: "Linux" };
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
      if (os === detectedOs) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
  }

  /* ---------------- Language Switcher ---------------- */
  const langToggle = document.getElementById("lang-toggle");
  const langLabel = document.getElementById("lang-label");

  function setLanguage(lang, persist = true) {
    currentLang = lang === "en" ? "en" : "fr";
    const dict = I18N[currentLang];

    document.documentElement.lang = currentLang;
    document.title = dict.pageTitle;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc && dict.pageDescription) metaDesc.setAttribute("content", dict.pageDescription);

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (!key || !(key in dict)) return;
      if (HTML_KEYS.has(key)) el.innerHTML = dict[key];
      else el.textContent = dict[key];
    });

    document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
      const key = el.getAttribute("data-i18n-aria");
      if (key && key in dict) el.setAttribute("aria-label", dict[key]);
    });

    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const key = el.getAttribute("data-i18n-placeholder");
      if (key && key in dict) el.setAttribute("placeholder", dict[key]);
    });

    if (mascotSpeech) mascotSpeech.textContent = dict.mascotQuotes[quoteIndex % dict.mascotQuotes.length];
    if (langToggle) langToggle.setAttribute("aria-label", dict.langToggleAria);
    if (langLabel) langLabel.textContent = dict.langToggleText;

    renderReleaseCopy();
    renderCinema();
    renderMcpState();
    syncAutoplay();

    if (persist) {
      try { localStorage.setItem(STORAGE_LANG, currentLang); } catch {}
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
      const p = normalizeLang(new URLSearchParams(window.location.search).get("lang"));
      if (p) return p;
    } catch {}
    try {
      const s = normalizeLang(localStorage.getItem(STORAGE_LANG));
      if (s) return s;
    } catch {}
    const langs = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : [navigator.language || ""];
    for (const c of langs) {
      const m = normalizeLang(c);
      if (m) return m;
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

  const initialLang = resolveInitialLanguage();
  if (initialLang !== currentLang) setLanguage(initialLang, false);
  else {
    renderReleaseCopy();
    renderCinema();
    renderMcpState();
  }
  restartProgressBar();
  syncAutoplay();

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

      const macAsset = findAsset((n) => n.endsWith(".dmg")) ?? findAsset((n) => n.endsWith(".app.tar.gz"));
      const winAsset = findAsset((n) => n.endsWith("-setup.exe")) ?? findAsset((n) => n.endsWith(".msi")) ?? findAsset((n) => n.endsWith(".exe"));
      const linuxAsset = findAsset((n) => n.endsWith(".AppImage")) ?? findAsset((n) => n.endsWith(".deb")) ?? findAsset((n) => n.endsWith(".rpm"));

      platformUrls.macos = macAsset?.browser_download_url || fallback;
      platformUrls.windows = winAsset?.browser_download_url || fallback;
      platformUrls.linux = linuxAsset?.browser_download_url || fallback;
      renderReleaseCopy();
    } catch {}
  }

  fetchLatestRelease();
})();
