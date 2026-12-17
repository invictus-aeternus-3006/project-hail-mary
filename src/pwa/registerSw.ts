export interface SwStatus {
  supported: boolean;
  registered: boolean;
  scope?: string;
  error?: string;
}

export async function registerServiceWorker(): Promise<SwStatus> {
  if (!('serviceWorker' in navigator)) {
    return { supported: false, registered: false };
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
