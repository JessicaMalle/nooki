import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import type {
  AiDocResult,
  AppConfig,
  CliAvailability,
  ConflictChoice,
  DocNookManifest,
  DocPageContent,
  DocPageMeta,
  GitCommitItem,
  GitDocStatus,
  GitNookConnectionInfo,
  RemoteRepoItem,
  RepoSummary,
  RepoWorkspaceData,
  ScannedRepoCandidate,
  SearchHit,
  SyncResult,
} from '@/types';

export const api = {
  getConfig: () => invoke<AppConfig>('get_config'),
  updateConfig: (config: AppConfig) => invoke<AppConfig>('update_config', { config }),
  listRepos: () => invoke<RepoSummary[]>('list_repos'),
  addLocalRepo: (path: string) => invoke<RepoSummary>('add_local_repo', { path }),
  addMultipleRepos: (paths: string[]) => invoke<RepoSummary[]>('add_multiple_repos', { paths }),
  removeRepo: (repoId: string) => invoke<void>('remove_repo', { repoId }),
  scanFolder: (parentPath: string) => invoke<ScannedRepoCandidate[]>('scan_folder', { parentPath }),
  openRepoWorkspace: (repoId: string) => invoke<RepoWorkspaceData>('open_repo_workspace', { repoId }),
  stopWatching: () => invoke<void>('stop_watching'),

  initDocNook: (params: {
    repoId: string;
    name: string;
    icon: string;
    description: string;
    sectionIds: string[];
  }) => invoke<DocNookManifest>('init_docnook', params),

  readPage: (repoId: string, relPath: string) =>
    invoke<DocPageContent>('read_page', { repoId, relPath }),
  savePage: (repoId: string, relPath: string, body: string, frontmatter: DocPageMeta | null) =>
    invoke<number>('save_page', { repoId, relPath, body, frontmatter }),
  createPage: (params: {
    repoId: string;
    parentDir: string;
    title: string;
    icon: string;
    asFolderIndex: boolean;
  }) => invoke<string>('create_page', params),
  createPageWithContent: (params: {
    repoId: string;
    parentDir: string;
    title: string;
    icon: string;
    body: string;
    frontmatter: DocPageMeta | null;
  }) => invoke<string>('create_page_with_content', params),
  deletePage: (repoId: string, relPath: string) =>
    invoke<void>('delete_page', { repoId, relPath }),
  saveAsset: (repoId: string, pageRelPath: string, filename: string, base64Data: string) =>
    invoke<string>('save_asset', { repoId, pageRelPath, filename, base64Data }),

  searchDocs: (query: string, limit?: number) =>
    invoke<SearchHit[]>('search_docs', { query, limit }),

  gitDocStatus: (repoId: string) => invoke<GitDocStatus>('git_doc_status', { repoId }),
  gitCommitDocs: (repoId: string, files: string[], message: string) =>
    invoke<string>('git_commit_docs', { repoId, files, message }),
  gitPullRepo: (repoId: string, remote?: string | null) =>
    invoke<SyncResult>('git_pull_repo', { repoId, remote: remote ?? null }),
  gitPushRepo: (repoId: string, remote?: string | null) =>
    invoke<SyncResult>('git_push_repo', { repoId, remote: remote ?? null }),
  gitCloneAndAdd: (url: string, targetParentDir: string) =>
    invoke<RepoSummary>('git_clone_and_add', { url, targetParentDir }),

  gitFileHistory: (repoId: string, relPath: string, limit?: number) =>
    invoke<GitCommitItem[]>('git_file_history', { repoId, relPath, limit }),
  gitFileAtCommit: (repoId: string, commitHash: string, relPath: string) =>
    invoke<string>('git_file_at_commit', { repoId, commitHash, relPath }),
  gitRestoreFile: (repoId: string, commitHash: string, relPath: string) =>
    invoke<void>('git_restore_file', { repoId, commitHash, relPath }),
  gitResolveConflict: (
    repoId: string,
    relPath: string,
    choice: ConflictChoice,
    customContent?: string | null
  ) =>
    invoke<void>('git_resolve_conflict', {
      repoId,
      relPath,
      choice,
      customContent: customContent ?? null,
    }),

  testGitNookConnection: (url: string, token: string) =>
    invoke<GitNookConnectionInfo>('test_gitnook_connection', { url, token }),
  listGitNookRepos: () => invoke<RemoteRepoItem[]>('list_gitnook_repos'),

  checkAiAvailability: () => invoke<CliAvailability>('check_ai_availability'),
  aiEditDocPage: (params: {
    repoId: string;
    relPath: string;
    currentBody?: string | null;
    instruction: string;
  }) => invoke<AiDocResult>('ai_edit_doc_page', params),
  aiGenerateDocPage: (params: {
    repoId: string;
    sectionDir: string;
    instruction: string;
  }) => invoke<AiDocResult>('ai_generate_doc_page', params),
};

export async function pickDirectory(title: string): Promise<string | null> {
  const result = await openDialog({
    directory: true,
    multiple: false,
    title,
  });
  return typeof result === 'string' ? result : null;
}

export function resolveLocalAssetUrl(repoPath: string, pageRelPath: string, relAsset: string): string {
  const cleanRel = relAsset.replace(/^\.\//, '');
  const baseParts = pageRelPath.split('/').slice(0, -1);
  const targetParts = cleanRel.split('/');
  const combined = [...baseParts];
  for (const part of targetParts) {
    if (part === '.' || part === '') continue;
    if (part === '..') {
      combined.pop();
    } else {
      combined.push(part);
    }
  }
  const absPath = `${repoPath.replace(/\/+$/, '')}/${combined.join('/')}`;
  return convertFileSrc(absPath);
}
