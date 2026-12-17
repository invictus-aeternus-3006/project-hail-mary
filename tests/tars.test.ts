import { describe, expect, it } from 'vitest';
import { answerTarsQuery, buildReturningBriefing, buildScreenStatus, carryOverDate, dayPart } from '../src/features/tars';
import { defaultState } from '../src/storage/db';

describe('TARS contextual briefing and query logic', () => {
  const fixedNow = new Date('2026-12-13T10:00:00');

  it('reports empty telemetry honestly when no exams or tasks exist', () => {
    const state = {
      ...defaultState(),
      profile: { name: 'NOVA_07', branch: 'ECE' },
    };
    const msg = buildReturningBriefing(state, fixedNow);
    expect(msg).toContain('Good morning, NOVA_07.');
    expect(msg).toContain('no examinations or agenda are planned yet');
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
    expect(brief).toContain('Good morning, COOPER.');
    expect(brief).toContain('Linear Algebra');
    expect(brief).toContain('Today holds 1 item, about 45 minutes. Begin with Eigenvalue drills.');
    expect(brief).toContain('Linear Algebra is in 9 days');
    expect(brief).toContain('1 item from earlier is still waiting. Say carry over');

    const status = buildScreenStatus('calendar', state, fixedNow);
    expect(status).toContain('1 examination ahead');

    const focus = answerTarsQuery("What should I focus on today?", state, fixedNow);
    expect(focus).toContain('Eigenvalue drills');
  });

  it('shapes the welcome to the time of day', () => {
    const task = (id: string, date: string, done = false) => ({ id, title: `Task ${id}`, subject: 'DSP', date, stage: 'Exploration', mins: 60, done, generated: false });
    const state = {
      ...defaultState(),
      profile: { name: 'NOVA', branch: 'ECE' },
      exams: [{ date: '2026-12-22', name: 'DSP', course: '', time: '9:30 AM' }],
      tasks: [task('a', '2026-12-17', true), task('b', '2026-12-17'), task('c', '2026-12-18')],
    };
    const sessions = [{ date: '2026-12-17', mins: 95 }];
    const afternoon = buildReturningBriefing(state, new Date('2026-12-17T15:00:00'), sessions);
    expect(afternoon).toContain('Good afternoon, NOVA.');
    expect(afternoon).toContain('So far today: 1 of 2 done, and 1 h 35 min of focus.');
    expect(afternoon).toContain('Next: Task b.');
    const evening = buildReturningBriefing(state, new Date('2026-12-17T20:30:00'), sessions);
    expect(evening).toContain('Good evening, NOVA.');
    expect(evening).toContain('Today you finished 1 of 2 and focused for 1 h 35 min.');
    expect(evening).toContain('1 item left unfinished. Say carry over and I will move it to tomorrow.');
    expect(evening).toContain('Tomorrow: 1 item, beginning with Task c.');
    const examDay = buildReturningBriefing(state, new Date('2026-12-22T07:00:00'));
    expect(examDay).toContain('DSP is today, at 9:30 AM.');
    const late = buildReturningBriefing(state, new Date('2026-12-18T01:30:00'), sessions);
    expect(late).toContain('Still awake, NOVA?');
    expect(late).toContain('Today you finished 1 of 2');
    expect(late).toContain('Sleep is part of revision.');
  });

  it('knows which way carry over goes', () => {
    expect(dayPart(new Date('2026-12-17T08:00:00'))).toBe('morning');
    expect(carryOverDate(new Date('2026-12-17T08:00:00'))).toBe('2026-12-17');
    expect(carryOverDate(new Date('2026-12-17T21:00:00'))).toBe('2026-12-18');
    expect(carryOverDate(new Date('2026-12-31T23:30:00'))).toBe('2027-01-01');
    // 2 am on the 18th still belongs to the 17th, so tomorrow is the 18th
    expect(carryOverDate(new Date('2026-12-18T02:00:00'))).toBe('2026-12-18');
  });
});
