export const pad2 = (n: number): string => String(n).padStart(2, '0');

export const toIsoDate = (d: Date): string =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

export const parseIsoDate = (s: string): Date => new Date(`${s}T12:00:00`);

export const formatDisplayDate = (s: string): string =>
  parseIsoDate(s).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

export const DECEMBER_MISSION_DATES: string[] = Array.from(
  { length: 10 },
  (_, i) => `2026-12-${pad2(22 + i)}`
);
