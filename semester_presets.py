import json
from pathlib import Path

CURRICULA = json.loads(Path(__file__).with_name("curricula.json").read_text(encoding="utf-8"))

SCHEMAS = {
    "THEORY": [("CIA 1", 10), ("CIA 2", 10), ("Mid-Semester Exam", 30),
               ("End-Semester Exam", 50)],
    "TCP": [("CIA 1", 5), ("CIA 2", 5), ("Mid-Semester Exam (Theory)", 20),
            ("End-Semester Exam (Practical)", 40), ("End-Semester Exam (Theory)", 30)],
    "PRACTICAL": [("Internal Continuous Assessments", 80), ("End-Semester Exam", 20)],
    "EAA": [],
}

COURSES = CURRICULA["it25"]["semesters"][0]


def add_semester_one(subjects):
    return add_courses(subjects, COURSES, "snu-it-sem1")


def add_courses(subjects, courses, prefix):
    subjects = list(subjects)
    next_id = max((s["id"] for s in subjects), default=0) + 1
    added = 0
    for index, (name, credits, schema) in enumerate(courses, start=1):
        key = f"{prefix}-{index}"
        if any(s.get("preset_key") == key or s["name"].strip().casefold() == name.casefold()
               for s in subjects):
            continue
        subjects.append({
            "id": next_id, "name": name, "credits": credits,
            "preset_key": key, "schema": schema, "is_cgpa_counted": schema != "EAA",
            "assessments": [{"id": i, "name": title, "weight": weight, "score": None}
                            for i, (title, weight) in enumerate(SCHEMAS[schema], start=1)],
        })
        next_id += 1
        added += 1
    return subjects, added


def split_tcp_cias(subjects):
    from copy import deepcopy

    subjects = deepcopy(subjects)
    changed = False
    copied_scores = False
    for subject in subjects:
        if subject.get("schema") != "TCP":
            continue
        assessments = subject["assessments"]
        for index, assessment in enumerate(assessments):
            if assessment["name"] != "CIA 1 & CIA 2 (Combined)":
                continue
            second = dict(assessment)
            second["id"] = max(a["id"] for a in assessments) + 1
            second["name"] = "CIA 2"
            second["weight"] = assessment["weight"] / 2
            assessment["name"] = "CIA 1"
            assessment["weight"] = second["weight"]
            assessments.insert(index + 1, second)
            changed = True
            copied_scores = copied_scores or assessment["score"] is not None
            break
    return subjects, changed, copied_scores
