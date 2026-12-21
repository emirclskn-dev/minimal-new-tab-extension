"use strict";
// ECLABS — emirclskn
// Yalnız yerel önizleme içindir; eklenti paketine girmez. Veriler localStorage'da tutulur.
(() => {
  const PREFIX = "dev:";
  const LOADED_VERSION = "dev-loaded-version";
  const listeners = [];
  const read = (key) => {
    const value = localStorage.getItem(PREFIX + key);
    return value === null ? undefined : JSON.parse(value);
  };
  const notify = (changes) => listeners.forEach((listener) => listener(changes, "local"));

  if (!localStorage.getItem(LOADED_VERSION)) localStorage.setItem(LOADED_VERSION, window.DEV_MANIFEST.version);

  if (window.DEV_SEED && read("eclabsNewTabData") === undefined) {
    const categories = window.DEV_SEED.categories.map((category, index) => ({
      id: `seed-${index}`,
      name: category.name,
      sites: category.sites.map((site, siteIndex) => ({ id: `seed-${index}-${siteIndex}`, name: site.name, url: site.url }))
    }));
    localStorage.setItem(`${PREFIX}eclabsNewTabData`, JSON.stringify({ version: 1, categories }));
  }

  // Diğer önizleme sekmelerindeki değişiklikler, gerçek eklentideki gibi bildirilir.
  addEventListener("storage", (event) => {
    if (!event.key?.startsWith(PREFIX)) return;
    notify({ [event.key.slice(PREFIX.length)]: event.newValue === null ? {} : { newValue: JSON.parse(event.newValue) } });
  });

  const local = {
    async get(keys) {
      return Object.fromEntries([keys].flat().map((key) => [key, read(key)]).filter(([, value]) => value !== undefined));
    },
    async set(values) {
      const changes = {};
      for (const [key, value] of Object.entries(values)) {
        localStorage.setItem(PREFIX + key, JSON.stringify(value));
        changes[key] = { newValue: read(key) };
      }
      notify(changes);
    },
    async remove(keys) {
      const changes = {};
      for (const key of [keys].flat()) {
        localStorage.removeItem(PREFIX + key);
        changes[key] = {};
      }
      notify(changes);
    }
  };

  window.chrome = Object.assign(window.chrome || {}, {
    runtime: {
      id: "yerel-onizleme",
      getURL: (path) => new URL(path, `${location.origin}/`).href,
      getManifest: () => ({ ...window.DEV_MANIFEST, version: localStorage.getItem(LOADED_VERSION) }),
      reload() {
        localStorage.removeItem(LOADED_VERSION);
        location.reload();
      }
    },
    storage: { local, onChanged: { addListener: (listener) => listeners.push(listener) } },
    permissions: { request: (_permissions, callback) => callback(true) },
    topSites: { get: (callback) => callback([{ title: "Örnek site", url: "https://example.com/" }]) },
    bookmarks: {
      getTree: (callback) => callback([{ title: "", children: [{ title: "Örnek klasör", children: [{ title: "Örnek yer imi", url: "https://example.org/" }] }] }])
    }
  });

  // Canlı Worker'a yerelden istek gitmez.
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, options) => (String(input).startsWith("https://launch-api.eclabs.tr")
    ? Promise.resolve(new Response(JSON.stringify({ error: "Yerel önizlemede Pexels araması kapalı." }), { status: 503 }))
    : realFetch(input, options));
})();
