"""Fail the build if any href="#..." points at an id that does not exist."""
import re, sys

html = open("index.html", encoding="utf-8").read()
ids = set(re.findall(r'id="([^"]+)"', html))
missing = sorted({a for a in re.findall(r'href="#([^"]+)"', html) if a and a not in ids})
if missing:
    sys.exit("broken internal links: " + ", ".join("#" + m for m in missing))
print(f"{len(ids)} ids, all internal links resolve")
