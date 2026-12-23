import csv
import io
import os
import secrets
from math import isfinite
from pathlib import Path
from storage import SQLiteSessions
from semester_presets import COURSES, CURRICULA, add_courses, split_tcp_cias
from calculations.weighted_average import parse_score, assessment_plan

from flask import Flask, render_template, request, redirect, url_for, session, abort, Response
from calculations.gpa import GRADING_SCALE, validate_scale, semester_summary

app = Flask(__name__)

app.secret_key = os.environ.get("SECRET_KEY") or secrets.token_hex(32)
app.config["DATABASE"] = os.environ.get("GPA_DATABASE", str(Path(app.instance_path) / "gpa.sqlite3"))
app.session_interface = SQLiteSessions()
 
app.config["CSRF_ENABLED"] = True


@app.context_processor
def form_helpers():
    def csrf_token():
        if "csrf_token" not in session:
            session["csrf_token"] = secrets.token_hex(32)
        return session["csrf_token"]
    return {"csrf_token": csrf_token}


@app.before_request
def check_request():
    if request.method == "POST" and app.config["CSRF_ENABLED"]:
        token = request.form.get("csrf_token", "")
        if not token or not secrets.compare_digest(token, session.get("csrf_token", "")):
            abort(400, description="This form expired. Go back to the calculator and try again.")
    if request.endpoint != "static":
        subjects, changed, copied_scores = split_tcp_cias(session.get("subjects", []))
        if changed:
            session["subjects"] = subjects
            invalidate_results()
            if copied_scores:
                session["notice"] = "Combined CIA scores were copied to CIA 1 and CIA 2. Update them with your individual marks."
    arguments = request.view_args or {}
    if "subject_id" in arguments:
        subject = next((s for s in session.get("subjects", [])
                        if s["id"] == arguments["subject_id"]), None)
        if subject is None:
            abort(404, description="That subject no longer exists.")
        if "assessment_id" in arguments and not any(
                a["id"] == arguments["assessment_id"] for a in subject["assessments"]):
            abort(404, description="That assessment no longer exists.")


@app.after_request
def private_response(response):
    if request.endpoint != "static":
        response.headers["Cache-Control"] = "no-store"
    return response


@app.errorhandler(400)
@app.errorhandler(404)
def request_error(error):
    return render_template("error.html", message=error.description, code=error.code), error.code


def invalidate_results():
    session.pop("results", None)
    session.pop("summary", None)
    session.pop("notice", None)
    session.pop("error", None) 

@app.route("/", methods=["GET"])

def home():
    plans = {}
    for subject in session.get("subjects", []):
        if not subject.get("is_cgpa_counted", True):
            continue
        try:
            plans[subject["id"]] = assessment_plan(
                subject["assessments"], subject.get("target", session.get("target", 81)),
                session.get("pending_score", 81))
        except ValueError as error:
            plans[subject["id"]] = {"error": str(error)}
    return render_template(
        "index.html",
        curricula=CURRICULA,
        subjects=session.get("subjects", []),
        plans=plans,
        target=session.get("target", 81),
        results=session.get("results", {}),
        summary=session.get("summary"),
        scale=session.get("scale", GRADING_SCALE),
        pending_score=session.get("pending_score", 81),
        target_gpa=session.get("target_gpa", 9),
    )


@app.route("/set-target", methods=["POST"])
def set_target():

    try:
        target = float(request.form["target"])

        if not 0 <= target <= 100:
            raise ValueError

        session["target"] = target
        invalidate_results()
        
    except (ValueError, KeyError):
        session["error"] = "Target must be between 0 and 100."

    
    return redirect(url_for("home"))
    

@app.post("/subject-target/<int:subject_id>")
def subject_target(subject_id):
    try:
        value = request.form.get("target", "").strip()
        target = float(value) if value else None
        if target is not None and not 0 <= target <= 100:
            raise ValueError
    except ValueError:
        session["error"] = "Subject target must be between 0 and 100."
    else:
        subjects = session.get("subjects", [])
        subject = next(s for s in subjects if s["id"] == subject_id)
        if target is None:
            subject.pop("target", None)
        else:
            subject["target"] = target
        session["subjects"] = subjects
        invalidate_results()
    return redirect(url_for("home"))


@app.post("/semester")
def add_semester():
    program = request.form.get("program")
    semester = request.form.get("semester", type=int)
    if program not in CURRICULA or semester is None or not 1 <= semester <= 8:
        session["error"] = "Choose a curriculum and semester."
        return redirect(url_for("home"))
    curriculum = CURRICULA[program]
    courses = curriculum["semesters"][semester - 1]
    return load_preset(program, semester, courses, curriculum["label"])


@app.post("/semester-1")
def semester_one():
    return load_preset("it25", 1, COURSES, CURRICULA["it25"]["label"])


def load_preset(program, semester, courses, label):
    preset = {"program": program, "semester": semester}
    revision = CURRICULA[program].get("revisions", {}).get(str(semester))
    if revision:
        preset["revision"] = revision
    current = session.get("subjects", [])
    previous = session.get("preset")
    same = previous == preset
    prefix = f"snu-{program}-sem{semester}"
    if program == "it25" and semester == 1:
        # Keep the original shortcut's subject keys and saved edits.
        prefix = "snu-it-sem1"
        if previous is None:
            same = any(s.get("preset_key", "").startswith(prefix + "-") for s in current)
        elif previous.get("program") == "it":
            same = True
    subjects, added = add_courses(current if same else [], courses, prefix)
    session["subjects"] = subjects
    session["preset"] = preset
    invalidate_results()
    if same:
        session["notice"] = (f"Added {added} missing courses. Existing scores were kept."
                             if added else "All courses are already added. Your scores were kept.")
    else:
        session["notice"] = f"Loaded {label}, semester {semester} with {added} courses and blank marks."
    return redirect(url_for("home"))


@app.route("/add-subject", methods=["POST"])
def add_subject():
    name = request.form.get("subject", "").strip()
    credits = request.form.get("credits", type=float)

    if not name:
        session["error"] = "Subject name is required."
        return redirect(url_for("home"))

    if credits is None or not isfinite(credits) or credits <= 0:
        session["error"] = "Credits must be greater than zero."
        return redirect(url_for("home"))

    subjects = session.get("subjects", [])

    new_subject = {
        "id": max((s["id"] for s in subjects), default=0) + 1,
        "name": name,
        "credits": credits,
        "assessments": []
    }

    subjects.append(new_subject)
    session["subjects"] = subjects

    invalidate_results()
    return redirect("/")


@app.route("/delete-subject/<int:subject_id>", methods=["POST"])
def delete_subject(subject_id):

    subjects = session.get("subjects", [])

    subjects = [
        s for s in subjects
        if s["id"] != subject_id
    ]

    session["subjects"] = subjects

    invalidate_results()
    
    return redirect(url_for("home"))


@app.route("/add-assessment/<int:subject_id>", methods=["POST"])
def add_assessment(subject_id):

    subjects = session.get("subjects", [])

    for subject in subjects:

        if subject["id"] == subject_id:

            name = request.form.get("assessment", "").strip()

            if not name:
                session["error"] = "Assessment name is required."
                return redirect(url_for("home"))

            assessments = subject["assessments"]

            new_id = max(
                (a["id"] for a in assessments),
                default=0
            ) + 1

            assessments.append({
                "id": new_id,
                "name": name,
                "weight": 0,
                "score": None
            })

            break

    session["subjects"] = subjects
    invalidate_results()

    return redirect(url_for("home"))


@app.route("/delete-assessment/<int:subject_id>/<int:assessment_id>", methods=["POST"])
def delete_assessment(subject_id, assessment_id):

    subjects = session.get("subjects", [])

    for subject in subjects:

        if subject["id"] == subject_id:

            subject["assessments"] = [
                a for a in subject["assessments"]
                if a["id"] != assessment_id
            ]

            break

    session["subjects"] = subjects
    invalidate_results()
    

    return redirect(url_for("home"))


@app.route("/update-assessment/<int:subject_id>/<int:assessment_id>", methods=["POST"])
def update_assessment(subject_id, assessment_id):

    subjects = session.get("subjects", [])

    try:
        weight = float(request.form["weight"])

        score_input = request.form.get("score", "").strip()

        total_input = request.form.get("max_marks", "").strip()
        score = parse_score(score_input, total_input)
        max_marks = float(total_input) if total_input else None
        if "/" in score_input:
            max_marks = float(score_input.split("/")[1].strip())
        if max_marks is not None and (not isfinite(max_marks) or max_marks <= 0):
            raise ValueError("Total marks must be greater than zero.")

        if not 0 <= weight <= 100:
            raise ValueError("Weight must be between 0 and 100.")

        if score is not None and not 0 <= score <= 100:
            raise ValueError("Score must be between 0 and 100.")

        for subject in subjects:

            if subject["id"] == subject_id:

                for assessment in subject["assessments"]:

                    if assessment["id"] == assessment_id:

                        name = request.form.get("assessment", assessment["name"]).strip()
                        if not name:
                            raise ValueError("Assessment name is required.")
                        assessment["name"] = name
                        assessment["weight"] = weight
                        assessment["score"] = score
                        assessment["score_input"] = score_input
                        if "max_marks" in request.form or "/" in score_input:
                            assessment["max_marks"] = max_marks

        session["subjects"] = subjects
        invalidate_results()
        
    except (ValueError, KeyError) as error:
        session["error"] = str(error) if isinstance(error, ValueError) else "Weight is required."

    return redirect(url_for("home"))


@app.route("/calculate", methods=["POST"])
def calculate():
    invalidate_results()
    try:
        summary = semester_summary(
            session.get("subjects", []), session.get("target", 81),
            session.get("pending_score", 81), session.get("scale", GRADING_SCALE)
        )
    except ValueError as error:
        session["error"] = str(error)
    else:
        session["results"] = summary["results"]
        session["summary"] = summary
    return redirect(url_for("home"))


@app.post("/settings")
def settings():
    try:
        pending_score = float(request.form["pending_score"])
        target_gpa = float(request.form["target_gpa"])
        if not 0 <= pending_score <= 100:
            raise ValueError("Pending assessment score must be between 0 and 100.")
        scale = []
        for line in request.form["scale"].splitlines():
            if line.strip():
                parts = line.split(",")
                if len(parts) != 3:
                    raise ValueError("Use minimum percentage, grade, points on each line.")
                scale.append(parts)
        scale = validate_scale(scale)
        if not 0 <= target_gpa <= scale[0][2]:
            raise ValueError("Target GPA must fit your grading scale.")
    except (ValueError, KeyError) as error:
        session["error"] = str(error) or "Check your settings."
    else:
        session.update(scale=scale, pending_score=pending_score, target_gpa=target_gpa)
        invalidate_results()
    return redirect(url_for("home"))


@app.post("/update-subject/<int:subject_id>")
def update_subject(subject_id):
    subjects = session.get("subjects", [])
    subject = next((s for s in subjects if s["id"] == subject_id), None)
    if subject is None:
        abort(404)
    name = request.form.get("subject", "").strip()
    credits = request.form.get("credits", type=float)
    if not name or credits is None or not isfinite(credits) or credits <= 0:
        session["error"] = "Use a subject name and credits greater than zero."
    else:
        subject.update(name=name, credits=credits)
        session["subjects"] = subjects
        invalidate_results()
    return redirect(url_for("home"))


@app.get("/export")
def export():
    subjects = session.get("subjects", [])
    if not subjects:
        session["error"] = "Add subjects before exporting."
        return redirect(url_for("home"))
    try:
        summary = semester_summary(subjects, session.get("target", 81),
                                   session.get("pending_score", 81), session.get("scale", GRADING_SCALE))
    except ValueError as error:
        session["error"] = str(error)
        return redirect(url_for("home"))
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["Subject", "Credits", "Status", "Percentage", "Grade", "Grade points",
                     "Target percentage", "Required pending average", "Maximum percentage"])
    for subject in subjects:
        result = summary["results"][str(subject["id"])]
        name = subject["name"]
        grade = result["grade"]
        if name.lstrip().startswith(("=", "+", "-", "@")):
            name = "'" + name
        if grade.lstrip().startswith(("=", "+", "-", "@")):
            grade = "'" + grade
        writer.writerow([name, subject["credits"], "Excluded from GPA" if result["status"] == "excluded" else ("Final" if result["final"] else "Projected"),
                         result["percentage"], grade, result["points"], result["target"],
                         result["required_marks"], result["maximum_possible"]])
    writer.writerow([])
    writer.writerow(["GPA for fully graded subjects", summary["gpa"]])
    writer.writerow(["Projected semester GPA", summary["projected_gpa"]])
    writer.writerow(["Maximum possible GPA", summary["maximum_gpa"]])
    writer.writerow(["Expected pending score (%)", session.get("pending_score", 81)])
    writer.writerow(["Target GPA", session.get("target_gpa", 9)])
    return Response(output.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": "attachment; filename=gpa-results.csv"})


@app.route("/clear", methods=["POST"])
def clear():

    session.clear()

    return redirect(url_for("home"))


if __name__ == "__main__":
    app.run()
