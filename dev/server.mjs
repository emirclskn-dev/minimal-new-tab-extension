// ECLABS — emirclskn
// Yerel önizleme: node dev/server.mjs → http://localhost:5178
// Eklenti dosyalarını olduğu gibi sunar; yalnız newtab.html'e chrome.* taklidini ekler.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
const PORT = Number(process.env.PORT) || 5178;
const TYPES = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png" };
const icons = new Map();

// Tarayıcının _favicon servisinin yerel karşılığı: ikon yalnız sitenin kendisinden alınır.
async function loadIcon(pageUrl) {
  const { origin, protocol } = new URL(pageUrl);
  if (!["http:", "https:"].includes(protocol)) return null;
  const get = (url) => fetch(url, { signal: AbortSignal.timeout(5000), headers: { "User-Agent": "Mozilla/5.0" } });
  const candidates = [];
  try {
    const page = await get(origin);
    for (const [tag] of (await page.text()).matchAll(/<link\b[^>]*>/gi)) {
      const href = tag.match(/href=["']?([^"'\s>]+)/i)?.[1];
      if (href && /rel=["']?[^"'>]*icon/i.test(tag) && !/mask-icon/i.test(tag)) candidates.push(new URL(href.replaceAll("&amp;", "&"), page.url).href);
    }
  } catch { /* Sayfa açılamazsa /favicon.ico denenir. */ }
  for (const url of [...candidates.reverse(), `${origin}/favicon.ico`]) {
    try {
      const response = await get(url);
      const type = response.headers.get("content-type") || "";
      if (response.ok && /image|octet-stream/.test(type)) return { type, body: Buffer.from(await response.arrayBuffer()) };
    } catch { /* Sıradaki aday denenir. */ }
  }
  return null;
}

const ALLOWED = /^(newtab\.html|app\.js|style\.css|manifest\.json|icons\/icon-\d+\.png|dev\/chrome-shim\.js)$/;

createServer(async (request, response) => {
  const requested = new URL(request.url, "http://localhost");
  const path = requested.pathname.slice(1) || "newtab.html";
  if (path === "_favicon/" && request.headers["sec-fetch-site"] === "same-origin") {
    const pageUrl = requested.searchParams.get("pageUrl") || "";
    if (!icons.has(pageUrl)) icons.set(pageUrl, loadIcon(pageUrl).catch(() => null));
    const icon = await icons.get(pageUrl);
    if (icon) response.writeHead(200, { "Content-Type": icon.type }).end(icon.body);
    else response.writeHead(404).end();
    return;
  }
  if (!ALLOWED.test(path)) {
    response.writeHead(404).end();
    return;
  }
  try {
    let body = await readFile(new URL(path, ROOT));
    if (path === "newtab.html") {
      const manifest = await readFile(new URL("manifest.json", ROOT), "utf8");
      // İsteğe bağlı: dev/seed.json (Git'e girmez) önizlemeyi kendi JSON yedeğinle açar.
      const seed = (await readFile(new URL("dev/seed.json", ROOT), "utf8").catch(() => "null")).replaceAll("<", "\\u003c");
      const shim = `<script>window.DEV_MANIFEST = ${manifest}; window.DEV_SEED = ${seed};</script>\n    <script src="dev/chrome-shim.js"></script>\n    `;
      body = body.toString("utf8").replace('<script src="app.js">', `${shim}<script src="app.js">`);
    }
    response.writeHead(200, {
      "Content-Type": `${TYPES[path.split(".").pop()]}; charset=utf-8`,
      "Cache-Control": "no-store"
    }).end(body);
  } catch {
    response.writeHead(500).end();
  }
}).listen(PORT, "127.0.0.1", () => console.log(`http://localhost:${PORT}`));
