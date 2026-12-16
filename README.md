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
| `og.png`, `photo.jpg` | Link-preview image and profile photo |
| `.github/workflows/deploy.yml` | Build and deploy pipeline |
| `.github/scripts/check_anchors.py` | Fails the build if an `href="#..."` in `index.html` points at a missing `id` |
| `.github/scripts/stamp_build.py` | Writes the deployed commit SHA and date into the page footer |

## Pipeline

```
push to main ─► build:  check internal anchors ─► stamp commit + date into footer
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

## Hosting history

The site used to run on S3 + CloudFront, fully in Terraform and deployed over OIDC —
that setup is kept in [maxshefter-lab-site](https://github.com/maxyana84-lab/maxshefter-lab-site).
It now lives on GitHub Pages.
