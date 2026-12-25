// node --test worker/worker.test.mjs
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

mock.method(console, "error", () => {});
const code = await readFile(new URL("./worker.js", import.meta.url), "utf8");
const UA = "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36";
let id = 0;

// Новый экземпляр Worker'а с поддельными KV и Telegram
async function setup(now, stats, replies = []) {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: Date.parse(now) });
  const { default: w } = await import("data:text/javascript," + encodeURIComponent(code + `\n// ${++id}`));
  const kv = new Map(stats ? [["stats", JSON.stringify(stats)]] : []);
  const sent = [];
  const env = {
    BOT_TOKEN: "t", CHAT_ID: "1", WEBHOOK_SECRET: "s",
    VISITS: { get: async (k) => JSON.parse(kv.get(k) ?? "null"), put: async (k, v) => void kv.set(k, v) },
  };
  globalThis.fetch = async (_, o) => {
    const status = replies.shift() || 200;
    if (status === 200) sent.push(JSON.parse(o.body));
    return new Response("{}", { status });
  };
  const run = async (req) => {
    const jobs = [];
    const res = await w.fetch(req, env, { waitUntil: (p) => jobs.push(p) });
    await Promise.all(jobs);
    return res;
  };
  const visit = ({ ip = "1.1.1.1", ua = UA, lang = "en-US", org = "Bezeq", origin = "https://maxshefter-lab.online", body = {}, cf = {} } = {}) => {
    const headers = { origin, "user-agent": ua, "cf-connecting-ip": ip };
    if (lang) headers["accept-language"] = lang;
    const req = new Request("https://w.dev/", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
    req.cf = { country: "US", city: "New York City", asOrganization: org, timezone: "America/New_York", latitude: "40.7", longitude: "-74", ...cf };
    return run(req);
  };
  const cmd = (text, secret = "s", chat = 1) => run(new Request("https://w.dev/tg", {
    method: "POST", headers: { "x-telegram-bot-api-secret-token": secret }, body: JSON.stringify({ message: { chat: { id: chat }, text } }),
  }));
  return { w, env, kv, sent, visit, cmd, stats: () => JSON.parse(kv.get("stats") ?? "null") };
}

test("день считается по Израилю, а не по UTC", async () => {
  // 00:36 25 декабря в Израиле — по UTC ещё 24-е
  const t = await setup("2026-12-24T22:36:00Z", { total: 47, unique: 31, countries: {}, cities: {}, refs: {}, days: { "2026-12-24": 3 } });
  await t.visit();
  assert.match(t.sent[0].text, /Сегодня: 1 · всего: 48/);
  assert.equal(t.stats().days["2026-12-25"], 1);
});

test("перезагрузка не считается, возвращение считается", async () => {
  const t = await setup("2026-12-25T08:00:00Z");
  await t.visit(); await t.visit();
  assert.equal(t.sent.length, 1);
  assert.equal(t.stats().total, 1);
  mock.timers.setTime(Date.parse("2026-12-27T08:00:00Z"));
  await t.visit();
  assert.match(t.sent[1].text, /вернулся.*визит №2.*25\.12/);
  assert.equal(t.stats().total, 2);
  assert.equal(t.stats().unique, 1);
});

test("одновременные визиты не теряются", async () => {
  const t = await setup("2026-12-25T08:00:00Z");
  await Promise.all([1, 2, 3, 4, 5].map((n) => t.visit({ ip: "2.2.2." + n })));
  assert.equal(t.stats().total, 5);
});

test("боты считаются отдельно и приходят без звука", async () => {
  const t = await setup("2026-12-25T08:00:00Z");
  await t.visit({ ip: "1", org: "Kaopu Cloud HK Limited" });
  await t.visit({ ip: "2", org: "OVH Ltd", lang: "" });
  await t.visit({ ip: "3", body: { auto: true } });
  await t.visit({ ip: "4", org: "Kaopu Cloud HK Limited", body: { ref: "cv" } });
  assert.deepEqual(t.sent.map((m) => m.disable_notification), [true, true, true, false]);
  assert.ok(t.sent.every((m) => m.text.includes("Похоже на бота")));
  assert.equal(t.stats().total, 0);
  assert.equal(t.stats().bots.total, 4);
  await t.visit({ ip: "5", org: "Cloudflare, Inc." }); // iCloud Private Relay
  await t.visit({ ip: "6", ua: "Googlebot/2.1" });
  assert.equal(t.stats().total, 1);
  assert.equal(t.sent.length, 5);
});

test("источник, метка, страница", async () => {
  const t = await setup("2026-12-25T08:00:00Z");
  await t.visit({ body: { from: "com.linkedin.android", ref: "cv", page: "/eks-case/" } });
  assert.match(t.sent[0].text, /Источник: LinkedIn · метка <b>cv<\/b>\n📄 Страница: \/eks-case\//);
  await t.visit({ ip: "2", body: { from: "constructor" } });
  assert.equal(t.stats().refs.constructor, 1);
});

test("кривые данные не ломают уведомление, чужой Origin отклоняется", async () => {
  const t = await setup("2026-12-25T08:00:00Z");
  await t.visit({ ip: "1", body: "null" });
  await t.visit({ ip: "2", body: "{oops" });
  await t.visit({ ip: "3", cf: { timezone: "Bad/Zone", city: "<b>" } });
  assert.equal(t.sent.length, 3);
  assert.match(t.sent[2].text, /&lt;b&gt;/);
  await t.visit({ ip: "4", origin: "https://evil.example" });
  assert.equal(t.sent.length, 3);
  const r = await t.visit({ ip: "5", origin: "https://www.maxshefter-lab.online" });
  assert.equal(r.headers.get("access-control-allow-origin"), "https://www.maxshefter-lab.online");
});

test("сбой Telegram повторяется, сбой KV не мешает уведомлению", async () => {
  let t = await setup("2026-12-25T08:00:00Z", null, [500]);
  await t.visit();
  assert.equal(t.sent.length, 1);
  t = await setup("2026-12-25T08:00:00Z");
  t.env.VISITS.put = async () => { throw new Error("limit"); };
  await t.visit();
  assert.equal(t.sent.length, 1);
});

test("команды: /stats на старых данных, секрет, чужой чат, сводка", async () => {
  const t = await setup("2026-12-25T08:00:00Z", {
    total: 50, unique: 34, countries: { US: 20, IL: 5 }, cities: { "Haifa, IL": 5 },
    days: { "2026-12-25": 2, "2026-12-24": 4 }, refs: { "напрямую / закладка": 50 },
  });
  await t.cmd("/stats");
  assert.match(t.sent[0].text, /Сегодня: <b>2<\/b> · вчера: 4/);
  assert.match(t.sent[0].text, /Израиль — 5/);
  await t.cmd("/help");
  assert.match(t.sent[1].text, /\/today — кто заходил сегодня/);
  assert.equal((await t.cmd("/stats", "wrong")).status, 403);
  await t.cmd("/stats", "s", 999);
  assert.equal(t.sent.length, 2);
  const jobs = [];
  await t.w.scheduled({}, t.env, { waitUntil: (p) => jobs.push(p) });
  await Promise.all(jobs);
  assert.match(t.sent[2].text, /Ежедневная сводка/);
});

test("/today показывает только сегодняшние заходы людей", async () => {
  const t = await setup("2026-12-24T21:30:00Z"); // 23:30 24-го в Израиле
  await t.visit({ ip: "1", cf: { city: "Haifa", country: "IL" } });
  mock.timers.setTime(Date.parse("2026-12-25T08:00:00Z"));
  await t.visit({ ip: "2", body: { from: "www.linkedin.com", ref: "cv" } });
  await t.visit({ ip: "3", org: "OVH Ltd" });
  await t.cmd("/today");
  const text = t.sent.at(-1).text;
  assert.match(text, /Визитов: <b>1<\/b> · ботов: 1\n\n10:00 👤 🇺🇸 New York City, США — LinkedIn · <b>cv<\/b>$/);
  assert.doesNotMatch(text, /Haifa/);
});

if (process.env.SHOW) test("показать сообщения", async () => {
  const t = await setup("2026-12-25T06:20:00Z", { total: 48, unique: 32, countries: { US: 30, GB: 8 }, cities: { "London, GB": 8 }, refs: { "напрямую / закладка": 48 }, days: { "2026-12-24": 4 } });
  await t.visit({ org: "" }); await t.visit({ ip: "9", org: "Kaopu Cloud HK Limited" }); await t.cmd("/stats"); await t.cmd("/today");
  console.log(t.sent.map((m) => m.text).join("\n\n=======\n\n"));
});
