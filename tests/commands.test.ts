import { describe, expect, it } from 'vitest';
import { findDates, matchScore, parseCommand, parseDays, parseMinutes, rankMatches } from '../src/features/commands';

// Thursday 17 Dec 2026
const NOW = new Date('2026-12-17T10:00:00');
const cmd = (s: string) => parseCommand(s, NOW);

describe('dates', () => {
  it('reads single dates in many spellings', () => {
    const one = (s: string) => findDates(s, NOW).map((h) => h.iso);
    expect(one('on 22 dec')).toEqual(['2026-12-22']);
    expect(one('dec 22nd')).toEqual(['2026-12-22']);
    expect(one('22nd of December')).toEqual(['2026-12-22']);
    expect(one('22/12')).toEqual(['2026-12-22']);
    expect(one('2026-12-24')).toEqual(['2026-12-24']);
    expect(one('tomorrow')).toEqual(['2026-12-18']);
    expect(one('day after tomorrow')).toEqual(['2026-12-19']);
    expect(one('friday')).toEqual(['2026-12-18']);
    expect(one('next thursday')).toEqual(['2026-12-24']);
    expect(one('in 3 days')).toEqual(['2026-12-20']);
    expect(one('the 23rd')).toEqual(['2026-12-23']);
  });

  it('rolls dates long past into next year, keeps recent ones', () => {
    expect(findDates('5 jan', NOW)[0].iso).toBe('2027-01-05');
    expect(findDates('10 dec', NOW)[0].iso).toBe('2026-12-10');
  });

  it('expands ranges, lists and named spans', () => {
    expect(parseDays('20-24 dec', NOW)?.dates).toEqual(['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
    expect(parseDays('dec 28 to 30', NOW)?.dates).toEqual(['2026-12-28', '2026-12-29', '2026-12-30']);
    expect(parseDays('from 30 dec to 2 jan', NOW)?.dates).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(parseDays('20, 22 and 24 dec', NOW)?.dates).toEqual(['2026-12-20', '2026-12-22', '2026-12-24']);
    expect(parseDays('this weekend', NOW)?.dates).toEqual(['2026-12-19', '2026-12-20']);
    expect(parseDays('next week', NOW)?.dates).toHaveLength(7);
  });

  it('ignores times that look like dates', () => {
    expect(findDates('at 9.30 am', NOW)).toEqual([]);
  });

  it('reads durations', () => {
    expect(parseMinutes('for 45 min')?.mins).toBe(45);
    expect(parseMinutes('2 hours')?.mins).toBe(120);
    expect(parseMinutes('1.5h')?.mins).toBe(90);
  });
});

describe('commands', () => {
  it('blocks dates, with a reason', () => {
    expect(cmd('block 20-24 dec for maths revision')).toEqual({
      kind: 'block',
      dates: ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'],
      label: 'Maths Revision',
    });
    expect(cmd('block these dates: 19 dec and 21 dec')).toMatchObject({ kind: 'block', dates: ['2026-12-19', '2026-12-21'], label: 'Study' });
    expect(cmd("I'm busy on friday")).toEqual({ kind: 'block', dates: ['2026-12-18'], label: 'Unavailable' });
    expect(cmd('unblock 22 dec')).toEqual({ kind: 'unblock', dates: ['2026-12-22'] });
  });

  it('turns a pasted study plan into one task per dated line', () => {
    const c = cmd('this is my study plan, block these dates\n18 Dec - Signals chapter 3\nDec 19: Maths unit 2\n20/12 Revise networks\nno date here');
    expect(c).toEqual({
      kind: 'plan',
      items: [
        { date: '2026-12-18', title: 'Signals chapter 3' },
        { date: '2026-12-19', title: 'Maths unit 2' },
        { date: '2026-12-20', title: 'Revise networks' },
      ],
    });
  });

  it('adds tasks and exams', () => {
    expect(cmd('add revise Laplace transforms tomorrow 90 min')).toEqual({
      kind: 'addTask',
      title: 'Revise Laplace transforms',
      date: '2026-12-18',
      mins: 90,
    });
    expect(cmd('remind me to email the lab report on friday')).toMatchObject({ kind: 'addTask', title: 'Email the lab report', date: '2026-12-18' });
    expect(cmd('my DSP exam is on 22 dec at 9:30 am')).toEqual({ kind: 'exam', name: 'DSP', date: '2026-12-22', time: '9:30 AM' });
    expect(cmd('when are my exams')).toEqual({ kind: 'chat', text: 'when are my exams' });
  });

  it('opens screens and files', () => {
    expect(cmd('open plan')).toEqual({ kind: 'nav', page: 'calendar' });
    expect(cmd('take me to my files')).toEqual({ kind: 'nav', page: 'archive' });
    expect(cmd('progress')).toEqual({ kind: 'nav', page: 'log' });
    expect(cmd('back')).toEqual({ kind: 'nav', page: null });
    expect(cmd('open this file signals notes')).toMatchObject({ kind: 'open' });
    expect(cmd('open the signals pdf')).toEqual({ kind: 'open', query: 'signals' });
  });

  it('handles music and noise', () => {
    expect(cmd('play this song interstellar main theme')).toEqual({ kind: 'play', query: 'this interstellar main theme' });
    expect(cmd('play blinding lights on spotify')).toEqual({ kind: 'play', query: 'blinding lights' });
    expect(cmd('pause')).toEqual({ kind: 'media', action: 'pause' });
    expect(cmd('next song')).toEqual({ kind: 'media', action: 'next' });
    expect(cmd('play some brown noise')).toEqual({ kind: 'noise', color: 'brown' });
  });

  it('runs the timer', () => {
    expect(cmd('start timer for maths 45 min')).toEqual({ kind: 'timerStart', subject: 'Maths', mins: 45 });
    expect(cmd('study signals')).toEqual({ kind: 'timerStart', subject: 'Signals', mins: 0 });
    expect(cmd('pause timer')).toEqual({ kind: 'timerPause' });
    expect(cmd('save the timer')).toEqual({ kind: 'timerStop' });
    // a future date means it is a plan, not "start now"
    expect(cmd('study signals tomorrow')?.kind).not.toBe('timerStart');
  });

  it('marks done, reports what is due, undoes, helps', () => {
    expect(cmd('mark laplace done')).toEqual({ kind: 'done', query: 'laplace' });
    expect(cmd("what's due this week")).toMatchObject({ kind: 'due', from: '2026-12-17', to: '2026-12-20' });
    expect(cmd('what do i have tomorrow')).toMatchObject({ kind: 'due', from: '2026-12-18', to: '2026-12-18' });
    expect(cmd('undo')).toEqual({ kind: 'undo' });
    expect(cmd('help')).toEqual({ kind: 'help' });
  });
});

describe('fuzzy matching', () => {
  it('prefers the file whose name holds the spoken words', () => {
    const files = ['Signals & Systems - Unit 3.pdf', 'Maths unit 2 notes.docx', 'Networks QB.pdf'];
    expect(rankMatches('signals unit 3', files, (x) => x)[0]).toBe(files[0]);
    expect(rankMatches('maths notes', files, (x) => x)[0]).toBe(files[1]);
    expect(rankMatches('chemistry', files, (x) => x)).toEqual([]);
    expect(matchScore('networks', 'Networks QB.pdf')).toBeGreaterThan(0.5);
  });
});

import { answerTarsQuery } from '../src/features/tars';
import { defaultState } from '../src/storage/db';
describe('questions fall through to his briefing logic', () => {
  it('understands "how is my preparation going"', () => {
    const reply = answerTarsQuery('how is my preparation going', { ...defaultState(), tasks: [{ id: 'a', title: 'x', subject: 's', date: '2026-12-17', stage: 'c', mins: 5, done: true, generated: false }] }, NOW);
    expect(reply).toContain('100% through your agenda');
  });
});

describe('naming him and the tour', () => {
  it('understands being renamed', () => {
    expect(parseCommand('call you Orion')).toEqual({ kind: 'rename', name: 'Orion' });
    expect(parseCommand('Your name is Sol.')).toEqual({ kind: 'rename', name: 'Sol' });
    expect(parseCommand("I'll call you Mr Darcy")).toEqual({ kind: 'rename', name: 'Mr Darcy' });
  });
  it('replays the tour on request', () => {
    expect(parseCommand('show me around')).toEqual({ kind: 'tour' });
    expect(parseCommand('take me on a tour')).toEqual({ kind: 'tour' });
  });
});
