/**
 * Study-material references.
 *
 * Objectives and calendar days point at study files with a short string:
 *   "vault:<path inside the linked folder>"  e.g. vault:Signals/Unit 1.pdf
 *   "stored:<archive id>"                     a copy stored inside the app
 * Older records stored bare archive ids in `resourceIds`; those read as "stored".
 */

export type MaterialRef =
  | { kind: 'vault'; path: string }
  | { kind: 'stored'; id: string };

export const vaultRef = (path: string): string => `vault:${path}`;
export const storedRef = (id: string): string => `stored:${id}`;

export function parseRef(ref: string): MaterialRef {
  if (ref.startsWith('vault:')) return { kind: 'vault', path: ref.slice(6) };
  if (ref.startsWith('stored:')) return { kind: 'stored', id: ref.slice(7) };
  return { kind: 'stored', id: ref };
}

/** Path of a vault entry relative to the linked folder: "Sub/Folder/file.pdf". */
export function entryPath(e: { path: string[]; name: string }): string {
  return [...e.path, e.name].join('/');
}

/** File name shown on chips. */
export function refFileName(ref: string, storedName?: (id: string) => string | undefined): string {
  const r = parseRef(ref);
  if (r.kind === 'vault') return r.path.split('/').pop() || r.path;
  return storedName?.(r.id) ?? 'Stored file';
}

/** Adds or removes refs without duplicates, keeping order. */
export function toggleRef(list: readonly string[], ref: string): string[] {
  return list.includes(ref) ? list.filter((r) => r !== ref) : [...list, ref];
}

/** Rewrites a day→refs map, dropping empty days. */
export function setDayRefs(map: Record<string, string[]> | undefined, date: string, refs: string[]): Record<string, string[]> {
  const next = { ...(map ?? {}) };
  if (refs.length) next[date] = [...new Set(refs)];
  else delete next[date];
  return next;
}
