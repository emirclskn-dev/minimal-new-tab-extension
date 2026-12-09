// ECLABS — emirclskn
// Pexels proxy erişim ve kota testleri: node --test tests/worker-access.test.mjs
import { test, mock } from "node:test";
import assert from "node:assert/strict";

const workerPath = process.env.WORKER_PATH || new URL("../worker/src/index.js", import.meta.url).href;
const { default: worker } = await import(workerPath);

const EXT = "abcdefghijklmnopabcdefghijklmnop";
const browserHeaders = { "Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "none", "Sec-Fetch-Dest": "empty" };

function limiter(max) {
  let used = 0;
  return { calls: () => used, limit: async () => ({ success: ++used <= max }) };
}

function env(extra = {}) {
  return {
    PEXELS_API_KEY: "test-placeholder",
    EXTENSION_ID: EXT,
    ALLOWED_ORIGINS: `chrome-extension://${EXT}`,
    SEARCH_RATE_LIMITER: limiter(1000),
    ...extra
  };
}

function req(headers = {}, client = EXT) {
  const url = new URL("https://launch-api.example.test/api/pexels/search?query=mountain");
  if (client) url.searchParams.set("client", client);
  return new Request(url, { headers });
}

mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ page: 1, total_results: 0, photos: [] }), { status: 200 }));

test("eklenti: client + tarayıcı Fetch Metadata başlıkları ile kabul edilir", async () => {
  const res = await worker.fetch(req(browserHeaders), env());
  assert.equal(res.status, 200);
});

test("izinli Origin başlığı ile kabul edilir ve CORS yansıtılır", async () => {
  const res = await worker.fetch(req({ Origin: `chrome-extension://${EXT}` }, null), env());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), `chrome-extension://${EXT}`);
});

test("yalnız ?client= (curl benzeri, Fetch Metadata yok) reddedilir", async () => {
  const res = await worker.fetch(req({}), env());
  assert.equal(res.status, 403);
});

test("Origin: null kabul edilmez", async () => {
  const res = await worker.fetch(req({ Origin: "null", ...browserHeaders }), env());
  assert.equal(res.status, 403);
});

test("localhost origin'i production ALLOWED_ORIGINS dışında reddedilir", async () => {
  const res = await worker.fetch(req({ Origin: "http://localhost:8787" }, null), env());
  assert.equal(res.status, 403);
});

test("EXTENSION_ID tanımsızsa boş client eşleşmez", async () => {
  const res = await worker.fetch(req(browserHeaders, ""), env({ EXTENSION_ID: "" }));
  assert.equal(res.status, 403);
});

test("global hız sınırı farklı IP'lerden gelen istekleri de durdurur", async () => {
  const global = limiter(2);
  const e = env({ GLOBAL_RATE_LIMITER: global });
  const statuses = [];
  for (const ip of ["1.1.1.1", "2.2.2.2", "3.3.3.3"]) {
    const res = await worker.fetch(req({ ...browserHeaders, "CF-Connecting-IP": ip }), e);
    statuses.push(res.status);
  }
  assert.deepEqual(statuses, [200, 200, 429]);
});

test("IP hız sınırı anahtarı client parametresine düşmez", async () => {
  const keys = [];
  const e = env({ SEARCH_RATE_LIMITER: { limit: async ({ key }) => { keys.push(key); return { success: true }; } } });
  await worker.fetch(req(browserHeaders), e);
  assert.notEqual(keys[0], EXT);
});
