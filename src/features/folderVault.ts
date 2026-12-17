/**
 * Mission Archive folder vault.
 *
 * Links ONE folder on the user's computer (File System Access API, read-only)
 * and organises its contents into themed "dossiers": each top-level subfolder
 * becomes a dossier with a star-sector codename; loose files form a cargo dossier.
 * Files are never copied or modified. The directory handle is remembered in
 * IndexedDB so the folder reconnects on the next launch (the browser may ask
 * to re-confirm access with one click).
 *
 * Browsers without the API (Firefox/Safari) fall back to a one-session folder
 * selection via <input webkitdirectory>.
 */

export type FileKind =
  | 'pdf'
  | 'doc'
  | 'slides'
  | 'sheet'
  | 'image'
  | 'audio'
  | 'video'
  | 'text'
  | 'code'
  | 'archive'
  | 'other';

export interface VaultEntry {
  /** Folder segments between the linked root and the file (excludes file name). */
  path: string[];
  name: string;
  size: number;
  lastModified: number;
  kind: FileKind;
  getFile: () => Promise<File>;
}

export interface Dossier {
  key: string;
  title: string;
  codename: string;
  index: number;
  entries: VaultEntry[];
  size: number;
  kinds: Partial<Record<FileKind, number>>;
}

const CODENAMES = [
  'VEGA', 'ORION', 'LYRA', 'CYGNUS', 'ARCTURUS', 'POLARIS', 'SIRIUS', 'ALTAIR',
  'DENEB', 'RIGEL', 'CAPELLA', 'ANTARES', 'PROCYON', 'BETELGEUSE', 'ALDEBARAN', 'SPICA',
];

const EXT: Record<string, FileKind> = {
  pdf: 'pdf',
  doc: 'doc', docx: 'doc', odt: 'doc', rtf: 'doc', pages: 'doc',
  ppt: 'slides', pptx: 'slides', odp: 'slides', key: 'slides',
  xls: 'sheet', xlsx: 'sheet', ods: 'sheet', csv: 'sheet', numbers: 'sheet',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', heic: 'image', bmp: 'image',
  mp3: 'audio', wav: 'audio', m4a: 'audio', flac: 'audio', ogg: 'audio', aac: 'audio',
  mp4: 'video', mkv: 'video', mov: 'video', webm: 'video', avi: 'video',
  txt: 'text', md: 'text', markdown: 'text',
  js: 'code', ts: 'code', py: 'code', c: 'code', cpp: 'code', h: 'code', java: 'code', m: 'code', ipynb: 'code', html: 'code', css: 'code', json: 'code',
  zip: 'archive', rar: 'archive', '7z': 'archive', tar: 'archive', gz: 'archive',
};

export function fileKind(name: string): FileKind {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  return EXT[ext] ?? 'other';
}

export const KIND_LABEL: Record<FileKind, string> = {
  pdf: 'PDF', doc: 'DOC', slides: 'SLIDES', sheet: 'SHEET', image: 'IMAGE', audio: 'AUDIO',
  video: 'VIDEO', text: 'NOTES', code: 'CODE', archive: 'ARCHIVE', other: 'FILE',
};

/** Groups entries into dossiers: one per top-level subfolder, loose files last. */
export function groupIntoDossiers(entries: VaultEntry[]): Dossier[] {
  const map = new Map<string, VaultEntry[]>();
  for (const e of entries) {
    const key = e.path.length > 0 ? e.path[0] : '';
    const list = map.get(key);
    if (list) list.push(e);
    else map.set(key, [e]);
  }
  const keys = [...map.keys()].filter((k) => k !== '').sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (map.has('')) keys.push('');
  return keys.map((key, index) => {
    const list = map.get(key)!.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const kinds: Partial<Record<FileKind, number>> = {};
    let size = 0;
    for (const e of list) {
      kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
      size += e.size;
    }
    return {
      key,
      title: key || 'Loose cargo',
      codename: key ? `SECTOR ${CODENAMES[index % CODENAMES.length]}` : 'CARGO HOLD',
      index,
      entries: list,
      size,
      kinds,
    };
  });
}

/* ---------------- File System Access API (typed loosely: not in all TS libs) ---------------- */
type PermissionMode = { mode: 'read' };
export interface DirHandle {
  kind: 'directory';
  name: string;
  values: () => AsyncIterable<DirHandle | FileHandleLike>;
  queryPermission?: (d: PermissionMode) => Promise<PermissionState>;
  requestPermission?: (d: PermissionMode) => Promise<PermissionState>;
}
interface FileHandleLike {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
}

export function supportsFolderAccess(): boolean {
  return typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

export async function pickFolder(id = 'hail-mary-archive'): Promise<DirHandle | null> {
  const picker = (window as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }).showDirectoryPicker;
  try {
    return await picker({ id, mode: 'read', startIn: id === 'hail-mary-music' ? 'music' : undefined });
  } catch {
    return null; // user cancelled
  }
}

export async function ensurePermission(handle: DirHandle, request: boolean): Promise<boolean> {
  const opts: PermissionMode = { mode: 'read' };
  if (!handle.queryPermission) return true;
  if ((await handle.queryPermission(opts)) === 'granted') return true;
  if (request && handle.requestPermission) return (await handle.requestPermission(opts)) === 'granted';
  return false;
}

/** Recursively lists files (skips hidden/system entries), with sane depth and count limits. */
export async function scanDirectory(root: DirHandle, maxDepth = 6, limit = 6000): Promise<VaultEntry[]> {
  const out: VaultEntry[] = [];
  const walk = async (dir: DirHandle, path: string[], depth: number): Promise<void> => {
    for await (const child of dir.values()) {
      if (out.length >= limit) return;
      if (child.name.startsWith('.') || child.name === 'desktop.ini' || child.name === 'Thumbs.db') continue;
      if (child.kind === 'directory') {
        if (depth < maxDepth && child.name !== 'node_modules') await walk(child, [...path, child.name], depth + 1);
      } else {
        const fh = child;
        let size = 0;
        let lastModified = 0;
        try {
          const f = await fh.getFile();
          size = f.size;
          lastModified = f.lastModified;
        } catch {
          continue; // locked/unreadable file
        }
        out.push({ path, name: fh.name, size, lastModified, kind: fileKind(fh.name), getFile: () => fh.getFile() });
      }
    }
  };
  await walk(root, [], 0);
  return out;
}

/** Fallback: entries from <input webkitdirectory> (session only). */
export function entriesFromFileList(files: FileList): VaultEntry[] {
  const out: VaultEntry[] = [];
  Array.from(files).forEach((f) => {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    const parts = rel.split('/');
    const segs = parts.slice(1, -1); // drop the root folder name and the file name
    if (f.name.startsWith('.')) return;
    out.push({ path: segs, name: f.name, size: f.size, lastModified: f.lastModified, kind: fileKind(f.name), getFile: async () => f });
  });
  return out;
}

/* ---------------- Persist the handle (IndexedDB 'meta' store, keyPath 'key') ---------------- */
const HANDLE_KEY = 'archiveFolderHandle';

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function saveHandle(db: IDBDatabase, store: string, handle: DirHandle | null, key = HANDLE_KEY): Promise<void> {
  const tx = db.transaction(store, 'readwrite');
  const s = tx.objectStore(store);
  if (handle) await req(s.put({ key, handle }));
  else await req(s.delete(key));
}

export async function loadHandle(db: IDBDatabase, store: string, key = HANDLE_KEY): Promise<DirHandle | null> {
  const tx = db.transaction(store, 'readonly');
  const rec = (await req(tx.objectStore(store).get(key))) as { handle?: DirHandle } | undefined;
  return rec?.handle ?? null;
}
