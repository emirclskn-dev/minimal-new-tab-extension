// ECLABS — emirclskn
// Yerel önizleme: node dev/server.mjs → http://localhost:5178
// Eklenti dosyalarını olduğu gibi sunar; yalnız newtab.html'e chrome.* taklidini ekler.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
const PORT = Number(process.env.PORT) || 5178;
const TYPES = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png" };
const ALLOWED = /^(newtab\.html|app\.js|style\.css|manifest\.json|icons\/icon-\d+\.png|dev\/chrome-shim\.js)$/;

createServer(async (request, response) => {
  const path = new URL(request.url, "http://localhost").pathname.slice(1) || "newtab.html";
  if (!ALLOWED.test(path)) {
    response.writeHead(404).end();
    return;
  }
  try {
    let body = await readFile(new URL(path, ROOT));
    if (path === "newtab.html") {
      const manifest = await readFile(new URL("manifest.json", ROOT), "utf8");
      const shim = `<script>window.DEV_MANIFEST = ${manifest};</script>\n    <script src="dev/chrome-shim.js"></script>\n    `;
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
