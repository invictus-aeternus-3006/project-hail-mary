import { describe, expect, it } from 'vitest';
import { DECEMBER_MISSION_DATES, toIsoDate } from '../src/utils/dates';
import { escHtml, validCallsign } from '../src/utils/validation';

describe('validation and date utilities', () => {
  it('validates pilot callsigns accurately', () => {
    expect(validCallsign('NOVA_07')).toBe(true);
    expect(validCallsign('Ryland-1')).toBe(true);
    expect(validCallsign('admin')).toBe(false);
    expect(validCallsign('12345')).toBe(false);
    expect(validCallsign('a')).toBe(false);
    expect(validCallsign('aaaaaa')).toBe(false);
    expect(validCallsign('Riya Sharma')).toBe(true);
    expect(validCallsign('Zoë')).toBe(true);
    expect(validCallsign('Ab')).toBe(true);
    expect(validCallsign(' 7up')).toBe(false);
  });

  it('escapes HTML special characters safely', () => {
    expect(escHtml('<script>alert("x")</script>')).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'
    );
  });

  it('generates the 10-day December mission window', () => {
    expect(DECEMBER_MISSION_DATES).toHaveLength(10);
    expect(DECEMBER_MISSION_DATES[0]).toBe('2026-12-22');
    expect(DECEMBER_MISSION_DATES[9]).toBe('2026-12-31');
    expect(toIsoDate(new Date('2026-12-13T12:00:00'))).toBe('2026-12-13');
  });
});
