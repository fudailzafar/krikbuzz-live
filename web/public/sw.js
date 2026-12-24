// Keeps a copy of the app so it opens without a connection. Scores are not
// handled here: the app saves those itself, as they arrive over a WebSocket.
const CACHE = "krikbuzz-app";
const PAGE = "/";
const EXTRAS = ["/favicon.svg", "/manifest.webmanifest", "/icon-192.png"];
const SLOW_MS = 4000;

/** Saves the page and the files it needs, then removes files from older versions. */
async function savePage(response) {
  const html = await response.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
  const cache = await caches.open(CACHE);
  const missing = [];
  for (const file of [...files, ...EXTRAS]) if (!(await cache.match(file))) missing.push(file);
  // The page goes last. If a file fails, the old page and its files stay together.
  await cache.addAll(missing);
  await cache.put(PAGE, response);
  for (const { url } of await cache.keys()) {
    const { pathname } = new URL(url);
    if (pathname.startsWith("/assets/") && !files.includes(pathname)) await cache.delete(url);
  }
}

const isPage = (response) => response.ok && (response.headers.get("content-type") ?? "").includes("text/html");

/** The newest page, or the saved one if the network is down or very slow. */
async function openPage(event) {
  const saved = await caches.match(PAGE);
  const fresh = fetch(event.request).then((response) => {
    if (isPage(response)) event.waitUntil(savePage(response.clone()).catch(() => {}));
    // The host shows its own error page while the server restarts.
    return response.status >= 500 && saved ? saved : response;
  });
  if (!saved) return fresh;
  const slow = new Promise((resolve) => setTimeout(resolve, SLOW_MS, saved));
  return Promise.race([fresh.catch(() => saved), slow]);
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(fetch(PAGE, { cache: "no-store" }).then((response) => {
    if (!isPage(response)) throw new Error("The page could not be saved");
    return savePage(response);
  }));
});

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== self.location.origin || pathname.startsWith("/api")) return;
  if (request.mode === "navigate") event.respondWith(openPage(event));
  // Files in /assets have a new name whenever they change, so a saved one is never old.
  else if (pathname.startsWith("/assets/") || EXTRAS.includes(pathname)) {
    event.respondWith(caches.match(request).then((saved) => saved ?? fetch(request)));
  }
});
