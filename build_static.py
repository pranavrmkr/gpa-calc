import hashlib
import json
import shutil
from pathlib import Path

from calculations.gpa import GRADING_SCALE
from semester_presets import COURSES, CURRICULA, SCHEMAS

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"


def build_static(output_dir: Path = DIST) -> Path:
    if output_dir.exists():
        shutil.rmtree(output_dir)

    (output_dir / "css").mkdir(parents=True, exist_ok=True)
    (output_dir / "js").mkdir(parents=True, exist_ok=True)

    shutil.copy2(ROOT / "static" / "css" / "style.css", output_dir / "css" / "style.css")
    shutil.copy2(ROOT / "static" / "js" / "static_app.js", output_dir / "js" / "static_app.js")

    shutil.copy2(ROOT / "static" / "js" / "marks.js", output_dir / "js" / "marks.js")

    def asset_url(path):
        version = hashlib.sha256((output_dir / path).read_bytes()).hexdigest()[:12]
        return f"/{path}?v={version}"

    defaults_json = json.dumps(
        {
            "schemas": SCHEMAS,
            "courses": COURSES,
            "curricula": CURRICULA,
            "gradingScale": GRADING_SCALE,
        },
        separators=(",", ":"),
    ).replace("<", "\\u003c")

    index_html = f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>SNU GPA Calculator</title>
    <link rel="stylesheet" href="{asset_url('css/style.css')}">
    <script>window.__GPA_DEFAULTS__ = {defaults_json};</script>
    <script src="{asset_url('js/marks.js')}" defer></script>
    <script src="{asset_url('js/static_app.js')}" defer></script>
</head>
<body>
<main class="container" id="calculator">
    <noscript>
        <section class="card error-card">
            <h1>JavaScript required</h1>
            <p>Enable JavaScript in your browser to use the SNU GPA Calculator.</p>
        </section>
    </noscript>
</main>
</body>
</html>
"""
    (output_dir / "index.html").write_text(index_html, encoding="utf-8")
    return output_dir


if __name__ == "__main__":
    build_static()
