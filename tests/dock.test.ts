import { describe, expect, it } from 'vitest';
import qrcode from 'qrcode-generator';
import jsQR from 'jsqr';
import { decodeDock, encodeDock, joinParts, makePayload, mergeDock, parsePart, splitParts } from '../src/features/dock';
import { defaultState } from '../src/storage/db';
import type { MissionState, MissionTask } from '../src/types/mission';

const task = (id: string, extra: Partial<MissionTask> = {}): MissionTask => ({
  id,
  title: `Task ${id}`,
  subject: 'DSP',
  date: '2026-12-18',
  stage: 'Exploration',
  mins: 45,
  done: false,
  generated: false,
  ...extra,
});

function laptop(): MissionState {
  return {
    ...defaultState(),
    profile: { name: 'Nova', branch: 'ECE', updatedAt: '2026-12-17T09:00:00Z' },
    exams: [{ date: '2026-12-22', name: 'DSP', course: 'ECE', time: '9:30 AM' }],
    tasks: [task('a', { updatedAt: '2026-12-17T10:00:00Z', done: true }), task('b')],
    blocked: { '2026-12-20': 'Maths' },
  };
}

/** Renders a QR to RGBA pixels and decodes it, as a phone camera would. */
function scan(text: string): string | null {
  const qr = qrcode(0, 'L');
  qr.addData(text, 'Byte');
  qr.make();
  const cell = 4;
  const quiet = 4;
  const n = qr.getModuleCount();
  const size = (n + quiet * 2) * cell;
  const px = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      for (let y = 0; y < cell; y++)
        for (let x = 0; x < cell; x++) {
          const o = (((r + quiet) * cell + y) * size + (c + quiet) * cell + x) * 4;
          px[o] = px[o + 1] = px[o + 2] = 0;
        }
    }
  return jsQR(px, size, size)?.data ?? null;
}

describe('docking', () => {
  it('round-trips through compression', async () => {
    const p = makePayload(laptop(), [], 'laptop', new Date('2026-12-17T12:00:00Z'));
    const back = await decodeDock(await encodeDock(p));
    expect(back).toEqual(p);
  });

  it('rejects data that is not a dock', async () => {
    await expect(decodeDock('not-a-dock')).rejects.toThrow();
  });

  it('merges without losing anything: newer edits win, finished stays finished', () => {
    const phone: MissionState = {
      ...defaultState(),
      profile: { name: 'Nova', branch: 'ECE', updatedAt: '2026-12-16T09:00:00Z' },
      tasks: [task('a', { updatedAt: '2026-12-16T10:00:00Z', title: 'Old title' }), task('c')],
      blocked: { '2026-12-19': 'Rest' },
    };
    const dock = makePayload(laptop(), [{ id: 's1', date: '2026-12-17', subject: 'DSP', mins: 30, startedAt: '', endedAt: '' }], 'laptop');
    const { state, sessions, report } = mergeDock(phone, [], dock);
    expect(state.tasks.map((t) => t.id).sort()).toEqual(['a', 'b', 'c']);
    expect(state.tasks.find((t) => t.id === 'a')).toMatchObject({ title: 'Task a', done: true });
    expect(state.exams).toHaveLength(1);
    expect(state.blocked).toEqual({ '2026-12-19': 'Rest', '2026-12-20': 'Maths' });
    expect(sessions).toHaveLength(1);
    expect(report.added).toBe(4); // task b, the exam, one reserved day, one session
    expect(report.updated).toBe(1); // task a
    // merging the same dock twice changes nothing
    const again = mergeDock(state, sessions, dock);
    expect(again.report).toEqual({ added: 0, updated: 0 });
  });

  it('splits large docks into QR-sized parts and joins them in any order', async () => {
    const big = laptop();
    big.tasks = Array.from({ length: 160 }, (_, i) => task(`t${i}`, { title: `Revise chapter ${i} thoroughly ${Math.random()}` }));
    const enc = await encodeDock(makePayload(big, [], 'laptop'));
    const parts = splitParts(enc, 'k3x9p');
    expect(parts.length).toBeGreaterThan(1);
    const parsed = parts.map(parsePart).reverse();
    expect(joinParts(parsed.slice(1) as never)).toBeNull();
    expect(joinParts(parsed as never)).toBe(enc);
  });

  it('a full-size QR link actually scans', async () => {
    const enc = await encodeDock(makePayload(laptop(), [], 'laptop'));
    const [part] = splitParts('x'.repeat(1100), 'k3x9p');
    const url = `https://example.github.io/project-hail-mary/#dock=${part}`;
    expect(scan(url)).toBe(url);
    const small = `https://example.github.io/project-hail-mary/#dock=${splitParts(enc, 'k3x9p')[0]}`;
    expect(scan(small)).toBe(small);
  });
});
