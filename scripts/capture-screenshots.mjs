#!/usr/bin/env node
/**
 * Captures high-DPI screenshots of the real Nooki desktop UI using 100%
 * fake studio data (zero personal paths, repositories, or secrets).
 *
 * Requires Node 22+ (built-in fetch & WebSocket) and Google Chrome on macOS.
 * Usage: node scripts/capture-screenshots.mjs
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(REPO_ROOT, 'website', 'assets', 'screenshots');
const README_PREVIEW = path.join(REPO_ROOT, 'docs', 'assets', 'nooki-preview.png');
const VITE_PORT = 4179;
const CDP_PORT = 9229;
const VIEWPORT_WIDTH = 1680;
const VIEWPORT_HEIGHT = 1050;
const SCALE_FACTOR = 1.25;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
].filter(Boolean);

const CHROME_BIN = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME_BIN) {
  console.error('Could not find Google Chrome or Chromium. Set CHROME_PATH and retry.');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  async connect() {
    await this.ready;
  }

  send(method, params = {}) {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const text =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        'Unknown evaluation error';
      throw new Error(`Page eval error: ${text}`);
    }
    return res.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

/**
 * Executed before any app code runs. Mocks window.__TAURI_INTERNALS__ and
 * provides rich, 100% fake studio data matching src/types/index.ts.
 */
function buildTauriMockSource() {
  return `(() => {
    const now = Math.floor(Date.now() / 1000);
    const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();

    const listeners = new Map();
    const callbacks = new Map();
    let nextCbId = 1;
    let nextListenerId = 1;

    const emitLocal = (event, payload) => {
      const list = listeners.get(event) || [];
      for (const entry of list) {
        const fn = callbacks.get(entry.handler);
        if (typeof fn === 'function') {
          try { fn({ event, id: entry.id, payload }); } catch {}
        }
      }
    };

    const config = {
      spaces: [
        {
          id: 'sp-aetherloom',
          kind: 'project',
          name: 'aetherloom',
          path: '~/projects/aetherloom',
          color: '#7c3aed',
          emoji: null,
          icon_file: null,
          lucide_icon: null,
          push_target: 'all',
          pinned: true,
          group_id: null,
          sort_order: 0,
          pinned_paths: [],
          auto_sync_enabled: false,
          auto_sync_interval_secs: 300,
          linked_grimoire_id: 'sp-studio-notes',
          tickets_storage: 'repo_nooki',
          last_opened_at: now - 30,
        },
        {
          id: 'sp-starlight',
          kind: 'project',
          name: 'starlight-api',
          path: '~/projects/starlight-api',
          color: '#0ea5e9',
          emoji: null,
          icon_file: null,
          lucide_icon: null,
          push_target: 'all',
          pinned: false,
          group_id: 'grp-oss',
          sort_order: 1,
          pinned_paths: [],
          auto_sync_enabled: false,
          auto_sync_interval_secs: 300,
          linked_grimoire_id: null,
          tickets_storage: 'repo_nooki',
          last_opened_at: now - 1800,
        },
        {
          id: 'sp-pixelforge',
          kind: 'project',
          name: 'pixel-forge',
          path: '~/projects/pixel-forge',
          color: '#ec4899',
          emoji: null,
          icon_file: null,
          lucide_icon: null,
          push_target: 'origin',
          pinned: false,
          group_id: 'grp-oss',
          sort_order: 2,
          pinned_paths: [],
          auto_sync_enabled: false,
          auto_sync_interval_secs: 300,
          linked_grimoire_id: null,
          tickets_storage: 'private',
          last_opened_at: now - 7200,
        },
        {
          id: 'sp-studio-notes',
          kind: 'grimoire',
          name: 'Studio Notes',
          path: '~/notes/studio-notes',
          color: '#10b981',
          emoji: '📓',
          icon_file: null,
          lucide_icon: null,
          push_target: 'origin',
          pinned: false,
          group_id: null,
          sort_order: 0,
          pinned_paths: ['Design/Combat Loop.md'],
          auto_sync_enabled: false,
          auto_sync_interval_secs: 300,
          linked_grimoire_id: null,
          last_opened_at: now - 400,
        },
        {
          id: 'sp-sanctuary',
          kind: 'sanctuary',
          name: 'Sas de décharge',
          path: '~/notes/sanctuary',
          color: '#8b5cf6',
          emoji: null,
          icon_file: null,
          lucide_icon: null,
          push_target: 'origin',
          pinned: false,
          group_id: null,
          sort_order: 0,
          pinned_paths: [],
          auto_sync_enabled: false,
          auto_sync_interval_secs: 300,
          linked_grimoire_id: null,
          last_opened_at: now - 900,
        },
      ],
      active_space_id: 'sp-aetherloom',
      sanctuary_space_id: 'sp-sanctuary',
      project_groups: [
        { id: 'grp-oss', name: 'Open Source', color: '#8b5cf6', emoji: '🚀', collapsed: false, sort_order: 0 },
      ],
      project_sort_mode: 'manual',
      project_rail_grouped: true,
      rail_width: 240,
      modules: {
        git: true,
        docs: true,
        ai_harness: true,
        grimoires: true,
        sanctuary: true,
        tickets: true,
        tasks: true,
        forge: true,
        terminal: true,
        ssh: true,
        onboarding_completed: true,
        active_profile: 'full',
      },
      theme: (() => {
        try { return JSON.parse(sessionStorage.getItem('__nooki_mock_appearance') || '{}').theme || 'dark'; } catch { return 'dark'; }
      })(),
      app_icon: 'dynamic',
      theme_preset: (() => {
        try { return JSON.parse(sessionStorage.getItem('__nooki_mock_appearance') || '{}').preset || 'nooki'; } catch { return 'nooki'; }
      })(),
      reading_font: 'sans',
      reading_font_size: 15,
      locale: 'fr',
      initials_mode: 'smart',
      close_to_tray: true,
      default_clone_dir: '~/projects',
      gitnook: { url: 'https://git.studio.local', token: '', username: 'alex', ssh_host: 'git.studio.local', ssh_port: 2222 },
      github: { username: 'aether-studio', token: '' },
      ai: {
        provider: 'agy',
        model: '',
        fast_model: '',
        reasoning_model: '',
        api_key: '',
        base_url: 'http://localhost:11434/v1',
        idle_timeout_secs: 45,
        hard_timeout_secs: 300,
        max_turns: 4,
        concurrency: 3,
        commit_language: 'fr',
        preview_before_commit: false,
      },
      mcp: { expose_notes: false },
      terminal: { shell: '/bin/zsh', font_size: 13, theme_mode: 'auto', confirm_multiline_paste: true },
      ssh: {
        default_view: 'columns',
        show_hidden_files: false,
        sync_terminal_cwd: true,
        confirm_delete: true,
        hosts: [
          {
            id: 'host-prod',
            name: 'prod-eu-01',
            host: '10.42.0.18',
            port: 22,
            user: 'deploy',
            auth_method: 'agent',
            key_path: '~/.ssh/id_ed25519',
            proxy_jump: null,
            default_path: '/srv/starlight',
            pinned_paths: ['/srv/starlight', '/etc/nginx'],
            color: '#10b981',
            emoji: '🛰️',
            group: 'Production',
            source: 'ssh_config',
            pinned: true,
            last_connected_at: now - 120,
          },
          {
            id: 'host-staging',
            name: 'staging-west',
            host: '10.42.1.24',
            port: 22,
            user: 'ops',
            auth_method: 'key_file',
            key_path: '~/.ssh/id_ed25519',
            proxy_jump: null,
            default_path: '/var/www',
            pinned_paths: ['/var/www/app'],
            color: '#f59e0b',
            emoji: '🧪',
            group: 'Staging',
            source: 'manual',
            pinned: false,
            last_connected_at: now - 86400,
          },
        ],
        project_links: {},
        saved_tunnels: [
          { id: 'tun-pg', host_id: 'host-prod', name: 'Postgres prod', local_port: 5433, remote_host: '127.0.0.1', remote_port: 5432 },
        ],
        snippets: [
          { id: 'snip-1', host_id: 'host-prod', name: 'Docker PS', command: 'docker ps --format "table {{.Names}}\\t{{.Status}}"' },
        ],
      },
      migration: null,
    };

    const repos = [
      {
        id: 'sp-aetherloom',
        name: 'aetherloom',
        path: '~/projects/aetherloom',
        icon: 'Gamepad2',
        description: 'Action-platformer engine & gameplay modules',
        initialized: true,
        doc_count: 6,
        is_git_repo: true,
        branch: 'main',
        doc_dirty_count: 1,
        code_dirty_count: 3,
        code_commits_since_doc: 2,
        recent_code_files: ['src/physics/jump_arc.rs', 'src/combat/parry.rs'],
        ahead: 2,
        behind: 0,
        has_remote: true,
        remotes: ['origin', 'gitnook'],
        last_commit_message: 'feat(physics): tune diagonal jump velocity curve',
        last_commit_timestamp: now - 900,
        last_opened_at: now - 30,
      },
      {
        id: 'sp-starlight',
        name: 'starlight-api',
        path: '~/projects/starlight-api',
        icon: 'Sparkles',
        description: 'Fast async GraphQL & REST gateway',
        initialized: true,
        doc_count: 4,
        is_git_repo: true,
        branch: 'main',
        doc_dirty_count: 0,
        code_dirty_count: 1,
        code_commits_since_doc: 0,
        recent_code_files: ['src/routes/health.rs'],
        ahead: 1,
        behind: 0,
        has_remote: true,
        remotes: ['origin'],
        last_commit_message: 'fix(auth): tighten refresh token rotation window',
        last_commit_timestamp: now - 3600,
        last_opened_at: now - 1800,
      },
      {
        id: 'sp-pixelforge',
        name: 'pixel-forge',
        path: '~/projects/pixel-forge',
        icon: 'Palette',
        description: 'Lightweight sprite & tileset pipeline',
        initialized: false,
        doc_count: 2,
        is_git_repo: true,
        branch: 'feat/atlas-pack',
        doc_dirty_count: 0,
        code_dirty_count: 0,
        code_commits_since_doc: 0,
        recent_code_files: [],
        ahead: 0,
        behind: 0,
        has_remote: true,
        remotes: ['origin'],
        last_commit_message: 'perf(packer): avoid cloning RGBA tile buffers',
        last_commit_timestamp: now - 14400,
        last_opened_at: now - 7200,
      },
    ];

    const gitDiffJumpArc = [
      'diff --git a/src/physics/jump_arc.rs b/src/physics/jump_arc.rs',
      'index 4c18b2a..91d0f3e 100644',
      '--- a/src/physics/jump_arc.rs',
      '+++ b/src/physics/jump_arc.rs',
      '@@ -14,14 +14,22 @@ pub struct JumpConfig {',
      '     pub gravity_up: f32,',
      '     pub gravity_fall: f32,',
      '     pub coyote_time_secs: f32,',
      '+    pub jump_buffer_secs: f32,',
      ' }',
      ' ',
      ' pub fn resolve_vertical_step(state: &mut BodyState, cfg: &JumpConfig, dt: f32) {',
      '-    let g = if state.velocity.y < 0.0 { cfg.gravity_up } else { cfg.gravity_fall };',
      '-    state.velocity.y = (state.velocity.y + g * dt).min(MAX_FALL_SPEED);',
      '+    // Smooth apex hang-time makes diagonal jumps feel forgiving and crisp',
      '+    let near_apex = state.velocity.y.abs() < APEX_THRESHOLD && !state.on_ground;',
      '+    let g = if near_apex {',
      '+        cfg.gravity_up * 0.62',
      '+    } else if state.velocity.y < 0.0 {',
      '+        cfg.gravity_up',
      '+    } else {',
      '+        cfg.gravity_fall',
      '+    };',
      '+    state.velocity.y = (state.velocity.y + g * dt).min(MAX_FALL_SPEED);',
      '+    if state.coyote_timer > 0.0 && state.buffer_timer > 0.0 {',
      '+        state.velocity.y = -cfg.impulse;',
      '+        state.coyote_timer = 0.0;',
      '+        state.buffer_timer = 0.0;',
      '+    }',
      ' }',
    ].join('\\n');

    const docTree = {
      repo: repos[0],
      manifest: {
        version: 1,
        name: 'aetherloom',
        icon: 'Gamepad2',
        description: 'Architecture, gameplay loop & release guides',
        rootFiles: ['README.md'],
        docsDir: 'docs',
        assetsDir: 'docs/assets',
        sections: [
          { id: '01-overview', title: 'Vue d’ensemble', icon: 'Sparkles' },
          { id: '02-architecture', title: 'Architecture', icon: 'Layers' },
          { id: '03-guides', title: 'Guides', icon: 'BookOpen' },
        ],
      },
      root_files: [
        { id: 'README.md', title: 'README.md', icon: 'FileText', rel_path: 'README.md', dir_path: null, is_root_file: true, is_section: false, status: 'stable', order: 0, tags: [], children: [] },
      ],
      sections: [
        {
          id: '01-overview', title: 'Vue d’ensemble', icon: 'Sparkles', rel_path: null, dir_path: 'docs/01-overview', is_root_file: false, is_section: true, status: null, order: 1, tags: [],
          children: [
            { id: 'ov-intro', title: 'Vision du jeu', icon: 'Compass', rel_path: 'docs/01-overview/vision.md', dir_path: null, is_root_file: false, is_section: false, status: 'stable', order: 0, tags: ['design'], children: [] },
          ],
        },
        {
          id: '02-architecture', title: 'Architecture', icon: 'Layers', rel_path: null, dir_path: 'docs/02-architecture', is_root_file: false, is_section: true, status: null, order: 2, tags: [],
          children: [
            { id: 'arch-combat', title: 'Boucle de combat', icon: 'Swords', rel_path: 'docs/02-architecture/combat-loop.md', dir_path: null, is_root_file: false, is_section: false, status: 'stable', order: 0, tags: ['combat', 'physics'], children: [] },
            { id: 'arch-save', title: 'Système de sauvegarde', icon: 'HardDrive', rel_path: 'docs/02-architecture/save-system.md', dir_path: null, is_root_file: false, is_section: false, status: 'draft', order: 1, tags: ['storage'], children: [] },
          ],
        },
        {
          id: '03-guides', title: 'Guides', icon: 'BookOpen', rel_path: null, dir_path: 'docs/03-guides', is_root_file: false, is_section: true, status: null, order: 3, tags: [],
          children: [
            { id: 'guide-rel', title: 'Checklist de release', icon: 'Rocket', rel_path: 'docs/03-guides/release.md', dir_path: null, is_root_file: false, is_section: false, status: 'stable', order: 0, tags: ['ops'], children: [] },
          ],
        },
      ],
    };

    const docPages = {
      'docs/02-architecture/combat-loop.md': {
        rel_path: 'docs/02-architecture/combat-loop.md',
        is_root_file: false,
        frontmatter: {
          title: 'Boucle de combat & physique',
          icon: 'Swords',
          status: 'stable',
          order: 0,
          tags: ['combat', 'physics', 'determinism'],
          docnook: { managed: 'hybrid', sources: ['src/physics/jump_arc.rs', 'src/combat/parry.rs'], synced_commit: '91d0f3e' },
        },
        body: [
          'La boucle de combat tourne à **60 ticks fixes/sec** afin de garantir des fenêtres de parade et des sauts parfaitement reproductibles.',
          '',
          '> [!TIP]',
          '> Le *jump buffer* de \`120 ms\` et le *coyote time* de \`110 ms\` sont exposés dans \`JumpConfig\` pour permettre un équilibrage sans recompiler.',
          '',
          '## Timings de référence',
          '',
          '| Action | Fenêtre | Cooldown | Feedback |',
          '| :--- | :--- | :--- | :--- |',
          '| **Parade parfaite** | 140 ms | 220 ms | Hitstop 4 frames + étincelle |',
          '| **Esquive aérienne** | 180 ms | 480 ms | Trail lavande |',
          '| **Saut diagonal (apex)** | 110 ms | — | Gravité réduite (×0.62) |',
          '',
          '## Résolution du pas vertical',
          '',
          '\`\`\`rust',
          'pub fn resolve_vertical_step(state: &mut BodyState, cfg: &JumpConfig, dt: f32) {',
          '    let near_apex = state.velocity.y.abs() < APEX_THRESHOLD && !state.on_ground;',
          '    let g = if near_apex { cfg.gravity_up * 0.62 } else { cfg.gravity_fall };',
          '    state.velocity.y = (state.velocity.y + g * dt).min(MAX_FALL_SPEED);',
          '}',
          '\`\`\`',
          '',
          '## Points de vigilance',
          '- Toujours réinitialiser \`coyote_timer\` après une impulsion verticale.',
          '- Voir aussi [[save-system]] pour la sérialisation atomique de l’état des arènes.',
        ].join('\\n'),
        raw_content: '',
        updated_at: now - 300,
      },
    };

    const boardConfig = {
      version: 1,
      projectKey: 'AETH',
      nextNumber: 22,
      defaultBranchPrefix: 'feat',
      columns: [
        { id: 'backlog', name: 'Backlog', category: 'todo', color: '#64748b', wipLimit: null, order: 0 },
        { id: 'todo', name: 'À faire', category: 'todo', color: '#8b5cf6', wipLimit: null, order: 1 },
        { id: 'in_progress', name: 'En cours', category: 'in_progress', color: '#f59e0b', wipLimit: 3, order: 2 },
        { id: 'in_review', name: 'En revue', category: 'in_progress', color: '#3b82f6', wipLimit: 3, order: 3 },
        { id: 'done', name: 'Terminé', category: 'done', color: '#10b981', wipLimit: null, order: 4 },
      ],
      labels: [
        { name: 'physics', color: '#8b5cf6' },
        { name: 'mcp', color: '#ec4899' },
        { name: 'audio', color: '#14b8a6' },
        { name: 'bug', color: '#ef4444' },
        { name: 'docs', color: '#0ea5e9' },
      ],
      sprints: [
        { id: 'spr-4', name: 'Sprint 4 — Combat & Save', goal: 'Finaliser le feel des sauts et la sauvegarde v2', status: 'active', startDate: '2026-12-20', endDate: '2027-01-03' },
      ],
    };

    const tickets = [
      {
        id: 'AETH-021', number: 21, title: 'Ajouter un slider d’opacité pour les halos de combat',
        ticketType: 'story', status: 'backlog', priority: 'medium', order: 0,
        labels: ['docs'], assignee: null, reporter: 'Alex', epicId: null, sprintId: null, storyPoints: 2,
        dueDate: null, branch: null, linkedFiles: ['docs/01-overview/vision.md'], linkedCommits: [], blockedBy: [],
        agentLock: null, description: 'Offrir un réglage simple dans les options d’accessibilité.',
        acceptanceCriteria: [{ text: 'Persisté dans les préférences locales', done: false }],
        comments: [], createdAt: iso(900), updatedAt: iso(400), filePath: '.nooki/tickets/AETH-021.md',
      },
      {
        id: 'AETH-020', number: 20, title: 'Nettoyer les anciens sprites inutilisés de l’arène 2',
        ticketType: 'chore', status: 'backlog', priority: 'low', order: 1,
        labels: ['audio'], assignee: null, reporter: 'Alex', epicId: null, sprintId: null, storyPoints: 1,
        dueDate: null, branch: null, linkedFiles: [], linkedCommits: [], blockedBy: [],
        agentLock: null, description: 'Alléger le bundle final avant la démo publique.',
        acceptanceCriteria: [], comments: [], createdAt: iso(1200), updatedAt: iso(800), filePath: '.nooki/tickets/AETH-020.md',
      },
      {
        id: 'AETH-019', number: 19, title: 'Audio spatialisé sur les parades parfaites',
        ticketType: 'task', status: 'todo', priority: 'high', order: 0,
        labels: ['audio'], assignee: 'Maya', reporter: 'Alex', epicId: null, sprintId: 'spr-4', storyPoints: 3,
        dueDate: null, branch: 'feat/AETH-019-parry-sfx', linkedFiles: ['src/combat/parry.rs'], linkedCommits: [], blockedBy: [],
        agentLock: null, description: 'Déclencher un chime cristallin léger avec variation de pitch.',
        acceptanceCriteria: [{ text: 'Variation ±5 % entre deux parades', done: false }],
        comments: [], createdAt: iso(600), updatedAt: iso(300), filePath: '.nooki/tickets/AETH-019.md',
      },
      {
        id: 'AETH-018', number: 18, title: 'Corriger le rebond caméra près du mur est',
        ticketType: 'bug', status: 'in_progress', priority: 'urgent', order: 0,
        labels: ['bug', 'physics'], assignee: 'Alex', reporter: 'Maya', epicId: null, sprintId: 'spr-4', storyPoints: 2,
        dueDate: null, branch: 'fix/AETH-018-camera-wall', linkedFiles: ['src/camera/bounds.rs'], linkedCommits: [], blockedBy: [],
        agentLock: null, description: 'Clamp du look-ahead quand la salle fait moins de 18 tiles.',
        acceptanceCriteria: [{ text: 'Test unitaire arena_clamp_east', done: true }, { text: 'Vérifié à 120 Hz', done: false }],
        comments: [], createdAt: iso(300), updatedAt: iso(90), filePath: '.nooki/tickets/AETH-018.md',
      },
      {
        id: 'AETH-017', number: 17, title: 'Coyote time & jump buffer sur les sauts diagonaux',
        ticketType: 'story', status: 'in_progress', priority: 'high', order: 1,
        labels: ['physics', 'mcp'], assignee: 'antigravity', reporter: 'Alex', epicId: null, sprintId: 'spr-4', storyPoints: 5,
        dueDate: null, branch: 'feat/AETH-017-coyote-time', linkedFiles: ['src/physics/jump_arc.rs'], linkedCommits: ['91d0f3e'], blockedBy: [],
        agentLock: { agent: 'antigravity', claimedAt: iso(18), sessionId: 'mcp-7f2a' },
        description: 'Rendre les sauts diagonaux fluides avec hang-time à l’apex.',
        acceptanceCriteria: [
          { text: 'Coyote timer réinitialisé après impulsion', done: true },
          { text: 'Tests déterministes 60 ticks/sec', done: true },
          { text: 'Doc combat-loop.md synchronisée', done: false },
        ],
        comments: [
          { id: 'c-1', author: 'antigravity', authorKind: 'agent', kind: 'claimed', body: 'Ticket verrouillé via MCP. Analyse de src/physics/jump_arc.rs en cours.', createdAt: iso(18), filesChanged: ['src/physics/jump_arc.rs'], commits: [] },
        ],
        createdAt: iso(500), updatedAt: iso(12), filePath: '.nooki/tickets/AETH-017.md',
      },
      {
        id: 'AETH-016', number: 16, title: 'Sauvegarde atomique des slots avec backup auto',
        ticketType: 'task', status: 'in_review', priority: 'high', order: 0,
        labels: ['docs'], assignee: 'claude', reporter: 'Alex', epicId: null, sprintId: 'spr-4', storyPoints: 3,
        dueDate: null, branch: 'feat/AETH-016-save-v2', linkedFiles: ['src/storage/save.rs'], linkedCommits: ['a4c8d11'], blockedBy: [],
        agentLock: null, description: 'Écriture via fichier temporaire + rename atomique.',
        acceptanceCriteria: [{ text: 'Migration v1 → v2 testée', done: true }],
        comments: [], createdAt: iso(1800), updatedAt: iso(60), filePath: '.nooki/tickets/AETH-016.md',
      },
      {
        id: 'AETH-015', number: 15, title: 'Exposer le RepoMap AST aux agents MCP',
        ticketType: 'epic', status: 'done', priority: 'medium', order: 0,
        labels: ['mcp'], assignee: 'Alex', reporter: 'Alex', epicId: null, sprintId: 'spr-4', storyPoints: 5,
        dueDate: null, branch: 'feat/AETH-015-repomap', linkedFiles: ['crates/docnook-core/src/mcp.rs'], linkedCommits: ['8be0124'], blockedBy: [],
        agentLock: null, description: 'Indexation locale Tree-sitter exposée en lecture seule.',
        acceptanceCriteria: [{ text: 'Privé bloqué par défaut', done: true }],
        comments: [], createdAt: iso(4200), updatedAt: iso(1500), filePath: '.nooki/tickets/AETH-015.md',
      },
    ];

    const terminalSessions = [
      {
        id: 'term-1', space_id: 'sp-aetherloom', title: 'zsh · tests', cwd: '~/projects/aetherloom',
        shell: '/bin/zsh', created_at: now - 420, alive: true, exit_code: null, has_running_child: false, cols: 96, rows: 32,
      },
      {
        id: 'term-2', space_id: 'sp-aetherloom', title: 'nooki · git', cwd: '~/projects/aetherloom',
        shell: '/bin/zsh', created_at: now - 300, alive: true, exit_code: null, has_running_child: false, cols: 96, rows: 32,
      },
    ];

    const termSnapshots = {
      'term-1': [
        '\\x1b[1;35m➜\\x1b[0m  \\x1b[36maetherloom\\x1b[0m \\x1b[33mgit:(main)\\x1b[0m cargo test --workspace',
        '\\x1b[32m   Compiling\\x1b[0m aetherloom-physics v0.4.2',
        '\\x1b[32m    Finished\\x1b[0m \`test\` profile [unoptimized + debuginfo] in 1.84s',
        '\\x1b[32m     Running\\x1b[0m unittests src/lib.rs',
        '',
        'running 14 tests',
        'test physics::jump_arc::apex_hang_time ... \\x1b[32mok\\x1b[0m',
        'test physics::jump_arc::coyote_window ... \\x1b[32mok\\x1b[0m',
        'test combat::parry::perfect_window ... \\x1b[32mok\\x1b[0m',
        'test storage::save::atomic_rename_backup ... \\x1b[32mok\\x1b[0m',
        'test storage::save::migrates_v1_schema ... \\x1b[32mok\\x1b[0m',
        '',
        'test result: \\x1b[32mok\\x1b[0m. 14 passed; 0 failed; 0 ignored; 0.09s',
        '',
        '\\x1b[1;35m➜\\x1b[0m  \\x1b[36maetherloom\\x1b[0m \\x1b[33mgit:(main)\\x1b[0m ',
      ].join('\\r\\n'),
      'term-2': [
        '\\x1b[1;35m➜\\x1b[0m  \\x1b[36maetherloom\\x1b[0m \\x1b[33mgit:(main)\\x1b[0m nooki tickets list',
        '\\x1b[90mKEY       STATUS       LOCK          TITLE\\x1b[0m',
        '\\x1b[36mAETH-017\\x1b[0m  in_progress  \\x1b[33mantigravity\\x1b[0m   Coyote time & jump buffer',
        '\\x1b[36mAETH-018\\x1b[0m  in_progress  —             Corriger rebond caméra mur est',
        '\\x1b[36mAETH-016\\x1b[0m  in_review    —             Sauvegarde atomique des slots',
        '\\x1b[36mAETH-019\\x1b[0m  todo         —             Audio spatialisé parades',
        '',
        '\\x1b[1;35m➜\\x1b[0m  \\x1b[36maetherloom\\x1b[0m \\x1b[33mgit:(main)\\x1b[0m git status -sb',
        '## main...origin/main [ahead 2]',
        '\\x1b[33m M\\x1b[0m src/physics/jump_arc.rs',
        '\\x1b[33m M\\x1b[0m docs/02-architecture/combat-loop.md',
        '\\x1b[32m??\\x1b[0m src/combat/hitstop.rs',
        '',
        '\\x1b[1;35m➜\\x1b[0m  \\x1b[36maetherloom\\x1b[0m \\x1b[33mgit:(main)\\x1b[0m ',
      ].join('\\r\\n'),
    };

    const sshDirs = {
      '/srv/starlight': [
        { name: 'current', path: '/srv/starlight/current', kind: 'symlink', symlink_is_dir: true, symlink_target: 'releases/v2.4.0', size: 15, modified_at: now - 3600, permissions_octal: '0777', permissions_display: 'lrwxrwxrwx', uid: 1000, gid: 1000, is_hidden: false },
        { name: 'releases', path: '/srv/starlight/releases', kind: 'dir', symlink_is_dir: false, symlink_target: null, size: 4096, modified_at: now - 3600, permissions_octal: '0755', permissions_display: 'drwxr-xr-x', uid: 1000, gid: 1000, is_hidden: false },
        { name: 'shared', path: '/srv/starlight/shared', kind: 'dir', symlink_is_dir: false, symlink_target: null, size: 4096, modified_at: now - 86400, permissions_octal: '0755', permissions_display: 'drwxr-xr-x', uid: 1000, gid: 1000, is_hidden: false },
        { name: 'docker-compose.yml', path: '/srv/starlight/docker-compose.yml', kind: 'file', symlink_is_dir: false, symlink_target: null, size: 1842, modified_at: now - 7200, permissions_octal: '0644', permissions_display: '-rw-r--r--', uid: 1000, gid: 1000, is_hidden: false },
        { name: 'nginx.conf', path: '/srv/starlight/nginx.conf', kind: 'file', symlink_is_dir: false, symlink_target: null, size: 964, modified_at: now - 172800, permissions_octal: '0644', permissions_display: '-rw-r--r--', uid: 1000, gid: 1000, is_hidden: false },
      ],
      '/srv/starlight/releases': [
        { name: 'v2.4.0', path: '/srv/starlight/releases/v2.4.0', kind: 'dir', symlink_is_dir: false, symlink_target: null, size: 4096, modified_at: now - 3600, permissions_octal: '0755', permissions_display: 'drwxr-xr-x', uid: 1000, gid: 1000, is_hidden: false },
        { name: 'v2.3.8', path: '/srv/starlight/releases/v2.3.8', kind: 'dir', symlink_is_dir: false, symlink_target: null, size: 4096, modified_at: now - 432000, permissions_octal: '0755', permissions_display: 'drwxr-xr-x', uid: 1000, gid: 1000, is_hidden: false },
        { name: 'v2.3.5', path: '/srv/starlight/releases/v2.3.5', kind: 'dir', symlink_is_dir: false, symlink_target: null, size: 4096, modified_at: now - 864000, permissions_octal: '0755', permissions_display: 'drwxr-xr-x', uid: 1000, gid: 1000, is_hidden: false },
      ],
      '/srv/starlight/releases/v2.4.0': [
        { name: 'bin', path: '/srv/starlight/releases/v2.4.0/bin', kind: 'dir', symlink_is_dir: false, symlink_target: null, size: 4096, modified_at: now - 3600, permissions_octal: '0755', permissions_display: 'drwxr-xr-x', uid: 1000, gid: 1000, is_hidden: false },
        { name: 'migrations', path: '/srv/starlight/releases/v2.4.0/migrations', kind: 'dir', symlink_is_dir: false, symlink_target: null, size: 4096, modified_at: now - 3600, permissions_octal: '0755', permissions_display: 'drwxr-xr-x', uid: 1000, gid: 1000, is_hidden: false },
        { name: 'config.toml', path: '/srv/starlight/releases/v2.4.0/config.toml', kind: 'file', symlink_is_dir: false, symlink_target: null, size: 618, modified_at: now - 3600, permissions_octal: '0640', permissions_display: '-rw-r-----', uid: 1000, gid: 1000, is_hidden: false },
        { name: 'SHA256SUMS', path: '/srv/starlight/releases/v2.4.0/SHA256SUMS', kind: 'file', symlink_is_dir: false, symlink_target: null, size: 284, modified_at: now - 3600, permissions_octal: '0644', permissions_display: '-rw-r--r--', uid: 1000, gid: 1000, is_hidden: false },
        { name: 'DEPLOY.md', path: '/srv/starlight/releases/v2.4.0/DEPLOY.md', kind: 'file', symlink_is_dir: false, symlink_target: null, size: 1120, modified_at: now - 3600, permissions_octal: '0644', permissions_display: '-rw-r--r--', uid: 1000, gid: 1000, is_hidden: false },
      ],
    };

    const noteContent = {
      'Design/Combat Loop.md': [
        '# Boucle de combat — Notes de design',
        '',
        'Idées retenues après le playtest interne du jeudi :',
        '',
        '- [x] Réduire la gravité proche de l’apex (\`×0.62\`) pour des sauts plus amples',
        '- [x] Ajouter un hitstop de 4 frames sur une parade parfaite',
        '- [ ] Tester un son cristallin léger avec [[Save System v2]]',
        '',
        '## Références',
        'Lié au ticket **AETH-017** dans [[Roadmap Q1]] et à la spec technique \`docs/02-architecture/combat-loop.md\`.',
        '',
        '> L’objectif est un ressenti nerveux mais lisible, sans effets parasites pendant l’esquive.',
      ].join('\\n'),
      'Specs/Save System v2.md': '# Sauvegarde v2\\n\\nÉcriture atomique via fichier temporaire puis rename POSIX.\\n- [x] Header version\\n- [ ] Compression zstd optionnelle\\n',
      'Roadmap Q1.md': '# Roadmap Q1\\n\\n- [x] Vertical slice combat\\n- [ ] Démo publique macOS / Linux\\n- [ ] Bande-son boss arène 1\\n',
    };

    const handlers = {
      'plugin:event|listen': (args) => {
        const id = nextListenerId++;
        const list = listeners.get(args.event) || [];
        list.push({ id, handler: args.handler });
        listeners.set(args.event, list);
        return id;
      },
      'plugin:event|unlisten': (args) => {
        for (const [ev, list] of listeners.entries()) {
          listeners.set(ev, list.filter((e) => e.id !== args.eventId));
        }
        return null;
      },
      'plugin:event|emit': (args) => {
        emitLocal(args.event, args.payload);
        return null;
      },
      'plugin:updater|check': () => null,
      'get_nooki_config': () => structuredClone(config),
      'save_nooki_config_cmd': (args) => {
        Object.assign(config, args.config);
        return structuredClone(config);
      },
      'set_app_icon_preview': () => null,
      'get_space_icons': () => ({}),
      'list_open_windows_cmd': () => [],
      'watch_space': () => null,
      'stop_watching': () => null,
      'rebuild_search_index': () => 24,
      'list_repos': () => structuredClone(repos),
      'set_active_space': (args) => {
        config.active_space_id = args.spaceId;
        return structuredClone(config);
      },
      'get_git_repo_status': () => ({
        repo_path: '~/projects/aetherloom',
        repo_name: 'aetherloom',
        branch: 'main',
        detached_head: false,
        ahead: 2,
        behind: 0,
        has_upstream: true,
        operation_state: 'none',
        conflicted_files: [],
        stash_count: 1,
        files: [
          { path: 'src/physics/jump_arc.rs', status: 'M', staged: true, additions: 14, deletions: 3 },
          { path: 'docs/02-architecture/combat-loop.md', status: 'M', staged: false, additions: 22, deletions: 4 },
          { path: 'src/combat/hitstop.rs', status: '??', staged: false, additions: 68, deletions: 0 },
        ],
        remotes: [
          { name: 'origin', url: 'https://github.com/aether-studio/aetherloom.git', ahead: 2, behind: 0, has_tracking: true },
          { name: 'gitnook', url: 'https://git.studio.local/alex/aetherloom.git', ahead: 2, behind: 0, has_tracking: true },
        ],
      }),
      'get_git_file_diff': () => gitDiffJumpArc,
      'get_git_commit_history': () => [
        { hash: '91d0f3ea1', short_hash: '91d0f3e', message: 'feat(physics): tune diagonal jump velocity curve', author: 'Alex', date_relative: 'il y a 15 min', is_pushed: false },
        { hash: 'a4c8d11b2', short_hash: 'a4c8d11', message: 'feat(storage): atomic save slot rename with backup', author: 'Alex', date_relative: 'il y a 2 h', is_pushed: false },
        { hash: '8be0124c3', short_hash: '8be0124', message: 'feat(mcp): expose AST RepoMap read-only tool', author: 'Maya', date_relative: 'hier', is_pushed: true },
        { hash: '52c9e10d4', short_hash: '52c9e10', message: 'docs(combat): document parry window timings', author: 'Alex', date_relative: 'il y a 2 j', is_pushed: true },
        { hash: '1f40ab9e5', short_hash: '1f40ab9', message: 'chore(ci): cache Rust workspace artifacts', author: 'Maya', date_relative: 'il y a 4 j', is_pushed: true },
      ],
      'git_list_branches': () => [
        { name: 'main', is_current: true, upstream: 'origin/main', last_commit_short: '91d0f3e', last_commit_message: 'feat(physics): tune diagonal jump velocity curve', last_commit_date: '15 min' },
        { name: 'feat/AETH-017-coyote-time', is_current: false, upstream: null, last_commit_short: 'a4c8d11', last_commit_message: 'wip(physics): add jump buffer timer', last_commit_date: '1 h' },
      ],
      'git_list_stashes': () => [
        { index: 0, reference: 'stash@{0}', message: 'WIP: shader vignette tuning', date_relative: 'hier' },
      ],
      'git_bisect_state': () => ({ active: false, current_hash: '', current_short_hash: '', current_message: '', steps_remaining: null, culprit: null, raw_status: '' }),
      'git_get_project_conflicts': () => [],
      'open_repo_workspace': () => structuredClone(docTree),
      'refresh_repo_tree': () => structuredClone(docTree),
      'read_page': (args) => structuredClone(docPages[args.relPath] || docPages['docs/02-architecture/combat-loop.md']),
      'compute_doc_health': () => ({
        overall_score: 98,
        coverage_score: 96,
        freshness_score: 99,
        integrity_score: 100,
        total_pages: 6,
        drifted_pages: 0,
        critical_drift_pages: 0,
        pages: [],
      }),
      'git_doc_status': () => ({
        is_git_repo: true,
        branch: 'main',
        remotes: [{ name: 'origin', url: 'https://github.com/aether-studio/aetherloom.git', ahead: 2, behind: 0 }],
        doc_changes: [{ path: 'docs/02-architecture/combat-loop.md', status: 'M', staged: false }],
        code_dirty_count: 2,
        conflicts: [],
      }),
      'get_repo_index_summary': () => ({
        stats: { total_files: 68, parsed_files: 68, cached_files: 64, total_symbols: 412, total_edges: 890, elapsed_ms: 42, languages: { rust: 42, markdown: 12, toml: 4 } },
        top_files: ['src/physics/jump_arc.rs', 'src/combat/parry.rs', 'src/storage/save.rs'],
      }),
      'tickets_get_board': () => ({
        config: structuredClone(boardConfig),
        storageMode: 'repo_nooki',
        boardDir: '~/projects/aetherloom/.nooki',
        tickets: structuredClone(tickets),
        stats: {
          total: tickets.length,
          byStatus: { backlog: 2, todo: 1, in_progress: 2, in_review: 1, done: 1 },
          blockedCount: 0,
          lockedCount: 1,
          readyCount: 3,
        },
      }),
      'tickets_get_one': (args) => {
        const ticket = tickets.find((t) => t.id === args.ticketId) || tickets[4];
        return { ticket: structuredClone(ticket), blockers: [], children: [], isBlocked: false };
      },
      'tickets_get_agent_skill': () => '# nooki-tickets skill',
      'terminal_list_shells': () => [{ path: '/bin/zsh', name: 'zsh', is_default: true }],
      'terminal_list_sessions': () => structuredClone(terminalSessions),
      'terminal_create_session': () => structuredClone(terminalSessions[1]),
      'terminal_attach_session': (args) => {
        const session = terminalSessions.find((s) => s.id === args.sessionId) || terminalSessions[0];
        return { session: structuredClone(session), snapshot: termSnapshots[session.id] || termSnapshots['term-1'], seq: 1 };
      },
      'terminal_resize': () => null,
      'terminal_write': () => null,
      'terminal_clear_scrollback': () => null,
      'ssh_list_hosts': () => structuredClone(config.ssh.hosts),
      'ssh_discover_ssh_config': () => [],
      'ssh_list_local_keys': () => [{ name: 'id_ed25519', path: '~/.ssh/id_ed25519', has_public_key: true }],
      'ssh_list_connections': () => [
        {
          host_id: 'host-prod',
          state: 'connected',
          remote_home: '/home/deploy',
          server_banner: 'OpenSSH_9.9 Debian-12',
          last_error: null,
          connected_at: now - 120,
          sftp_ready: true,
        },
      ],
      'ssh_connect': (args) => ({
        host_id: args.hostId,
        state: 'connected',
        remote_home: '/home/deploy',
        server_banner: 'OpenSSH_9.9 Debian-12',
        last_error: null,
        connected_at: now - 120,
        sftp_ready: true,
      }),
      'ssh_list_dir': (args) => ({
        path: args.path,
        entries: structuredClone(sshDirs[args.path] || sshDirs['/srv/starlight']),
      }),
      'ssh_read_preview': (args) => ({
        path: args.path,
        name: args.path.split('/').pop(),
        size: 1842,
        modified_at: now - 7200,
        is_binary: false,
        truncated: false,
        content: [
          'services:',
          '  starlight-api:',
          '    image: ghcr.io/aether-studio/starlight:v2.4.0',
          '    restart: unless-stopped',
          '    ports:',
          '      - "127.0.0.1:8080:8080"',
          '    environment:',
          '      RUST_LOG: info,starlight=debug',
          '      DATABASE_URL: postgres://starlight@db:5432/prod',
        ].join('\\n'),
        base64_data: null,
        mime_hint: 'yaml',
        is_lossy: false,
      }),
      'ssh_list_transfers': () => [
        {
          id: 'tr-1', host_id: 'host-prod', direction: 'upload', file_name: 'starlight-v2.4.0.tar.gz',
          local_path: '~/releases/starlight-v2.4.0.tar.gz', remote_path: '/srv/starlight/releases/v2.4.0',
          bytes_done: 14800000, bytes_total: 14800000, state: 'completed', error: null,
          speed_bps: 18500000, started_at: now - 90, finished_at: now - 82,
        },
      ],
      'ssh_fetch_metrics': () => ({
        hostname: 'prod-eu-01',
        kernel: 'Linux 6.12.9-amd64',
        uptime_secs: 3643200,
        cpu_cores: 4,
        load_1: 0.42,
        load_5: 0.38,
        load_15: 0.31,
        mem_total_bytes: 16 * 1024 * 1024 * 1024,
        mem_used_bytes: 3.4 * 1024 * 1024 * 1024,
        swap_total_bytes: 2 * 1024 * 1024 * 1024,
        swap_used_bytes: 128 * 1024 * 1024,
        disks: [{ filesystem: '/dev/nvme0n1p1', mount: '/', total_bytes: 160e9, used_bytes: 48e9, avail_bytes: 112e9 }],
        has_systemctl: true,
        has_docker: true,
        has_rg: true,
        collected_at: now,
      }),
      'ssh_list_systemd_units': () => [
        { unit: 'nginx.service', load_state: 'loaded', active_state: 'active', sub_state: 'running', description: 'Reverse proxy' },
        { unit: 'starlight.service', load_state: 'loaded', active_state: 'active', sub_state: 'running', description: 'Starlight API' },
      ],
      'ssh_list_docker_containers': () => [
        { id: 'c81a2f', name: 'starlight-api', image: 'starlight:v2.4.0', state: 'running', status: 'Up 42 days', ports: '127.0.0.1:8080->8080/tcp' },
      ],
      'ssh_list_active_tunnels': () => [],
      'ssh_terminal_list_sessions': () => [],
      'list_grimoire_cards': () => [
        {
          id: 'sp-studio-notes', name: 'Studio Notes', path: '~/notes/studio-notes',
          color: '#10b981', emoji: '📓', note_count: 3, todo_count: 3, pinned_notes: ['Design/Combat Loop.md'],
          has_git: true, auto_sync_enabled: false, auto_sync_interval_secs: 300,
          linked_project_ids: ['sp-aetherloom'], last_opened_at: now - 400,
        },
      ],
      'list_note_tree': () => [
        {
          name: 'Design', path: 'Design', isDir: true,
          children: [{ name: 'Combat Loop.md', path: 'Design/Combat Loop.md', isDir: false, children: [] }],
        },
        {
          name: 'Specs', path: 'Specs', isDir: true,
          children: [{ name: 'Save System v2.md', path: 'Specs/Save System v2.md', isDir: false, children: [] }],
        },
        { name: 'Roadmap Q1.md', path: 'Roadmap Q1.md', isDir: false, children: [] },
      ],
      'index_grimoire_notes': () => [
        { path: 'Design/Combat Loop.md', title: 'Combat Loop', tags: ['design', 'combat'], wikilinks: ['Save System v2', 'Roadmap Q1'], updatedAt: now - 300, excerpt: 'Réduire la gravité proche de l’apex pour des sauts plus amples.' },
        { path: 'Specs/Save System v2.md', title: 'Save System v2', tags: ['storage'], wikilinks: [], updatedAt: now - 1200, excerpt: 'Écriture atomique via fichier temporaire puis rename POSIX.' },
        { path: 'Roadmap Q1.md', title: 'Roadmap Q1', tags: ['planning'], wikilinks: ['Combat Loop'], updatedAt: now - 2400, excerpt: 'Vertical slice combat, démo macOS/Linux.' },
      ],
      'read_note_file': (args) => noteContent[args.relPath] || noteContent['Design/Combat Loop.md'],
      'get_note_backlinks': () => [
        { sourcePath: 'Roadmap Q1.md', sourceTitle: 'Roadmap Q1', snippet: 'Finaliser le feel des sauts décrit dans [[Combat Loop]].', lineNumber: 4 },
      ],
      'get_vault_git_status_cmd': () => ({
        branch: 'main', hasRemote: true, remoteUrl: 'https://git.studio.local/alex/studio-notes.git',
        ahead: 0, behind: 0, files: [], suggestedMessage: 'chore(notes): update combat loop notes',
      }),
      'list_space_tasks': () => [
        { id: 't-1', path: 'Design/Combat Loop.md', noteTitle: 'Combat Loop', lineNumber: 6, text: 'Réduire la gravité proche de l’apex', completed: true, tags: ['physics'], dueDate: null },
        { id: 't-2', path: 'Design/Combat Loop.md', noteTitle: 'Combat Loop', lineNumber: 8, text: 'Tester un son cristallin léger sur parade', completed: false, tags: ['audio'], dueDate: null },
        { id: 't-3', path: 'Roadmap Q1.md', noteTitle: 'Roadmap Q1', lineNumber: 4, text: 'Préparer la démo publique macOS / Linux', completed: false, tags: ['release'], dueDate: null },
      ],
      'list_all_tasks': () => [
        { id: 't-1', path: 'Design/Combat Loop.md', noteTitle: 'Combat Loop', lineNumber: 6, text: 'Réduire la gravité proche de l’apex', completed: true, tags: ['physics'], dueDate: null, spaceId: 'sp-studio-notes', spaceName: 'Studio Notes', spaceKind: 'grimoire', spaceEmoji: '📓' },
        { id: 't-2', path: 'Design/Combat Loop.md', noteTitle: 'Combat Loop', lineNumber: 8, text: 'Tester un son cristallin léger sur parade', completed: false, tags: ['audio'], dueDate: null, spaceId: 'sp-studio-notes', spaceName: 'Studio Notes', spaceKind: 'grimoire', spaceEmoji: '📓' },
        { id: 't-3', path: 'Roadmap Q1.md', noteTitle: 'Roadmap Q1', lineNumber: 4, text: 'Préparer la démo publique macOS / Linux', completed: false, tags: ['release'], dueDate: null, spaceId: 'sp-studio-notes', spaceName: 'Studio Notes', spaceKind: 'grimoire', spaceEmoji: '📓' },
      ],
      'list_dump_entries_cmd': () => [],
      'check_ai_availability': () => ({
        agy_available: true, claude_available: true, vibe_available: false,
        agy_default_model: 'gemini-3-pro', agy_fast_model: 'gemini-3-flash', agy_reasoning_model: 'gemini-3-pro',
        agy_models: ['gemini-3-pro', 'gemini-3-flash'],
        claude_default_model: 'claude-sonnet-4', vibe_default_model: '',
        gemini_default_model: '', anthropic_default_model: '', openai_default_model: '', mistral_default_model: '', local_default_model: '',
      }),
      'list_gitnook_repos': () => [],
      'get_gitnook_security_status': () => ({ has_token: false, ssh_keys_count: 1, two_factor_enabled: true }),
      'get_github_local_config': () => ({ username: 'aether-studio', has_token: false }),
      'list_github_repos': () => [],
      'universal_search': () => [],
    };

    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: (event, id) => {
        const list = listeners.get(event) || [];
        listeners.set(event, list.filter((e) => e.id !== id));
      },
    };

    window.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: 'main' },
        currentWebview: { label: 'main', windowLabel: 'main' },
      },
      transformCallback: (cb, once = false) => {
        const id = nextCbId++;
        callbacks.set(id, (...args) => {
          if (once) callbacks.delete(id);
          return cb(...args);
        });
        return id;
      },
      unregisterCallback: (id) => callbacks.delete(id),
      convertFileSrc: (path) => path,
      invoke: async (cmd, args = {}) => {
        const fn = handlers[cmd];
        if (fn) return await fn(args);
        return null;
      },
    };

    window.__NOOKI_MOCK__ = {
      setTheme(mode, preset) {
        config.theme = mode;
        config.theme_preset = preset;
        try {
          sessionStorage.setItem('__nooki_mock_appearance', JSON.stringify({ theme: mode, preset }));
        } catch {}
      },
    };
  })();`;
}

async function clickByText(cdp, selector, textIncludes) {
  const ok = await cdp.eval(`(() => {
    const els = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
    const match = els.find((el) => (el.textContent || '').trim().includes(${JSON.stringify(textIncludes)}));
    if (!match) return false;
    match.click();
    return true;
  })()`);
  if (!ok) {
    throw new Error(`Could not find element (${selector}) containing "${textIncludes}"`);
  }
}

async function clickByAria(cdp, ariaLabel) {
  const ok = await cdp.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(`[aria-label="${ariaLabel}"]`)});
    if (!el) return false;
    el.click();
    return true;
  })()`);
  if (!ok) {
    throw new Error(`Could not find element with aria-label="${ariaLabel}"`);
  }
}

async function saveShot(cdp, fileName) {
  await cdp.eval(`document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))`);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const target = path.join(OUT_DIR, fileName);
  fs.writeFileSync(target, Buffer.from(data, 'base64'));
  const kb = Math.round(fs.statSync(target).size / 1024);
  console.log(`Captured ${fileName} (${kb} KB)`);
}

async function setAppearance(cdp, mode, preset) {
  await cdp.eval(`(() => {
    window.__NOOKI_MOCK__.setTheme(${JSON.stringify(mode)}, ${JSON.stringify(preset)});
    localStorage.setItem('nooki:appearance-boot', JSON.stringify({ theme: ${JSON.stringify(mode)}, preset: ${JSON.stringify(preset)}, font: 'sans', fontSize: 15 }));
  })()`);
  await cdp.send('Page.reload', { ignoreCache: true });
  await sleep(1400);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nooki-chrome-shots-'));

  const vite = spawn('npx', ['vite', '--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let chrome = null;
  let cdp = null;

  try {
    await waitForHttp(`http://127.0.0.1:${VITE_PORT}/`);
    console.log(`Vite dev server ready on http://127.0.0.1:${VITE_PORT}/`);

    chrome = spawn(
      CHROME_BIN,
      [
        '--headless=new',
        '--disable-gpu',
        `--remote-debugging-port=${CDP_PORT}`,
        `--window-size=${VIEWPORT_WIDTH},${VIEWPORT_HEIGHT}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--hide-scrollbars',
        `--user-data-dir=${userDataDir}`,
        'about:blank',
      ],
      { stdio: 'ignore' }
    );

    await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) throw new Error('No Chrome CDP page target found');

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: VIEWPORT_WIDTH,
      height: VIEWPORT_HEIGHT,
      deviceScaleFactor: SCALE_FACTOR,
      mobile: false,
    });

    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: buildTauriMockSource(),
    });

    // 1. Git & Multi-remotes (Nooki Dark)
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${VITE_PORT}/` });
    await sleep(1800);
    await saveShot(cdp, 'git.png');

    // 2. Tickets Kanban (Nooki Dark)
    await clickByText(cdp, 'nav[aria-label="Vues du projet"] button', 'Tickets');
    await sleep(900);
    await saveShot(cdp, 'tickets.png');

    // 3. Living Docs / DocNook (Light mode showcase)
    await setAppearance(cdp, 'light', 'nooki');
    await clickByText(cdp, 'nav[aria-label="Vues du projet"] button', 'Docs');
    await sleep(900);
    await clickByText(cdp, 'aside button, nav button, button', 'Boucle de combat');
    await sleep(900);
    await saveShot(cdp, 'docs.png');

    // 4. Split PTY Terminal (Tokyo Night Dark)
    await setAppearance(cdp, 'dark', 'tokyo');
    await clickByText(cdp, 'nav[aria-label="Vues du projet"] button', 'Terminal');
    await sleep(1300);
    // Try splitting right for dual side-by-side xterm panes
    try {
      await clickByAria(cdp, 'Scinder à droite');
      await sleep(900);
    } catch {
      // single pane fallback
    }
    await saveShot(cdp, 'terminal.png');

    // 5. Finder-style SSH/SFTP Explorer (Nooki Dark)
    await setAppearance(cdp, 'dark', 'nooki');
    await clickByAria(cdp, 'Serveurs SSH et SFTP');
    await sleep(1100);
    try {
      await clickByText(cdp, 'button, div', 'prod-eu-01');
      await sleep(900);
    } catch {
      // already selected
    }
    // Navigate into releases -> v2.4.0 for rich 3-column Miller view
    try {
      await clickByText(cdp, 'button', 'releases');
      await sleep(500);
      await clickByText(cdp, 'button', 'v2.4.0');
      await sleep(600);
    } catch {
      // leave root Miller view
    }
    await saveShot(cdp, 'ssh.png');

    // 6. Grimoire Notes (Everforest Dark)
    await setAppearance(cdp, 'dark', 'everforest');
    await clickByAria(cdp, 'Studio Notes');
    await sleep(1100);
    await saveShot(cdp, 'grimoire.png');

    // 7. 24 Themes & App Icons (Settings -> Appearance, Nooki Dark)
    await setAppearance(cdp, 'dark', 'nooki');
    await clickByAria(cdp, 'Paramètres');
    await sleep(700);
    await clickByText(cdp, 'button', 'Apparence');
    await sleep(800);
    await saveShot(cdp, 'themes.png');

    fs.copyFileSync(path.join(OUT_DIR, 'git.png'), README_PREVIEW);
    console.log('Copied git.png -> docs/assets/nooki-preview.png');
  } finally {
    if (cdp) cdp.close();
    if (chrome) chrome.kill('SIGTERM');
    vite.kill('SIGTERM');
    await sleep(200);
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
