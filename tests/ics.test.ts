import { describe, expect, it } from 'vitest';
import { buildCalendar, escapeText, fold, parseTime } from '../src/features/ics';

const now = new Date('2026-12-17T10:00:00Z');

describe('calendar export', () => {
  it('parses the exam times people type', () => {
    expect(parseTime('9:30 AM')).toEqual([9, 30]);
    expect(parseTime('2pm')).toEqual([14, 0]);
    expect(parseTime('14:00')).toEqual([14, 0]);
    expect(parseTime('12 am')).toEqual([0, 0]);
    expect(parseTime('')).toBeNull();
    expect(parseTime('morning')).toBeNull();
  });

  it('escapes text and folds long lines', () => {
    expect(escapeText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
    const long = 'SUMMARY:' + 'x'.repeat(200);
    const folded = fold(long);
    for (const l of folded.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(folded.split('\r\n ').join('')).toBe(long);
  });

  it('builds a valid calendar with exams, open agenda items and reserved days', () => {
    const ics = buildCalendar({
      now,
      exams: [{ date: '2026-12-22', name: 'DSP', course: 'B.Tech ECE', time: '9:30 AM' }],
      tasks: [
        { id: 't1', title: 'Z-transforms', subject: 'DSP', date: '2026-12-18', stage: 'Exploration', mins: 60, done: false, generated: false },
        { id: 't2', title: 'Already done', subject: '', date: '2026-12-18', stage: 'Custom', mins: 30, done: true, generated: false },
      ],
      blocked: { '2026-12-20': 'Maths revision' },
    });
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.trimEnd().endsWith('END:VCALENDAR')).toBe(true);
    expect(ics).toContain('DTSTART:20261222T093000');
    expect(ics).toContain('SUMMARY:Examination: DSP');
    expect(ics).toContain('TRIGGER:-P1D');
    expect(ics).toContain('SUMMARY:Study: Z-transforms');
    expect(ics).not.toContain('Already done');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261220');
    expect(ics).toContain('DTEND;VALUE=DATE:20261221');
    expect((ics.match(/BEGIN:VEVENT/g) || []).length).toBe(3);
    expect((ics.match(/BEGIN:VEVENT/g) || []).length).toBe((ics.match(/END:VEVENT/g) || []).length);
  });

  it('handles month and year ends for all-day events', () => {
    const ics = buildCalendar({ now, exams: [{ date: '2026-12-31', name: 'Maths', course: '', time: '' }], tasks: [] });
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231');
    expect(ics).toContain('DTEND;VALUE=DATE:20270101');
  });
});
