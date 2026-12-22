/// <reference lib="webworker" />
/**
 * The service worker. scripts/build-sw.ts bundles it and fills in the precache list from the real
 * build output, then writes it to /sw.js. Public pages work offline; the Chairs' Area, the API and
 * auth are never cached, and nothing is ever queued for later: a write that cannot reach the server
 * simply fails (the rules are in src/lib/pwa/routing.ts).
 *
 * It also shows the Chairs' push notifications (#115). Those handlers touch no cache, so the
 * Chairs' Area stays uncached.
 *
 * Remove a bad worker with `pnpm pwa:kill-switch` (README, "Offline mode").
 */
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { ExpirationPlugin } from 'workbox-expiration';
import { matchPrecache, precache, cleanupOutdatedCaches } from 'workbox-precaching';
import { cacheNames, setCacheNameDetails } from 'workbox-core';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';
import type { WorkboxPlugin } from 'workbox-core';
import {
  classifyRequest,
  isCacheablePage,
  normalisePagePath,
  pageCacheKey,
  thumbnailFor,
} from '@/lib/pwa/routing';
import {
  keepAfterUpdate,
  needsRefresh,
  REVISION_HEADER,
  type VenueRevisions,
} from '@/lib/pwa/venue-pages';
import { notificationTarget, parsePushMessage } from '@/lib/pwa/push';

declare const self: ServiceWorkerGlobalScope;

/** Bump to drop every cache this worker wrote. Old `mcr-*` caches are deleted when a worker activates. */
const VERSION = 'v1';
const PREFIX = `mcr-${VERSION}`;
setCacheNameDetails({ prefix: PREFIX, precache: 'precache', runtime: 'runtime' });

const CACHES = {
  pages: `${PREFIX}-pages`,
  thumbnails: `${PREFIX}-thumbnails`,
  tiles: `${PREFIX}-tiles`,
};

const OFFLINE_PAGE = '/offline';
const CHAIRS_OFFLINE_PAGE = '/chairs-offline';
/** How long a page may take before a saved copy is shown instead (the fetch carries on in the background). */
const PAGE_TIMEOUT_SECONDS = 3;
const DAY = 24 * 60 * 60;

/** Filled in by scripts/build-sw.ts from .vercel/output/static/venues. */
declare const __VENUE_PAGES__: VenueRevisions;
const VENUE_PAGES = __VENUE_PAGES__;

/**
 * Stamps a venue page with this build's revision as it is saved. A page fetched while this worker
 * is active is at least as new as its build; if it is newer, the next worker's revision differs
 * and the page is fetched again.
 */
function withRevision(response: Response, path: string): Response {
  const revision = VENUE_PAGES[path];
  if (revision === undefined) return response;
  const headers = new Headers(response.headers);
  headers.set(REVISION_HEADER, revision);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

precache(self.__WB_MANIFEST);
cleanupOutdatedCaches();

/** Marks a saved copy, so the page can show the "Offline · verdicts as of …" banner. */
async function markAsSavedCopy(response: Response): Promise<Response> {
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('text/html')) return response;
  const html = await response.clone().text();
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  return new Response(html.replace(/<html(?=[\s>])/i, '<html data-saved-copy="true"'), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** A response the browser will accept for a navigation: Safari rejects one that is `redirected`. */
async function freshResponse(response: Response): Promise<Response> {
  if (!response.redirected) return response;
  return new Response(await response.blob(), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

const pagePlugins: WorkboxPlugin[] = [
  {
    // `/venues/foo` and `/venues/foo/` are one entry; the query string never keys a page.
    cacheKeyWillBeUsed: async ({ request }) => pageCacheKey(new URL(request.url)),
    cacheWillUpdate: async ({ request, response }) =>
      isCacheablePage(response)
        ? withRevision(response, normalisePagePath(new URL(request.url).pathname))
        : null,
    cachedResponseWillBeUsed: async ({ cachedResponse }) =>
      cachedResponse ? markAsSavedCopy(cachedResponse) : null,
  },
  new ExpirationPlugin({ maxEntries: 200, purgeOnQuotaError: true }),
];

const pages = new NetworkFirst({
  cacheName: CACHES.pages,
  networkTimeoutSeconds: PAGE_TIMEOUT_SECONDS,
  plugins: pagePlugins,
});

const thumbnails = new CacheFirst({
  cacheName: CACHES.thumbnails,
  plugins: [
    new CacheableResponsePlugin({ statuses: [200] }),
    new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 30 * DAY, purgeOnQuotaError: true }),
  ],
});

const tiles = new CacheFirst({
  cacheName: CACHES.tiles,
  plugins: [
    // The tile layer asks with CORS (crossOrigin: true), so a tile is a real 200, not an opaque
    // response that Chromium would count as several MB against the quota.
    new CacheableResponsePlugin({ statuses: [200] }),
    new ExpirationPlugin({ maxEntries: 1500, maxAgeSeconds: 30 * DAY, purgeOnQuotaError: true }),
  ],
});

async function precached(path: string): Promise<Response | undefined> {
  const response = await matchPrecache(path);
  return response ? markAsSavedCopy(response) : undefined;
}

async function handlePage(event: FetchEvent): Promise<Response> {
  const url = new URL(event.request.url);
  try {
    return await freshResponse(await pages.handle({ event, request: event.request }));
  } catch {
    // Offline with nothing saved from a visit: the build's own copy of the shell pages, else /offline.
    return (
      (await precached(normalisePagePath(url.pathname))) ??
      (await precached(OFFLINE_PAGE)) ??
      Response.error()
    );
  }
}

async function handleAdminPage(event: FetchEvent): Promise<Response> {
  try {
    return await fetch(event.request);
  } catch {
    // A static page with no admin data in it; the real admin page is never stored.
    return (await precached(CHAIRS_OFFLINE_PAGE)) ?? Response.error();
  }
}

/** Asks for a photo or tile with CORS, so the stored copy is a real response rather than an opaque one. */
function asCors(request: Request): Request {
  return request.mode === 'cors'
    ? request
    : new Request(request.url, { mode: 'cors', credentials: 'omit' });
}

async function handleFullImage(event: FetchEvent): Promise<Response> {
  try {
    return await fetch(event.request);
  } catch (error) {
    const thumb = thumbnailFor(event.request.url);
    const saved = thumb ? await (await caches.open(CACHES.thumbnails)).match(thumb) : undefined;
    if (saved) return saved;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const kind = classifyRequest({
    url: new URL(request.url),
    method: request.method,
    mode: request.mode,
    origin: self.location.origin,
  });

  switch (kind) {
    case 'asset':
      event.respondWith(matchPrecache(request.url).then((hit) => hit ?? fetch(request)));
      break;
    case 'page':
      event.respondWith(handlePage(event));
      break;
    case 'admin-page':
      event.respondWith(handleAdminPage(event));
      break;
    case 'thumbnail':
      event.respondWith(thumbnails.handle({ event, request: asCors(request) }));
      break;
    case 'tile':
      event.respondWith(tiles.handle({ event, request: asCors(request) }));
      break;
    case 'full-image':
      event.respondWith(handleFullImage(event));
      break;
    default:
      // Not intercepted: the browser handles it as if there were no worker.
      break;
  }
});

self.addEventListener('activate', (event) => {
  const keep = new Set<string>([...Object.values(CACHES), cacheNames.precache, cacheNames.runtime]);
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('mcr-') && !keep.has(name)) await caches.delete(name);
      }
      const saved = await caches.open(CACHES.pages);
      for (const { url } of await saved.keys()) {
        if (!keepAfterUpdate(new URL(url).pathname, VENUE_PAGES)) await saved.delete(url);
      }
      // A first install takes charge at once, so the visit that installed it is already covered.
      // An update only reaches here after "Refresh" or a cold launch, when no page is mid-session.
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  const data = event.data as { type?: string } | null;
  // The page shows "New verdicts published · Refresh" and sends this when it is pressed.
  if (data?.type === 'SKIP_WAITING') void self.skipWaiting();
  // Sent by every page once idle: save each venue page that is missing or from an earlier build, so
  // any of them opens offline.
  if (data?.type === 'WARM_VENUE_PAGES') event.waitUntil(warmVenuePages());
});

async function warmVenuePages(): Promise<void> {
  const cache = await caches.open(CACHES.pages);
  for (const [path, revision] of Object.entries(VENUE_PAGES)) {
    const key = `${self.location.origin}${path}`;
    const saved = await cache.match(key);
    if (!needsRefresh(saved?.headers.get(REVISION_HEADER) ?? null, revision)) continue;
    try {
      // Revalidated, so an old copy in the browser's HTTP cache is never stamped as current.
      const response = await fetch(path, { credentials: 'same-origin', cache: 'no-cache' });
      if (isCacheablePage(response)) await cache.put(key, withRevision(response, path));
    } catch {
      return; // Connection lost: stop quietly, the next visit warms the rest.
    }
  }
}

/** The app badge, where the platform has one. */
async function setBadge(count: number | undefined): Promise<void> {
  const nav = self.navigator as Navigator & {
    setAppBadge?: (count?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  if (count === undefined || !nav.setAppBadge) return;
  try {
    if (count > 0) await nav.setAppBadge(count);
    else await nav.clearAppBadge?.();
  } catch {
    /* not allowed here: the next Chairs' Area visit sets it */
  }
}

self.addEventListener('push', (event) => {
  // Every push must show a notification, so an unreadable one still shows the generic message.
  let raw: string | null;
  try {
    raw = event.data?.text() ?? null;
  } catch {
    raw = null;
  }
  const message = parsePushMessage(raw);
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(message.title, {
        body: message.body,
        tag: message.tag,
        renotify: message.renotify ?? false,
        data: { url: message.url },
        icon: '/brand/icon-192.png',
        badge: '/brand/favicon-64.png',
      } as NotificationOptions),
      setBadge(message.badge),
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = notificationTarget(
    (event.notification.data as { url?: unknown } | null)?.url,
    self.location.origin
  );
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
      if (open) {
        try {
          const focused = await open.focus();
          await focused.navigate(target);
          return;
        } catch {
          /* an uncontrolled window cannot be navigated: open a new one */
        }
      }
      await self.clients.openWindow(target);
    })()
  );
});

/**
 * The browser replaced this device's subscription (mostly Firefox). Subscribe again and tell the
 * server, naming the old endpoint. If the session has expired the POST fails; the next Chairs'
 * Area visit puts it right (src/pwa/push-sync.ts).
 */
self.addEventListener('pushsubscriptionchange', (event) => {
  const change = event as Event & {
    oldSubscription?: PushSubscription | null;
    newSubscription?: PushSubscription | null;
    waitUntil(promise: Promise<unknown>): void;
  };
  change.waitUntil(
    (async () => {
      const old = change.oldSubscription ?? null;
      const key = old?.options.applicationServerKey;
      const fresh =
        change.newSubscription ??
        (key
          ? await self.registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: key,
            })
          : null);
      if (!fresh) return;
      const json = fresh.toJSON();
      await fetch('/api/admin/push/subscriptions', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: json.endpoint,
          keys: json.keys,
          // The server keeps the old device's label.
          oldEndpoint: old?.endpoint,
        }),
      }).catch(() => undefined);
    })()
  );
});
