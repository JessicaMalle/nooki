export type ThemeMode = 'system' | 'light' | 'dark';
export type Locale = 'fr' | 'en';
export type PageStatus = 'draft' | 'review' | 'done';
export type AiRole = 'fast' | 'reasoning';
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
}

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

export interface GitNookConfig {
  url: string;
  token: string;
  username: string;
  ssh_host: string;
  ssh_port: number;
}

export interface GitNookConnectionInfo {
  username: string;
  ssh_host: string;
  ssh_port: number;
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
