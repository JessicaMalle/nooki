export type ThemeMode = 'system' | 'light' | 'dark';
export type ThemePresetId =
  | 'nooki'
  | 'sanctuary'
  | 'twilight'
  | 'ocean'
  | 'paper'
  | 'sakura'
  | 'graphite'
  | 'catppuccin'
  | 'nord'
  | 'dracula'
  | 'tokyo'
  | 'everforest'
  | 'gruvbox'
  | 'rosepine'
  | 'soda'
  | 'unicorn'
  | 'matcha'
  | 'sunset'
  | 'bubblegum'
  | 'cyber'
  | 'aurora'
  | 'yuzu'
  | 'nebula'
  | 'berry';
export type ReadingFontFamily = 'sans' | 'serif' | 'mono';
export type AppIconId = 'dynamic' | 'bright' | 'twilight' | 'leaf' | 'glass' | 'spookie';
export type Locale = 'fr' | 'en';
export type PageStatus = 'draft' | 'review' | 'done';
export type AiRole = 'fast' | 'reasoning';
export type InitialsMode = 'smart' | 'first_two' | 'first_last';
export type SpaceKind = 'project' | 'grimoire' | 'sanctuary';
export type EditorViewMode = 'reading' | 'wysiwyg' | 'live' | 'source';
export type ProjectTabMode =
  | 'git'
  | 'docs'
  | 'tickets'
  | 'tasks'
  | 'terminal'
  | 'linked_notes'
  | 'collaboration';
export type TicketStorageMode = 'repo' | 'private';
export type TerminalThemeMode = 'auto' | 'dark' | 'light';
export type ProjectSortMode = 'manual' | 'recent' | 'activity' | 'alpha';

export interface ProjectGroup {
  id: string;
  name: string;
  color: string | null;
  emoji: string | null;
  collapsed: boolean;
  sort_order: number;
}

export type AiProvider =
  | 'agy'
  | 'claude'
  | 'vibe'
  | 'gemini_api'
  | 'anthropic_api'
  | 'open_ai_api'
  | 'mistral_api'
  | 'local_open_ai';

export interface AiConfig {
  provider: AiProvider;
  model: string;
  fast_model: string;
  reasoning_model: string;
  api_key: string;
  base_url: string;
  idle_timeout_secs: number;
  hard_timeout_secs: number;
  max_turns: number;
  concurrency: number;
  commit_language?: string;
  preview_before_commit?: boolean;
}

export interface UnifiedAiConfig extends AiConfig {
  commit_language: string;
  preview_before_commit: boolean;
}

export interface SpaceEntry {
  id: string;
  kind: SpaceKind;
  name: string;
  path: string;
  color: string | null;
  emoji: string | null;
  icon_file: string | null;
  lucide_icon: string | null;
  push_target: string;
  pinned: boolean;
  group_id: string | null;
  sort_order: number;
  pinned_paths: string[];
  auto_sync_enabled: boolean;
  auto_sync_interval_secs: number;
  linked_grimoire_id: string | null;
  tickets_storage?: TicketStorageMode;
  last_opened_at: number | null;
}

export interface ModulesConfig {
  git: boolean;
  docs: boolean;
  ai_harness: boolean;
  grimoires: boolean;
  sanctuary: boolean;
  tickets: boolean;
  tasks: boolean;
  forge: boolean;
  terminal: boolean;
  ssh: boolean;
  onboarding_completed: boolean;
  active_profile: string;
}

export type SshViewMode = 'list' | 'columns' | 'grid';
export type SshAuthMethod = 'auto' | 'agent' | 'key_file' | 'password';
export type SshHostSource = 'manual' | 'ssh_config' | 'gitnook';
export type SshConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'host_key_prompt'
  | 'auth_prompt'
  | 'connected'
  | 'error';

export interface SshHostProfile {
  id: string;
  name: string;
  host: string;
  port: number;
  user: string;
  auth_method: SshAuthMethod;
  key_path: string | null;
  proxy_jump: string | null;
  default_path: string | null;
  pinned_paths: string[];
  color: string | null;
  emoji: string | null;
  group: string | null;
  source: SshHostSource;
  pinned: boolean;
  last_connected_at: number | null;
}

export interface SshProjectLink {
  host_id: string;
  remote_path: string | null;
}

export interface LocalDirEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  modified_at: number | null;
  is_hidden: boolean;
}

export interface LocalListDirResponse {
  path: string;
  entries: LocalDirEntry[];
}

export interface SshTunnelPreset {
  id: string;
  host_id: string;
  name: string;
  local_port: number;
  remote_host: string;
  remote_port: number;
}

export interface SshActiveTunnel {
  id: string;
  host_id: string;
  name: string;
  local_port: number;
  remote_host: string;
  remote_port: number;
  active_connections: number;
  started_at: number;
}

export interface SshSnippet {
  id: string;
  host_id: string | null;
  name: string;
  command: string;
  description: string | null;
}

export interface SshSnippetResult {
  exit_code: number;
  output: string;
  duration_ms: number;
}

export interface DiskUsageEntry {
  path: string;
  name: string;
  size_bytes: number;
  percent: number;
}

export interface DiskUsageReport {
  base_path: string;
  total_bytes: number;
  entries: DiskUsageEntry[];
}

export interface ListeningPortInfo {
  proto: string;
  local_addr: string;
  process: string;
}

export interface RemoteSecurityAudit {
  listening_ports: ListeningPortInfo[];
  recent_ssh_failures: string[];
  pending_updates_count: number | null;
  package_manager: string | null;
  collected_at: number;
}

export interface RemoteGitChangedFile {
  path: string;
  status: string;
  staged: boolean;
}

export interface RemoteGitBranch {
  name: string;
  is_current: boolean;
}

export interface RemoteGitCommit {
  hash: string;
  short_hash: string;
  message: string;
  author: string;
  date_relative: string;
}

export interface RemoteGitStatus {
  is_git_repo: boolean;
  repo_root: string;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  stash_count: number;
  changes: RemoteGitChangedFile[];
  branches: RemoteGitBranch[];
  remotes: string[];
  recent_commits: RemoteGitCommit[];
}

export interface SshConfig {
  default_view: SshViewMode;
  show_hidden_files: boolean;
  sync_terminal_cwd: boolean;
  confirm_delete: boolean;
  hosts: SshHostProfile[];
  project_links?: Record<string, SshProjectLink>;
  saved_tunnels?: SshTunnelPreset[];
  snippets?: SshSnippet[];
}

export interface DiscoveredSshHost {
  alias: string;
  host: string;
  port: number;
  user: string;
  key_path: string | null;
  proxy_jump: string | null;
}

export interface LocalSshKeyInfo {
  name: string;
  path: string;
  has_public_key: boolean;
}

export interface SshConnectionInfo {
  host_id: string;
  state: SshConnectionState;
  remote_home: string | null;
  server_banner: string | null;
  last_error: string | null;
  connected_at: number | null;
  sftp_ready: boolean;
}

export interface SshHostKeyChallenge {
  challenge_id: string;
  host_id: string;
  host: string;
  port: number;
  algorithm: string;
  fingerprint_sha256: string;
  mismatch: boolean;
  previous_fingerprint: string | null;
  /** Key is marked `@revoked` in a known_hosts file: connection is refused. */
  revoked?: boolean;
  /** Other host-key algorithms already trusted for this host (possible downgrade/MITM). */
  other_algorithms_known?: string[];
  known_fingerprints?: string[];
}

export interface SshAuthPrompt {
  prompt_id: string;
  host_id: string;
  kind: 'password' | 'key_passphrase';
  target_label: string;
  message: string | null;
}

export type RemoteEntryKind = 'file' | 'dir' | 'symlink' | 'other';

export interface RemoteDirEntry {
  name: string;
  path: string;
  kind: RemoteEntryKind;
  symlink_is_dir: boolean;
  symlink_target: string | null;
  size: number;
  modified_at: number | null;
  permissions_octal: string | null;
  permissions_display: string;
  uid: number | null;
  gid: number | null;
  is_hidden: boolean;
}

export interface SshListDirResponse {
  path: string;
  entries: RemoteDirEntry[];
}

export interface RemoteFileStat {
  path: string;
  kind: RemoteEntryKind;
  symlink_is_dir: boolean;
  symlink_target: string | null;
  size: number;
  modified_at: number | null;
  accessed_at: number | null;
  permissions_octal: string | null;
  permissions_display: string;
  uid: number | null;
  gid: number | null;
}

export interface RemoteFilePreview {
  path: string;
  name: string;
  size: number;
  modified_at: number | null;
  is_binary: boolean;
  truncated: boolean;
  content: string;
  base64_data: string | null;
  mime_hint: string;
  /** Content is not valid UTF-8 and was decoded lossily: editing would corrupt it. */
  is_lossy?: boolean;
}

export type TransferDirection = 'upload' | 'download';
export type TransferState = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface TransferItem {
  id: string;
  host_id: string;
  direction: TransferDirection;
  file_name: string;
  local_path: string;
  remote_path: string;
  bytes_done: number;
  bytes_total: number;
  state: TransferState;
  error: string | null;
  speed_bps: number;
  started_at: number;
  finished_at: number | null;
  file_mode?: number | null;
}

export interface SshPtySessionInfo {
  id: string;
  host_id: string;
  title: string;
  cwd: string;
  created_at: number;
  alive: boolean;
  exit_code: number | null;
  cols: number;
  rows: number;
}

export interface SshPtyAttachPayload {
  session: SshPtySessionInfo;
  snapshot: string;
  seq: number;
}

export interface SshPtyOutputEvent {
  session_id: string;
  host_id: string;
  seq: number;
  data: string;
}

export interface SshPtySessionsChangedEvent {
  host_id: string;
}

export type RemoteSearchMode = 'filename' | 'content';

export interface RemoteSearchHit {
  path: string;
  line_number: number | null;
  snippet: string | null;
}

export interface RemoteDiskMetric {
  filesystem: string;
  mount: string;
  total_bytes: number;
  used_bytes: number;
  avail_bytes: number;
}

export interface RemoteSystemMetrics {
  hostname: string;
  kernel: string;
  uptime_secs: number | null;
  cpu_cores: number;
  load_1: number | null;
  load_5: number | null;
  load_15: number | null;
  mem_total_bytes: number;
  mem_used_bytes: number;
  swap_total_bytes: number;
  swap_used_bytes: number;
  disks: RemoteDiskMetric[];
  has_systemctl: boolean;
  has_docker: boolean;
  has_rg: boolean;
  collected_at: number;
}

export interface SystemdUnitInfo {
  unit: string;
  load_state: string;
  active_state: string;
  sub_state: string;
  description: string;
}

export interface DockerContainerInfo {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string;
}

export type SshLogSourceKind = 'file' | 'systemd' | 'docker';

export interface SshLogChunkEvent {
  stream_id: string;
  host_id: string;
  data: string;
}

export interface SshLogClosedEvent {
  stream_id: string;
  host_id: string;
  reason: string | null;
}

export interface TerminalConfig {
  shell: string;
  font_size: number;
  theme_mode: TerminalThemeMode;
  confirm_multiline_paste: boolean;
}

export interface TerminalShellOption {
  path: string;
  name: string;
  is_default: boolean;
}

export interface TerminalHistoryEntry {
  command: string;
  count: number;
  last_used_at: number | null;
  shells: string[];
}

export interface TerminalSessionInfo {
  id: string;
  space_id: string;
  title: string;
  cwd: string;
  shell: string;
  created_at: number;
  alive: boolean;
  exit_code: number | null;
  has_running_child: boolean;
  cols: number;
  rows: number;
}

export interface TerminalAttachPayload {
  session: TerminalSessionInfo;
  snapshot: string;
  seq: number;
}

export interface TerminalOutputEvent {
  session_id: string;
  space_id: string;
  seq: number;
  data: string;
}

export interface TerminalSessionsChangedEvent {
  space_id: string;
}

export interface GitNookConfig {
  url: string;
  token: string;
  username: string;
  ssh_host: string;
  ssh_port: number;
}

export interface GitHubConfig {
  username: string;
  token: string;
}

export interface McpConfig {
  expose_notes: boolean;
}

export interface MigrationSummary {
  from_gitnook_desktop: boolean;
  from_docnook: boolean;
  from_notenook: boolean;
  imported_projects: number;
  imported_grimoires: number;
  imported_sanctuary: boolean;
  migrated_at: number | null;
}

export interface NookiConfig {
  project_layouts?: Record<string, { managed: boolean; roots: SpaceEntry[] }>;
  github_session?: string;
  gitnook_session?: string;
  commit_name?: string;
  commit_email?: string;
  stored_secrets?: Partial<Record<"github" | "gitnook" | "ai", boolean>>;
  spaces: SpaceEntry[];
  active_space_id: string | null;
  sanctuary_space_id: string | null;
  project_groups: ProjectGroup[];
  project_sort_mode: ProjectSortMode;
  project_rail_grouped: boolean;
  rail_width: number;
  modules: ModulesConfig;
  theme: ThemeMode;
  app_icon?: AppIconId;
  theme_preset?: ThemePresetId;
  reading_font?: ReadingFontFamily;
  reading_font_size?: number;
  locale: Locale;
  ui_bridge_mode?: boolean;
  initials_mode: InitialsMode;
  close_to_tray: boolean;
  default_clone_dir: string;
  gitnook: GitNookConfig;
  github: GitHubConfig;
  ai: UnifiedAiConfig;
  mcp: McpConfig;
  terminal: TerminalConfig;
  ssh: SshConfig;
  migration: MigrationSummary | null;
}

export interface UniversalSearchHit {
  kind: 'space' | 'doc' | 'note' | 'task' | 'dump' | string;
  space_id: string;
  space_name: string;
  space_kind: SpaceKind;
  rel_path: string | null;
  title: string;
  snippet: string;
  icon: string;
  score: number;
}

export interface OpenWindowInfo {
  label: string;
  title: string;
  visible: boolean;
}

export interface RenameSpaceResult {
  config: NookiConfig;
  old_path: string;
  new_path: string;
  folder_renamed: boolean;
}

export interface SpaceFsEvent {
  space_id: string;
  kind: 'docs' | 'notes' | 'dump' | 'git' | string;
  paths: string[];
}

// ── Git Client Types ─────────────────────────────────────────────────

export interface ChangedFile {
  path: string;
  status: string;
  staged: boolean;
  additions: number;
  deletions: number;
}

export interface CommitInfo {
  hash: string;
  short_hash: string;
  message: string;
  author: string;
  date_relative: string;
  is_pushed: boolean;
}

export interface RemoteInfo {
  name: string;
  url: string;
  ahead: number;
  behind: number;
  has_tracking: boolean;
}

export type RepoOperationState =
  | 'none'
  | 'rebase'
  | 'cherry_pick'
  | 'merge'
  | 'revert'
  | 'bisect';

export interface GitOpOutcome {
  status: 'ok' | 'conflict' | string;
  message: string;
  conflicts: string[];
}

export type RewriteAction = 'pick' | 'reword' | 'squash' | 'drop';

export interface RewritePlanEntry {
  hash: string;
  action: RewriteAction;
  message?: string | null;
}

export interface BranchInfo {
  name: string;
  is_current: boolean;
  upstream: string | null;
  last_commit_short: string;
  last_commit_message: string;
  last_commit_date: string;
}

export interface StashEntry {
  index: number;
  reference: string;
  message: string;
  date_relative: string;
}

export type BisectVerdict = 'good' | 'bad' | 'skip';

export interface BisectState {
  active: boolean;
  current_hash: string;
  current_short_hash: string;
  current_message: string;
  steps_remaining: number | null;
  culprit: CommitInfo | null;
  raw_status: string;
}

export interface ProjectConflictFile {
  path: string;
  ours: string;
  theirs: string;
}

export type ProjectConflictChoice = 'ours' | 'theirs' | 'both';

export interface RepoStatus {
  repo_path: string;
  repo_name: string;
  branch: string;
  detached_head: boolean;
  ahead: number;
  behind: number;
  has_upstream: boolean;
  operation_state: RepoOperationState;
  conflicted_files: string[];
  stash_count: number;
  files: ChangedFile[];
  remotes: RemoteInfo[];
}

export interface PlannedCommit {
  message: string;
  files: string[];
}

export interface ExecutedCommit {
  hash: string;
  message: string;
  files: string[];
}

export interface AiCommitPlanResponse {
  model_used: string;
  commits: PlannedCommit[];
  impacted_doc_pages: PageDriftInfo[];
}

export interface AiCommitResult {
  model_used: string;
  commits: ExecutedCommit[];
}

export interface RemotePushOutcome {
  remote: string;
  ok: boolean;
  summary: string;
}

export interface MultiPushResult {
  branch: string;
  results: RemotePushOutcome[];
}

export interface PathInspection {
  exists: boolean;
  is_dir: boolean;
  is_git_repo: boolean;
  is_empty: boolean;
}

export interface ProjectOpState {
  committing: boolean;
  pushing: boolean;
  pulling: boolean;
  fetching: boolean;
  badge?: 'done' | 'error';
}

// ── Forge Types (GitNook Server + GitHub) ────────────────────────────

export interface GitNookConnectionInfo {
  username: string;
  ssh_host: string;
  ssh_port: number;
  version?: string;
}

export interface RemoteRepoItem {
  provider: string;
  owner: string;
  name: string;
  full_name: string;
  description: string;
  is_private: boolean;
  default_branch: string;
  http_url: string;
  ssh_url: string;
  updated_at: string;
  pinned?: boolean;
  language?: string;
  stars?: number;
}

export interface GitNookLinkResult {
  remote_url: string;
  created: boolean;
}

export interface RemoteTreeEntry {
  name: string;
  path: string;
  kind: 'tree' | 'blob' | string;
  size: number | null;
}

export interface RemoteBlobContent {
  path: string;
  content: string;
  is_binary: boolean;
  size: number;
}

export interface RemoteCommitItem {
  hash: string;
  short_hash: string;
  message: string;
  author: string;
  date: string;
}

export interface GitNookPatItem {
  id: number;
  name: string;
  prefix: string;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
}

export interface GitNookSshKeyItem {
  id: number;
  name: string;
  fingerprint: string;
  created_at: string;
}

export interface GitNookSecurityStatus {
  totp_enabled: boolean;
  active_sessions: number;
  pat_count: number;
  ssh_key_count: number;
  recent_events: Array<Record<string, unknown>>;
}

export interface GitHubLocalConfig {
  detected: boolean;
  authenticated: boolean;
  can_create_repo: boolean;
  username: string;
  source: string;
  preferred_protocol: string;
  gh_installed: boolean;
  ssh_available: boolean;
}

export interface GitHubLinkResult {
  remote_url: string;
  created: boolean;
  username: string;
}

// ── Notes, Grimoires, Sanctuary & Tasks Types ────────────────────────

export interface GrimoireCard {
  id: string;
  path: string;
  slug: string;
  displayName: string;
  description: string;
  emoji: string;
  visibility: string;
  lastCommitMessage: string | null;
  lastCommitTimestamp: number | null;
  branch: string | null;
  dirtyCount: number;
  ahead: number;
  behind: number;
  hasRemote: boolean;
  remoteUrl: string | null;
  isGitRepo: boolean;
  isDumpVault: boolean;
  missingOnDisk: boolean;
  autoSyncEnabled: boolean;
  autoSyncIntervalSecs: number;
  pinnedPaths: string[];
  assetsDir: string;
  captureMode: string;
  journalDir: string;
  inboxFile: string;
}

export interface GrimoireSettingsUpdate {
  id: string;
  name?: string;
  slug?: string;
  description?: string;
  emoji?: string;
  visibility?: string;
  assetsDir?: string;
  captureMode?: string;
  journalDir?: string;
  inboxFile?: string;
  autoSyncEnabled?: boolean;
  autoSyncIntervalSecs?: number;
  remoteUrl?: string;
}

export interface FileTreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: FileTreeNode[];
}

export interface NoteIndexItem {
  path: string;
  title: string;
  tags: string[];
  wikilinks: string[];
  updatedAt: number;
  excerpt: string;
}

export interface BacklinkItem {
  sourcePath: string;
  sourceTitle: string;
  snippet: string;
  lineNumber: number;
}

export interface NoteSearchResult {
  path: string;
  title: string;
  lineNumber: number;
  snippet: string;
  score: number;
}

export interface DumpEntry {
  id: string;
  filePath: string;
  content: string;
  createdAt: string;
  category: string | null;
  status: string;
  movedTo: string | null;
}

export interface DumpTriageSuggestion {
  suggested_title: string;
  suggested_category: string;
  suggested_action: 'grimoire_note' | 'project_doc' | 'project_task' | 'archive' | string;
  target_space_id: string | null;
  target_section: string | null;
  extracted_tasks: string[];
  cleaned_markdown: string;
  model_used: string;
}

export interface TodoItem {
  id: string;
  path: string;
  noteTitle: string;
  lineNumber: number;
  text: string;
  completed: boolean;
  tags: string[];
  dueDate: string | null;
}

export interface GlobalTodoItem extends TodoItem {
  spaceId: string;
  spaceName: string;
  spaceKind: SpaceKind;
  spaceEmoji: string;
}

export interface VaultGitStatusFile {
  path: string;
  status: string;
}

export interface VaultGitStatusInfo {
  branch: string;
  hasRemote: boolean;
  remoteUrl: string | null;
  ahead: number;
  behind: number;
  files: VaultGitStatusFile[];
  suggestedMessage: string;
}

export interface VaultConflictFile {
  path: string;
  localContent: string;
  remoteContent: string;
}

export type VaultConflictChoice = 'keep_local' | 'keep_remote' | 'keep_both';

export interface VaultConflictResolution {
  path: string;
  choice: VaultConflictChoice;
  localContent: string;
  remoteContent: string;
}

export interface VaultSyncResult {
  status: string;
  committed: boolean;
  pushed: boolean;
  conflicts: VaultConflictFile[];
  message: string;
}

// ── Existing DocNook Types (preserved 100% for backward compatibility) ──

export interface CliAvailability {
  agy_available: boolean;
  claude_available: boolean;
  vibe_available: boolean;
  agy_default_model: string;
  agy_fast_model: string;
  agy_reasoning_model: string;
  agy_models: string[];
  claude_default_model: string;
  vibe_default_model: string;
  gemini_default_model: string;
  anthropic_default_model: string;
  openai_default_model: string;
  mistral_default_model: string;
  local_default_model: string;
}

export interface AiDocResult {
  model_used: string;
  provider_used: string;
  title: string | null;
  icon: string | null;
  tags: string[];
  markdown_body: string;
  summary: string;
  used_fallback?: boolean;
  elapsed_ms?: number;
  input_tokens?: number | null;
  output_tokens?: number | null;
}

export type RunKind = 'edit_page' | 'generate_page' | 'bootstrap' | 'drift_sync';

export type TaskState =
  | 'queued'
  | 'running'
  | 'verifying'
  | 'repairing'
  | 'ready_for_review'
  | 'applied'
  | 'failed'
  | 'cancelled';

export type RunStatus = 'running' | 'completed' | 'partial_failure' | 'failed' | 'cancelled';

export type DocManagedMode = 'auto' | 'hybrid' | 'manual';

export interface DocProvenance {
  managed: DocManagedMode;
  sources: string[];
  synced_commit?: string | null;
}

export type SensorSeverity = 'error' | 'warning';

export interface SensorIssue {
  sensor: string;
  severity: SensorSeverity;
  message: string;
  suggestion?: string | null;
}

export interface VerificationReport {
  passed: boolean;
  grounding_score: number;
  checked_refs: number;
  valid_refs: number;
  mermaid_blocks: number;
  issues: SensorIssue[];
  repair_attempts: number;
}

export interface PageProposal {
  rel_path: string | null;
  section_dir: string | null;
  result: AiDocResult;
  verification?: VerificationReport | null;
  provenance?: DocProvenance | null;
  auto_applied?: boolean;
}

export type HarnessEvent =
  | { type: 'run_started'; run_id: string; kind: RunKind; total_tasks: number }
  | {
      type: 'task_state_changed';
      run_id: string;
      task_id: string;
      label: string;
      state: TaskState;
    }
  | {
      type: 'activity';
      run_id: string;
      task_id: string;
      label: string;
      detail: string | null;
    }
  | { type: 'token_delta'; run_id: string; task_id: string; delta: string }
  | {
      type: 'sensor_report';
      run_id: string;
      task_id: string;
      report: VerificationReport;
    }
  | { type: 'fallback_triggered'; run_id: string; task_id: string; reason: string }
  | { type: 'task_completed'; run_id: string; task_id: string; proposal: PageProposal }
  | {
      type: 'task_failed';
      run_id: string;
      task_id: string;
      error: string;
      retryable: boolean;
    }
  | { type: 'run_finished'; run_id: string; status: RunStatus; elapsed_ms: number };

export type DriftSeverity = 'none' | 'low' | 'moderate' | 'critical';

export interface PageDriftInfo {
  rel_path: string;
  title: string;
  managed: DocManagedMode;
  sources: string[];
  inferred_sources: boolean;
  synced_commit: string | null;
  severity: DriftSeverity;
  changed_files: string[];
  commits_behind: number;
  broken_refs: string[];
  broken_links: string[];
}

export interface DocHealthReport {
  overall_score: number;
  coverage_score: number;
  freshness_score: number;
  integrity_score: number;
  total_pages: number;
  drifted_pages: number;
  critical_drift_pages: number;
  pages: PageDriftInfo[];
}

export interface BlueprintPageSpec {
  id: string;
  section_dir: string;
  rel_path: string;
  title: string;
  icon: string;
  goal: string;
  sources: string[];
  include_mermaid: boolean;
  managed: DocManagedMode;
  selected: boolean;
  already_exists: boolean;
}

export interface BootstrapPlan {
  summary: string;
  pages: BlueprintPageSpec[];
  model_used: string;
  provider_used: string;
}

export interface PersistedTaskRecord {
  task_id: string;
  label: string;
  rel_path: string | null;
  section_dir: string | null;
  state: TaskState;
  proposal: PageProposal | null;
  error: string | null;
}

export interface PersistedRunSnapshot {
  run_id: string;
  kind: RunKind;
  status: RunStatus;
  created_at: number;
  tasks: PersistedTaskRecord[];
}

export interface ApplyProposalItem {
  rel_path: string | null;
  section_dir: string | null;
  title: string;
  icon: string;
  tags: string[];
  markdown_body: string;
  provenance: DocProvenance | null;
}

export interface ApplyProposalsResult {
  applied_paths: string[];
  suggested_commit_message: string;
}

export interface RunHistoryItem {
  run_id: string;
  kind: RunKind;
  status: RunStatus;
  created_at: number;
  elapsed_ms: number;
  provider_used: string | null;
  model_used: string | null;
  total_tasks: number;
  succeeded_tasks: number;
  failed_tasks: number;
  avg_grounding_score: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  used_fallback: boolean;
  summary: string;
}

export interface StartHarnessJobResponse {
  run_id: string;
  task_id: string;
}

export interface IndexStats {
  total_files: number;
  parsed_files: number;
  cached_files: number;
  total_symbols: number;
  total_edges: number;
  elapsed_ms: number;
  languages: Record<string, number>;
}

export interface RepoIndexSummary {
  stats: IndexStats;
  top_files: string[];
}

export interface RepoEntry {
  id: string;
  name: string;
  path: string;
  icon: string;
  pinned?: boolean;
  last_opened_at?: number;
}

export interface AppConfig {
  repos: RepoEntry[];
  theme: ThemeMode;
  locale: Locale;
  default_clone_dir: string;
  gitnook: GitNookConfig;
  ai: AiConfig;
}

export interface ManifestSection {
  id: string;
  title: string;
  icon: string;
}

export interface DocNookManifest {
  version: number;
  name: string;
  icon: string;
  description: string;
  rootFiles: string[];
  docsDir: string;
  assetsDir: string;
  sections: ManifestSection[];
}

export interface RepoSummary {
  id: string;
  name: string;
  path: string;
  icon: string;
  description: string;
  initialized: boolean;
  doc_count: number;
  is_git_repo: boolean;
  branch: string | null;
  doc_dirty_count: number;
  code_dirty_count: number;
  code_commits_since_doc: number;
  recent_code_files: string[];
  ahead: number;
  behind: number;
  has_remote: boolean;
  remotes: string[];
  last_commit_message: string | null;
  last_commit_timestamp: number | null;
  last_opened_at: number | null;
}

export interface ScannedRepoCandidate {
  name: string;
  path: string;
  is_git_repo: boolean;
  has_docnook: boolean;
  doc_count: number;
  already_added: boolean;
}

export interface DocPageMeta {
  title: string;
  icon: string;
  status: PageStatus;
  order: number;
  tags: string[];
  docnook?: DocProvenance | null;
}

export interface DocTreeNode {
  id: string;
  title: string;
  icon: string;
  rel_path: string | null;
  dir_path: string | null;
  is_root_file: boolean;
  is_section: boolean;
  status: PageStatus | null;
  order: number;
  tags: string[];
  children: DocTreeNode[];
}

export interface RepoWorkspaceData {
  repo: RepoSummary;
  manifest: DocNookManifest | null;
  root_files: DocTreeNode[];
  sections: DocTreeNode[];
}

export interface DocPageContent {
  rel_path: string;
  is_root_file: boolean;
  raw_content: string;
  frontmatter: DocPageMeta | null;
  body: string;
  updated_at: number;
}

export interface SearchHit {
  repo_id: string;
  repo_name: string;
  repo_icon: string;
  rel_path: string;
  title: string;
  icon: string;
  snippet: string;
  is_root_file: boolean;
}

export interface GitDocFileChange {
  path: string;
  status: string;
  staged: boolean;
}

export interface RemoteStatus {
  name: string;
  url: string;
  ahead: number;
  behind: number;
}

export interface GitCommitItem {
  hash: string;
  short_hash: string;
  message: string;
  author: string;
  timestamp: number;
}

export interface GitConflictFile {
  path: string;
  ours: string;
  theirs: string;
  raw: string;
}

export interface GitDocStatus {
  is_git_repo: boolean;
  branch: string | null;
  remotes: RemoteStatus[];
  doc_changes: GitDocFileChange[];
  code_dirty_count: number;
  conflicts: GitConflictFile[];
}

export type ConflictChoice = 'ours' | 'theirs' | 'both' | 'custom';

export interface SyncResult {
  success: boolean;
  message: string;
  conflicts: GitConflictFile[];
}

export type TicketType = 'epic' | 'story' | 'task' | 'bug' | 'chore';
export type TicketPriority = 'urgent' | 'high' | 'medium' | 'low';
export type ColumnCategory = 'todo' | 'in_progress' | 'done';
export type SprintStatus = 'planned' | 'active' | 'completed';
export type CommentAuthorKind = 'human' | 'agent';
export type CommentKind =
  | 'comment'
  | 'status_change'
  | 'claimed'
  | 'implementation_report'
  | 'review';
export type SkillInstallTarget = 'agents' | 'claude' | 'cursor';

export interface BoardColumn {
  id: string;
  name: string;
  category: ColumnCategory;
  color: string;
  wipLimit: number | null;
  order: number;
}

export interface BoardLabel {
  name: string;
  color: string;
}

export interface BoardSprint {
  id: string;
  name: string;
  goal: string;
  status: SprintStatus;
  startDate: string | null;
  endDate: string | null;
}

export interface BoardConfig {
  version: number;
  projectKey: string;
  nextNumber: number;
  defaultBranchPrefix: string;
  columns: BoardColumn[];
  labels: BoardLabel[];
  sprints: BoardSprint[];
}

export interface AcceptanceCriterion {
  text: string;
  done: boolean;
}

export interface AgentLock {
  agent: string;
  claimedAt: string;
  sessionId: string | null;
}

export interface TicketComment {
  id: string;
  author: string;
  authorKind: CommentAuthorKind;
  kind: CommentKind;
  body: string;
  createdAt: string;
  filesChanged: string[];
  commits: string[];
}

export interface Ticket {
  id: string;
  /** Human-readable reference when distinct from internal UUID (e.g. `#12` or `~ab12cd` on shared boards) */
  displayKey?: string;
  collabDraft?: boolean;
  collabPending?: boolean;
  collabConflict?: boolean;
  number: number;
  title: string;
  ticketType: TicketType;
  status: string;
  priority: TicketPriority;
  order: number;
  labels: string[];
  assignee: string | null;
  reporter: string;
  epicId: string | null;
  sprintId: string | null;
  storyPoints: number | null;
  dueDate: string | null;
  branch: string | null;
  linkedFiles: string[];
  linkedCommits: string[];
  blockedBy: string[];
  agentLock: AgentLock | null;
  description: string;
  acceptanceCriteria: AcceptanceCriterion[];
  comments: TicketComment[];
  createdAt: string;
  updatedAt: string;
  filePath: string;
}

export interface TicketFilter {
  status?: string | null;
  ticketType?: TicketType | null;
  priority?: TicketPriority | null;
  label?: string | null;
  sprintId?: string | null;
  assignee?: string | null;
  epicId?: string | null;
  search?: string | null;
  includeDone?: boolean | null;
  onlyReady?: boolean | null;
}

export interface BoardStats {
  total: number;
  byStatus: Record<string, number>;
  blockedCount: number;
  lockedCount: number;
  readyCount: number;
}

export interface BoardSnapshot {
  config: BoardConfig;
  storageMode: TicketStorageMode;
  boardDir: string;
  tickets: Ticket[];
  stats: BoardStats;
}

export interface BlockerStatus {
  id: string;
  title: string;
  status: string;
  done: boolean;
}

export interface TicketDetail {
  ticket: Ticket;
  blockers: BlockerStatus[];
  children: Ticket[];
  isBlocked: boolean;
}

export interface CreateTicketInput {
  title: string;
  ticketType?: TicketType;
  priority?: TicketPriority;
  status?: string;
  description?: string;
  acceptanceCriteria?: AcceptanceCriterion[];
  labels?: string[];
  assignee?: string;
  reporter?: string;
  epicId?: string;
  sprintId?: string;
  storyPoints?: number;
  dueDate?: string;
  branch?: string;
  linkedFiles?: string[];
  blockedBy?: string[];
}

export interface UpdateTicketInput {
  title?: string;
  ticketType?: TicketType;
  priority?: TicketPriority;
  status?: string;
  order?: number;
  description?: string;
  acceptanceCriteria?: AcceptanceCriterion[];
  toggleCriterionIndex?: number;
  labels?: string[];
  assignee?: string | null;
  epicId?: string | null;
  sprintId?: string | null;
  storyPoints?: number | null;
  dueDate?: string | null;
  branch?: string | null;
  linkedFiles?: string[];
  linkedCommits?: string[];
  blockedBy?: string[];
}

export interface MoveTicketResult {
  ticket: Ticket;
  wipWarning: string | null;
}

export interface AddCommentInput {
  body: string;
  author?: string;
  authorKind?: CommentAuthorKind;
  kind?: CommentKind;
  filesChanged?: string[];
  commits?: string[];
}

export interface CompleteTicketInput {
  summary: string;
  agentName?: string;
  targetStatus?: string;
  filesChanged?: string[];
  commits?: string[];
  testsRun?: string;
  checkAllCriteria?: boolean;
}
