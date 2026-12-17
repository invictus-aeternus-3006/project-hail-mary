import { describe, expect, it } from 'vitest';
import { entryPath, parseRef, refFileName, setDayRefs, storedRef, toggleRef, vaultRef } from '../src/features/materials';

describe('study material references', () => {
  it('round-trips vault and stored refs, and reads legacy bare ids as stored', () => {
    expect(parseRef(vaultRef('Signals/Unit 1: LTI.pdf'))).toEqual({ kind: 'vault', path: 'Signals/Unit 1: LTI.pdf' });
    expect(parseRef(storedRef('file-1'))).toEqual({ kind: 'stored', id: 'file-1' });
    expect(parseRef('file-legacy')).toEqual({ kind: 'stored', id: 'file-legacy' });
  });

  it('builds the same path the vault scanner produces', () => {
    expect(entryPath({ path: ['Signals', 'Labs'], name: 'lab1.docx' })).toBe('Signals/Labs/lab1.docx');
    expect(entryPath({ path: [], name: 'timetable.pdf' })).toBe('timetable.pdf');
  });

  it('labels chips by file name', () => {
    expect(refFileName(vaultRef('Maths/PYQ 2024.pdf'))).toBe('PYQ 2024.pdf');
    expect(refFileName(storedRef('a'), (id) => (id === 'a' ? 'notes.pdf' : undefined))).toBe('notes.pdf');
  });

  it('toggles refs and keeps day packs tidy', () => {
    expect(toggleRef(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleRef(['a', 'b'], 'a')).toEqual(['b']);
    const m = setDayRefs(undefined, '2026-12-18', ['x', 'x', 'y']);
    expect(m).toEqual({ '2026-12-18': ['x', 'y'] });
    expect(setDayRefs(m, '2026-12-18', [])).toEqual({});
  });
});
