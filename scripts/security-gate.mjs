#!/usr/bin/env node
// ECLABS — emirclskn
// ECLABS Production Security Gate v1.0.0 — bağımlılıksız, Node >= 18.
//
// Kullanım:
//   node scripts/security-gate.mjs                 # takipteki tüm dosyalar + yapılandırma
//   node scripts/security-gate.mjs --staged        # yalnız commit'e hazırlanan dosyalar (pre-commit)
//   node scripts/security-gate.mjs --build dist    # derleme çıktısı (source map, secret, yasaklı dosya)
//   node scripts/security-gate.mjs --json          # makine okunur çıktı
//
// Çıkış kodu: 1 = engelleyici (error) bulgu var, 0 = yok. Uyarılar engellemez.
// İstisnalar: depo kökünde `.security-gate-allow.json`:
//   [{ "rule": "secret.generic", "file": "tests/fixtures/x.ts", "reason": "...", "expires": "2027-03-01" }]
// Satır içi istisna: aynı satırda `security-gate: allow <kural> — <gerekçe>`.
//
// ÖNEMLİ: Bu kontrol yereldir ve atlatılabilir (--no-verify, betiği silme, CI'yı atlama).
// Sunucu tarafında zorunlu güvence değildir; yalnız kazara hataları yakalar.

import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { join, relative, extname, basename, sep } from "node:path";

const VERSION = "1.0.2";
const args = process.argv.slice(2);
const opt = {
  staged: args.includes("--staged"),
  json: args.includes("--json"),
  build: args.includes("--build") ? args[args.indexOf("--build") + 1] : null,
  root: process.cwd(),
};

const MAX_BYTES = 1_500_000;
const SKIP_DIRS = new Set(["node_modules", ".git", ".next", ".open-next", ".wrangler", ".vinext", ".turbo", ".expo", "coverage", "Pods", "DerivedData", ".build", "build-out"]);
const CODE_EXT = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts", ".vue", ".svelte", ".astro"]);
const TEXT_EXT = new Set([...CODE_EXT, ".json", ".jsonc", ".toml", ".yml", ".yaml", ".env", ".vars", ".md", ".html", ".txt", ".sql", ".sh", ".swift", ".plist", ".xcconfig", ".properties", ".gradle", ".kt", ".java", ".py", ".rb", ".ini", ".conf", ".cfg", ".xml", ".map", ".css"]);
const TEST_PATH = /(^|\/)(tests?|__tests__|e2e|spec|fixtures?|__mocks__|mocks?)(\/|$)|\.(test|spec)\.[cm]?[jt]sx?$/i;
const VENDOR_PATH = /(^|\/)(vendor|third[-_]party|public\/vendor|assets\/vendor)(\/|$)|\.min\.js$/i;

// ---- Kurallar -------------------------------------------------------------
const SECRET_RULES = [
  { id: "secret.private-key", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----\s*\n[A-Za-z0-9+/=]{40,}/ },
  { id: "secret.stripe-live", re: /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}\b/ },
  { id: "secret.github-token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/ },
  { id: "secret.aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: "secret.slack-token", re: /\bxox[baprs]-[0-9A-Za-z-]{20,}\b/ },
  { id: "secret.telegram-bot-token", re: /\b[0-9]{8,10}:AA[0-9A-Za-z_-]{33}\b/ },
  { id: "secret.turnstile-secret", re: /\b0x4AAAAAAA[0-9A-Za-z_-]{25}\b/ }, // site key 24, secret 35 karakter
  { id: "secret.google-api-key", re: /\bAIza[0-9A-Za-z_-]{35}\b/, severity: "warn" }, // istemci anahtarları public olabilir
  { id: "secret.db-url-password", re: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|libsql):\/\/[^\s:@/'"]+:[^\s@/'"]{6,}@(?!(?:127\.0\.0\.1|localhost|0\.0\.0\.0|db|postgres|host\.docker\.internal)[:/])[^\s'"]+/ },
  { id: "secret.openai-key", re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}\b/ },
  { id: "secret.anthropic-key", re: /\bsk-ant-[A-Za-z0-9_-]{40,}\b/ },
  { id: "secret.sendgrid-resend", re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b|\bre_[A-Za-z0-9]{24,}\b/ },
  { id: "secret.cloudflare-token-assignment", re: /\bCLOUDFLARE_API_TOKEN\s*[:=]\s*["']?[A-Za-z0-9_-]{40}\b/ },
];
const PLACEHOLDER = /(x{4,}|your[_-]?|example|placeholder|changeme|dummy|fake|sample|<[^>]+>|\$\{|\{\{|test[_-]?(?:key|secret|token)|0000000|1x0000000000000000000000000000000AA|2x0000000000000000000000000000000AA|3x0000000000000000000000000000000AA)/i;

const ENV_FILE = /(^|\/)(\.env(\.[^/]*)?|\.dev\.vars(\.[^/]*)?|\.netrc|secrets?\.json|credentials?\.json|service[-_]account.*\.json)$/i;
const NPMRC = /(^|\/)\.npmrc$/i;
const ENV_FILE_OK = /\.(example|sample|template|dist|defaults)$|\.example\.|example$/i;
const KEY_FILE = /\.(pem|p8|p12|pfx|key|keystore|jks|mobileprovision|dump|sqlite3?|db|bak|backup)$/i;
const KEY_FILE_OK = /(^|\/)(tests?|fixtures?)\/|\.pub$|public[-_]?key/i;

const DEV_BYPASS = /\b(SKIP_AUTH|DISABLE_AUTH|AUTH_BYPASS|BYPASS_AUTH|DEV_LOGIN|ALLOW_ANY_LOGIN|NO_AUTH|INSECURE_AUTH|DEMO_LOGIN|FAKE_AUTH)\b/;
const STACK_LEAK = /(?:json|send|Response\.json|new Response|res\.status\([^)]*\)\.\w+)\s*\([^;\n]*\b(?:err|error|e)\.stack\b/;
const RAW_ERROR_MSG = /(?:Response\.json|\.json|NextResponse\.json)\s*\(\s*\{\s*(?:error|message)\s*:\s*(?:err|error|e)\s+instanceof\s+Error\s*\?\s*(?:err|error|e)\.message/;
const PUBLIC_SECRET_VAR = /\b(?:NEXT_PUBLIC|VITE|EXPO_PUBLIC|PUBLIC|REACT_APP)_[A-Z0-9_]*(?:SECRET|PRIVATE|SERVICE_ROLE|PASSWORD|PASSWD)[A-Z0-9_]*\b/;
const DEBUGGER = /^\s*debugger\s*;?\s*(?:\/\/.*)?$/;
const SOURCEMAP_CFG = [
  { id: "config.next-browser-sourcemaps", re: /productionBrowserSourceMaps\s*:\s*true/ },
  { id: "config.vite-sourcemap", re: /\bsourcemap\s*:\s*(?:true|["'](?:inline|both)["'])/ },
  { id: "config.webpack-devtool", re: /\bdevtool\s*:\s*["'](?:eval|inline-source-map|source-map|cheap-module-source-map)["']/ },
];

// ---- Yardımcılar ----------------------------------------------------------
const findings = [];
const allow = loadAllowlist();
function add(severity, rule, file, line, detail) {
  const rel = file.split(sep).join("/");
  if (isAllowed(rule, rel, line)) return;
  findings.push({ severity, rule, file: rel, line, detail });
}
function loadAllowlist() {
  const p = join(opt.root, ".security-gate-allow.json");
  if (!existsSync(p)) return [];
  try {
    const list = JSON.parse(readFileSync(p, "utf8"));
    const today = new Date().toISOString().slice(0, 10);
    return list.filter((e) => {
      if (!e.reason) { console.error(`[gate] allowlist kaydı gerekçesiz, yok sayıldı: ${e.rule} ${e.file}`); return false; }
      if (e.expires && e.expires < today) { console.error(`[gate] allowlist kaydının süresi doldu: ${e.rule} ${e.file} (${e.expires})`); return false; }
      return true;
    });
  } catch (e) { console.error(`[gate] .security-gate-allow.json okunamadı: ${e.message}`); return []; }
}
function isAllowed(rule, file, line) {
  return allow.some((e) => (e.rule === rule || e.rule === "*") && (e.file === file || (e.file.endsWith("/") && file.startsWith(e.file))) && (!e.line || e.line === line));
}
function inlineAllowed(text, rule) {
  const m = text.match(/security-gate:\s*allow\s+([\w.*-]+)\s*[—-]\s*\S/);
  return !!m && (m[1] === rule || m[1] === "*");
}
function git(argv) {
  try { return execFileSync("git", argv, { cwd: opt.root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 }); } catch { return null; }
}
function walk(dir, out = []) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    const p = join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out); else if (ent.isFile()) out.push(relative(opt.root, p));
  }
  return out;
}
function listFiles() {
  if (opt.staged) {
    const out = git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"]);
    return out ? out.split("\0").filter(Boolean) : [];
  }
  const out = git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  if (out !== null) return out.split("\0").filter(Boolean).filter((f) => !f.split("/").some((s) => SKIP_DIRS.has(s)));
  return walk(opt.root); // git yoksa (ör. bazı CI ortamları) dosya sistemi
}
function readText(file) {
  const p = join(opt.root, file);
  try {
    const st = statSync(p);
    if (!st.isFile() || st.size > MAX_BYTES) return null;
    const buf = readFileSync(p);
    if (buf.includes(0)) return null;
    return buf.toString("utf8");
  } catch { return null; }
}
function isServiceRoleJwt(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return payload && (payload.role === "service_role" || payload.role === "supabase_admin");
  } catch { return false; }
}

// ---- Kaynak taraması --------------------------------------------------------
function scanSource() {
  for (const file of listFiles()) {
    const lower = file.toLowerCase();
    if (basename(lower) === "security-gate.mjs") continue; // kapının kendi kural metni (kendi kendini eşleştirmez)
    const base = basename(lower);
    if (ENV_FILE.test(lower) && !ENV_FILE_OK.test(lower)) add("error", "file.env-tracked", file, 0, "Ortam/secret dosyası git'e eklenmemeli (.gitignore'a ekleyin, içerik public değilse rotasyon gerekir).");
    if (NPMRC.test(lower) && /_auth(Token)?\s*=\s*(?!\$\{)\S/.test(readText(file) || "")) add("error", "file.npmrc-token", file, 0, ".npmrc içinde kayıt defteri kimlik bilgisi.");
    if (KEY_FILE.test(lower) && !KEY_FILE_OK.test(lower)) add("error", "file.key-or-dump-tracked", file, 0, "Anahtar, sertifika veya veritabanı dökümü depoda olmamalı.");
    const ext = extname(lower) || (base.startsWith(".env") || base.startsWith(".dev.vars") ? ".env" : "");
    if (!TEXT_EXT.has(ext)) continue;
    const text = readText(file);
    if (text === null) continue;
    const isCode = CODE_EXT.has(ext);
    const isTest = TEST_PATH.test(file);
    const isVendor = VENDOR_PATH.test(file);
    const lines = text.split(/\r?\n/);
    lines.forEach((ln, i) => {
      const n = i + 1;
      if (ln.length > 4000) return; // küçültülmüş tek satırlar --build ile taranır
      for (const r of SECRET_RULES) {
        const m = ln.match(r.re);
        if (!m || PLACEHOLDER.test(m[0]) || inlineAllowed(ln, r.id)) continue;
        if (isTest && r.id === "secret.private-key") continue;
        add(r.severity || (isTest ? "warn" : "error"), r.id, file, n, "Olası secret (değer gösterilmez).");
      }
      for (const m of ln.matchAll(/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g)) {
        if (isServiceRoleJwt(m[0]) && !inlineAllowed(ln, "secret.supabase-service-role")) add("error", "secret.supabase-service-role", file, n, "Supabase service_role JWT (değer gösterilmez).");
      }
      if (PUBLIC_SECRET_VAR.test(ln) && !inlineAllowed(ln, "config.public-secret-var")) add("error", "config.public-secret-var", file, n, "Public önekli değişken adında SECRET/PRIVATE/SERVICE_ROLE/PASSWORD var; değer istemci paketine girer.");
      if (!isCode || isVendor) return;
      if (DEBUGGER.test(ln) && !inlineAllowed(ln, "code.debugger")) add(isTest ? "warn" : "error", "code.debugger", file, n, "Açık debugger ifadesi.");
      if (isTest) return;
      if (DEV_BYPASS.test(ln) && !inlineAllowed(ln, "code.dev-auth-bypass")) add("warn", "code.dev-auth-bypass", file, n, "Kimlik doğrulama atlatma bayrağı; production'da kapalı olduğunu doğrulayın.");
      if (STACK_LEAK.test(ln) && !inlineAllowed(ln, "code.stack-trace-response")) add("error", "code.stack-trace-response", file, n, "Hata stack trace'i yanıta konuyor.");
      if (RAW_ERROR_MSG.test(ln) && !inlineAllowed(ln, "code.raw-error-response")) add("warn", "code.raw-error-response", file, n, "Sınıflandırılmamış hata mesajı istemciye dönüyor; genel mesaj kullanın.");
      for (const r of SOURCEMAP_CFG) if (r.re.test(ln) && !inlineAllowed(ln, r.id) && /(next|vite|webpack|rollup|astro|svelte)\.config|vite\.config/.test(file)) add("error", r.id, file, n, "Production source map açık.");
    });
  }
}

// ---- Yapılandırma taraması ----------------------------------------------
function stripJsonc(s) {
  let out = "", i = 0, str = false;
  while (i < s.length) {
    const c = s[i], d = s[i + 1];
    if (str) { out += c; if (c === "\\") { out += d ?? ""; i += 2; continue; } if (c === '"') str = false; i++; continue; }
    if (c === '"') { str = true; out += c; i++; continue; }
    if (c === "/" && d === "/") { while (i < s.length && s[i] !== "\n") i++; continue; }
    if (c === "/" && d === "*") { i += 2; while (i < s.length && !(s[i] === "*" && s[i + 1] === "/")) i++; i += 2; continue; }
    out += c; i++;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}
function scanConfig() {
  if (opt.staged) return;
  const tracked = new Set(listFiles().map((f) => f.split(sep).join("/")));
  for (const name of ["wrangler.jsonc", "wrangler.json", "wrangler.toml"]) {
    const p = join(opt.root, name);
    if (!existsSync(p)) continue;
    const raw = readFileSync(p, "utf8");
    let cfg = {};
    if (name.endsWith(".toml")) {
      cfg.workers_dev = /^\s*workers_dev\s*=\s*true/m.test(raw) ? true : /^\s*workers_dev\s*=\s*false/m.test(raw) ? false : undefined;
      cfg.preview_urls = /^\s*preview_urls\s*=\s*true/m.test(raw) ? true : undefined;
      cfg.hasRoutes = /^\s*(routes|route)\s*=/m.test(raw) || /custom_domain\s*=\s*true/.test(raw);
      const dir = raw.match(/\[assets\][^[]*?directory\s*=\s*"([^"]+)"/s);
      cfg.assetsDir = dir ? dir[1] : null;
      cfg.vars = [...raw.matchAll(/^\s*([A-Z][A-Z0-9_]+)\s*=\s*"/gm)].map((m) => m[1]);
    } else {
      try {
        const j = JSON.parse(stripJsonc(raw));
        cfg.workers_dev = j.workers_dev; cfg.preview_urls = j.preview_urls;
        cfg.hasRoutes = !!(j.routes?.length || j.route);
        cfg.assetsDir = j.assets?.directory ?? null;
        cfg.vars = Object.keys(j.vars || {});
        for (const env of Object.values(j.env || {})) cfg.vars.push(...Object.keys(env.vars || {}));
      } catch (e) { add("warn", "config.wrangler-parse", name, 0, `Ayrıştırılamadı: ${e.message}`); continue; }
    }
    if (cfg.hasRoutes && cfg.workers_dev !== false) add("warn", "config.workers-dev-open", name, 0, "Özel alan adı varken workers_dev açık/tanımsız: WAF ve erişim kuralları *.workers.dev üzerinden atlatılabilir.");
    if (cfg.preview_urls === true) add("warn", "config.preview-urls-open", name, 0, "preview_urls açık: önizleme sürümleri canlı bağlamaları paylaşır; Access ile korunduğunu doğrulayın.");
    for (const v of cfg.vars || []) if (/(SECRET|PASSWORD|PRIVATE|TOKEN|API_KEY|SERVICE_ROLE)/.test(v) && !/(_ID|_URL|_NAME|_PUBLIC|SITE_KEY|_ENABLED|_REQUIRED|_ROLES|_TTL|_MAX|_MIN)$/.test(v)) add("error", "config.secret-in-vars", name, 0, `${v} düz 'vars' içinde; 'wrangler secret put' kullanın.`);
    if (cfg.assetsDir && ["./", ".", ""].includes(cfg.assetsDir.replace(/\/$/, "") || ".")) {
      const ign = join(opt.root, ".assetsignore");
      const content = existsSync(ign) ? readFileSync(ign, "utf8") : "";
      for (const must of [".env*", ".dev.vars*", ".git", "*.map"]) if (!content.includes(must)) add("error", "config.assetsignore-missing", ".assetsignore", 0, `Depo kökü yayınlanıyor; .assetsignore '${must}' içermeli.`);
    }
  }
  const gi = join(opt.root, ".gitignore");
  const giText = existsSync(gi) ? readFileSync(gi, "utf8") : "";
  for (const must of [[".env", /^\s*\/?\.env(\*|\.\*|$)/m], [".dev.vars", /^\s*\/?\.dev\.vars/m]]) {
    const relevant = must[0] === ".dev.vars" ? [...tracked].some((f) => /wrangler\.(jsonc?|toml)$/.test(f)) : true;
    if (relevant && !must[1].test(giText)) add("warn", "config.gitignore-missing", ".gitignore", 0, `.gitignore '${must[0]}' içermiyor.`);
  }
  if (tracked.has("_headers") || existsSync(join(opt.root, "public/_headers"))) {
    const h = readText(tracked.has("_headers") ? "_headers" : "public/_headers") || "";
    for (const [k, label] of [[/content-security-policy/i, "Content-Security-Policy"], [/x-content-type-options/i, "X-Content-Type-Options"], [/frame-ancestors|x-frame-options/i, "frame-ancestors/X-Frame-Options"]]) if (!k.test(h)) add("warn", "config.headers-missing", "_headers", 0, `${label} tanımlı değil.`);
  }
}

// ---- Derleme çıktısı taraması ------------------------------------------
function scanBuild(dir) {
  const abs = join(opt.root, dir);
  if (!existsSync(abs)) { add("error", "build.missing", dir, 0, "Derleme klasörü yok."); return; }
  const files = [];
  (function w(d) { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { if (e.name !== "node_modules") w(p); } else files.push(p); } })(abs);
  // Workers Assets .assetsignore kalıpları yayına girmez; aynı kalıplar burada da atlanır.
  const ignorePatterns = [];
  for (const cand of [join(abs, ".assetsignore"), join(opt.root, ".assetsignore")]) {
    if (!existsSync(cand)) continue;
    for (const raw of readFileSync(cand, "utf8").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#") || line.startsWith("!")) continue;
      const dirOnly = line.endsWith("/");
      const body = line.replace(/^\//, "").replace(/\/$/, "");
      const rx = body.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]").replace(/\u0000/g, ".*");
      ignorePatterns.push({ re: new RegExp(body.includes("/") ? `^${rx}(/|$)` : `(^|/)${rx}${dirOnly ? "/" : "(/|$)"}`) });
    }
    break;
  }
  const ignored = (relInBuild) => ignorePatterns.some((x) => x.re.test(relInBuild));
  for (const p of files) {
    const rel = relative(opt.root, p);
    const relInBuild = relative(abs, p).split(sep).join("/");
    if (relInBuild === ".assetsignore" || ignored(relInBuild)) continue;
    const lower = rel.toLowerCase();
    if (lower.endsWith(".map")) { add("error", "build.sourcemap-file", rel, 0, "Yayın çıktısında source map dosyası."); continue; }
    if (ENV_FILE.test(lower) && !ENV_FILE_OK.test(lower)) add("error", "build.env-file", rel, 0, "Yayın çıktısında ortam dosyası.");
    if (KEY_FILE.test(lower) || /(^|\/)\.git(\/|$)|\.ds_store$|(^|\/)(agents|claude)\.md$/.test(lower)) add("error", "build.forbidden-file", rel, 0, "Yayın çıktısında yasaklı dosya.");
    if (!/\.(m?js|cjs|html|css|json|txt|xml|svg)$/.test(lower)) continue;
    let text; try { const st = statSync(p); if (st.size > 8 * MAX_BYTES) continue; text = readFileSync(p, "utf8"); } catch { continue; }
    if (/\/[/*][#@]\s*sourceMappingURL=(?!data:)/.test(text) && !VENDOR_PATH.test(rel)) add("warn", "build.sourcemap-reference", rel, 0, "sourceMappingURL referansı (dosya yoksa zararsız; derleyiciyi kontrol edin).");
    if (/^\s*debugger\s*;?/m.test(text) || /[;{}]\s*debugger\s*;/.test(text)) add("error", "build.debugger", rel, 0, "Derleme çıktısında debugger.");
    for (const r of SECRET_RULES) { const m = text.match(r.re); if (m && !PLACEHOLDER.test(m[0])) add(r.severity || "error", r.id, rel, 0, "Derleme çıktısında olası secret (değer gösterilmez)."); }
    for (const m of text.matchAll(/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g)) if (isServiceRoleJwt(m[0])) add("error", "secret.supabase-service-role", rel, 0, "Derleme çıktısında service_role JWT.");
  }
}

// ---- Çalıştır ------------------------------------------------------------
const t0 = Date.now();
if (opt.build) scanBuild(opt.build); else { scanSource(); scanConfig(); }
const errors = findings.filter((f) => f.severity === "error");
const warns = findings.filter((f) => f.severity === "warn");
if (opt.json) {
  console.log(JSON.stringify({ version: VERSION, errors: errors.length, warnings: warns.length, findings }, null, 2));
} else {
  for (const f of [...errors, ...warns]) console.log(`${f.severity === "error" ? "✖" : "⚠"} [${f.rule}] ${f.file}${f.line ? ":" + f.line : ""} — ${f.detail}`);
  console.log(`ECLABS security gate v${VERSION}: ${errors.length} engelleyici, ${warns.length} uyarı (${Date.now() - t0} ms)${opt.build ? ` — build: ${opt.build}` : opt.staged ? " — staged" : ""}`);
  if (errors.length) console.log("İstisna gerekiyorsa .security-gate-allow.json'a gerekçe ve son tarih ile ekleyin (bkz. ECLABS Production Security Standard §4).");
}
process.exit(errors.length ? 1 : 0);
