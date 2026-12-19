export type ThemeMode = 'system' | 'light' | 'dark';
export type Locale = 'fr' | 'en';
export type PageStatus = 'draft' | 'review' | 'done';
export type AiProvider =
  | 'agy'
  | 'claude'
  | 'vibe'
  | 'gemini_api'
  | 'anthropic_api'
  | 'open_ai_api'
  | 'mistral_api';

export interface AiConfig {
  provider: AiProvider;
  model: string;
  api_key: string;
}

export interface CliAvailability {
  agy_available: boolean;
  claude_available: boolean;
  vibe_available: boolean;
  agy_default_model: string;
  claude_default_model: string;
  vibe_default_model: string;
  gemini_default_model: string;
  anthropic_default_model: string;
  openai_default_model: string;
  mistral_default_model: string;
}

export interface AiDocResult {
  model_used: string;
  provider_used: string;
  title: string | null;
  icon: string | null;
  tags: string[];
  markdown_body: string;
  summary: string;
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
  ahead: number;
  behind: number;
  has_remote: boolean;
  remotes: string[];
  last_commit_message: string | null;
  last_commit_timestamp: number | null;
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

export interface GitDocStatus {
  is_git_repo: boolean;
  branch: string | null;
  remotes: RemoteStatus[];
  doc_changes: GitDocFileChange[];
  code_dirty_count: number;
  conflicts: GitConflictFile[];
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

export type ConflictChoice = 'ours' | 'theirs' | 'both' | 'custom';

export interface SyncResult {
  success: boolean;
  message: string;
  conflicts: GitConflictFile[];
}
