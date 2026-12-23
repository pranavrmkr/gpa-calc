import hashlib
import json
import re
from pathlib import Path

from build_static import build_static
from calculations.gpa import GRADING_SCALE
from semester_presets import COURSES, CURRICULA, SCHEMAS


def test_build_static_outputs_deployable_netlify_bundle(tmp_path):
    out = build_static(tmp_path)

    index = (out / "index.html").read_text(encoding="utf-8")
    css = (out / "css" / "style.css").read_text(encoding="utf-8")
    js = (out / "js" / "static_app.js").read_text(encoding="utf-8")

    assert "SNU GPA Calculator" in index
    for attr, path in [("href", "css/style.css"), ("src", "js/marks.js"), ("src", "js/static_app.js")]:
        version = hashlib.sha256((out / path).read_bytes()).hexdigest()[:12]
        assert f'{attr}="/{path}?v={version}"' in index
    assert ".assessment-form" in css
    assert "STORAGE_KEY" in js

    match = re.search(r"window\.__GPA_DEFAULTS__ = (\{.*?\});", index)
    assert match is not None
    defaults = json.loads(match.group(1))
    assert defaults["schemas"] == {k: [list(item) for item in v] for k, v in SCHEMAS.items()}
    assert defaults["curricula"] == CURRICULA
    assert defaults["courses"] == [list(item) for item in COURSES]
    assert defaults["gradingScale"] == [list(item) for item in GRADING_SCALE]
