# maxshefter-lab.online

Source of my portfolio site, **https://maxshefter-lab.online**: a static site served by
GitHub Pages on a custom domain and deployed by GitHub Actions on every push to `main`.

## What's in the repo

| Path | What it is |
|------|------------|
| `index.html` | The site itself: experience, a featured case study, projects, principles, stack, pipeline and contact sections. Plain HTML/CSS/JS, no build step, no framework |
| `eks-case/index.html` | EKS Ingress incident report page |
| `404.html` | Custom not-found page |
| `CNAME` | Custom domain for GitHub Pages |
| `robots.txt`, `sitemap.xml` | Crawling and indexing |
| `og.png`, `og-eks.png`, `photo.jpg` | Link-preview images and profile photo |
| `worker/worker.js` | Cloudflare Worker behind the Telegram visit bot; `worker/worker.test.mjs` holds its tests |
| `.github/workflows/deploy.yml` | Build and deploy pipeline |
| `.github/scripts/check_anchors.py` | Fails the build if an `href="#..."` in `index.html` points at a missing `id` |
| `.github/scripts/stamp_build.py` | Writes the deployed commit SHA and date into the page footer |

## Pipeline

```
push to main ─► build:  check internal anchors ─► test visit bot ─► stamp commit + date into footer
                        ─► upload Pages artifact
              ─► deploy: actions/deploy-pages ─► smoke test (curl -f https://maxshefter-lab.online/)
```

The footer of the live site links to the exact commit that is deployed, so it is always
clear which version is online. The `github-pages` environment shows the deployment
history.

## Run locally

No build is needed. Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000      # http://localhost:8000
```

Before pushing, check the internal links:

```bash
python3 .github/scripts/check_anchors.py
```

## Visit bot

Pages send a beacon to a Cloudflare Worker, which posts the visit to Telegram and keeps
counters in KV. Bot commands: `/today`, `/stats`, `/help`. Likely bots are counted separately.

```bash
node --test worker/worker.test.mjs
```

The Worker is **not** deployed by the pipeline: paste `worker/worker.js` into the Cloudflare
editor and press Deploy. It needs the KV binding `VISITS` and the variables `BOT_TOKEN`,
`CHAT_ID` and `WEBHOOK_SECRET`, which live only in Cloudflare.

## Hosting history

The site used to run on S3 + CloudFront, fully in Terraform and deployed over OIDC —
that setup is kept in [maxshefter-lab-site](https://github.com/Maxim-Shefter/maxshefter-lab-site).
It now lives on GitHub Pages.
