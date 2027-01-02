import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import type {
  AiCommitPlanResponse,
  AiCommitResult,
  AiDocResult,
  AiRole,
  AppIconId,
  ApplyProposalItem,
  ApplyProposalsResult,
  BacklinkItem,
  BisectState,
  BisectVerdict,
  BlueprintPageSpec,
  BootstrapPlan,
  BranchInfo,
  CliAvailability,
  CommitInfo,
  ConflictChoice,
  DocHealthReport,
  DocNookManifest,
  DocPageContent,
  DocPageMeta,
  DumpEntry,
  DumpTriageSuggestion,
  ExecutedCommit,
  FileTreeNode,
  GitCommitItem,
  GitDocStatus,
  GitHubLinkResult,
  GitHubLocalConfig,
  GitNookConnectionInfo,
  GitNookLinkResult,
  GitNookPatItem,
  GitNookSecurityStatus,
  GitNookSshKeyItem,
  GitOpOutcome,
  GlobalTodoItem,
  GrimoireCard,
  GrimoireSettingsUpdate,
  ModulesConfig,
  MultiPushResult,
  NookiConfig,
  NoteIndexItem,
  NoteSearchResult,
  OpenWindowInfo,
  PathInspection,
  PersistedRunSnapshot,
  PlannedCommit,
  ProjectConflictChoice,
  ProjectConflictFile,
  ProjectSortMode,
  RemoteBlobContent,
  RemoteCommitItem,
  RemoteRepoItem,
  RemoteTreeEntry,
  RenameSpaceResult,
  RepoIndexSummary,
  RepoStatus,
  RepoSummary,
  RepoWorkspaceData,
  RewritePlanEntry,
  RunHistoryItem,
  ScannedRepoCandidate,
  SearchHit,
  StartHarnessJobResponse,
  StashEntry,
  SyncResult,
  AddCommentInput,
  BoardConfig,
  BoardSnapshot,
  CompleteTicketInput,
  CreateTicketInput,
  MoveTicketResult,
  SkillInstallTarget,
  Ticket,
  TicketDetail,
  TicketFilter,
  TicketStorageMode,
  UpdateTicketInput,
  TerminalAttachPayload,
  TerminalHistoryEntry,
  TerminalSessionInfo,
  TerminalShellOption,
  TodoItem,
  UniversalSearchHit,
  VaultConflictResolution,
  VaultGitStatusInfo,
  VaultSyncResult,
  DiscoveredSshHost,
  DiskUsageReport,
  DockerContainerInfo,
  LocalListDirResponse,
  LocalSshKeyInfo,
  RemoteFilePreview,
  RemoteFileStat,
  RemoteGitStatus,
  RemoteSearchHit,
  RemoteSearchMode,
  RemoteSecurityAudit,
  RemoteSystemMetrics,
  SshActiveTunnel,
  SshConfig,
  SshConnectionInfo,
  SshHostProfile,
  SshListDirResponse,
  SshLogSourceKind,
  SshPtyAttachPayload,
  SshPtySessionInfo,
  SshSnippet,
  SshSnippetResult,
  SshTunnelPreset,
  SystemdUnitInfo,
  TransferItem,
} from '@/types';

export const api = {
  setupSources: (provider:string) => invoke<{legacy: {user:string;url:string}|null; gh:GitHubLocalConfig|null; browser?:boolean}>('setup_sources',{provider}),
  startDevice: (server:string|null) => invoke<{id:string;code:string;url:string;interval:number}>('start_device',{server}),
  pollDevice: (id:string) => invoke<{interval:number;config?:NookiConfig}>('poll_device',{id}),
  cancelDevice: (id:string) => invoke<void>('cancel_device',{id}),
  connectSource: (provider:string,source:string,server:string,token='') => invoke<NookiConfig>('connect_source',{provider,source,server,token}),
  githubInstallations: () => invoke<number[]|null>('github_installations'),
  githubPage: (installation:number|null,page:number) => invoke<RemoteRepoItem[]>('github_page',{installation,page}),
  localRemotes: () => invoke<[string,string][]>('local_remotes'),
  saveIdentity: (name:string,email:string)=>invoke<NookiConfig>('save_identity',{name,email}),
  currentIdentity: ()=>invoke<[string,string]>('current_identity'),

  forgetCredential: (kind: 'github'|'gitnook'|'ai') => invoke<NookiConfig>('forget_credential',{kind}),
  // ── Unified Nooki Config, Spaces, Modules, Search & Multi-Window ──
  getNookiConfig: () => invoke<NookiConfig>('get_nooki_config'),
  setAppIconPreview: (iconId: AppIconId, isDark: boolean, persist = false) =>
    invoke<void>('set_app_icon_preview', { iconId, isDark, persist }),
  saveNookiConfig: (config: NookiConfig) =>
    invoke<NookiConfig>('save_nooki_config_cmd', { config }),
  applyModuleProfile: (profile: string) =>
    invoke<NookiConfig>('apply_module_profile', { profile }),
  updateModules: (modules: ModulesConfig) => invoke<NookiConfig>('update_modules', { modules }),
  setActiveSpace: (spaceId: string) => invoke<NookiConfig>('set_active_space', { spaceId }),

  addLocalRepo: (path: string) => invoke<RepoSummary>('add_local_repo', { path }),
  createEmptyProject: (name: string) => invoke<string>('create_empty_project', { name }),
  changeProjectRoot: (projectId: string, rootId: string | null, path: string | null) =>
    invoke<string>('change_project_root', { projectId, rootId, path }),
  addMultipleRepos: (paths: string[]) => invoke<RepoSummary[]>('add_multiple_repos', { paths }),
  removeRepo: (repoId: string) => invoke<NookiConfig>('remove_repo', { repoId }),
  scanFolder: (parentPath: string) =>
    invoke<ScannedRepoCandidate[]>('scan_folder', { parentPath }),

  setSpaceColor: (spaceId: string, color: string) =>
    invoke<NookiConfig>('set_space_color', { spaceId, color }),
  setSpaceLucideIcon: (spaceId: string, lucideIcon: string | null) =>
    invoke<NookiConfig>('set_space_lucide_icon', { spaceId, lucideIcon }),
  setSpaceIconFile: (spaceId: string, sourcePath: string) =>
    invoke<NookiConfig>('set_space_icon_file', { spaceId, sourcePath }),
  clearSpaceIconFile: (spaceId: string) =>
    invoke<NookiConfig>('clear_space_icon_file', { spaceId }),
  getSpaceIcons: () => invoke<Record<string, string>>('get_space_icons'),
  setSpacePushTarget: (spaceId: string, pushTarget: string) =>
    invoke<NookiConfig>('set_space_push_target', { spaceId, pushTarget }),
  setProjectLinkedGrimoire: (projectId: string, grimoireId: string | null) =>
    invoke<NookiConfig>('set_project_linked_grimoire', { projectId, grimoireId }),
  getDefaultCloneDir: () => invoke<string>('get_default_clone_dir'),

  rebuildSearchIndex: () => invoke<number>('rebuild_search_index'),
  universalSearch: (query: string, limit?: number) =>
    invoke<UniversalSearchHit[]>('universal_search', { query, limit }),

  watchSpace: (spaceId: string) => invoke<void>('watch_space', { spaceId }),
  stopWatching: () => invoke<void>('stop_watching'),

  openSanctuaryWindow: () => invoke<string>('open_sanctuary_window_cmd'),
  openQuickCaptureWindow: () => invoke<string>('open_quick_capture_window_cmd'),
  openDetachedSpaceWindow: (spaceId: string, mode: string) =>
    invoke<string>('open_detached_space_window_cmd', { spaceId, mode }),
  listOpenWindows: () => invoke<OpenWindowInfo[]>('list_open_windows_cmd'),
  focusWindow: (label: string) => invoke<boolean>('focus_window_cmd', { label }),

  // ── Project Groups, Pinning & Rail Sorting ────────────────────────
  setProjectRailPrefs: (sortMode: ProjectSortMode, grouped: boolean) =>
    invoke<NookiConfig>('set_project_rail_prefs', { sortMode, grouped }),
  toggleSpacePinned: (spaceId: string) =>
    invoke<NookiConfig>('toggle_space_pinned', { spaceId }),
  createProjectGroup: (name: string, color?: string | null, emoji?: string | null) =>
    invoke<NookiConfig>('create_project_group', {
      name,
      color: color ?? null,
      emoji: emoji ?? null,
    }),
  updateProjectGroup: (
    groupId: string,
    name: string,
    color?: string | null,
    emoji?: string | null
  ) =>
    invoke<NookiConfig>('update_project_group', {
      groupId,
      name,
      color: color ?? null,
      emoji: emoji ?? null,
    }),
  deleteProjectGroup: (groupId: string) =>
    invoke<NookiConfig>('delete_project_group', { groupId }),
  toggleProjectGroupCollapsed: (groupId: string) =>
    invoke<NookiConfig>('toggle_project_group_collapsed', { groupId }),
  assignProjectGroup: (spaceId: string, groupId: string | null) =>
    invoke<NookiConfig>('assign_project_group', { spaceId, groupId }),
  autoGroupProjectsByFolder: (overwriteExisting = false) =>
    invoke<NookiConfig>('auto_group_projects_by_folder', { overwriteExisting }),
  reorderProjects: (
    orderedIds: string[],
    movedSpaceId?: string | null,
    newGroupId?: string | null,
    updateGroup = false
  ) =>
    invoke<NookiConfig>('reorder_projects', {
      orderedIds,
      movedSpaceId: movedSpaceId ?? null,
      newGroupId: updateGroup ? (newGroupId ?? null) : undefined,
    }),
  moveProjectDrop: (params: {
    spaceId: string;
    updateGroup?: boolean;
    targetGroupId?: string | null;
    pinned?: boolean | null;
    orderedIds?: string[] | null;
  }) =>
    invoke<NookiConfig>('move_project_drop', {
      spaceId: params.spaceId,
      updateGroup: params.updateGroup ?? false,
      targetGroupId: params.targetGroupId ?? null,
      pinned: params.pinned ?? null,
      orderedIds: params.orderedIds ?? null,
    }),
  createGroupWithProjects: (params: {
    name: string;
    color?: string | null;
    emoji?: string | null;
    projectIds: string[];
  }) =>
    invoke<NookiConfig>('create_group_with_projects', {
      name: params.name,
      color: params.color ?? null,
      emoji: params.emoji ?? null,
      projectIds: params.projectIds,
    }),
  reorderProjectGroups: (orderedGroupIds: string[]) =>
    invoke<NookiConfig>('reorder_project_groups', { orderedGroupIds }),
  setRailWidth: (width: number) => invoke<NookiConfig>('set_rail_width', { width }),
  renameSpace: (params: {
    spaceId: string;
    newName: string;
    renameFolder: boolean;
    newFolderName?: string | null;
  }) =>
    invoke<RenameSpaceResult>('rename_space', {
      spaceId: params.spaceId,
      newName: params.newName,
      renameFolder: params.renameFolder,
      newFolderName: params.newFolderName ?? null,
    }),

  // ── Full Git Client + AI Commits ──────────────────────────────────
  getGitRepoStatus: (spaceId?: string | null, repoPath?: string | null) =>
    invoke<RepoStatus>('get_git_repo_status', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
    }),
  getGitFileDiff: (
    filePath: string,
    status: string,
    spaceId?: string | null,
    repoPath?: string | null
  ) =>
    invoke<string>('get_git_file_diff', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      filePath,
      status,
    }),
  getGitCommitHistory: (
    spaceId?: string | null,
    limit?: number,
    repoPath?: string | null,
    branch?: string | null
  ) =>
    invoke<CommitInfo[]>('get_git_commit_history', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      limit: limit ?? 40,
      branch: branch ?? null,
    }),
  getGitCommitDiff: (hash: string, spaceId?: string | null, repoPath?: string | null) =>
    invoke<string>('get_git_commit_diff', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      hash,
    }),
  planAiCommits: (spaceId?: string | null, repoPath?: string | null) =>
    invoke<AiCommitPlanResponse>('plan_ai_commits', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
    }),
  executeGitCommitPlan: (
    commits: PlannedCommit[],
    spaceId?: string | null,
    repoPath?: string | null
  ) =>
    invoke<ExecutedCommit[]>('execute_git_commit_plan', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      commits,
    }),
  aiCommitNow: (spaceId?: string | null, repoPath?: string | null) =>
    invoke<AiCommitResult>('ai_commit_now', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
    }),
  gitAddRemote: (name: string, url: string, spaceId?: string | null, repoPath?: string | null) =>
    invoke<void>('git_add_remote', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      name,
      url,
    }),
  gitSetRemoteUrl: (
    name: string,
    url: string,
    spaceId?: string | null,
    repoPath?: string | null
  ) =>
    invoke<void>('git_set_remote_url', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      name,
      url,
    }),
  gitRemoveRemote: (name: string, spaceId?: string | null, repoPath?: string | null) =>
    invoke<void>('git_remove_remote', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      name,
    }),
  gitFetchAll: (spaceId?: string | null, repoPath?: string | null) =>
    invoke<string>('git_fetch_all_cmd', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
    }),
  gitPushProject: (
    target?: string | null,
    force?: boolean,
    spaceId?: string | null,
    repoPath?: string | null,
    forceWithLease?: boolean
  ) =>
    invoke<MultiPushResult>('git_push_project', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      target: target ?? '__all__',
      force: force ?? false,
      forceWithLease: forceWithLease ?? false,
    }),
  gitPullProject: (remote?: string | null, spaceId?: string | null, repoPath?: string | null) =>
    invoke<string>('git_pull_project', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      remote: remote ?? null,
    }),
  inspectDirectory: (path: string) => invoke<PathInspection>('inspect_directory_cmd', { path }),
  initGitProject: (params: {
    parentDir: string;
    folderName: string | null;
    defaultBranch: string;
    createReadme: boolean;
    initialCommit: boolean;
  }) => invoke<RepoSummary>('init_git_project', params),
  cloneRemoteProject: (url: string, parentDir: string, folderName: string, projectId?: string) =>
    invoke<RepoSummary>('clone_remote_project', { url, parentDir, folderName, projectId }),

  // ── Advanced Git: History, Branches, Stash, Bisect & Conflicts ────
  gitRewordCommit: (
    hash: string,
    newMessage: string,
    spaceId?: string | null,
    repoPath?: string | null
  ) =>
    invoke<GitOpOutcome>('git_reword_commit', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      hash,
      newMessage,
    }),
  gitRewriteHistory: (params: {
    baseCommit: string | null;
    entries: RewritePlanEntry[];
    autostash?: boolean;
    spaceId?: string | null;
    repoPath?: string | null;
  }) =>
    invoke<GitOpOutcome>('git_rewrite_history', {
      spaceId: params.spaceId ?? null,
      repoPath: params.repoPath ?? null,
      baseCommit: params.baseCommit,
      entries: params.entries,
      autostash: params.autostash ?? false,
    }),
  gitCherryPick: (hash: string, spaceId?: string | null, repoPath?: string | null) =>
    invoke<GitOpOutcome>('git_cherry_pick', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      hash,
    }),
  gitRevertCommit: (hash: string, spaceId?: string | null, repoPath?: string | null) =>
    invoke<GitOpOutcome>('git_revert_commit', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      hash,
    }),
  gitResetSoft: (targetRef: string, spaceId?: string | null, repoPath?: string | null) =>
    invoke<string>('git_reset_soft', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      targetRef,
    }),
  gitGetProjectConflicts: (spaceId?: string | null, repoPath?: string | null) =>
    invoke<ProjectConflictFile[]>('git_get_project_conflicts', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
    }),
  gitResolveProjectConflict: (
    filePath: string,
    choice: ProjectConflictChoice,
    spaceId?: string | null,
    repoPath?: string | null
  ) =>
    invoke<void>('git_resolve_project_conflict', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      filePath,
      choice,
    }),
  gitContinueOperation: (spaceId?: string | null, repoPath?: string | null) =>
    invoke<GitOpOutcome>('git_continue_operation', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
    }),
  gitAbortOperation: (spaceId?: string | null, repoPath?: string | null) =>
    invoke<string>('git_abort_operation', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
    }),
  gitListBranches: (spaceId?: string | null, repoPath?: string | null) =>
    invoke<BranchInfo[]>('git_list_branches', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
    }),
  gitSwitchBranch: (name: string, spaceId?: string | null, repoPath?: string | null) =>
    invoke<string>('git_switch_branch', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      name,
    }),
  gitCreateBranch: (params: {
    name: string;
    startPoint?: string | null;
    checkout?: boolean;
    spaceId?: string | null;
    repoPath?: string | null;
  }) =>
    invoke<string>('git_create_branch', {
      spaceId: params.spaceId ?? null,
      repoPath: params.repoPath ?? null,
      name: params.name,
      startPoint: params.startPoint ?? null,
      checkout: params.checkout ?? true,
    }),
  gitDeleteBranch: (
    name: string,
    force?: boolean,
    spaceId?: string | null,
    repoPath?: string | null
  ) =>
    invoke<string>('git_delete_branch', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      name,
      force: force ?? false,
    }),
  gitListStashes: (spaceId?: string | null, repoPath?: string | null) =>
    invoke<StashEntry[]>('git_list_stashes', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
    }),
  gitCreateStash: (params: {
    message?: string | null;
    includeUntracked?: boolean;
    spaceId?: string | null;
    repoPath?: string | null;
  }) =>
    invoke<string>('git_create_stash', {
      spaceId: params.spaceId ?? null,
      repoPath: params.repoPath ?? null,
      message: params.message ?? null,
      includeUntracked: params.includeUntracked ?? true,
    }),
  gitApplyStash: (
    index: number,
    pop?: boolean,
    spaceId?: string | null,
    repoPath?: string | null
  ) =>
    invoke<GitOpOutcome>('git_apply_stash', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      index,
      pop: pop ?? true,
    }),
  gitDropStash: (index: number, spaceId?: string | null, repoPath?: string | null) =>
    invoke<string>('git_drop_stash', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      index,
    }),
  gitBisectState: (spaceId?: string | null, repoPath?: string | null) =>
    invoke<BisectState>('git_bisect_state', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
    }),
  gitBisectStart: (
    badRef: string,
    goodRef: string,
    spaceId?: string | null,
    repoPath?: string | null
  ) =>
    invoke<BisectState>('git_bisect_start', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      badRef,
      goodRef,
    }),
  gitBisectMark: (
    verdict: BisectVerdict,
    spaceId?: string | null,
    repoPath?: string | null
  ) =>
    invoke<BisectState>('git_bisect_mark', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
      verdict,
    }),
  gitBisectReset: (spaceId?: string | null, repoPath?: string | null) =>
    invoke<string>('git_bisect_reset', {
      spaceId: spaceId ?? null,
      repoPath: repoPath ?? null,
    }),

  // ── Docs Studio + Doc-Scoped Git + AI Documentation Harness ───────
  listRepos: () => invoke<RepoSummary[]>('list_repos'),
  openRepoWorkspace: (repoId: string) => invoke<RepoWorkspaceData>('open_repo_workspace', { repoId }),
  refreshRepoTree: (repoId: string) => invoke<RepoWorkspaceData>('refresh_repo_tree', { repoId }),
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

  checkAiAvailability: () => invoke<CliAvailability>('check_ai_availability'),
  refreshAiAvailability: () => invoke<CliAvailability>('refresh_ai_availability'),
  aiEditDocPage: (params: {
    repoId: string;
    relPath: string;
    currentBody?: string | null;
    instruction: string;
  }) => invoke<AiDocResult>('ai_edit_doc_page', params),
  aiGenerateDocPage: (params: { repoId: string; sectionDir: string; instruction: string }) =>
    invoke<AiDocResult>('ai_generate_doc_page', params),
  startAiEditJob: (params: {
    repoId: string;
    relPath: string;
    currentBody?: string | null;
    instruction: string;
    role?: AiRole;
  }) => invoke<StartHarnessJobResponse>('start_ai_edit_job', params),
  startAiGenerateJob: (params: {
    repoId: string;
    sectionDir: string;
    instruction: string;
    role?: AiRole;
  }) => invoke<StartHarnessJobResponse>('start_ai_generate_job', params),
  cancelHarnessJob: (runId: string) => invoke<boolean>('cancel_harness_job', { runId }),
  getRepoIndexSummary: (repoId: string) =>
    invoke<RepoIndexSummary>('get_repo_index_summary', { repoId }),
  computeDocHealth: (repoId: string) => invoke<DocHealthReport>('compute_doc_health', { repoId }),
  proposeBootstrapPlan: (repoId: string) =>
    invoke<BootstrapPlan>('propose_bootstrap_plan', { repoId }),
  startBootstrapRun: (params: {
    repoId: string;
    pages: BlueprintPageSpec[];
    autoApplyAutoPages?: boolean;
  }) => invoke<StartHarnessJobResponse>('start_bootstrap_run', params),
  startDriftSyncRun: (params: {
    repoId: string;
    relPaths: string[];
    autoApplyAutoPages?: boolean;
  }) => invoke<StartHarnessJobResponse>('start_drift_sync_run', params),
  retryFailedHarnessRun: (params: {
    repoId: string;
    failedRunId: string;
    autoApplyAutoPages?: boolean;
  }) => invoke<StartHarnessJobResponse>('retry_failed_harness_run', params),
  getLatestHarnessRun: (repoId: string) =>
    invoke<PersistedRunSnapshot | null>('get_latest_harness_run', { repoId }),
  applyHarnessProposals: (params: {
    repoId: string;
    items: ApplyProposalItem[];
    kindLabel: string;
  }) => invoke<ApplyProposalsResult>('apply_harness_proposals', params),
  listHarnessRunHistory: (repoId: string, limit?: number) =>
    invoke<RunHistoryItem[]>('list_harness_run_history', { repoId, limit }),

  // ── Grimoires, Notes, Sanctuary & Cross-Space Tasks ───────────────
  listGrimoireCards: () => invoke<GrimoireCard[]>('list_grimoire_cards'),
  addExistingGrimoire: (path: string) => invoke<GrimoireCard>('add_existing_grimoire', { path }),
  createNewGrimoire: (params: {
    path: string;
    name?: string;
    description?: string;
    emoji?: string;
    visibility?: string;
    remoteUrl?: string;
  }) => invoke<GrimoireCard>('create_new_grimoire', params),
  cloneGrimoire: (url: string, parentDir: string, folderName: string) =>
    invoke<GrimoireCard>('clone_grimoire_cmd', { url, parentDir, folderName }),
  updateGrimoireSettings: (update: GrimoireSettingsUpdate) =>
    invoke<GrimoireCard>('update_grimoire_settings_cmd', { update }),
  togglePinnedNote: (grimoireId: string, relPath: string) =>
    invoke<string[]>('toggle_pinned_note', { grimoireId, relPath }),

  listNoteTree: (grimoireId: string) => invoke<FileTreeNode[]>('list_note_tree', { grimoireId }),
  indexGrimoireNotes: (grimoireId: string) =>
    invoke<NoteIndexItem[]>('index_grimoire_notes', { grimoireId }),
  readNoteFile: (grimoireId: string, relPath: string) =>
    invoke<string>('read_note_file', { grimoireId, relPath }),
  writeNoteFile: (grimoireId: string, relPath: string, content: string) =>
    invoke<void>('write_note_file', { grimoireId, relPath, content }),
  createNoteFile: (grimoireId: string, relPath: string, initialContent?: string) =>
    invoke<string>('create_note_file', {
      grimoireId,
      relPath,
      initialContent: initialContent ?? null,
    }),
  createNoteFolder: (grimoireId: string, relPath: string) =>
    invoke<void>('create_note_folder', { grimoireId, relPath }),
  renameNoteFile: (grimoireId: string, oldRel: string, newRel: string) =>
    invoke<string>('rename_note_file', { grimoireId, oldRel, newRel }),
  deleteNoteFile: (grimoireId: string, relPath: string) =>
    invoke<void>('delete_note_file', { grimoireId, relPath }),
  getNoteBacklinks: (grimoireId: string, relPath: string) =>
    invoke<BacklinkItem[]>('get_note_backlinks', { grimoireId, relPath }),
  searchGrimoireNotes: (grimoireId: string, query: string) =>
    invoke<NoteSearchResult[]>('search_grimoire_notes', { grimoireId, query }),
  saveNotePastedImage: (grimoireId: string, filenameHint: string, base64Data: string) =>
    invoke<string>('save_note_pasted_image', { grimoireId, filenameHint, base64Data }),
  appendGrimoireQuickCapture: (grimoireId: string, content: string, tags: string[]) =>
    invoke<string>('append_grimoire_quick_capture', { grimoireId, content, tags }),

  getVaultGitStatus: (grimoireId: string) =>
    invoke<VaultGitStatusInfo>('get_vault_git_status_cmd', { grimoireId }),
  commitAndSyncVault: (grimoireId: string, message?: string | null, push = true) =>
    invoke<VaultSyncResult>('commit_and_sync_vault_cmd', {
      grimoireId,
      message: message ?? null,
      push,
    }),
  resolveVaultGitConflicts: (grimoireId: string, resolutions: VaultConflictResolution[]) =>
    invoke<VaultSyncResult>('resolve_vault_git_conflicts_cmd', { grimoireId, resolutions }),

  listDumpEntries: () => invoke<DumpEntry[]>('list_dump_entries_cmd'),
  addDumpEntry: (content: string, category?: string) =>
    invoke<DumpEntry>('add_dump_entry_cmd', { content, category: category ?? null }),
  updateDumpEntryStatus: (filePath: string, status: string, movedTo?: string | null) =>
    invoke<DumpEntry>('update_dump_entry_status_cmd', {
      filePath,
      status,
      movedTo: movedTo ?? null,
    }),
  updateDumpEntryContent: (filePath: string, content: string, category?: string | null) =>
    invoke<DumpEntry>('update_dump_entry_content_cmd', {
      filePath,
      content,
      category: category === undefined ? null : category,
    }),
  moveDumpEntryToGrimoire: (params: {
    entryFilePath: string;
    targetGrimoireId: string;
    mode: 'new_note' | 'append_note' | 'add_task';
    targetRelPath?: string;
    newNoteTitle?: string;
  }) => invoke<[DumpEntry, string]>('move_dump_entry_to_grimoire_cmd', params),
  moveDumpEntryToProjectDoc: (params: {
    entryFilePath: string;
    projectId: string;
    sectionDir: string;
    title: string;
    asTask: boolean;
  }) => invoke<[DumpEntry, string]>('move_dump_entry_to_project_doc_cmd', params),
  suggestDumpTriageAi: (content: string) =>
    invoke<DumpTriageSuggestion>('suggest_dump_triage_ai', { content }),

  listSpaceTasks: (spaceId: string) => invoke<TodoItem[]>('list_space_tasks', { spaceId }),
  listAllTasks: () => invoke<GlobalTodoItem[]>('list_all_tasks'),
  addSpaceTask: (params: {
    spaceId: string;
    relPath?: string;
    text: string;
    dueDate?: string;
    tags?: string[];
  }) =>
    invoke<TodoItem>('add_space_task', {
      spaceId: params.spaceId,
      relPath: params.relPath ?? null,
      text: params.text,
      dueDate: params.dueDate ?? null,
      tags: params.tags ?? [],
    }),
  toggleSpaceTask: (spaceId: string, relPath: string, lineNumber: number) =>
    invoke<TodoItem>('toggle_space_task', { spaceId, relPath, lineNumber }),
  deleteSpaceTask: (spaceId: string, relPath: string, lineNumber: number) =>
    invoke<void>('delete_space_task', { spaceId, relPath, lineNumber }),

  // ── Forge (GitNook Server + GitHub) ───────────────────────────────
  testGitNookConnection: (url: string, token: string) =>
    invoke<GitNookConnectionInfo>('test_gitnook_connection', { url, token }),
  listGitNookRepos: () => invoke<RemoteRepoItem[]>('list_gitnook_repos'),
  createGitNookRepo: (name: string, description: string, isPrivate: boolean) =>
    invoke<RemoteRepoItem>('create_gitnook_repo', { name, description, isPrivate }),
  updateGitNookRepo: (params: {
    owner: string;
    name: string;
    description?: string;
    isPrivate?: boolean;
    pinned?: boolean;
  }) => invoke<void>('update_gitnook_repo', params),
  linkGitNookRepo: (params: {
    spaceId?: string | null;
    repoPath?: string | null;
    remoteName: string;
    repoName: string;
    description: string;
    isPrivate: boolean;
    protocol: string;
  }) => invoke<GitNookLinkResult>('link_gitnook_repo_cmd', params),
  getGitNookRemoteTree: (owner: string, name: string, branch?: string, path?: string) =>
    invoke<RemoteTreeEntry[]>('get_gitnook_remote_tree', {
      owner,
      name,
      branch: branch ?? null,
      path: path ?? null,
    }),
  getGitNookRemoteBlob: (owner: string, name: string, path: string, branch?: string) =>
    invoke<RemoteBlobContent>('get_gitnook_remote_blob', {
      owner,
      name,
      branch: branch ?? null,
      path,
    }),
  getGitNookRemoteCommits: (owner: string, name: string, branch?: string) =>
    invoke<RemoteCommitItem[]>('get_gitnook_remote_commits', {
      owner,
      name,
      branch: branch ?? null,
    }),
  listGitNookTokens: () => invoke<GitNookPatItem[]>('list_gitnook_tokens'),
  createGitNookToken: (name: string, expiresInDays?: number) =>
    invoke<string>('create_gitnook_token', { name, expiresInDays: expiresInDays ?? null }),
  deleteGitNookToken: (id: number) => invoke<void>('delete_gitnook_token', { id }),
  listGitNookSshKeys: () => invoke<GitNookSshKeyItem[]>('list_gitnook_ssh_keys'),
  addGitNookSshKey: (name: string, publicKey: string) =>
    invoke<void>('add_gitnook_ssh_key', { name, publicKey }),
  deleteGitNookSshKey: (id: number) => invoke<void>('delete_gitnook_ssh_key', { id }),
  getGitNookSecurityStatus: () => invoke<GitNookSecurityStatus>('get_gitnook_security_status'),

  detectGitHubConfig: () => invoke<GitHubLocalConfig>('detect_github_config'),
  testGitHubConnection: (token: string) => invoke<string>('test_github_connection', { token }),
  linkGitHubRepo: (params: {
    spaceId?: string | null;
    repoPath?: string | null;
    remoteName: string;
    repoName: string;
    description: string;
    isPrivate: boolean;
    protocol: string;
  }) => invoke<GitHubLinkResult>('link_github_repo_cmd', params),
  listGitHubRepos: () => invoke<RemoteRepoItem[]>('list_github_repos'),
  searchGitHubRepos: (query: string) =>
    invoke<RemoteRepoItem[]>('search_github_repos_cmd', { query }),

  // ── Integrated Safe PTY Terminal ──────────────────────────────────
  terminalListShells: () => invoke<TerminalShellOption[]>('terminal_list_shells'),
  terminalListSessions: (spaceId?: string | null) =>
    invoke<TerminalSessionInfo[]>('terminal_list_sessions', { spaceId: spaceId ?? null }),
  terminalCreateSession: (params: {
    spaceId: string;
    shell?: string | null;
    title?: string | null;
    cols?: number;
    rows?: number;
  }) =>
    invoke<TerminalSessionInfo>('terminal_create_session', {
      spaceId: params.spaceId,
      shell: params.shell ?? null,
      title: params.title ?? null,
      cols: params.cols ?? 100,
      rows: params.rows ?? 30,
    }),
  terminalAttachSession: (sessionId: string) =>
    invoke<TerminalAttachPayload>('terminal_attach_session', { sessionId }),
  terminalWrite: (sessionId: string, data: string) =>
    invoke<void>('terminal_write', { sessionId, data }),
  terminalResize: (sessionId: string, cols: number, rows: number) =>
    invoke<void>('terminal_resize', { sessionId, cols, rows }),
  terminalRenameSession: (sessionId: string, title: string) =>
    invoke<TerminalSessionInfo>('terminal_rename_session', { sessionId, title }),
  terminalClearScrollback: (sessionId: string) =>
    invoke<void>('terminal_clear_scrollback', { sessionId }),
  terminalReturnToRoot: (sessionId: string) =>
    invoke<void>('terminal_return_to_root', { sessionId }),
  terminalCloseSession: (sessionId: string) =>
    invoke<void>('terminal_close_session', { sessionId }),
  terminalCloseSpaceSessions: (spaceId: string) =>
    invoke<number>('terminal_close_space_sessions', { spaceId }),
  terminalOpenExternalUrl: (url: string) =>
    invoke<void>('terminal_open_external_url', { url }),
  terminalListHistory: (spaceId: string, limit?: number) =>
    invoke<TerminalHistoryEntry[]>('terminal_list_history', {
      spaceId,
      limit: limit ?? null,
    }),
  terminalDeleteHistoryEntry: (spaceId: string, command: string) =>
    invoke<void>('terminal_delete_history_entry', { spaceId, command }),
  terminalClearHistory: (spaceId: string) =>
    invoke<void>('terminal_clear_history', { spaceId }),

  // ── SSH & Remote Finder (SFTP + OS Keychain + Remote PTY) ──
  sshListHosts: () => invoke<SshHostProfile[]>('ssh_list_hosts'),
  sshDiscoverSshConfig: () => invoke<DiscoveredSshHost[]>('ssh_discover_ssh_config'),
  sshListLocalKeys: () => invoke<LocalSshKeyInfo[]>('ssh_list_local_keys'),
  sshSaveHost: (profile: SshHostProfile) => invoke<SshHostProfile>('ssh_save_host', { profile }),
  sshDeleteHost: (hostId: string) => invoke<void>('ssh_delete_host', { hostId }),
  sshUpdatePrefs: (prefs: SshConfig) => invoke<SshConfig>('ssh_update_prefs', { prefs }),
  sshTogglePinnedPath: (hostId: string, remotePath: string) =>
    invoke<string[]>('ssh_toggle_pinned_path', { hostId, remotePath }),
  sshSetHostSecret: (hostId: string, kind: 'password' | 'passphrase', value: string) =>
    invoke<void>('ssh_set_host_secret', { hostId, kind, value }),
  sshDeleteHostSecret: (hostId: string, kind: 'password' | 'passphrase') =>
    invoke<void>('ssh_delete_host_secret', { hostId, kind }),
  sshHasHostSecret: (hostId: string, kind: 'password' | 'passphrase') =>
    invoke<boolean>('ssh_has_host_secret', { hostId, kind }),
  sshConnect: (hostId: string) => invoke<SshConnectionInfo>('ssh_connect', { hostId }),
  sshDisconnect: (hostId: string) => invoke<void>('ssh_disconnect', { hostId }),
  sshListConnections: () => invoke<SshConnectionInfo[]>('ssh_list_connections'),
  sshResolveHostKeyChallenge: (challengeId: string, approved: boolean) =>
    invoke<boolean>('ssh_resolve_host_key_challenge', { challengeId, approved }),
  sshSubmitAuthPrompt: (promptId: string, secret: string | null) =>
    invoke<boolean>('ssh_submit_auth_prompt', { promptId, secret }),
  sshListDir: (hostId: string, path: string, showHidden: boolean) =>
    invoke<SshListDirResponse>('ssh_list_dir', { hostId, path, showHidden }),
  sshStat: (hostId: string, path: string) =>
    invoke<RemoteFileStat>('ssh_stat', { hostId, path }),
  sshReadPreview: (hostId: string, path: string, maxBytes?: number) =>
    invoke<RemoteFilePreview>('ssh_read_preview', { hostId, path, maxBytes }),
  /** Atomically writes a remote text file. Fails if the remote mtime differs from
   *  `expectedModifiedAt` (edit conflict). Returns the new mtime. */
  sshWriteFile: (
    hostId: string,
    path: string,
    content: string,
    expectedModifiedAt: number | null,
    original: string,
  ) =>
    invoke<number | null>('ssh_write_file', {
      hostId,
      path,
      content,
      expectedModifiedAt, original,
    }),
  sshMkdir: (hostId: string, path: string) =>
    invoke<void>('ssh_mkdir', { hostId, path }),
  sshCreateFile: (hostId: string, path: string) =>
    invoke<void>('ssh_create_file', { hostId, path }),
  sshRename: (hostId: string, oldPath: string, newPath: string) =>
    invoke<void>('ssh_rename', { hostId, oldPath, newPath }),
  sshDelete: (hostId: string, path: string, recursive: boolean) =>
    invoke<void>('ssh_delete', { hostId, path, recursive }),
  sshChmod: (hostId: string, path: string, mode: number) =>
    invoke<void>('ssh_chmod', { hostId, path, mode }),
  sshUploadFiles: (hostId: string, localPaths: string[], remoteDir: string) =>
    invoke<TransferItem[]>('ssh_upload_files', { hostId, localPaths, remoteDir }),
  sshDownloadFiles: (hostId: string, remotePaths: string[], localDir: string) =>
    invoke<TransferItem[]>('ssh_download_files', { hostId, remotePaths, localDir }),
  sshResumeTransfer: (transferId: string) =>
    invoke<TransferItem>('ssh_resume_transfer', { transferId }),
  sshListLocalDir: (path?: string, showHidden = false) =>
    invoke<LocalListDirResponse>('ssh_list_local_dir', { path, showHidden }),
  sshSetProjectLink: (projectId: string, hostId: string | null, remotePath: string | null) =>
    invoke<NookiConfig>('ssh_set_project_link', { projectId, hostId, remotePath }),
  sshListTransfers: () => invoke<TransferItem[]>('ssh_list_transfers'),
  sshCancelTransfer: (transferId: string) =>
    invoke<boolean>('ssh_cancel_transfer', { transferId }),
  sshClearFinishedTransfers: () => invoke<number>('ssh_clear_finished_transfers'),
  sshTerminalListSessions: (hostId?: string) =>
    invoke<SshPtySessionInfo[]>('ssh_terminal_list_sessions', { hostId }),
  sshTerminalCreateSession: (
    hostId: string,
    initialCwd?: string,
    title?: string,
    cols?: number,
    rows?: number
  ) =>
    invoke<SshPtySessionInfo>('ssh_terminal_create_session', {
      hostId,
      initialCwd,
      title,
      cols,
      rows,
    }),
  sshTerminalAttachSession: (sessionId: string) =>
    invoke<SshPtyAttachPayload>('ssh_terminal_attach_session', { sessionId }),
  sshTerminalWrite: (sessionId: string, data: string) =>
    invoke<void>('ssh_terminal_write', { sessionId, data }),
  sshTerminalResize: (sessionId: string, cols: number, rows: number) =>
    invoke<void>('ssh_terminal_resize', { sessionId, cols, rows }),
  sshTerminalCd: (sessionId: string, remoteDir: string) =>
    invoke<void>('ssh_terminal_cd', { sessionId, remoteDir }),
  sshTerminalClearScrollback: (sessionId: string) =>
    invoke<void>('ssh_terminal_clear_scrollback', { sessionId }),
  sshTerminalCloseSession: (sessionId: string) =>
    invoke<void>('ssh_terminal_close_session', { sessionId }),
  sshSearchRemote: (hostId: string, basePath: string, query: string, mode: RemoteSearchMode) =>
    invoke<RemoteSearchHit[]>('ssh_search_remote', { hostId, basePath, query, mode }),
  sshFetchMetrics: (hostId: string) =>
    invoke<RemoteSystemMetrics>('ssh_fetch_metrics', { hostId }),
  sshListSystemdUnits: (hostId: string) =>
    invoke<SystemdUnitInfo[]>('ssh_list_systemd_units', { hostId }),
  sshControlSystemdUnit: (hostId: string, unit: string, action: 'start' | 'stop' | 'restart' | 'reload') =>
    invoke<string>('ssh_control_systemd_unit', { hostId, unit, action }),
  sshListDockerContainers: (hostId: string) =>
    invoke<DockerContainerInfo[]>('ssh_list_docker_containers', { hostId }),
  sshControlDockerContainer: (hostId: string, target: string, action: 'start' | 'stop' | 'restart') =>
    invoke<string>('ssh_control_docker_container', { hostId, target, action }),
  sshStartLogStream: (hostId: string, sourceKind: SshLogSourceKind, target: string, tailLines = 100) =>
    invoke<string>('ssh_start_log_stream', { hostId, sourceKind, target, tailLines }),
  sshStopLogStream: (streamId: string) =>
    invoke<boolean>('ssh_stop_log_stream', { streamId }),
  sshListActiveTunnels: (hostId?: string) =>
    invoke<SshActiveTunnel[]>('ssh_list_active_tunnels', { hostId }),
  sshStartTunnel: (
    hostId: string,
    name: string,
    localPort: number,
    remoteHost: string,
    remotePort: number
  ) =>
    invoke<SshActiveTunnel>('ssh_start_tunnel', {
      hostId,
      name,
      localPort,
      remoteHost,
      remotePort,
    }),
  sshStopTunnel: (tunnelId: string) => invoke<boolean>('ssh_stop_tunnel', { tunnelId }),
  sshSaveTunnelPreset: (preset: SshTunnelPreset) =>
    invoke<SshTunnelPreset>('ssh_save_tunnel_preset', { preset }),
  sshDeleteTunnelPreset: (presetId: string) =>
    invoke<void>('ssh_delete_tunnel_preset', { presetId }),
  sshSaveSnippet: (snippet: SshSnippet) => invoke<SshSnippet>('ssh_save_snippet', { snippet }),
  sshDeleteSnippet: (snippetId: string) => invoke<void>('ssh_delete_snippet', { snippetId }),
  sshRunSnippet: (hostId: string, command: string) =>
    invoke<SshSnippetResult>('ssh_run_snippet', { hostId, command }),
  sshAnalyzeDiskUsage: (hostId: string, basePath: string) =>
    invoke<DiskUsageReport>('ssh_analyze_disk_usage', { hostId, basePath }),
  sshFetchSecurityAudit: (hostId: string) =>
    invoke<RemoteSecurityAudit>('ssh_fetch_security_audit', { hostId }),
  sshGitDiscoverRepos: (hostId: string, searchRoot: string) =>
    invoke<string[]>('ssh_git_discover_repos', { hostId, searchRoot }),
  sshGitStatus: (hostId: string, path: string) =>
    invoke<RemoteGitStatus>('ssh_git_status', { hostId, path }),
  sshGitDiff: (hostId: string, repoPath: string, filePath?: string, staged = false) =>
    invoke<string>('ssh_git_diff', { hostId, repoPath, filePath, staged }),
  sshGitFetch: (hostId: string, repoPath: string) =>
    invoke<string>('ssh_git_fetch', { hostId, repoPath }),
  sshGitPull: (hostId: string, repoPath: string) =>
    invoke<string>('ssh_git_pull', { hostId, repoPath }),
  sshGitPush: (hostId: string, repoPath: string) =>
    invoke<string>('ssh_git_push', { hostId, repoPath }),
  sshGitCheckout: (hostId: string, repoPath: string, branch: string, createNew = false) =>
    invoke<string>('ssh_git_checkout', { hostId, repoPath, branch, createNew }),
  sshGitStage: (hostId: string, repoPath: string, filePath?: string, unstage = false) =>
    invoke<string>('ssh_git_stage', { hostId, repoPath, filePath, unstage }),
  sshGitCommit: (
    hostId: string,
    repoPath: string,
    message: string,
    stageAll = true,
    pushAfter = false
  ) =>
    invoke<string>('ssh_git_commit', { hostId, repoPath, message, stageAll, pushAfter }),
  sshGitStash: (hostId: string, repoPath: string, action: 'push' | 'pop') =>
    invoke<string>('ssh_git_stash', { hostId, repoPath, action }),
  sshGitDiscardFile: (
    hostId: string,
    repoPath: string,
    filePath: string,
    isUntracked: boolean
  ) =>
    invoke<string>('ssh_git_discard_file', { hostId, repoPath, filePath, isUntracked }),

  // Jira-style Kanban Tickets & Agent Skills
  ticketsGetBoard: (spaceId: string, filter?: TicketFilter | null) =>
    invoke<BoardSnapshot>('tickets_get_board', { spaceId, filter: filter ?? null }),
  ticketsGetOne: (spaceId: string, ticketId: string) =>
    invoke<TicketDetail>('tickets_get_one', { spaceId, ticketId }),
  ticketsCreate: (spaceId: string, input: CreateTicketInput) =>
    invoke<Ticket>('tickets_create', { spaceId, input }),
  ticketsUpdate: (spaceId: string, ticketId: string, patch: UpdateTicketInput) =>
    invoke<Ticket>('tickets_update', { spaceId, ticketId, patch }),
  ticketsMove: (
    spaceId: string,
    ticketId: string,
    status: string,
    order?: number | null,
    comment?: string | null
  ) =>
    invoke<MoveTicketResult>('tickets_move', {
      spaceId,
      ticketId,
      status,
      order: order ?? null,
      comment: comment ?? null,
    }),
  ticketsReorderColumn: (spaceId: string, status: string, orderedIds: string[]) =>
    invoke<void>('tickets_reorder_column', { spaceId, status, orderedIds }),
  ticketsDelete: (spaceId: string, ticketId: string) =>
    invoke<void>('tickets_delete', { spaceId, ticketId }),
  ticketsClaim: (
    spaceId: string,
    ticketId: string,
    agentName: string,
    branch?: string | null,
    force?: boolean
  ) =>
    invoke<Ticket>('tickets_claim', {
      spaceId,
      ticketId,
      agentName,
      branch: branch ?? null,
      force: force ?? false,
    }),
  ticketsReleaseLock: (spaceId: string, ticketId: string, reason?: string | null) =>
    invoke<Ticket>('tickets_release_lock', { spaceId, ticketId, reason: reason ?? null }),
  ticketsAddComment: (spaceId: string, ticketId: string, input: AddCommentInput) =>
    invoke<Ticket>('tickets_add_comment', { spaceId, ticketId, input }),
  ticketsComplete: (spaceId: string, ticketId: string, input: CompleteTicketInput) =>
    invoke<Ticket>('tickets_complete', { spaceId, ticketId, input }),
  ticketsUpdateBoardConfig: (spaceId: string, config: BoardConfig) =>
    invoke<BoardConfig>('tickets_update_board_config', { spaceId, config }),
  ticketsSetStorageMode: (
    spaceId: string,
    mode: TicketStorageMode,
    addToGitignore?: boolean
  ) =>
    invoke<NookiConfig>('tickets_set_storage_mode', {
      spaceId,
      mode,
      addToGitignore: addToGitignore ?? false,
    }),
  ticketsAddToGitignore: (spaceId: string) =>
    invoke<boolean>('tickets_add_to_gitignore', { spaceId }),
  ticketsPromoteMarkdownTask: (params: {
    spaceId: string;
    relPath: string;
    lineNumber: number;
    title: string;
    tags: string[];
    dueDate?: string | null;
  }) =>
    invoke<Ticket>('tickets_promote_markdown_task', {
      spaceId: params.spaceId,
      relPath: params.relPath,
      lineNumber: params.lineNumber,
      title: params.title,
      tags: params.tags,
      dueDate: params.dueDate ?? null,
    }),
  ticketsGetAgentSkill: (locale?: string) =>
    invoke<string>('tickets_get_agent_skill', { locale: locale ?? 'en' }),
  ticketsInstallAgentSkill: (spaceId: string, target: SkillInstallTarget) =>
    invoke<string>('tickets_install_agent_skill', { spaceId, target }),
  ticketsBuildAgentPrompt: (
    spaceId: string,
    ticketId: string,
    targetAgent?: string,
    locale?: string
  ) =>
    invoke<string>('tickets_build_agent_prompt', {
      spaceId,
      ticketId,
      targetAgent: targetAgent ?? 'agent',
      locale: locale ?? 'fr',
    }),

  // Native OS Clipboard & File Manager helpers (avoids macOS WKWebView "Paste" pill)
  clipboardReadText: () => invoke<string>('clipboard_read_text'),
  clipboardWriteText: (text: string) => invoke<void>('clipboard_write_text', { text }),
  revealInFileManager: (path: string) => invoke<void>('reveal_in_file_manager', { path }),
};

export async function pickFiles(title = 'Choisir des fichiers'): Promise<string[]> {
  const result = await openDialog({
    directory: false,
    multiple: true,
    title,
  });
  if (Array.isArray(result)) return result;
  if (typeof result === 'string') return [result];
  return [];
}

export async function pickSingleFile(title = 'Choisir un fichier'): Promise<string | null> {
  const result = await openDialog({
    directory: false,
    multiple: false,
    title,
  });
  return typeof result === 'string' ? result : null;
}

export async function pickDirectory(title = 'Sélectionner un dossier'): Promise<string | null> {
  const result = await openDialog({
    directory: true,
    multiple: false,
    title,
  });
  return typeof result === 'string' ? result : null;
}

export async function pickImageFile(title = 'Choisir une image'): Promise<string | null> {
  const result = await openDialog({
    directory: false,
    multiple: false,
    title,
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] }],
  });
  return typeof result === 'string' ? result : null;
}

/**
 * Resolves a Markdown relative image path against the current document file inside `repoPath`
 * into a Tauri asset protocol URL.
 */
export function resolveLocalAssetUrl(
  repoPath: string,
  pageRelPath: string,
  rawSrc: string
): string {
  const trimmed = rawSrc.trim();
  if (!trimmed || /^(https?:|data:|blob:|asset:)/i.test(trimmed)) {
    return trimmed;
  }
  const baseRepo = repoPath.replace(/\/+$/, '');
  const pageDirParts = pageRelPath.split('/').slice(0, -1).filter(Boolean);
  const relParts = trimmed.split('/');
  const combined = trimmed.startsWith('/') ? relParts.slice(1) : [...pageDirParts, ...relParts];
  const resolved: string[] = [];
  for (const part of combined) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  const absPath = `${baseRepo}/${resolved.join('/')}`;
  try {
    return convertFileSrc(absPath);
  } catch {
    return trimmed;
  }
}

export function resolveVaultAssetUrl(vaultPath: string, rawSrc: string): string {
  return resolveLocalAssetUrl(vaultPath, '', rawSrc);
}
