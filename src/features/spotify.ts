/**
 * Spotify "now playing" link — Authorization Code with PKCE (no client secret,
 * no backend). Tokens live only in this browser's localStorage and are sent
 * only to Spotify. Requires the user's own Spotify developer Client ID with
 * this page's exact address registered as a Redirect URI.
 *
 * Reading what's playing works on any account; remote play/pause/skip needs
 * Spotify Premium (the Web API refuses it otherwise — reported honestly).
 */

const AUTH_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';
const SCOPES = 'user-read-currently-playing user-read-playback-state user-modify-playback-state';

const LS_CLIENT = 'spotify-client-id';
const LS_TOKENS = 'spotify-tokens';
// localStorage (not sessionStorage): the redirect may come back in another tab or window.
const SS_VERIFIER = 'spotify-pkce-verifier';
const SS_STATE = 'spotify-pkce-state';
const pkce = localStorage;

interface Tokens {
  access: string;
  refresh: string;
  expiresAt: number;
}

export interface NowPlaying {
  isPlaying: boolean;
  title: string;
  artists: string;
  album: string;
  art: string | null;
  progressMs: number;
  durationMs: number;
  url: string | null;
  fetchedAt: number;
}

export type ControlResult = 'ok' | 'premium' | 'nodevice' | 'error';

/** Spotify rejects "localhost" redirects; loopback must be written as 127.0.0.1. */
export function redirectUri(): string {
  const origin = location.hostname === 'localhost' ? `${location.protocol}//127.0.0.1${location.port ? ':' + location.port : ''}` : location.origin;
  return `${origin}${location.pathname}`;
}

/** True when this page must be reopened at 127.0.0.1 before logging in. */
export function needsLoopbackSwitch(): boolean {
  return location.hostname === 'localhost';
}

export function getClientId(): string {
  return localStorage.getItem(LS_CLIENT) || '';
}

export function setClientId(id: string): void {
  localStorage.setItem(LS_CLIENT, id.trim());
}

function loadTokens(): Tokens | null {
  try {
    const raw = localStorage.getItem(LS_TOKENS);
    return raw ? (JSON.parse(raw) as Tokens) : null;
  } catch {
    return null;
  }
}

function saveTokens(t: Tokens | null): void {
  if (t) localStorage.setItem(LS_TOKENS, JSON.stringify(t));
  else localStorage.removeItem(LS_TOKENS);
}

export function isConnected(): boolean {
  return loadTokens() !== null;
}

export function disconnect(): void {
  saveTokens(null);
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomString(len: number): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const v = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(v, (x) => chars[x % chars.length]).join('');
}

/** Sends the user to Spotify's consent page. */
export async function beginLogin(clientId: string): Promise<void> {
  const verifier = randomString(64);
  const state = randomString(16);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  pkce.setItem(SS_VERIFIER, verifier);
  pkce.setItem(SS_STATE, state);
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    scope: SCOPES,
    redirect_uri: redirectUri(),
    code_challenge_method: 'S256',
    code_challenge: b64url(new Uint8Array(digest)),
    state,
  });
  location.assign(`${AUTH_URL}?${params.toString()}`);
}

/**
 * Finishes the login if this page load is Spotify's redirect.
 * Returns null when there was nothing to do, 'ok' on success, or an error message.
 */
export async function completeLoginFromUrl(): Promise<string | null> {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  const err = url.searchParams.get('error');
  const state = url.searchParams.get('state');
  if (!code && !err) return null;

  const clean = () => history.replaceState(null, '', redirectUri());
  if (err) {
    clean();
    return err === 'access_denied' ? 'Spotify access was declined.' : `Spotify error: ${err}`;
  }
  const verifier = pkce.getItem(SS_VERIFIER);
  if (!verifier || state !== pkce.getItem(SS_STATE)) {
    clean();
    return 'Spotify login could not be verified. Try connecting again.';
  }
  try {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: code!,
        redirect_uri: redirectUri(),
        client_id: getClientId(),
        code_verifier: verifier,
      }),
    });
    clean();
    pkce.removeItem(SS_VERIFIER);
    pkce.removeItem(SS_STATE);
    if (!res.ok) {
      let why = '';
      try {
        const j = (await res.json()) as { error?: string; error_description?: string };
        why = j.error_description || j.error || '';
      } catch {
        /* no body */
      }
      return `Spotify refused the login (${res.status}${why ? ': ' + why : ''}). Check the Client ID and that ${redirectUri()} is registered exactly.`;
    }
    const j = (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
    saveTokens({ access: j.access_token, refresh: j.refresh_token, expiresAt: Date.now() + j.expires_in * 1000 });
    return 'ok';
  } catch {
    clean();
    return 'Could not reach Spotify. Check your internet connection.';
  }
}

async function accessToken(): Promise<string | null> {
  const t = loadTokens();
  if (!t) return null;
  if (Date.now() < t.expiresAt - 60_000) return t.access;
  try {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: getClientId() }),
    });
    if (!res.ok) {
      if (res.status === 400 || res.status === 401) saveTokens(null);
      return null;
    }
    const j = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number };
    const next = { access: j.access_token, refresh: j.refresh_token || t.refresh, expiresAt: Date.now() + j.expires_in * 1000 };
    saveTokens(next);
    return next.access;
  } catch {
    return null;
  }
}

async function api(path: string, init: RequestInit = {}): Promise<Response | null> {
  const token = await accessToken();
  if (!token) return null;
  try {
    return await fetch(`${API}${path}`, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
  } catch {
    return null;
  }
}

interface SpotifyImage { url: string; width: number }
interface SpotifyItem {
  name: string;
  duration_ms: number;
  external_urls?: { spotify?: string };
  artists?: Array<{ name: string }>;
  album?: { name: string; images: SpotifyImage[] };
  show?: { name: string; publisher: string; images: SpotifyImage[] };
  images?: SpotifyImage[];
}

/**
 * Current track/episode; null if nothing is playing; 'offline' if Spotify is unreachable;
 * 'owner-premium' when Spotify refuses the app because the developer account that owns
 * it has no Premium (Spotify's rule for apps in development mode).
 */
export async function fetchNowPlaying(): Promise<NowPlaying | null | 'offline' | 'owner-premium'> {
  const res = await api('/me/player/currently-playing?additional_types=track,episode');
  if (!res) return 'offline';
  if (res.status === 204) return null;
  if (res.status === 401) {
    saveTokens(null);
    return 'offline';
  }
  if (res.status === 403) {
    const body = await res.text().catch(() => '');
    if (/premium/i.test(body)) return 'owner-premium';
    return 'offline';
  }
  if (!res.ok) return 'offline';
  const j = (await res.json()) as { is_playing: boolean; progress_ms: number; item: SpotifyItem | null };
  if (!j.item) return null;
  const it = j.item;
  const images = it.album?.images ?? it.show?.images ?? it.images ?? [];
  const best = images.slice().sort((a, b) => b.width - a.width)[0];
  return {
    isPlaying: j.is_playing,
    title: it.name,
    artists: it.artists?.map((a) => a.name).join(', ') ?? it.show?.publisher ?? '',
    album: it.album?.name ?? it.show?.name ?? '',
    art: best?.url ?? null,
    progressMs: j.progress_ms ?? 0,
    durationMs: it.duration_ms ?? 0,
    url: it.external_urls?.spotify ?? null,
    fetchedAt: Date.now(),
  };
}

export interface PlayResult {
  result: ControlResult | 'notfound';
  title?: string;
  artist?: string;
}

/** Find a song by name and start it on the active Spotify device (Premium + an open Spotify app required). */
export async function playSearch(query: string): Promise<PlayResult> {
  const res = await api(`/search?type=track&limit=1&q=${encodeURIComponent(query)}`);
  if (!res || !res.ok) return { result: 'error' };
  const j = (await res.json()) as { tracks?: { items: Array<{ uri: string; name: string; artists: Array<{ name: string }> }> } };
  const track = j.tracks?.items?.[0];
  if (!track) return { result: 'notfound' };
  const info = { title: track.name, artist: track.artists.map((a) => a.name).join(', ') };
  const play = await api('/me/player/play', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uris: [track.uri] }),
  });
  if (!play) return { result: 'error', ...info };
  if (play.ok || play.status === 204) return { result: 'ok', ...info };
  if (play.status === 403) return { result: 'premium', ...info };
  if (play.status === 404) return { result: 'nodevice', ...info };
  return { result: 'error', ...info };
}

export async function control(action: 'play' | 'pause' | 'next' | 'previous'): Promise<ControlResult> {
  const method = action === 'play' || action === 'pause' ? 'PUT' : 'POST';
  const res = await api(`/me/player/${action}`, { method });
  if (!res) return 'error';
  if (res.ok || res.status === 204) return 'ok';
  if (res.status === 403) return 'premium';
  if (res.status === 404) return 'nodevice';
  return 'error';
}
