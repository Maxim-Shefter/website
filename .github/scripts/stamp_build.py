"""Replace the footer build span with the deployed commit and date."""
import datetime, os, re, sys

sha = os.environ.get("GITHUB_SHA", "")
repo = os.environ.get("GITHUB_REPOSITORY", "")
if not sha or not repo:
    sys.exit("GITHUB_SHA / GITHUB_REPOSITORY not set — run this in GitHub Actions")

date = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
new = (f'<span id="build">build '
       f'<a href="https://github.com/{repo}/commit/{sha}">{sha[:7]}</a>'
       f' · {date} · GitHub Pages</span>')

html = open("index.html", encoding="utf-8").read()
out, n = re.subn(r'<span id="build">.*?</span>', new, html, count=1, flags=re.S)
if n != 1:
    sys.exit('index.html: <span id="build"> not found — footer markup changed')

open("index.html", "w", encoding="utf-8").write(out)
print("stamped", sha[:7], date)
