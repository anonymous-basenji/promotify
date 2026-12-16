// Minimal service worker so browsers treat the site as installable.
// Network-only: no caching, so API/auth behavior is unchanged.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
