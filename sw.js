// Keeps the game on the device, so it opens straight away and works without internet.
// You never need to change this file. Which files the game has, and a fingerprint of what's in each, are in files.json
// (made by "Make file list.command" before each upload). On an update only the files whose fingerprint changed are
// downloaded again, plus any new ones; a file no longer listed is let go of. (The device works out the fingerprints of
// the files it has itself, so it always compares with what it really has.)
// Without a files.json that matches the version, everything is downloaded again, so nothing can be left behind.
const CACHE = 'owordle';   // the same name as in index.html
const LIST = 'files.json';
const CORE = ['index.html', 'manifest.json', 'icon-180.png', 'icon-512.png'];   // (always kept, list or not)
const ASSET = /^(icons|sounds|dictionary)\//;   // the pictures, sounds and word lists

const versionIn = (text) => (/<meta name="version" content="([\d.]+)">/.exec(text) || [])[1] || '';
const newer = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// the first 16 characters of a SHA-256 fingerprint, as "Make file list.command" writes them
const hex = (buf) => [...new Uint8Array(buf, 0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function fingerprint(cache, name) {
  const res = await cache.match(new Request(name));
  return res ? hex(await crypto.subtle.digest('SHA-256', await res.arrayBuffer())) : null;
}
// a saved file's name as files.json writes it ('' for the page's own address, ./)
const nameOf = (url) => decodeURIComponent(new URL(url).pathname).slice(new URL(self.registration.scope).pathname.length);

// straight from GitHub, never an older copy the browser kept; tried again if it fails (a missing file isn't a failure)
async function fresh(name, tries = 3) {
  try {
    const res = await fetch(new Request(name || './', { cache: 'no-store' }));
    if (!res.ok && res.status !== 404) throw new Error(`${res.status} for ${name}`);
    return res;
  } catch (e) {
    if (tries <= 1) throw e;
    await wait(800);
    return fresh(name, tries - 1);
  }
}

/* Brings the saved files up to date. expected: the version the game saw on GitHub (if the page there is older, it's
   still publishing).
   An update: everything is downloaded before anything is saved, so a lost connection can't leave half of each, and each
   file is checked against its fingerprint in files.json: one that doesn't match is an old copy GitHub's servers still
   hand out just after an upload, so the update waits for the next check rather than keep it.
   The first time (nothing saved yet): each file is saved as it arrives, so a bad connection keeps what it got; one that
   didn't come is fetched later (topUp). */
let running = null;
function sync(expected) { return running || (running = update(expected).finally(() => { running = null; })); }
async function update(expected) {
  const cache = await caches.open(CACHE);
  const page = await fresh('index.html');
  if (!page.ok) throw new Error(`${page.status} for index.html`);
  const pageBlob = await page.blob(), version = versionIn(await pageBlob.slice(0, 20000).text());
  if (expected && newer(expected, version)) throw new Error('GitHub is still publishing it');

  // the list on GitHub, trusted only if it's this version's
  let list = null;
  try { const res = await fresh(LIST); if (res.ok) list = await res.json(); } catch (e) {}
  if (!list || list.version !== version || !list.files) list = null;

  const savedNames = (await cache.keys()).map((req) => nameOf(req.url)).filter((n) => n !== LIST);
  const first = !savedNames.length;
  const names = list ? Object.keys(list.files) : [...new Set([...CORE, ...savedNames.filter((n) => n)])];
  const todo = [];   // (without a list, all of them; with one, each that's missing here or whose fingerprint differs)
  for (const n of names) if (n !== 'index.html' && (!list || await fingerprint(cache, n) !== list.files[n])) todo.push(n);

  const put = (name, type, blob) => cache.put(new Request(name || './'), new Response(blob, { headers: { 'content-type': type } }));
  const got = [], gone = [], missed = [];
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const name = todo[next++];
      try {
        const file = await download(name, list && list.files[name]);
        if (!file) { if (ASSET.test(name)) { gone.push(name); continue; } throw new Error(`404 for ${name}`); }
        if (first) await put(name, ...file); else got.push([name, ...file]);
      } catch (e) {
        if (!first) throw e;
        missed.push(name);   // (the first time: fetched later, or the first time it's used)
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, todo.length) }, worker));

  const pageType = page.headers.get('content-type') || 'text/html';
  for (const [name, type, blob] of got) await put(name, type, blob);
  for (const name of gone) await cache.delete(new Request(name));
  // a file the list no longer has: let go of
  if (list) for (const name of savedNames) if (name && !(name in list.files)) await cache.delete(new Request(name));
  // the list kept, for topping up whatever is missing later
  if (list) await put(LIST, 'application/json', new Blob([JSON.stringify(list)])); else await cache.delete(new Request(LIST));
  await put('index.html', pageType, pageBlob); await put('', pageType, pageBlob);   // the page last of all
  return { version, downloaded: todo.length - gone.length - missed.length + 1, removed: gone.length, missed: missed.length };
}

/* One file, fresh: [type, blob], or null if it isn't on GitHub. With a fingerprint to match, a copy that doesn't is tried
   once more a few seconds later; still wrong, and it's an error (an old copy still being handed out). */
async function download(name, want, again = true) {
  const res = await fresh(name);
  if (res.status === 404) return null;
  const blob = await res.blob();
  if (want && hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())) !== want) {
    if (!again) throw new Error(`GitHub is still publishing it (${name} is an older copy)`);
    await wait(4000);
    return download(name, want, false);
  }
  return [res.headers.get('content-type') || '', blob];
}

/* Whatever the kept list has that isn't saved here (one that didn't come the first time) is fetched and saved now.
   The game asks for this each time it starts with internet; when nothing is missing, it costs nothing. */
async function topUp() {
  const cache = await caches.open(CACHE), res = await cache.match(new Request(LIST));
  if (!res) return { added: 0 };
  const list = await res.json(), saved = new Set((await cache.keys()).map((req) => nameOf(req.url)));
  let added = 0;
  for (const name of Object.keys(list.files)) {
    if (saved.has(name)) continue;
    try {
      const file = await download(name, list.files[name], false);
      if (file) { await cache.put(new Request(name), new Response(file[1], { headers: { 'content-type': file[0] } })); added++; }
    } catch (e) {}   // (tried again next time)
  }
  return { added };
}

/* Is every file of the kept list saved here? Any that isn't is fetched first (topUp); what's still missing is returned,
   and the game pauses with a message. (No kept list: an older way of saving, nothing to check against.) */
async function check() {
  await (running || Promise.resolve()).catch(() => {});
  const cache = await caches.open(CACHE), res = await cache.match(new Request(LIST));
  if (!res) return { missing: [] };
  const list = await res.json();
  await topUp();
  const saved = new Set((await cache.keys()).map((req) => nameOf(req.url)));
  return { missing: Object.keys(list.files).filter((name) => !saved.has(name)) };
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(sync());
});

self.addEventListener('activate', (event) => {
  // clear out the caches of older versions (owordle-v24 and before)
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('owordle') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// the game asks for an update (UPDATES, near the end of index.html): it hears straight away that this file can do it,
// then how it went
self.addEventListener('message', (event) => {
  const port = event.ports && event.ports[0];
  if (!port || !event.data || !/^(sync|topup|check)$/.test(event.data.type)) return;
  port.postMessage({ started: true });
  const job = { check, topup: () => (running || Promise.resolve()).catch(() => {}).then(topUp), sync: () => sync(event.data.version) }[event.data.type];
  event.waitUntil(job().then(
    (r) => port.postMessage({ ok: true, ...r }),
    (e) => port.postMessage({ ok: false, error: String((e && e.message) || e) })));
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (event.request.cache === 'no-store') return;   // the update check: always from the internet
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request).then((res) => {
      // a picture, sound or word list of the game's that wasn't saved yet: saved now, so it's there without internet
      const url = new URL(event.request.url);
      if (res.ok && url.origin === self.location.origin && !url.search && /\/(icons|sounds|dictionary)\//.test(url.pathname)) {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
      }
      return res;
    }))
  );
});
