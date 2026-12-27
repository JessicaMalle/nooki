// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NookiRail } from '@/components/shell/NookiRail';
import { ModulesProvider } from '@/context/ModulesContext';
import { computeProjectInitials } from '@/lib/initials';
import { getContrastForeground } from '@/lib/projectIcons';
import type { ModulesConfig, SpaceEntry } from '@/types';

const SAMPLE_SPACES: SpaceEntry[] = [
  {
    id: 'proj-1',
    kind: 'project',
    name: 'docnook',
    path: '/tmp/docnook',
    color: '#7c3aed',
    emoji: null,
    icon_file: null,
    lucide_icon: null,
    push_target: '__all__',
    pinned: false,
    pinned_paths: [],
    auto_sync_enabled: false,
    auto_sync_interval_secs: 60,
    linked_grimoire_id: null,
    last_opened_at: null,
  },
  {
    id: 'grim-1',
    kind: 'grimoire',
    name: 'Game Design Bible',
    path: '/tmp/grimoire',
    color: null,
    emoji: '📓',
    icon_file: null,
    lucide_icon: null,
    push_target: 'origin',
    pinned: false,
    pinned_paths: [],
    auto_sync_enabled: true,
    auto_sync_interval_secs: 60,
    linked_grimoire_id: null,
    last_opened_at: null,
  },
];

const FULL_MODULES: ModulesConfig = {
  git: true,
  docs: true,
  ai_harness: true,
  grimoires: true,
  sanctuary: true,
  tasks: true,
  forge: true,
  onboarding_completed: true,
  active_profile: 'full',
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Nooki modularity & rail shell', () => {
  it('computes smart, first_two, and first_last initials accurately', () => {
    expect(computeProjectInitials('my-cool-app', 'smart')).toBe('MC');
    expect(computeProjectInitials('DocNook', 'smart')).toBe('DN');
    expect(computeProjectInitials('nooki', 'first_two')).toBe('NO');
    expect(computeProjectInitials('nooki', 'first_last')).toBe('NI');
  });

  it('chooses readable contrast foreground for light and dark hex colors', () => {
    expect(getContrastForeground('#ffffff')).toBe('#1e1629');
    expect(getContrastForeground('#111827')).toBe('#ffffff');
  });

  it('renders all 3 zones in full profile and fires navigation callbacks', () => {
    const onSelectTarget = vi.fn();
    const onOpenSettings = vi.fn();

    render(
      <ModulesProvider modules={FULL_MODULES}>
        <NookiRail
          spaces={SAMPLE_SPACES}
          repoSummaries={new Map()}
          activeTarget={{ kind: 'space', spaceId: 'proj-1' }}
          opsBySpace={{}}
          spaceIcons={{}}
          initialsMode="smart"
          theme="dark"
          openDumpCount={3}
          openTasksCount={5}
          onSelectTarget={onSelectTarget}
          onOpenPalette={vi.fn()}
          onAddProject={vi.fn()}
          onAddGrimoire={vi.fn()}
          onCustomizeSpace={vi.fn()}
          onDetachSpace={vi.fn()}
          onOpenSanctuaryWindow={vi.fn()}
          onRemoveSpace={vi.fn()}
          onCycleTheme={vi.fn()}
          onOpenSettings={onOpenSettings}
        />
      </ModulesProvider>
    );

    expect(screen.getByLabelText('Sas de décharge mentale')).toBeTruthy();
    expect(screen.getByLabelText('Toutes mes tâches')).toBeTruthy();
    expect(screen.getByLabelText('Game Design Bible')).toBeTruthy();
    expect(screen.getByLabelText('docnook')).toBeTruthy();
    expect(screen.getByLabelText('Forge GitNook et GitHub')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Forge GitNook et GitHub'));
    expect(onSelectTarget).toHaveBeenCalledWith({ kind: 'forge' });

    fireEvent.click(screen.getByLabelText('Paramètres'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('strictly hides disabled modules from the rail DOM (dev_duo profile)', () => {
    const devDuo: ModulesConfig = {
      ...FULL_MODULES,
      grimoires: false,
      sanctuary: false,
      forge: false,
      active_profile: 'dev_duo',
    };

    render(
      <ModulesProvider modules={devDuo}>
        <NookiRail
          spaces={SAMPLE_SPACES}
          repoSummaries={new Map()}
          activeTarget={{ kind: 'space', spaceId: 'proj-1' }}
          opsBySpace={{}}
          spaceIcons={{}}
          initialsMode="smart"
          theme="dark"
          openDumpCount={0}
          openTasksCount={0}
          onSelectTarget={vi.fn()}
          onOpenPalette={vi.fn()}
          onAddProject={vi.fn()}
          onAddGrimoire={vi.fn()}
          onCustomizeSpace={vi.fn()}
          onDetachSpace={vi.fn()}
          onOpenSanctuaryWindow={vi.fn()}
          onRemoveSpace={vi.fn()}
          onCycleTheme={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      </ModulesProvider>
    );

    expect(screen.queryByLabelText('Sas de décharge mentale')).toBeNull();
    expect(screen.queryByLabelText('Game Design Bible')).toBeNull();
    expect(screen.queryByLabelText('Forge GitNook et GitHub')).toBeNull();
    expect(screen.getByLabelText('docnook')).toBeTruthy();
  });
});
