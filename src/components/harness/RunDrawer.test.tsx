// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HarnessEvent } from '@/types';
import { RunDrawer } from './RunDrawer';

type HarnessListener = (event: { payload: HarnessEvent }) => void;

const mocks = vi.hoisted(() => ({
  startAiEditJob: vi.fn(),
  startAiGenerateJob: vi.fn(),
  cancelHarnessJob: vi.fn(),
  createPageWithContent: vi.fn(),
  proposeBootstrapPlan: vi.fn(),
  startBootstrapRun: vi.fn(),
  startDriftSyncRun: vi.fn(),
  retryFailedHarnessRun: vi.fn(),
  getLatestHarnessRun: vi.fn().mockResolvedValue(null),
  applyHarnessProposals: vi.fn(),
  listHarnessRunHistory: vi.fn().mockResolvedValue([]),
  getRepoIndexSummary: vi.fn().mockResolvedValue({
    stats: {
      total_files: 42,
      parsed_files: 2,
      cached_files: 40,
      total_symbols: 310,
      total_edges: 28,
      elapsed_ms: 14,
      languages: { rust: 14, tsx: 20 },
    },
    top_files: ['src-tauri/src/lib.rs'],
  }),
  listener: null as HarnessListener | null,
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (_event: string, cb: HarnessListener) => {
    mocks.listener = cb;
    return () => {
      if (mocks.listener === cb) mocks.listener = null;
    };
  }),
}));

vi.mock('@/lib/tauri', () => ({
  api: {
    startAiEditJob: mocks.startAiEditJob,
    startAiGenerateJob: mocks.startAiGenerateJob,
    cancelHarnessJob: mocks.cancelHarnessJob,
    createPageWithContent: mocks.createPageWithContent,
    proposeBootstrapPlan: mocks.proposeBootstrapPlan,
    startBootstrapRun: mocks.startBootstrapRun,
    startDriftSyncRun: mocks.startDriftSyncRun,
    retryFailedHarnessRun: mocks.retryFailedHarnessRun,
    getLatestHarnessRun: mocks.getLatestHarnessRun,
    applyHarnessProposals: mocks.applyHarnessProposals,
    listHarnessRunHistory: mocks.listHarnessRunHistory,
    getRepoIndexSummary: mocks.getRepoIndexSummary,
  },
  resolveLocalAssetUrl: (_repoPath: string, _relPath: string, asset: string) => asset,
}));

vi.mock('@/components/editor/MarkdownReader', () => ({
  MarkdownReader: ({ body }: { body: string }) => <div data-testid="rendered-preview">{body}</div>,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.listener = null;
});

function emit(payload: HarnessEvent) {
  act(() => {
    mocks.listener?.({ payload });
  });
}

describe('RunDrawer streaming harness UI', () => {
  it('streams tokens, shows fallback banner, renders preview, and applies to target page', async () => {
    mocks.startAiEditJob.mockResolvedValueOnce({ run_id: 'run-42', task_id: 'run-42:1' });
    const onApplyEdit = vi.fn();

    render(
      <RunDrawer
        open
        repoId="repo-1"
        repoPath="/tmp/repo"
        repoName="DocNook"
        activeRelPath="docs/01-overview/index.md"
        currentBody="Old body"
        availableDirs={[{ path: 'docs/01-overview', label: 'Overview' }]}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onOpenSettings={vi.fn()}
        onApplyEdit={onApplyEdit}
        onCreatedPage={vi.fn()}
      />
    );

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'Update overview' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lancer' }));

    await waitFor(() => expect(mocks.startAiEditJob).toHaveBeenCalledTimes(1));

    emit({
      type: 'activity',
      run_id: 'run-42',
      task_id: 'run-42:1',
      label: 'Session Antigravity prête',
      detail: 'gemini-4-carbon-low',
    });
    emit({
      type: 'token_delta',
      run_id: 'run-42',
      task_id: 'run-42:1',
      delta: '## Updated\n',
    });
    emit({
      type: 'fallback_triggered',
      run_id: 'run-42',
      task_id: 'run-42:1',
      reason: 'Idle timeout — bascule 0-outil',
    });

    expect(screen.getByText(/## Updated/)).toBeTruthy();
    expect(screen.getAllByText(/bascule 0-outil/).length).toBeGreaterThanOrEqual(1);

    emit({
      type: 'task_completed',
      run_id: 'run-42',
      task_id: 'run-42:1',
      proposal: {
        rel_path: 'docs/01-overview/index.md',
        section_dir: null,
        result: {
          model_used: 'gemini-4-carbon-low',
          provider_used: 'Antigravity (agy)',
          title: null,
          icon: null,
          tags: [],
          markdown_body: '## Updated\nNew content',
          summary: 'Updated',
          used_fallback: true,
          elapsed_ms: 4200,
        },
      },
    });
    emit({
      type: 'run_finished',
      run_id: 'run-42',
      status: 'completed',
      elapsed_ms: 4200,
    });

    // Switch to rendered preview tab
    fireEvent.click(screen.getByRole('tab', { name: 'Aperçu rendu' }));
    expect(screen.getByTestId('rendered-preview').textContent).toContain('New content');

    // Apply edit
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer à la page' }));
    expect(onApplyEdit).toHaveBeenCalledWith(
      'docs/01-overview/index.md',
      '## Updated\nNew content'
    );
  });

  it('cancels an active backend job and supports minimizing without losing run state', async () => {
    mocks.startAiEditJob.mockResolvedValueOnce({ run_id: 'run-99', task_id: 'run-99:1' });
    mocks.cancelHarnessJob.mockResolvedValueOnce(true);
    const onClose = vi.fn();

    const { rerender } = render(
      <RunDrawer
        open
        repoId="repo-1"
        repoPath="/tmp/repo"
        repoName="DocNook"
        activeRelPath="docs/01-overview/index.md"
        currentBody="Body"
        availableDirs={[{ path: 'docs/01-overview', label: 'Overview' }]}
        onOpen={vi.fn()}
        onClose={onClose}
        onOpenSettings={vi.fn()}
        onApplyEdit={vi.fn()}
        onCreatedPage={vi.fn()}
      />
    );

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Refresh doc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lancer' }));
    await waitFor(() => expect(mocks.startAiEditJob).toHaveBeenCalledTimes(1));

    // Minimize drawer -> floating pill remains visible and can cancel the job
    fireEvent.click(screen.getByRole('button', { name: 'Réduire' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <RunDrawer
        open={false}
        repoId="repo-1"
        repoPath="/tmp/repo"
        repoName="DocNook"
        activeRelPath="docs/01-overview/index.md"
        currentBody="Body"
        availableDirs={[{ path: 'docs/01-overview', label: 'Overview' }]}
        onOpen={vi.fn()}
        onClose={onClose}
        onOpenSettings={vi.fn()}
        onApplyEdit={vi.fn()}
        onCreatedPage={vi.fn()}
      />
    );

    expect(screen.getByText('IA en cours…')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Arrêter' }));
    await waitFor(() => expect(mocks.cancelHarnessJob).toHaveBeenCalledWith('run-99'));
  });

  it('proposes an editable Blueprint, runs multi-page DAG with sensor badges, and applies batch with commit', async () => {
    mocks.proposeBootstrapPlan.mockResolvedValueOnce({
      summary: 'Plan 2 pages',
      model_used: 'gemini-4-carbon-high',
      provider_used: 'Antigravity (agy)',
      pages: [
        {
          id: 'bp-1',
          section_dir: 'docs/01-overview',
          rel_path: 'docs/01-overview/index.md',
          title: 'Vue ensemble',
          icon: '✨',
          goal: 'Overview',
          sources: ['src/App.tsx'],
          include_mermaid: true,
          managed: 'hybrid',
          selected: true,
          already_exists: false,
        },
        {
          id: 'bp-2',
          section_dir: 'docs/02-architecture',
          rel_path: 'docs/02-architecture/index.md',
          title: 'Architecture',
          icon: '🏗️',
          goal: 'Architecture',
          sources: ['src-tauri/src/lib.rs'],
          include_mermaid: true,
          managed: 'auto',
          selected: true,
          already_exists: false,
        },
      ],
    });
    mocks.startBootstrapRun.mockResolvedValueOnce({
      run_id: 'boot-1',
      task_id: 'boot-1:1',
    });
    mocks.applyHarnessProposals.mockResolvedValueOnce({
      applied_paths: ['docs/01-overview/index.md'],
      suggested_commit_message: 'docs: bootstrap documentation (1 page)',
    });
    const onProposalsApplied = vi.fn();

    render(
      <RunDrawer
        open
        repoId="repo-1"
        repoPath="/tmp/repo"
        repoName="DocNook"
        activeRelPath="docs/01-overview/index.md"
        currentBody="Body"
        initialTab="project"
        docHealth={{
          overall_score: 72,
          coverage_score: 60,
          freshness_score: 50,
          integrity_score: 100,
          total_pages: 2,
          drifted_pages: 1,
          critical_drift_pages: 0,
          pages: [
            {
              rel_path: 'docs/01-overview/index.md',
              title: 'Vue ensemble',
              managed: 'hybrid',
              sources: ['src/App.tsx'],
              inferred_sources: false,
              synced_commit: 'abc1234',
              severity: 'moderate',
              changed_files: ['src/App.tsx'],
              commits_behind: 2,
              broken_refs: [],
              broken_links: [],
            },
          ],
        }}
        availableDirs={[{ path: 'docs/01-overview', label: 'Overview' }]}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onOpenSettings={vi.fn()}
        onApplyEdit={vi.fn()}
        onCreatedPage={vi.fn()}
        onProposalsApplied={onProposalsApplied}
      />
    );

    // Health score & drifted page visible in Project tab
    expect(screen.getByText('72%')).toBeTruthy();
    expect(screen.getByText('1 page à synchroniser')).toBeTruthy();

    // Propose Blueprint
    fireEvent.click(screen.getByRole('button', { name: 'Proposer un Blueprint' }));
    await waitFor(() => expect(screen.getByText('Plan 2 pages')).toBeTruthy());

    // Start parallel generation
    fireEvent.click(screen.getByRole('button', { name: 'Générer 2 pages' }));
    await waitFor(() => expect(mocks.startBootstrapRun).toHaveBeenCalledTimes(1));

    // Complete task 1 (ready_for_review) and fail task 2 (partial_failure)
    emit({
      type: 'task_completed',
      run_id: 'boot-1',
      task_id: 'boot-1:1',
      proposal: {
        rel_path: 'docs/01-overview/index.md',
        section_dir: 'docs/01-overview',
        result: {
          model_used: 'gemini-4-carbon-high',
          provider_used: 'Antigravity (agy)',
          title: 'Vue ensemble',
          icon: '✨',
          tags: ['overview'],
          markdown_body: '## Vue\nVoir `src/App.tsx`.',
          summary: 'Done',
          elapsed_ms: 2100,
        },
        verification: {
          passed: true,
          grounding_score: 100,
          checked_refs: 1,
          valid_refs: 1,
          mermaid_blocks: 1,
          issues: [],
          repair_attempts: 1,
        },
        provenance: {
          managed: 'hybrid',
          sources: ['src/App.tsx'],
          synced_commit: 'deadbeef',
        },
        auto_applied: false,
      },
    });
    emit({
      type: 'task_failed',
      run_id: 'boot-1',
      task_id: 'boot-1:2',
      error: 'Timeout réseau',
      retryable: true,
    });
    emit({
      type: 'run_finished',
      run_id: 'boot-1',
      status: 'partial_failure',
      elapsed_ms: 3500,
    });

    // Sensor badges & retry button visible in Review Center
    expect(screen.getByText('Capteurs OK')).toBeTruthy();
    expect(screen.getByText('Ancrage 100%')).toBeTruthy();
    expect(screen.getByText('Auto-réparé ×1')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Relancer les échecs (1)' })).toBeTruthy();

    // Apply & Commit approved proposal
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer & Committer (1)' }));
    await waitFor(() => expect(mocks.applyHarnessProposals).toHaveBeenCalledTimes(1));
    expect(onProposalsApplied).toHaveBeenCalledWith(
      {
        applied_paths: ['docs/01-overview/index.md'],
        suggested_commit_message: 'docs: bootstrap documentation (1 page)',
      },
      true
    );
  });

  it('displays persisted run telemetry inside the discreet History tab', async () => {
    mocks.listHarnessRunHistory.mockResolvedValueOnce([
      {
        run_id: 'hist-1',
        kind: 'drift_sync',
        status: 'completed',
        created_at: 1735210000,
        elapsed_ms: 4800,
        provider_used: 'Antigravity (agy)',
        model_used: 'gemini-4-carbon-low',
        total_tasks: 2,
        succeeded_tasks: 2,
        failed_tasks: 0,
        avg_grounding_score: 96,
        input_tokens: 1800,
        output_tokens: 420,
        used_fallback: false,
        summary: 'Drift Sync (2/2)',
      },
    ]);

    render(
      <RunDrawer
        open
        repoId="repo-1"
        repoPath="/tmp/repo"
        repoName="DocNook"
        activeRelPath="docs/01-overview/index.md"
        currentBody="Body"
        availableDirs={[{ path: 'docs/01-overview', label: 'Overview' }]}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onOpenSettings={vi.fn()}
        onApplyEdit={vi.fn()}
        onCreatedPage={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Historique' }));
    await waitFor(() => expect(screen.getByText('Drift Sync (2/2)')).toBeTruthy());
    expect(screen.getByText('Ancrage 96%')).toBeTruthy();
    expect(screen.getByText('1800→420 tok')).toBeTruthy();
  });
});
