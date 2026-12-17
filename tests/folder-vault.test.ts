import { describe, expect, it } from 'vitest';
import { fileKind, groupIntoDossiers, type VaultEntry } from '../src/features/folderVault';

const entry = (path: string[], name: string, size = 100): VaultEntry => ({
  path,
  name,
  size,
  lastModified: 0,
  kind: fileKind(name),
  getFile: async () => new File([''], name),
});

describe('folder vault dossiers', () => {
  it('classifies common study file types', () => {
    expect(fileKind('Unit 2 Notes.PDF')).toBe('pdf');
    expect(fileKind('lab.docx')).toBe('doc');
    expect(fileKind('slides.pptx')).toBe('slides');
    expect(fileKind('diagram.png')).toBe('image');
    expect(fileKind('README')).toBe('other');
  });

  it('makes one dossier per top-level subfolder and puts loose files last', () => {
    const d = groupIntoDossiers([
      entry([], 'timetable.pdf'),
      entry(['Signals'], 'ch1.pdf', 200),
      entry(['Signals', 'Labs'], 'lab1.docx', 50),
      entry(['Maths'], 'eigen.pdf'),
    ]);
    expect(d.map((x) => x.title)).toEqual(['Maths', 'Signals', 'Loose cargo']);
    expect(d[1].entries).toHaveLength(2);
    expect(d[1].size).toBe(250);
    expect(d[1].kinds).toEqual({ pdf: 1, doc: 1 });
    expect(d[0].codename).toMatch(/^SECTOR /);
    expect(d[2].codename).toBe('CARGO HOLD');
  });
});
