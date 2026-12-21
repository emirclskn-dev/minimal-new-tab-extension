// ECLABS — emirclskn
// Yeni sekme veri güvenliği testleri: node --test tests/app-data.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const DATA_KEY = "eclabsNewTabData";
const RECOVERY_KEY = "eclabsNewTabRecovery";

function stubElement() {
  const listeners = {};
  const children = new Map();
  return {
    listeners,
    dataset: {},
    style: {},
    value: "",
    textContent: "",
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener(type, listener) { listeners[type] = listener; },
    setAttribute() {},
    querySelector(selector) {
      if (!children.has(selector)) children.set(selector, stubElement());
      return children.get(selector);
    },
    append() {},
    remove() {},
    focus() {},
    showModal() {},
    close() {}
  };
}

// Tarayıcının paylaştığı depo ve kilit; her openTab() ayrı bir yeni sekmedir.
function createBrowser(initial = {}) {
  const store = structuredClone(initial);
  const watchers = [];
  let queue = Promise.resolve();
  const local = {
    async get(keys) {
      const found = {};
      for (const key of [keys].flat()) if (key in store) found[key] = structuredClone(store[key]);
      return found;
    },
    async set(values) {
      const changes = {};
      for (const [key, value] of Object.entries(values)) {
        store[key] = structuredClone(value);
        changes[key] = { newValue: structuredClone(value) };
      }
      watchers.forEach((watcher) => watcher(changes, "local"));
    }
  };

  async function openTab({ receivesEvents = true, diskVersion = "1.0.0" } = {}) {
    const elements = new Map();
    const element = (selector) => {
      if (!elements.has(selector)) elements.set(selector, stubElement());
      return elements.get(selector);
    };
    const context = vm.createContext({
      fetch: async () => ({ json: async () => ({ version: diskVersion }) }),
      URL, structuredClone, crypto, console, clearTimeout() {}, setTimeout: () => 0,
      requestAnimationFrame() {},
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      navigator: {
        locks: {
          request(_name, task) {
            const run = queue.then(task);
            queue = run.catch(() => {});
            return run;
          }
        }
      },
      chrome: {
        runtime: { getURL: () => "chrome-extension://test/", getManifest: () => ({ version: "1.0.0" }) },
        storage: { local, onChanged: { addListener: (watcher) => { if (receivesEvents) watchers.push(watcher); } } }
      },
      document: {
        documentElement: stubElement(),
        querySelector: element,
        querySelectorAll: () => [],
        createElement: stubElement,
        addEventListener() {}
      }
    });
    vm.runInContext(source, context);
    await new Promise((resolve) => setImmediate(resolve));
    return { app: context, element, state: vm.runInContext("state", context) };
  }
  return { store, openTab };
}

const site = (id) => ({ id, name: id, url: `https://${id}.example/` });
const layout = (...categories) => ({ version: 1, categories });
const category = (id, ...sites) => ({ id, name: id, sites: sites.map(site) });
const categoryIds = (data) => Array.from(data.categories, (item) => item.id);
const siteIds = (data, index = 0) => Array.from(data.categories[index].sites, (item) => item.id);

test("güncel olmayan sekme diğer sekmenin eklediği siteyi ezmez", async () => {
  const browser = createBrowser({ [DATA_KEY]: layout(category("a", "bir")) });
  const stale = await browser.openTab({ receivesEvents: false });
  const other = await browser.openTab();
  await other.app.updateData((data) => { data.categories[0].sites.push(site("iki")); });
  await stale.app.updateData((data) => { data.categories[0].sites.push(site("uc")); });
  assert.deepEqual(siteIds(browser.store[DATA_KEY]), ["bir", "iki", "uc"]);
  assert.deepEqual(siteIds(other.state.data), ["bir", "iki", "uc"]);
});

test("Escape, önceki silme onayını yeni pencereye taşımaz", async () => {
  const browser = createBrowser({ [DATA_KEY]: layout(category("a", "bir", "iki")) });
  const tab = await browser.openTab();
  const dialog = tab.element("#confirm-dialog");
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  dialog.returnValue = "confirm";
  tab.app.requestSiteDelete("a", "iki");
  dialog.listeners.close?.();
  await settle();
  assert.deepEqual(siteIds(browser.store[DATA_KEY]), ["bir", "iki"]);
  tab.app.requestSiteDelete("a", "bir");
  dialog.querySelector("form").listeners.submit({ submitter: { value: "confirm" } });
  await settle();
  assert.deepEqual(siteIds(browser.store[DATA_KEY]), ["iki"]);
});

test("ilk açılış ikon görünümüdür, kayıtlı liste seçimi korunur", async () => {
  assert.equal((await createBrowser().openTab()).state.view, "icon");
  assert.equal((await createBrowser({ eclabsNewTabView: "list" }).openTab()).state.view, "list");
});

test("bozuk site atlanır, sağlam kayıtlar ve ham veri korunur", async () => {
  const damaged = layout(category("a", "bir"), category("b", "iki"));
  damaged.categories[0].sites.push({ id: "bozuk", name: "Bozuk", url: "javascript:alert(1)" });
  const browser = createBrowser({ [DATA_KEY]: damaged });
  const tab = await browser.openTab();
  assert.deepEqual(categoryIds(tab.state.data), ["a", "b"]);
  assert.deepEqual(siteIds(browser.store[DATA_KEY]), ["bir"]);
  assert.deepEqual(browser.store[RECOVERY_KEY].data, damaged);
});

test("sağlam veri yüklenirken depoya yazılmaz", async () => {
  const browser = createBrowser({ [DATA_KEY]: layout(category("a", "bir")) });
  await browser.openTab();
  assert.equal(RECOVERY_KEY in browser.store, false);
});

test("JSON değiştirme geri alınır ve sonradan eklenen kategori korunur", async () => {
  const browser = createBrowser({ [DATA_KEY]: layout(category("eski", "bir")) });
  const { app } = await browser.openTab();
  const previous = await app.updateData((data) => {
    const before = data.categories;
    data.categories = [category("yeni", "iki")];
    return before;
  });
  await app.updateData((data) => { data.categories.push(category("sonra")); });
  await app.undoImport(new Set(["yeni"]), previous);
  assert.deepEqual(categoryIds(browser.store[DATA_KEY]), ["eski", "sonra"]);
});

test("JSON ekleme mevcut düzeni korur ve kayıtlı siteyi yinelemez", async () => {
  const browser = createBrowser({ [DATA_KEY]: layout(category("a", "bir")) });
  const { app } = await browser.openTab();
  const { count } = await app.appendCategories([category("b", "bir", "iki")]);
  assert.equal(count, 1);
  assert.deepEqual(categoryIds(browser.store[DATA_KEY]), ["a", "b"]);
  assert.deepEqual(siteIds(browser.store[DATA_KEY], 1), ["iki"]);
});

test("kategori sona ve başa taşınabilir", async () => {
  const { app } = await createBrowser().openTab();
  const data = layout(category("a"), category("b"), category("c"));
  app.moveCategory(data, "a", "c");
  assert.deepEqual(categoryIds(data), ["b", "c", "a"]);
  app.moveCategory(data, "a", "b");
  assert.deepEqual(categoryIds(data), ["a", "b", "c"]);
});

test("kategori adıyla arama kategorinin bütün sitelerini gösterir", async () => {
  const browser = createBrowser({ [DATA_KEY]: layout(category("okuma", "bir", "iki"), category("diger", "uc")) });
  const { app, state } = await browser.openTab();
  state.query = "OKUMA";
  const [match, ...rest] = app.filteredCategories();
  assert.equal(match.sites.length, 2);
  assert.equal(rest.length, 0);
});

test("Güncelle düğmesi yalnız klasördeki sürüm farklıysa görünür", async () => {
  const current = await createBrowser().openTab();
  await current.app.checkForUpdate();
  assert.equal(current.element("#update-button").hidden, true);
  const outdated = await createBrowser().openTab({ diskVersion: "1.1.0" });
  await outdated.app.checkForUpdate();
  assert.equal(outdated.element("#update-button").hidden, false);
});

test("yedek sıralamayı ve görünüm ayarlarını aynen geri yükler", async () => {
  const { app, state } = await createBrowser().openTab();
  await app.restorePreferences({ view: "list", theme: "dark", settings: { searchVisible: false, cardSize: "small", solidBackground: "#17382b" } });
  const backup = JSON.parse(JSON.stringify(app.currentPreferences()));
  await app.restorePreferences({});
  assert.equal(state.settings.cardSize, "medium");
  state.pendingImport = { categories: [category("b", "iki", "bir"), category("a")], preferences: app.importedPreferences(backup) };
  await app.finishJsonImport("replace");
  assert.deepEqual(categoryIds(state.data), ["b", "a"]);
  assert.deepEqual(siteIds(state.data), ["iki", "bir"]);
  assert.deepEqual(JSON.parse(JSON.stringify(app.currentPreferences())), backup);
});
