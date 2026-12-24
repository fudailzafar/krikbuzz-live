import { readFileSync } from "node:fs";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { loadSavedMatch, saveMatch, type SavedMatch } from "../web/src/savedMatch";

describe("the saved score", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  const saved = { savedAt: 5, match: { id: "demo" }, balls: [{ seq: 1 }], commentary: { 1: "Hi" }, summaries: [] } as unknown as SavedMatch;

  test("comes back as it was, for that match only", () => {
    saveMatch("demo", saved);
    expect(loadSavedMatch("demo")).toMatchObject(saved);
    expect(loadSavedMatch("exhibition")).toBeNull();
  });

  test.each(["not json", "{}", '{"version":0,"balls":[{}]}', '{"version":1}', '{"version":1,"balls":[]}'])(
    "is ignored when unusable: %s",
    (text) => {
      store.set("krikbuzz.saved.demo", text);
      expect(loadSavedMatch("demo")).toBeNull();
    },
  );

  test("full storage doesn't break the page", () => {
    vi.stubGlobal("localStorage", { setItem: () => { throw new Error("QuotaExceededError"); } });
    expect(() => saveMatch("demo", saved)).not.toThrow();
  });
});

describe("the service worker", () => {
  type Listener = (event: object) => void;
  /** Runs sw.js with a fake network and an in-memory cache. */
  function start() {
    const files = new Map<string, Response>();
    const pathOf = (key: string | { url: string }) => new URL(typeof key === "string" ? key : key.url, "https://site.test").pathname;
    const network = { page: "v1", down: false, brokenAssets: false, status: 200 };
    const fetch = async (input: string | { url: string }) => {
      if (network.down) throw new TypeError("offline");
      const path = pathOf(input);
      if (path.startsWith("/assets/") && network.brokenAssets) return new Response("", { status: 500 });
      if (path.startsWith("/assets/") || /\.(svg|png|webmanifest)$/.test(path)) return new Response(path);
      return new Response(`<script src="/assets/${network.page}.js"></script>`, {
        status: network.status,
        headers: { "content-type": "text/html" },
      });
    };
    const cache = {
      match: async (key: string) => files.get(pathOf(key))?.clone(),
      put: async (key: string, response: Response) => void files.set(pathOf(key), response),
      delete: async (key: string) => files.delete(pathOf(key)),
      keys: async () => [...files.keys()].map((path) => ({ url: `https://site.test${path}` })),
      addAll: async (paths: string[]) => {
        const found = await Promise.all(paths.map((path) => fetch(path)));
        if (found.some((response) => !response.ok)) throw new TypeError("a file failed");
        paths.forEach((path, i) => files.set(path, found[i]!));
      },
    };
    const listeners: Record<string, Listener> = {};
    const self = {
      addEventListener: (name: string, listener: Listener) => (listeners[name] = listener),
      skipWaiting: () => {},
      clients: { claim: async () => {} },
      location: { origin: "https://site.test" },
    };
    const caches = { open: async () => cache, match: cache.match };
    vm.runInNewContext(readFileSync("web/public/sw.js", "utf8"), { self, caches, fetch, URL, setTimeout, Promise });

    /** Sends one event and waits for all of its work. */
    async function send(name: string, request?: object): Promise<string | null> {
      const work: Promise<unknown>[] = [];
      let reply: Promise<Response> | undefined;
      listeners[name]!({
        request,
        waitUntil: (promise: Promise<unknown>) => work.push(promise),
        respondWith: (promise: Promise<Response>) => (reply = promise),
      });
      const text = reply ? await (await reply).text() : null;
      await Promise.all(work);
      return text;
    }
    const visit = (path = "/") => send("fetch", { url: `https://site.test${path}`, method: "GET", mode: "navigate" });
    const load = (path: string) => send("fetch", { url: `https://site.test${path}`, method: "GET", mode: "cors" });
    return { files, network, send, visit, load };
  }

  test("after one visit, the page and its files open offline", async () => {
    const sw = start();
    await sw.send("install");
    sw.network.down = true;
    expect(await sw.visit("/?match=demo")).toContain("/assets/v1.js");
    expect(await sw.load("/assets/v1.js")).toBe("/assets/v1.js");
  });

  test("a new version replaces the old one", async () => {
    const sw = start();
    await sw.send("install");
    sw.network.page = "v2";
    expect(await sw.visit()).toContain("v2");
    sw.network.down = true;
    expect(await sw.visit()).toContain("v2");
    expect(sw.files.has("/assets/v2.js")).toBe(true);
    expect(sw.files.has("/assets/v1.js")).toBe(false);
  });

  test("a half-loaded new version leaves the old one usable", async () => {
    const sw = start();
    await sw.send("install");
    Object.assign(sw.network, { page: "v2", brokenAssets: true });
    await sw.visit();
    sw.network.down = true;
    expect(await sw.visit()).toContain("v1");
    expect(await sw.load("/assets/v1.js")).toBe("/assets/v1.js");
  });

  test("an error page is never saved, and the saved page is shown instead", async () => {
    const sw = start();
    await sw.send("install");
    Object.assign(sw.network, { page: "error", status: 502 });
    expect(await sw.visit()).toContain("v1");
    expect(await sw.files.get("/")!.clone().text()).toContain("v1");
  });

  test("the API is left alone", async () => {
    const sw = start();
    expect(await sw.load("/api/matches/demo")).toBeNull();
    expect(await sw.visit("/api/health")).toBeNull();
  });
});
