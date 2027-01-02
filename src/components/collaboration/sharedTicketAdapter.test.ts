import { describe, expect, it } from 'vitest';
import {
  applyPatchToSharedTicket,
  buildSharedBoardSnapshot,
  buildSharedTicketDetail,
  createSharedTicketRecord,
} from './sharedTicketAdapter';
import type { Replica } from './Replica';

describe('sharedTicketAdapter (Unified Shared Kanban)', () => {
  it('projects a Replica with custom columns, sprints, comments, drafts, and conflicts into BoardSnapshot', () => {
    const draftTicket = createSharedTicketRecord({
      title: 'Offline card',
      priority: 'urgent',
      ticketType: 'bug',
      labels: ['ux', 'sync'],
      acceptanceCriteria: [
        { text: 'Works offline', done: true },
        { text: 'Converges on reconnect', done: false },
      ],
    });

    const confirmedTicket = {
      id: 't-confirmed',
      kind: 'ticket',
      revision: 3,
      deleted: false,
      fields: {
        number: '#14',
        title: 'Confirmed card',
        status: 'review',
        priority: 'high',
        ticketType: 'story',
        sprint: 'sprint:s1',
      },
    };

    const reviewCol = {
      id: 'column:review',
      kind: 'column',
      revision: 1,
      deleted: false,
      fields: { title: 'En revue', limit: '2' },
    };

    const sprint = {
      id: 'sprint:s1',
      kind: 'sprint',
      revision: 1,
      deleted: false,
      fields: { title: 'Sprint Alpha', state: 'active' },
    };

    const comment = {
      id: 'c-1',
      kind: 'comment',
      revision: 1,
      deleted: false,
      fields: {
        module: 'ticket',
        parent: 't-confirmed',
        title: 'Prêt pour relecture',
        author: 'Jessica',
      },
    };

    const replica: Replica = {
      cursor: '1:1:10',
      confirmed: {
        't-confirmed': confirmedTicket,
        'column:review': reviewCol,
        'sprint:s1': sprint,
        'c-1': comment,
      },
      pending: [
        {
          attempts: 0,
          change: { key: 'op-draft', base: null, edit: draftTicket, dependencies: [] },
          blocked: null,
        },
        {
          attempts: 1,
          change: {
            key: 'op-conflict',
            base: confirmedTicket,
            edit: {
              ...confirmedTicket,
              fields: { ...confirmedTicket.fields, title: 'Local conflicting title' },
            },
            dependencies: [],
          },
          blocked: {
            status: 'conflict',
            value: {
              ...confirmedTicket,
              revision: 4,
              fields: { ...confirmedTicket.fields, title: 'Remote conflicting title' },
            },
          },
        },
      ],
    };

    const snapshot = buildSharedBoardSnapshot(replica, 'Aetherloom');
    expect(snapshot.config.projectKey).toBe('AETH');
    expect(snapshot.config.columns.some((c) => c.id === 'review' && c.wipLimit === 2)).toBe(true);
    expect(snapshot.config.sprints[0]).toMatchObject({
      id: 'sprint:s1',
      name: 'Sprint Alpha',
      status: 'active',
    });

    const projectedDraft = snapshot.tickets.find((t) => t.id === draftTicket.id)!;
    expect(projectedDraft.collabDraft).toBe(true);
    expect(projectedDraft.collabPending).toBe(true);
    expect(projectedDraft.displayKey).toMatch(/^~/);
    expect(projectedDraft.acceptanceCriteria).toHaveLength(2);
    expect(projectedDraft.labels).toEqual(['ux', 'sync']);

    const projectedConflict = snapshot.tickets.find((t) => t.id === 't-confirmed')!;
    expect(projectedConflict.displayKey).toBe('#14');
    expect(projectedConflict.collabConflict).toBe(true);
    expect(projectedConflict.comments).toHaveLength(1);
    expect(projectedConflict.comments[0].body).toBe('Prêt pour relecture');

    const detail = buildSharedTicketDetail(snapshot, 't-confirmed');
    expect(detail?.ticket.displayKey).toBe('#14');
  });

  it('patches ticket fields and toggles acceptance criteria cleanly', () => {
    const base = createSharedTicketRecord({
      title: 'Initial',
      acceptanceCriteria: [{ text: 'Step 1', done: false }],
    });
    const toggled = applyPatchToSharedTicket(base, {
      status: 'doing',
      toggleCriterionIndex: 0,
      storyPoints: 5,
    });
    expect(toggled.fields.status).toBe('doing');
    expect(toggled.fields.storyPoints).toBe('5');
    expect(JSON.parse(toggled.fields.criteria)).toEqual([{ text: 'Step 1', done: true }]);
  });
});
