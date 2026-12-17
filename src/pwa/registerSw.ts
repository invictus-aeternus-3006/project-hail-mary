export interface SwStatus {
  supported: boolean;
  registered: boolean;
  scope?: string;
  error?: string;
}

export async function registerServiceWorker(): Promise<SwStatus> {
  // opened as a single file from disk: nothing to cache, it is already all here
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') {
    return { supported: false, registered: false };
  }

  // In development the cache-first worker would keep serving stale modules: remove it.
  if (import.meta.env.DEV) {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
    if (regs.length) for (const k of await caches.keys()) await caches.delete(k);
    return { supported: true, registered: false, error: 'disabled in development' };
  }

  try {
    const registration = await navigator.serviceWorker.register('./sw.js', {
      scope: './',
    });
    return {
      supported: true,
      registered: true,
      scope: registration.scope,
    };
  } catch (err) {
    return {
      supported: true,
      registered: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
