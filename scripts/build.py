#!/usr/bin/env python3
"""Bundle css/styles.css and js/*.js into a 100% self-contained index.html."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Read source template (if index.src.html exists use it, otherwise snapshot index.html first)
src_html_path = ROOT / "index.src.html"
index_path = ROOT / "index.html"

if not src_html_path.exists():
    src_html_path.write_text(index_path.read_text(encoding="utf-8"), encoding="utf-8")

html = src_html_path.read_text(encoding="utf-8")
css = (ROOT / "css" / "styles.css").read_text(encoding="utf-8")

js_order = [
    ROOT / "js" / "syllabus.js",
    ROOT / "js" / "storage.js",
    ROOT / "js" / "priority.js",
    ROOT / "js" / "timetable.js",
    ROOT / "js" / "app.js",
]

def strip_esm(code: str) -> str:
    # Remove multi-line and single-line import statements
    code = re.sub(r"^\s*import\s+[\s\S]*?from\s+['\"][^'\"]+['\"];?\s*$", "", code, flags=re.M)
    # Remove leading 'export ' keywords
    code = re.sub(r"^(\s*)export\s+(?=(const|let|var|function|class)\b)", r"\1", code, flags=re.M)
    return code.strip()

bundled_parts = []
for js_file in js_order:
    raw = js_file.read_text(encoding="utf-8")
    bundled_parts.append(f"// --- {js_file.name} ---\n{strip_esm(raw)}")

bundled_js = "(function () {\n  'use strict';\n\n" + "\n\n".join(bundled_parts) + "\n})();\n"

# Protect against accidental </script> inside JS string literals
bundled_js = bundled_js.replace("</script>", "<\\/script>")

# Write bundled JS to /tmp/bundle_check.js for node --check syntax verification
Path("/tmp/bundle_check.js").write_text(bundled_js, encoding="utf-8")

# Inline CSS and JS into HTML
if '<link rel="stylesheet" href="css/styles.css" />' not in html:
    raise RuntimeError("Could not find stylesheet link placeholder in index.src.html")
if '<script type="module" src="js/app.js"></script>' not in html:
    raise RuntimeError("Could not find module script placeholder in index.src.html")

out_html = html.replace(
    '<link rel="stylesheet" href="css/styles.css" />',
    f"<style>\n{css}\n  </style>",
    1,
).replace(
    '<script type="module" src="js/app.js"></script>',
    f"<script>\n{bundled_js}\n  </script>",
    1,
)

index_path.write_text(out_html, encoding="utf-8")
(ROOT / ".nojekyll").write_text("", encoding="utf-8")

print(f"Built self-contained index.html ({len(out_html):,} bytes)")
