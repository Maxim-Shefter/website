// Cloudflare Worker: уведомления в Telegram о посетителях сайта + статистика
//
//   POST /     — скрипт на сайте сообщает о заходе (проверяется Origin)
//   POST /tg   — webhook Telegram (/today, /stats, /help)
//   cron       — ежедневная сводка
//
// Настройки Worker'а: KV-привязка VISITS; секреты BOT_TOKEN, CHAT_ID, WEBHOOK_SECRET.

const SITE = "https://maxshefter-lab.online";
const ORIGINS = [SITE, "https://www.maxshefter-lab.online"];
const TZ = "Asia/Jerusalem";
const DAY = 86400;
const KEEP_DAYS = 60;             // сколько дней хранить статистику по дням
const REMEMBER = 60 * DAY;        // сколько секунд помнить посетителя
const VISIT_GAP = 30 * 60 * 1000; // всё, что ближе 30 минут, — один и тот же визит
const MAX_LOG = 60;               // сколько последних заходов помнить для /today
const MAX_KEYS = 300;             // предел на число городов/источников в статистике

// Честные боты: сами называют себя в User-Agent, их просто пропускаем
const BOT_RE = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|whatsapp|telegram|slack|curl|wget|python|monitor|uptime/i;
// Хостинги и облака: обычные люди так в интернет не выходят (кроме VPN)
const HOSTING_RE = /cloud|hosting|\bhost|server|data ?cent|\bvps\b|colo|\bovh|hetzner|digital ?ocean|linode|akamai connected|vultr|choopa|constant company|contabo|leaseweb|m247|datacamp|amazon|\baws\b|google llc|microsoft|oracle|alibaba|tencent|huawei|scaleway|ionos|zenlayer|psychz|quadranet/i;
// Исключение: через Cloudflare выходят обычные пользователи WARP и iCloud Private Relay
const RELAY_RE = /cloudflare/i;

const SOURCES = [
  [/(^|\.)linkedin\.|^lnkd\.in$/, "LinkedIn"],
  [/(^|\.)github\.(com|io)$/, "GitHub"],
  [/(^|\.)google\./, "Google"],
  [/(^|\.)bing\.com$/, "Bing"],
  [/(^|\.)duckduckgo\.com$/, "DuckDuckGo"],
  [/(^|\.)yandex\.|^ya\.ru$/, "Яндекс"],
  [/(^|\.)facebook\.com$/, "Facebook"],
  [/^t\.me$|^web\.telegram\.org$|^org\.telegram\./, "Telegram"],
];
const DIRECT = "напрямую / закладка";

export default {
  async fetch(req, env, ctx) {
    const { pathname } = new URL(req.url);
    const origin = req.headers.get("Origin") || "";
    if (req.method === "OPTIONS") return cors(new Response(null, { status: 204 }), origin);
    if (req.method === "POST" && pathname === "/tg") return tg(req, env);
    if (req.method === "POST" && ORIGINS.includes(origin)) {
      const body = await req.text().catch(() => "");
      // waitUntil: визит обрабатывается до конца, даже если вкладку уже закрыли
      ctx.waitUntil(hit(req, body, env).catch((e) => console.error("hit failed:", e)));
      return cors(new Response(null, { status: 204 }), origin);
    }
    return new Response(null, { status: 204 });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => send(env, "🗓 <b>Ежедневная сводка</b>\n\n" + (await statsText(env))))());
  },
};

// ---------- заход на сайт ----------
async function hit(req, body, env) {
  const ua = req.headers.get("user-agent") || "";
  if (!ua || BOT_RE.test(ua)) return;

  const d = parse(body);
  const cf = req.cf || {};
  const ip = req.headers.get("cf-connecting-ip") || "";
  const now = Date.now();

  const visitor = await rememberVisitor(env, ip, ua, now);
  if (!visitor) return; // перезагрузка страницы, а не новый визит

  const v = {
    ip, cf,
    country: cf.country || "??",
    city: cf.city || "",
    tag: clean(d.ref, 40),
    source: sourceName(clean(d.from, 60)),
    page: cleanPath(d.page),
    device: device(ua),
    lang: (req.headers.get("accept-language") || "").split(",")[0].slice(0, 10),
    ...visitor,
  };
  v.suspicious = botSigns(v, d);

  // Сбой KV (например, дневной лимит) не должен отменять уведомление
  let s = null;
  try { s = await count(env, v, now); } catch (e) { console.error("KV stats failed:", e); }

  const isBot = v.suspicious.length > 0;
  // Боты приходят без звука. Метка ?ref= — исключение: по ней мог прийти человек с VPN
  await send(env, isBot ? botText(v) : visitText(v, s, now), { silent: isBot && !v.tag });
}

// Возвращает { visits, last } или null, если это продолжение текущего визита.
// IP не хранится: ключ — хэш с секретом, по нему адрес не восстановить.
const recent = new Map(); // KV отдаёт свежую запись не сразу, быстрые повторы ловим в памяти
async function rememberVisitor(env, ip, ua, now) {
  const key = "v:" + (await sha(`${env.WEBHOOK_SECRET || ""}|${ip}|${ua}`));
  if (now - (recent.get(key) || 0) < VISIT_GAP) return null;
  if (recent.size > 1000) recent.clear();
  recent.set(key, now);

  try {
    const old = await env.VISITS.get(key, "json");
    const same = old && now - old.last < VISIT_GAP;
    const visits = (old?.visits || 0) + (same ? 0 : 1);
    if (same) return null;
    await env.VISITS.put(key, JSON.stringify({ visits, last: now }), { expirationTtl: REMEMBER });
    return { visits, last: old?.last || 0 };
  } catch (e) {
    console.error("KV visitor failed:", e);
    return { visits: 1, last: 0 };
  }
}

function botSigns(v, d) {
  const org = v.cf.asOrganization || "";
  const signs = [];
  if (HOSTING_RE.test(org) && !RELAY_RE.test(org)) signs.push("сеть дата-центра, не домашний интернет");
  if (!v.lang) signs.push("браузер не сообщил язык");
  if (d.auto === true) signs.push("браузером управляет программа");
  return signs;
}

// ---------- статистика ----------
let lastStats = null; // свежая копия на случай, если KV вернёт устаревшую
async function loadStats(env) {
  let s = await env.VISITS.get("stats", "json");
  if (lastStats && (!s || size(lastStats) > size(s))) s = structuredClone(lastStats);
  return s;
}
function size(s) { return (s.total || 0) + (s.bots?.total || 0); }

async function count(env, v, now) {
  const day = dayKey(now);
  const s = (await loadStats(env)) || { total: 0, unique: 0 };
  for (const k of ["countries", "cities", "days", "refs"]) s[k] ||= {};
  s.bots ||= { total: 0, days: {} };
  s.since ||= day; // с этого дня боты считаются отдельно

  if (v.suspicious.length) {
    s.bots.total++;
    inc(s.bots.days, day);
  } else {
    s.total++;
    if (v.visits === 1) s.unique++;
    inc(s.days, day);
    inc(s.countries, v.country);
    if (v.city) inc(s.cities, `${v.city}, ${v.country}`);
    inc(s.refs, v.tag ? `метка: ${v.tag}` : v.source);
  }
  // Для /today: без IP, только то, что показывается в списке
  s.log = [...(s.log || []), {
    at: now, city: v.city, country: v.country, source: v.source, tag: v.tag,
    visits: v.visits, bot: v.suspicious.length > 0,
  }].slice(-MAX_LOG);
  trimDays(s.days);
  trimDays(s.bots.days);
  s.cities = trimTop(s.cities);
  s.refs = trimTop(s.refs);

  lastStats = structuredClone(s);
  await env.VISITS.put("stats", JSON.stringify(s));
  return s;
}

async function statsText(env) {
  const s = await loadStats(env);
  if (!s) return "Пока заходов не было.";
  const now = Date.now();
  const days = Array.from({ length: 7 }, (_, i) => dayKey(now, -i));
  const n = (o, d) => o?.[d] || 0;
  const list = (o, max, f) =>
    top(o || {}, max).map(([k, c]) => `  ${f(k)} — ${c}`).join("\n") || "  пока пусто";
  return [
    `📊 <b>Статистика ${SITE.replace("https://", "")}</b>`,
    ``,
    `Сегодня: <b>${n(s.days, days[0])}</b> · вчера: ${n(s.days, days[1])}`,
    `За 7 дней: <b>${days.reduce((a, d) => a + n(s.days, d), 0)}</b>`,
    `Всего визитов: <b>${s.total}</b> · разных посетителей: ${s.unique}`,
    s.bots ? `🤖 Боты (в визиты не входят): сегодня ${n(s.bots.days, days[0])}, всего ${s.bots.total}` : "",
    ``, `<b>По дням</b>`,
    ...days.map((d) => `  ${shortDay(d)} — ${n(s.days, d)}`),
    ``, `<b>Откуда пришли</b>`, list(s.refs, 8, esc),
    ``, `<b>Страны</b>`, list(s.countries, 10, (k) => `${flag(k)} ${esc(countryName(k))}`),
    ``, `<b>Города</b>`, list(s.cities, 10, esc),
    s.since ? `\n<i>Боты считаются отдельно с ${shortDay(s.since)}.${s.since.slice(0, 4)}. Более ранние цифры включают и ботов.</i>` : "",
  ].filter((x, i, a) => x !== "" || a[i - 1] !== "").join("\n");
}

async function todayText(env) {
  const s = await loadStats(env);
  const day = dayKey(Date.now());
  const log = (s?.log || []).filter((x) => dayKey(x.at) === day);
  const people = log.filter((x) => !x.bot);
  const total = s?.days?.[day] || 0;
  const time = (ts) => new Date(ts).toLocaleTimeString("ru-RU", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  const shown = people.slice(-20);
  return [
    `📅 <b>Сегодня, ${shortDay(day)}</b>`,
    `Визитов: <b>${total}</b> · ботов: ${s?.bots?.days?.[day] || 0}`,
    shown.length ? "" : "\nПодробностей пока нет.",
    ...shown.map((x) =>
      `${time(x.at)} ${x.visits > 1 ? "🔁" : "👤"} ${place(x)} — ${esc(x.source)}${x.tag ? ` · <b>${esc(x.tag)}</b>` : ""}`),
    total > shown.length && shown.length ? `<i>Показаны последние ${shown.length}.</i>` : "",
  ].filter((x, i) => x !== "" || (i === 2 && shown.length)).join("\n");
}

// ---------- тексты уведомлений ----------
function visitText(v, s, now) {
  const { cf } = v;
  const title = v.visits > 1
    ? `🔁 <b>Посетитель вернулся</b> (визит №${v.visits}, прошлый — ${fmt(v.last, TZ)})`
    : "👤 <b>Новый посетитель</b>";
  return [
    title,
    `📍 ${place(v)}`,
    `🔗 Источник: ${esc(v.source)}${v.tag ? ` · метка <b>${esc(v.tag)}</b>` : ""}`,
    v.page !== "/" ? `📄 Страница: ${esc(v.page)}` : "",
    `💻 ${esc(v.device)} · язык ${esc(v.lang)}`,
    `🏢 ${cf.asOrganization ? "Провайдер: " + esc(cf.asOrganization) : "Провайдер не определён"}`,
    `🕒 ${fmt(now, TZ)}${localTime(now, cf.timezone)}`,
    `🌐 ${network(v)}`,
    s ? `\n📊 Сегодня: ${s.days[dayKey(now)]} · всего: ${s.total}` : "",
  ].filter(Boolean).join("\n");
}

function botText(v) {
  return [
    "🤖 <b>Похоже на бота</b> (или человек с VPN)",
    `Почему: ${v.suspicious.join("; ")}`,
    v.tag ? `🔗 Но открыта ссылка с меткой <b>${esc(v.tag)}</b>` : "",
    `📍 ${place(v)}`,
    `🏢 ${esc(v.cf.asOrganization || "провайдер не определён")} · ${esc(v.device)}`,
    `🌐 ${network(v)}`,
  ].filter(Boolean).join("\n");
}

function place(v) {
  const parts = [v.city, countryName(v.country)].filter(Boolean).map(esc);
  return `${flag(v.country)} ${parts.join(", ")}`;
}
function network(v) {
  const { latitude: lat, longitude: lon } = v.cf;
  return `IP ${esc(v.ip)}${lat ? ` · <a href="https://maps.google.com/?q=${esc(lat)},${esc(lon)}">примерно на карте</a>` : ""}`;
}
function localTime(now, tz) {
  if (!tz || tz === TZ) return "";
  try {
    return ` · у посетителя ${new Date(now).toLocaleTimeString("ru-RU", { timeZone: tz, hour: "2-digit", minute: "2-digit" })}`;
  } catch { return ""; }
}

// ---------- Telegram ----------
async function tg(req, env) {
  if (!env.WEBHOOK_SECRET || req.headers.get("x-telegram-bot-api-secret-token") !== env.WEBHOOK_SECRET)
    return new Response("forbidden", { status: 403 });
  // Всегда отвечаем 200, иначе Telegram будет слать то же сообщение снова и снова
  try {
    const m = (await req.json())?.message;
    if (m && String(m.chat?.id) === String(env.CHAT_ID)) {
      const cmd = (m.text || "").trim().match(/^\/(\w+)/)?.[1];
      await send(env, cmd === "stats" ? await statsText(env) : cmd === "today" ? await todayText(env) : HELP);
    }
  } catch (e) { console.error("webhook failed:", e); }
  return new Response("ok");
}

const HELP = [
  "Я сообщаю о заходах на сайт.",
  "",
  "/today — кто заходил сегодня",
  "/stats — общая статистика",
  "/help — эта справка",
  "",
  "👤 новый посетитель · 🔁 вернулся · 🤖 похоже на бота (без звука)",
  "",
  `Чтобы видеть, откуда пришли, добавляйте к ссылке метку: ${SITE}/?ref=linkedin`,
].join("\n");

async function send(env, text, { silent = false } = {}) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    let wait = attempt;
    try {
      const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: env.CHAT_ID, text, parse_mode: "HTML",
          disable_web_page_preview: true, disable_notification: silent,
        }),
      });
      if (r.ok) return true;
      const err = await r.json().catch(() => ({}));
      console.error(`Telegram ${r.status}: ${err.description || ""}`);
      if (r.status !== 429 && r.status < 500) return false; // повтор не поможет
      wait = Math.min(err.parameters?.retry_after || attempt, 8);
    } catch (e) {
      console.error("Telegram unreachable:", e.name); // без текста: в нём может быть URL с токеном
    }
    if (attempt < 3) await new Promise((ok) => setTimeout(ok, wait * 1000));
  }
  return false;
}

// ---------- helpers ----------
function cors(res, origin) {
  const h = new Headers(res.headers);
  h.set("Access-Control-Allow-Origin", ORIGINS.includes(origin) ? origin : SITE);
  h.set("Access-Control-Allow-Credentials", "true"); // sendBeacon всегда шлёт credentials
  h.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  h.set("Access-Control-Allow-Headers", "content-type");
  h.set("Vary", "Origin");
  return new Response(res.body, { status: res.status, headers: h });
}

function parse(body) {
  if (body.length > 2000) return {};
  try {
    const d = JSON.parse(body);
    return d && typeof d === "object" ? d : {};
  } catch { return {}; }
}

function sourceName(host) {
  const h = host.toLowerCase().replace(/^www\./, "");
  if (!h) return DIRECT;
  if (h === new URL(SITE).hostname) return "переход внутри сайта";
  return SOURCES.find(([re]) => re.test(h) || re.test(h.replace(/^com\./, "")))?.[1] || h;
}

function device(ua) {
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" :
    /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /CrOS/.test(ua) ? "ChromeOS" :
    /Linux/.test(ua) ? "Linux" : "неизвестная система";
  const br = /Edg(e|A|iOS)?\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" :
    /YaBrowser\//.test(ua) ? "Яндекс Браузер" : /SamsungBrowser\//.test(ua) ? "Samsung Internet" :
    /(Firefox|FxiOS)\//.test(ua) ? "Firefox" : /(Chrome|CriOS)\//.test(ua) ? "Chrome" :
    /Safari\//.test(ua) ? "Safari" : "неизвестный браузер";
  return `${br}, ${os}`;
}

function flag(cc) {
  return /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 127397 + c.charCodeAt(0))) : "🏳️";
}
function countryName(cc) {
  if (cc === "US") return "США";
  if (cc === "T1") return "сеть Tor";
  if (!/^[A-Z]{2}$/.test(cc) || cc === "XX") return "страна неизвестна";
  try { return new Intl.DisplayNames(["ru"], { type: "region" }).of(cc) || cc; } catch { return cc; }
}

// День по израильскому времени, YYYY-MM-DD. Сдвиг считается от полудня, чтобы перевод часов не мешал
function dayKey(ts, shift = 0) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(ts);
  return shift ? new Date(Date.parse(day + "T12:00:00Z") + shift * DAY * 1000).toISOString().slice(0, 10) : day;
}
function shortDay(d) { return `${d.slice(8, 10)}.${d.slice(5, 7)}`; }
function fmt(ts, tz) {
  return new Date(ts).toLocaleString("ru-RU", { timeZone: tz, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function inc(o, k) { o[k] = (Object.hasOwn(o, k) ? o[k] : 0) + 1; }
function top(o, n) { return Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n); }
function trimTop(o) { return Object.keys(o).length > MAX_KEYS ? Object.fromEntries(top(o, MAX_KEYS)) : o; }
function trimDays(days) {
  for (const k of Object.keys(days).sort().slice(0, -KEEP_DAYS)) delete days[k];
}
function clean(s, n) { return String(s ?? "").replace(/[^\w.-]/g, "").slice(0, n); }
function cleanPath(s) { return "/" + String(s ?? "").replace(/[^\w./-]/g, "").replace(/^\/+/, "").slice(0, 80); }
function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
async function sha(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].slice(0, 16).map((x) => x.toString(16).padStart(2, "0")).join("");
}
