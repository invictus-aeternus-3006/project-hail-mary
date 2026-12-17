import { describe, expect, it } from 'vitest';
import { answerTarsQuery, buildReturningBriefing, buildScreenStatus } from '../src/features/tars';
import { defaultState } from '../src/storage/db';

describe('TARS contextual briefing and query logic', () => {
  const fixedNow = new Date('2026-12-13T10:00:00');

  it('reports empty telemetry honestly when no exams or tasks exist', () => {
    const state = {
      ...defaultState(),
      profile: { name: 'NOVA_07', branch: 'ECE' },
    };
    const msg = buildReturningBriefing(state, fixedNow);
    expect(msg).toContain('Welcome back, NOVA_07.');
    expect(msg).toContain('no exams or study objectives are logged yet');
  });

  it('summarizes real upcoming exams, today tasks, and overdue tasks', () => {
    const state = {
      ...defaultState(),
      profile: { name: 'COOPER', branch: 'CSE' },
      exams: [{ date: '2026-12-22', name: 'Linear Algebra', course: 'CSE', time: '09:30 AM' }],
      tasks: [
        {
          id: 't1',
          title: 'Eigenvalue drills',
          subject: 'Linear Algebra',
          date: '2026-12-13',
          stage: 'Exploration',
          mins: 45,
          done: false,
          generated: false,
        },
        {
          id: 't2',
          title: 'Past revision',
          subject: 'Linear Algebra',
          date: '2026-12-10',
          stage: 'Exploration',
          mins: 30,
          done: false,
          generated: false,
        },
      ],
    };

    const brief = buildReturningBriefing(state, fixedNow);
    expect(brief).toContain('Welcome back, COOPER.');
    expect(brief).toContain('Linear Algebra');
    expect(brief).toContain('1 pending objective');
    expect(brief).toContain('1 earlier objective remains overdue');

    const status = buildScreenStatus('calendar', state, fixedNow);
    expect(status).toContain('1 upcoming exam milestone');

    const focus = answerTarsQuery("What should I focus on today?", state, fixedNow);
    expect(focus).toContain('Eigenvalue drills');
  });
});
