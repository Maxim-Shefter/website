---
name: maxshefter-site-bot
description: How to change, publish and check the maxshefter-lab.online site and its Telegram visit bot (Cloudflare Worker purple-sound-80e5), including ?ref= link tags. Use it for any request about the site, сайт, бот, посетители, заходы, статистика, сводка, /today, /stats, метки or Cloudflare, or a screenshot of visitor notifications.
---

# Site and visit bot

Check the live state before relying on a detail here. Answer in the language of the request.

## Where things are

| Thing | Place |
|---|---|
| Pages | `index.html`, `eks-case/index.html`, `404.html` (plain HTML, no build) |
| Bot source and tests | `worker/worker.js`, `worker/worker.test.mjs` |
| Bot in production | Cloudflare Worker `purple-sound-80e5` |
| Bot data | KV namespace bound as `VISITS` |
| Bot secrets | `BOT_TOKEN`, `CHAT_ID`, `WEBHOOK_SECRET`, only in Cloudflare |

This repository is public: never put secret values or visitor data in it.

Use `github.com/Maxim-Shefter` and `maxim-shefter.github.io` in links. The former account
name `maxyana84-lab` no longer opens as a profile or a Pages site.

## How the bot works

Each page sends a beacon (`ref`, `from`, `page`, `auto`) to the Worker, which posts to
Telegram and updates counters.

- 👤 new visitor, 🔁 returning visitor (remembered for 60 days), 🤖 likely bot or VPN.
- Bots are counted separately and arrive silently, unless the link had a `?ref=` tag.
- Page loads within 30 minutes are one visit, so a repeat test sends no message.
- Days follow Israel time. City and provider come from the IP address and are approximate.
- Commands: `/today`, `/stats`, `/help`.
- Daily summary: Cron Trigger `0 18 * * *` (UTC), 20:00 in Israel in winter, 21:00 in summer.

Keep the `stats` KV record compatible when changing the code; it holds all history.

## Publishing the site

1. Branch from the latest `main` and make the change.
2. Run `python3 .github/scripts/check_anchors.py` and `node --test worker/worker.test.mjs`.
3. Open a pull request. Merging to `main` publishes the site, so merge only once the owner
   has agreed.
4. Wait for the "Deploy site" run, then fetch the live page and confirm the change.

## Publishing the bot

Merging does **not** update the bot. Its code is pasted into Cloudflare separately:
`purple-sound-80e5` → Edit code → replace everything with `worker/worker.js` → Deploy.
Leave variables, secrets, the KV binding and the Cron Trigger alone.

A cloud session cannot sign in to Cloudflare. A Claude session on the owner's computer can
do this through Claude in Chrome. Otherwise give the owner the raw file to copy:
`https://raw.githubusercontent.com/Maxim-Shefter/website/main/worker/worker.js`

Then check that the deployed code matches the repository, that a visit from a phone without
VPN gives a 👤 message and appears in `/today`, and that the Cron Trigger is still there.

## Link tags

Add `?ref=` to a link to see where a visit came from: `?ref=cv`, `?ref=linkedin`,
`?ref=github`. Latin letters, digits, `_`, `.` and `-`, up to 40 characters.
