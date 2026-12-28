// Keeps a copy of the whole site on the device, so that recipes and the shopping list open without a connection.
// build.py fills in the two lines below. Photos are left out: they are large, and a recipe works without them.
const name = "lieblingsrezepte-$version";
const files = $files;

const patience = 3000; // with a weak signal, for example in a shop, show the copy after this many milliseconds

self.addEventListener("install", (event) => {
  self.skipWaiting();
  // Past the browser's own cache, which may still hold the previous version.
  event.waitUntil(caches.open(name).then((cache) => cache.addAll(files.map((file) => new Request(file, { cache: "reload" })))));
});

self.addEventListener("activate", (event) => {
  // Other sites at the same address have caches of their own.
  const outdated = (key) => key.startsWith("lieblingsrezepte-") && key !== name;
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter(outdated).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

async function saved(address) {
  return (await caches.open(name)).match(address);
}

// Pages come from the network, so that they are up to date, and from the copy if that fails or takes too long.
async function page(request) {
  const url = new URL(request.url);
  const address = url.origin + url.pathname.replace(/\/$/, "/index.html");
  const network = fetch(request, { cache: "no-cache" }); // ask if there is a newer one, the browser would wait 10 minutes
  network.catch(() => { /* answered from the copy below */ });
  const late = new Promise((resolve) => { setTimeout(resolve, patience); });
  const answer = await Promise.race([network, late]).catch(() => null);
  if (answer && answer.status < 500) return answer;
  return (await saved(address)) || network;
}

// Styles, scripts and the font have a new address after each change, so the copy is always the right one.
async function part(request) {
  return (await saved(request.url)) || fetch(request);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  if (request.mode === "navigate") event.respondWith(page(request));
  else if (["style", "script", "font", "image"].includes(request.destination)) event.respondWith(part(request));
});
