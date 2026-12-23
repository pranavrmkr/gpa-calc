(function (root) {
    "use strict";

    const DEFAULT_SCHEMAS = {
        THEORY: [["CIA 1", 10], ["CIA 2", 10], ["Mid-Semester Exam", 30], ["End-Semester Exam", 50]],
        TCP: [
            ["CIA 1", 5],
            ["CIA 2", 5],
            ["Mid-Semester Exam (Theory)", 20],
            ["End-Semester Exam (Practical)", 40],
            ["End-Semester Exam (Theory)", 30],
        ],
        PRACTICAL: [["Internal Continuous Assessments", 80], ["End-Semester Exam", 20]],
        EAA: [],
    };

    const DEFAULT_COURSES = [
        ["Mathematics I", 4, "THEORY"],
        ["Electrical and Electronics Essentials for IT", 2, "THEORY"],
        ["Communicative English", 3, "TCP"],
        ["Computational Thinking and Problem Solving with Python", 3, "TCP"],
        ["Introduction to Web Programming", 3, "TCP"],
        ["Professional Ethics and Human Values", 2, "THEORY"],
        ["Open-Source Tools and Prompt Engineering", 2, "PRACTICAL"],
        ["Extra Academic Activity 1", 1, "EAA"],
        ["Introduction to ARVR", 2, "PRACTICAL"],
    ];

    const DEFAULT_GRADING_SCALE = [
        [91, "O", 10],
        [81, "A+", 9],
        [71, "A", 8],
        [61, "B+", 7],
        [51, "B", 6],
        [50, "C", 5],
        [0, "F", 0],
    ];

    const STORAGE_KEY = "snu_gpa_calculator_state_v1";

    function getDefaults() {
        const injected = root.__GPA_DEFAULTS__ || {};
        return {
            schemas: injected.schemas || DEFAULT_SCHEMAS,
            courses: injected.courses || DEFAULT_COURSES,
            curricula: injected.curricula || {},
            scale: injected.gradingScale || DEFAULT_GRADING_SCALE,
        };
    }

    function round2(value) {
        return Math.round((value + Number.EPSILON) * 100) / 100;
    }

    function parseStrictNumber(raw) {
        const text = String(raw ?? "").trim();
        if (!text) return null;
        const value = Number(text);
        if (!Number.isFinite(value)) return NaN;
        return value;
    }

    function parseScore(value, totalMarks = "") {
        const trimmed = String(value ?? "").trim();
        if (!trimmed) return null;
        if (totalMarks && !trimmed.includes("/")) return parseScore(trimmed + "/" + totalMarks);
        const message =
            "Enter a percentage from 0 to 100 or marks like 14/20. Total marks must be positive and earned marks cannot exceed the total.";
        if (trimmed.includes("/")) {
            const parts = trimmed.split("/");
            if (parts.length !== 2) throw new Error(message);
            const earned = parseStrictNumber(parts[0]);
            const total = parseStrictNumber(parts[1]);
            if (
                earned === null ||
                total === null ||
                !Number.isFinite(earned) ||
                !Number.isFinite(total) ||
                total <= 0 ||
                earned < 0 ||
                earned > total
            ) {
                throw new Error(message);
            }
            return (earned / total) * 100;
        }
        const score = parseStrictNumber(trimmed);
        if (score === null || !Number.isFinite(score) || score < 0 || score > 100) {
            throw new Error(message);
        }
        return score;
    }

    function validateScale(scale) {
        if (!Array.isArray(scale) || scale.length === 0) {
            throw new Error("Add at least one grade band.");
        }
        const cleaned = [];
        for (const row of scale) {
            if (!Array.isArray(row) || row.length !== 3) {
                throw new Error("Use minimum percentage, grade, points on each line.");
            }
            const minimum = parseStrictNumber(row[0]);
            const grade = String(row[1] ?? "").trim();
            const points = parseStrictNumber(row[2]);
            if (
                minimum === null ||
                points === null ||
                !Number.isFinite(minimum) ||
                minimum < 0 ||
                minimum > 100 ||
                !Number.isFinite(points) ||
                points < 0 ||
                points > 100 ||
                !grade
            ) {
                throw new Error("Use percentages and points between 0 and 100, and a grade name.");
            }
            cleaned.push([minimum, grade, points]);
        }
        cleaned.sort((a, b) => {
            if (b[0] !== a[0]) return b[0] - a[0];
            if (b[1] !== a[1]) return b[1].localeCompare(a[1]);
            return b[2] - a[2];
        });
        const uniqueCutoffs = new Set(cleaned.map(row => row[0]));
        if (cleaned[cleaned.length - 1][0] !== 0 || uniqueCutoffs.size !== cleaned.length) {
            throw new Error("Include a 0% band and use different percentage cutoffs.");
        }
        for (let i = 0; i < cleaned.length - 1; i++) {
            if (cleaned[i][2] < cleaned[i + 1][2]) {
                throw new Error("Higher percentage bands cannot have fewer points.");
            }
        }
        return cleaned;
    }

    function percentageToGrade(percentage, scale = null) {
        if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
            throw new Error("Percentage must be between 0 and 100.");
        }
        const roundedPercentage = Math.floor(percentage + 0.5);
        const validScale = validateScale(scale === null ? getDefaults().scale : scale);
        for (const [minimum, grade, points] of validScale) {
            if (roundedPercentage >= minimum) {
                return [grade, points];
            }
        }
        throw new Error("Include a 0% band and use different percentage cutoffs.");
    }

    function calculateGpa(subjects, scale = null) {
        let totalPoints = 0;
        let totalCredits = 0;
        for (const subject of subjects) {
            if (subject.is_cgpa_counted === false) continue;
            const credits = Number(subject.credits);
            const percentage = Number(subject.percentage);
            if (!Number.isFinite(credits) || credits <= 0) {
                throw new Error("Credits must be greater than zero.");
            }
            const [, points] = percentageToGrade(percentage, scale);
            totalPoints += points * credits;
            totalCredits += credits;
        }
        if (totalCredits === 0) return null;
        return round2(totalPoints / totalCredits);
    }

    function calculateRequiredMarks(assessments, target) {
        if (!Number.isFinite(target) || target < 0 || target > 100) {
            throw new Error("Target must be between 0 and 100.");
        }
        if (!Array.isArray(assessments) || assessments.length === 0) {
            throw new Error("At least one assessment is required.");
        }

        let totalWeight = 0;
        let completedScore = 0;
        let remainingWeight = 0;

        for (const assessment of assessments) {
            const weight = Number(assessment.weight);
            const score = assessment.score;
            if (!Number.isFinite(weight) || weight < 0 || weight > 100) {
                throw new Error("Assessment weight must be between 0 and 100.");
            }
            totalWeight += weight;
            if (score === null || score === undefined) {
                remainingWeight += weight;
            } else {
                const numericScore = Number(score);
                if (!Number.isFinite(numericScore) || numericScore < 0 || numericScore > 100) {
                    throw new Error("Assessment score must be between 0 and 100.");
                }
                completedScore += (numericScore * weight) / 100;
            }
        }

        if (Math.abs(totalWeight - 100) > 0.01) {
            throw new Error("Assessment weights must total 100%.");
        }

        const maximumPossible = completedScore + remainingWeight;
        let status;
        let requiredMarks;

        if (completedScore >= target) {
            status = "achieved";
            requiredMarks = 0;
        } else if (maximumPossible < target || remainingWeight === 0) {
            status = "impossible";
            requiredMarks = null;
        } else {
            status = "possible";
            requiredMarks = (target - completedScore) / (remainingWeight / 100);
        }

        return {
            status,
            target: round2(target),
            completed_contribution: round2(completedScore),
            remaining_weight: round2(remainingWeight),
            maximum_possible: round2(maximumPossible),
            required_marks: requiredMarks !== null ? round2(requiredMarks) : null,
        };
    }

    function assessmentPlan(assessments, target, pendingScore = 81) {
        const result = calculateRequiredMarks(assessments, target);
        const completed = assessments.reduce(
            (sum, a) => sum + (a.score !== null && a.score !== undefined ? (a.weight * a.score) / 100 : 0),
            0
        );
        const pending = assessments.filter(a => (a.score === null || a.score === undefined) && a.weight > 0);
        const rows = pending.map(assessment => {
            const otherContribution = pending.reduce(
                (sum, other) => (other === assessment ? sum : sum + (other.weight * pendingScore) / 100),
                0
            );
            let required = Math.max(0, (target - completed - otherContribution) / (assessment.weight / 100));
            const possible = required <= 100 + 1e-9;
            required = possible ? Math.min(required, 100) : null;
            const total = assessment.max_marks ?? null;
            return {
                id: assessment.id,
                name: assessment.name,
                possible,
                percentage: possible ? Math.ceil(required * 100 - 1e-9) / 100 : null,
                marks: possible && total ? Math.ceil(required * total - 1e-9) / 100 : null,
                total,
            };
        });
        result.assessments = rows;
        return result;
    }

    function semesterSummary(subjects, target = 81, pendingScore = 81, scale = null) {
        const results = {};
        const finalSubjects = [];
        const projectedSubjects = [];
        const maximumSubjects = [];
        const countedSubjects = subjects.filter(s => s.is_cgpa_counted !== false);

        for (const subject of subjects) {
            if (subject.is_cgpa_counted === false) {
                results[String(subject.id)] = {
                    status: "excluded",
                    percentage: null,
                    grade: "Pass",
                    points: 10,
                    final: true,
                    target: null,
                    required_marks: null,
                    maximum_possible: null,
                };
                continue;
            }
            let result;
            try {
                result = calculateRequiredMarks(subject.assessments, subject.target ?? target);
            } catch (error) {
                throw new Error(`${subject.name}: ${error.message}`);
            }
            const assessments = subject.assessments;
            const isFinal = !assessments.some(a => (a.score === null || a.score === undefined) && a.weight > 0);
            const percentage = assessments.reduce(
                (sum, a) => sum + (a.weight * (a.score === null || a.score === undefined ? pendingScore : a.score)) / 100,
                0
            );
            const [grade, points] = percentageToGrade(percentage, scale);
            Object.assign(result, {
                percentage: round2(percentage),
                grade,
                points,
                final: isFinal,
            });
            results[String(subject.id)] = result;
            projectedSubjects.push({ credits: subject.credits, percentage });
            const maximum = assessments.reduce(
                (sum, a) => sum + (a.weight * (a.score === null || a.score === undefined ? 100 : a.score)) / 100,
                0
            );
            maximumSubjects.push({ credits: subject.credits, percentage: maximum });
            if (isFinal) {
                finalSubjects.push({ credits: subject.credits, percentage });
            }
        }

        return {
            results,
            gpa: calculateGpa(finalSubjects, scale),
            projected_gpa: calculateGpa(projectedSubjects, scale),
            maximum_gpa: calculateGpa(maximumSubjects, scale),
            complete: countedSubjects.length > 0 && finalSubjects.length === countedSubjects.length,
        };
    }

    function addSemesterOne(subjects) {
        return addCourses(subjects, getDefaults().courses, "snu-it-sem1");
    }

    function addCourses(subjects, courses, prefix) {
        const { schemas } = getDefaults();
        const nextSubjects = JSON.parse(JSON.stringify(subjects));
        let nextId = nextSubjects.reduce((maxId, s) => Math.max(maxId, s.id), 0) + 1;
        let added = 0;
        courses.forEach(([name, credits, schema], idx) => {
            const index = idx + 1;
            const key = `${prefix}-${index}`;
            const exists = nextSubjects.some(
                s => s.preset_key === key || s.name.trim().toLowerCase() === name.toLowerCase()
            );
            if (exists) return;
            nextSubjects.push({
                id: nextId,
                name,
                credits,
                preset_key: key,
                schema,
                is_cgpa_counted: schema !== "EAA",
                assessments: (schemas[schema] || []).map(([title, weight], aIdx) => ({
                    id: aIdx + 1,
                    name: title,
                    weight,
                    score: null,
                })),
            });
            nextId += 1;
            added += 1;
        });
        return { subjects: nextSubjects, added };
    }

    function splitTcpCias(subjects) {
        const nextSubjects = JSON.parse(JSON.stringify(subjects));
        let changed = false;
        let copiedScores = false;
        for (const subject of nextSubjects) {
            if (subject.schema !== "TCP") continue;
            const assessments = subject.assessments || [];
            for (let i = 0; i < assessments.length; i++) {
                const assessment = assessments[i];
                if (assessment.name !== "CIA 1 & CIA 2 (Combined)") continue;
                const halfWeight = assessment.weight / 2;
                const second = Object.assign({}, assessment, {
                    id: assessments.reduce((m, a) => Math.max(m, a.id), 0) + 1,
                    name: "CIA 2",
                    weight: halfWeight,
                });
                assessment.name = "CIA 1";
                assessment.weight = halfWeight;
                assessments.splice(i + 1, 0, second);
                changed = true;
                copiedScores = copiedScores || (assessment.score !== null && assessment.score !== undefined);
                break;
            }
        }
        return { subjects: nextSubjects, changed, copiedScores };
    }

    function csvCell(value) {
        const text = value === null || value === undefined ? "" : String(value);
        if (/[",\r\n]/.test(text)) {
            return `"${text.replace(/"/g, '""')}"`;
        }
        return text;
    }

    function generateCsv(state) {
        const subjects = state.subjects || [];
        if (subjects.length === 0) {
            throw new Error("Add subjects before exporting.");
        }
        const target = state.target ?? 81;
        const pendingScore = state.pending_score ?? 81;
        const targetGpa = state.target_gpa ?? 9;
        const scale = state.scale || getDefaults().scale;
        const summary = semesterSummary(subjects, target, pendingScore, scale);

        const rows = [
            [
                "Subject",
                "Credits",
                "Status",
                "Percentage",
                "Grade",
                "Grade points",
                "Target percentage",
                "Required pending average",
                "Maximum percentage",
            ],
        ];
        for (const subject of subjects) {
            const result = summary.results[String(subject.id)];
            let name = subject.name;
            let grade = result.grade;
            if (/^[=+\-@]/.test(name.trimStart())) name = "'" + name;
            if (/^[=+\-@]/.test(grade.trimStart())) grade = "'" + grade;
            rows.push([
                name,
                subject.credits,
                result.status === "excluded" ? "Excluded from GPA" : result.final ? "Final" : "Projected",
                result.percentage,
                grade,
                result.points,
                result.target,
                result.required_marks,
                result.maximum_possible,
            ]);
        }
        rows.push([]);
        rows.push(["GPA for fully graded subjects", summary.gpa]);
        rows.push(["Projected semester GPA", summary.projected_gpa]);
        rows.push(["Maximum possible GPA", summary.maximum_gpa]);
        rows.push(["Expected pending score (%)", pendingScore]);
        rows.push(["Target GPA", targetGpa]);

        return rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
    }

    function createInitialState() {
        return {
            subjects: [],
            target: 81,
            pending_score: 81,
            target_gpa: 9,
            scale: getDefaults().scale.map(row => [...row]),
            results: null,
            summary: null,
            notice: null,
            error: null,
        };
    }

    function invalidateResults(state) {
        state.results = null;
        state.summary = null;
        state.notice = null;
        state.error = null;
    }

    function applyAction(state, action, formData) {
        const next = JSON.parse(JSON.stringify(state));

        if (action === "/semester" || action === "/semester-1") {
            const original = action === "/semester-1";
            const program = original ? "it25" : formData.get("program");
            const semester = original ? 1 : Number(formData.get("semester"));
            const defaults = getDefaults();
            const curriculum = defaults.curricula[program];
            const courses = original ? defaults.courses : curriculum?.semesters?.[semester - 1];
            if (!courses) {
                next.error = "Choose a curriculum and semester.";
                return { state: next, statusMessage: next.error, isError: true, clearDrafts: false };
            }
            const firstIT = program === "it25" && semester === 1;
            const prefix = firstIT ? "snu-it-sem1" : `snu-${program}-sem${semester}`;
            const revision = curriculum?.revisions?.[semester];
            const same = next.preset
                ? (firstIT && next.preset.program === "it") ||
                  (next.preset.program === program && next.preset.semester === semester &&
                   next.preset.revision === revision)
                : firstIT && next.subjects.some(s => s.preset_key?.startsWith("snu-it-sem1-"));
            const { subjects, added } = addCourses(same ? next.subjects : [], courses, prefix);
            next.subjects = subjects;
            next.preset = { program, semester, revision };
            invalidateResults(next);
            const label = original ? "Original IT" : curriculum.label;
            if (same) {
                next.notice = added
                    ? `Added ${added} missing courses. Existing scores were kept.`
                    : "All courses are already added. Your scores were kept.";
            } else {
                next.notice = `Loaded ${label}, semester ${semester} with ${added} courses and blank marks.`;
            }
            return { state: next, statusMessage: next.notice, isError: false, clearDrafts: !same };
        }

        if (action === "/set-target") {
            const raw = parseStrictNumber(formData.get("target"));
            if (raw === null || !Number.isFinite(raw) || raw < 0 || raw > 100) {
                next.error = "Target must be between 0 and 100.";
                return { state: next, statusMessage: next.error, isError: true, clearDrafts: false };
            }
            next.target = raw;
            invalidateResults(next);
            return { state: next, statusMessage: "Saved.", isError: false, clearDrafts: false };
        }

        const subjectTargetMatch = action.match(/^\/subject-target\/(\d+)$/);
        if (subjectTargetMatch) {
            const subjectId = Number(subjectTargetMatch[1]);
            const subject = (next.subjects || []).find(s => s.id === subjectId);
            if (!subject) throw new Error("That subject no longer exists.");
            const rawText = String(formData.get("target") ?? "").trim();
            const value = rawText ? parseStrictNumber(rawText) : null;
            if (value !== null && (!Number.isFinite(value) || value < 0 || value > 100)) {
                next.error = "Subject target must be between 0 and 100.";
                return { state: next, statusMessage: next.error, isError: true, clearDrafts: false };
            }
            if (value === null) {
                delete subject.target;
            } else {
                subject.target = value;
            }
            invalidateResults(next);
            return { state: next, statusMessage: "Saved.", isError: false, clearDrafts: false };
        }

        if (action === "/add-subject") {
            const name = String(formData.get("subject") ?? "").trim();
            const credits = parseStrictNumber(formData.get("credits"));
            if (!name) {
                next.error = "Subject name is required.";
                return { state: next, statusMessage: next.error, isError: true, clearDrafts: false };
            }
            if (credits === null || !Number.isFinite(credits) || credits <= 0) {
                next.error = "Credits must be greater than zero.";
                return { state: next, statusMessage: next.error, isError: true, clearDrafts: false };
            }
            const subjects = next.subjects || [];
            const newId = subjects.reduce((m, s) => Math.max(m, s.id), 0) + 1;
            subjects.push({ id: newId, name, credits, assessments: [] });
            next.subjects = subjects;
            invalidateResults(next);
            return { state: next, statusMessage: "Saved.", isError: false, clearDrafts: false, openSubjectId: newId };
        }

        const updateSubjectMatch = action.match(/^\/update-subject\/(\d+)$/);
        if (updateSubjectMatch) {
            const subjectId = Number(updateSubjectMatch[1]);
            const subject = (next.subjects || []).find(s => s.id === subjectId);
            if (!subject) throw new Error("That subject no longer exists.");
            const name = String(formData.get("subject") ?? "").trim();
            const credits = parseStrictNumber(formData.get("credits"));
            if (!name || credits === null || !Number.isFinite(credits) || credits <= 0) {
                next.error = "Use a subject name and credits greater than zero.";
                return { state: next, statusMessage: next.error, isError: true, clearDrafts: false };
            }
            subject.name = name;
            subject.credits = credits;
            invalidateResults(next);
            return { state: next, statusMessage: "Saved.", isError: false, clearDrafts: false };
        }

        const deleteSubjectMatch = action.match(/^\/delete-subject\/(\d+)$/);
        if (deleteSubjectMatch) {
            const subjectId = Number(deleteSubjectMatch[1]);
            const exists = (next.subjects || []).some(s => s.id === subjectId);
            if (!exists) throw new Error("That subject no longer exists.");
            next.subjects = next.subjects.filter(s => s.id !== subjectId);
            invalidateResults(next);
            return { state: next, statusMessage: "Deleted.", isError: false, clearDrafts: false };
        }

        const addAssessmentMatch = action.match(/^\/add-assessment\/(\d+)$/);
        if (addAssessmentMatch) {
            const subjectId = Number(addAssessmentMatch[1]);
            const subject = (next.subjects || []).find(s => s.id === subjectId);
            if (!subject) throw new Error("That subject no longer exists.");
            const name = String(formData.get("assessment") ?? "").trim();
            if (!name) {
                next.error = "Assessment name is required.";
                return { state: next, statusMessage: next.error, isError: true, clearDrafts: false };
            }
            const newId = subject.assessments.reduce((m, a) => Math.max(m, a.id), 0) + 1;
            subject.assessments.push({ id: newId, name, weight: 0, score: null });
            invalidateResults(next);
            return { state: next, statusMessage: "Saved.", isError: false, clearDrafts: false };
        }

        const deleteAssessmentMatch = action.match(/^\/delete-assessment\/(\d+)\/(\d+)$/);
        if (deleteAssessmentMatch) {
            const subjectId = Number(deleteAssessmentMatch[1]);
            const assessmentId = Number(deleteAssessmentMatch[2]);
            const subject = (next.subjects || []).find(s => s.id === subjectId);
            if (!subject) throw new Error("That subject no longer exists.");
            const exists = subject.assessments.some(a => a.id === assessmentId);
            if (!exists) throw new Error("That assessment no longer exists.");
            subject.assessments = subject.assessments.filter(a => a.id !== assessmentId);
            invalidateResults(next);
            return { state: next, statusMessage: "Deleted.", isError: false, clearDrafts: false };
        }

        const updateAssessmentMatch = action.match(/^\/update-assessment\/(\d+)\/(\d+)$/);
        if (updateAssessmentMatch) {
            const subjectId = Number(updateAssessmentMatch[1]);
            const assessmentId = Number(updateAssessmentMatch[2]);
            const subject = (next.subjects || []).find(s => s.id === subjectId);
            if (!subject) throw new Error("That subject no longer exists.");
            const assessment = subject.assessments.find(a => a.id === assessmentId);
            if (!assessment) throw new Error("That assessment no longer exists.");

            try {
                const weightRaw = formData.get("weight");
                if (weightRaw === null || String(weightRaw).trim() === "") {
                    throw new Error("Weight is required.");
                }
                const weight = parseStrictNumber(weightRaw);
                if (weight === null || !Number.isFinite(weight) || weight < 0 || weight > 100) {
                    throw new Error("Weight must be between 0 and 100.");
                }
                const scoreInput = String(formData.get("score") ?? "").trim();
                const totalInput = String(formData.get("max_marks") ?? "").trim();
                const score = parseScore(scoreInput, totalInput);
                let maxMarks = totalInput ? parseStrictNumber(totalInput) : null;
                if (scoreInput.includes("/")) {
                    maxMarks = parseStrictNumber(scoreInput.split("/")[1]);
                }
                if (maxMarks !== null && (!Number.isFinite(maxMarks) || maxMarks <= 0)) {
                    throw new Error("Total marks must be greater than zero.");
                }
                const name = String(formData.get("assessment") ?? assessment.name).trim();
                if (!name) {
                    throw new Error("Assessment name is required.");
                }

                assessment.name = name;
                assessment.weight = weight;
                assessment.score = score;
                assessment.score_input = scoreInput;
                if (formData.has("max_marks") || scoreInput.includes("/")) {
                    assessment.max_marks = maxMarks;
                }
                invalidateResults(next);
                return { state: next, statusMessage: "Saved.", isError: false, clearDrafts: false };
            } catch (error) {
                next.error = error.message;
                return { state: next, statusMessage: next.error, isError: true, clearDrafts: false };
            }
        }

        if (action === "/calculate") {
            invalidateResults(next);
            try {
                const summary = semesterSummary(
                    next.subjects || [],
                    next.target ?? 81,
                    next.pending_score ?? 81,
                    next.scale || getDefaults().scale
                );
                next.results = summary.results;
                next.summary = summary;
                return { state: next, statusMessage: "GPA updated.", isError: false, clearDrafts: false };
            } catch (error) {
                next.error = error.message;
                return { state: next, statusMessage: next.error, isError: true, clearDrafts: false };
            }
        }

        if (action === "/settings") {
            try {
                const pendingScore = parseStrictNumber(formData.get("pending_score"));
                const targetGpa = parseStrictNumber(formData.get("target_gpa"));
                if (pendingScore === null || !Number.isFinite(pendingScore) || pendingScore < 0 || pendingScore > 100) {
                    throw new Error("Pending assessment score must be between 0 and 100.");
                }
                if (targetGpa === null || !Number.isFinite(targetGpa)) {
                    throw new Error("Check your settings.");
                }
                const scaleLines = String(formData.get("scale") ?? "").split(/\r?\n/);
                const rawScale = [];
                for (const line of scaleLines) {
                    if (line.trim()) {
                        const parts = line.split(",");
                        if (parts.length !== 3) {
                            throw new Error("Use minimum percentage, grade, points on each line.");
                        }
                        rawScale.push(parts);
                    }
                }
                const scale = validateScale(rawScale);
                if (targetGpa < 0 || targetGpa > scale[0][2]) {
                    throw new Error("Target GPA must fit your grading scale.");
                }
                next.scale = scale;
                next.pending_score = pendingScore;
                next.target_gpa = targetGpa;
                invalidateResults(next);
                return { state: next, statusMessage: "Saved.", isError: false, clearDrafts: false };
            } catch (error) {
                next.error = error.message || "Check your settings.";
                return { state: next, statusMessage: next.error, isError: true, clearDrafts: false };
            }
        }

        if (action === "/clear") {
            return {
                state: createInitialState(),
                statusMessage: "Saved.",
                isError: false,
                clearDrafts: true,
            };
        }

        throw new Error("Unknown action.");
    }

    function escapeHtml(value) {
        return String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function renderCalculatorHtml(state) {
        const subjects = state.subjects || [];
        const target = state.target ?? 81;
        const pendingScore = state.pending_score ?? 81;
        const targetGpa = state.target_gpa ?? 9;
        const scale = state.scale || getDefaults().scale;
        const results = state.results || {};
        const summary = state.summary || null;

        const feedbackHtml = [
            state.error ? `<div class="error-card" role="alert">${escapeHtml(state.error)}</div>` : "",
            state.notice ? `<div class="notice-card" role="status">${escapeHtml(state.notice)}</div>` : "",
        ].join("");

        function renderPlanner(subject) {
            let plan;
            try {
                plan = assessmentPlan(subject.assessments, subject.target ?? target, pendingScore);
            } catch (error) {
                plan = { error: error.message };
            }
            const header = `<section class="planner" id="target-${subject.id}" aria-label="Target planner for ${escapeHtml(subject.name)}">
                    <div class="help-heading">
                        <h3>Target planner</h3>
                        <details class="hint" id="goal-help-${subject.id}">
                            <summary>How it works</summary>
                            <div class="bubble">
                                <p>Enter the final percentage you want for this subject and choose <strong>Update target</strong>. Clear the field and update to use the default of ${target}%.</p>
                                <p>Enter each score below. Marks save automatically. The planner uses the remaining assessment weights to show the average you need. Open the breakdown to check one exam at a time.</p>
                            </div>
                        </details>
                    </div>
                    <form action="/subject-target/${subject.id}" method="POST" class="goal-form">
                        <label>Final target (%)<input type="number" inputmode="decimal" name="target" min="0" max="100" step="0.01" value="${escapeHtml(subject.target ?? "")}" placeholder="Default ${target}%"></label>
                        <button class="primary-button" aria-label="Update target for ${escapeHtml(subject.name)}">Update target</button>
                    </form>
                    <p class="draft-note" role="status">This plan uses the last saved scores and target.</p>
                    <div class="plan-output">`;
            if (plan.error) {
                return `${header}<p class="muted">${escapeHtml(plan.error)}</p></div></section>`;
            }
            const status = plan.status === "achieved"
                ? `<p class="success-text">You’ve reached your ${plan.target}% target.</p>`
                : plan.status === "impossible"
                    ? `<p class="inline-error">Your ${plan.target}% target is out of reach. The highest possible score is <strong>${plan.maximum_possible}%</strong>.</p>`
                    : `<p>For a final score of <strong>${plan.target}%</strong>, you need a weighted average of <strong>${plan.required_marks}%</strong> on the remaining assessments.</p>`;

            const tableHtml =
                plan.assessments && plan.assessments.length
                    ? `<div class="table-wrap"><table><caption>Marks needed in each pending assessment</caption><thead><tr><th scope="col">Assessment</th><th scope="col">Goal %</th><th scope="col">Marks</th></tr></thead><tbody>
                      ${plan.assessments
                          .map(row => {
                              if (row.possible) {
                                  const marksText = row.total
                                      ? `${row.marks} / ${row.total}`
                                      : `<a href="#assessment-${subject.id}-${row.id}" data-tab="subjects" data-total-for="assessment-${subject.id}-${row.id}" aria-label="Add total marks for ${escapeHtml(row.name)} in ${escapeHtml(subject.name)}">Add total</a>`;
                                  return `<tr><td>${escapeHtml(row.name)}</td><td>${row.percentage}%</td><td>${marksText}</td></tr>`;
                              }
                              return `<tr><td>${escapeHtml(row.name)}</td><td colspan="2">Not possible with the other pending scores at ${pendingScore}%</td></tr>`;
                          })
                          .join("")}
                      </tbody></table></div>`
                    : "<p>No pending assessments with a positive weight.</p>";

            return `${header}
                    ${status}
                    <details class="breakdown" id="breakdown-${subject.id}">
                        <summary>View assessment breakdown</summary>
                        <p>Already earned <strong>${plan.completed_contribution}%</strong> · Maximum possible <strong>${plan.maximum_possible}%</strong></p>
                        ${plan.assessments.length > 1 ? `<p class="muted">Each row assumes you score ${pendingScore}% on every other pending assessment. Change that estimate in Settings.</p>` : ""}
                        ${tableHtml}
                    </details>
                    </div>
                </section>`;
        }

        const subjectCardsHtml = subjects.length
            ? subjects
                  .map((subject, idx) => {
                      const isCounted = subject.is_cgpa_counted !== false;
                      const totalWeight = round2((subject.assessments || []).reduce((s, a) => s + Number(a.weight || 0), 0));
                      const assessmentsHtml = isCounted
                          ? (subject.assessments.length
                                ? subject.assessments
                                      .map(assessment => {
                                          const scoreVal =
                                              assessment.score_input !== undefined
                                                  ? assessment.score_input
                                                  : assessment.score !== null && assessment.score !== undefined
                                                    ? assessment.score
                                                    : "";
                                          const maxMarksVal =
                                              assessment.max_marks !== null && assessment.max_marks !== undefined
                                                  ? assessment.max_marks
                                                  : "";
                                          const pctHtml =
                                              assessment.score !== null && assessment.score !== undefined
                                                  ? `Score ${round2(assessment.score)}%`
                                                  : "";
                                          return `
                <div class="assessment-row" role="group" aria-label="${escapeHtml(assessment.name)} in ${escapeHtml(subject.name)}" id="assessment-${subject.id}-${assessment.id}">
                    <form action="/update-assessment/${subject.id}/${assessment.id}" method="POST" class="assessment-form">
                        <label class="grow">Assessment<input name="assessment" value="${escapeHtml(assessment.name)}" required></label>
                        <label>Weight %<input type="number" inputmode="decimal" name="weight" min="0" max="100" step="0.01" value="${escapeHtml(assessment.weight)}" required></label>
                        <label>Score or marks<input type="text" name="score" inputmode="decimal" autocomplete="off" placeholder="15 or 15/20" value="${escapeHtml(scoreVal)}"></label>
                        <label>Total marks<input type="number" inputmode="decimal" name="max_marks" min="0.01" step="any" placeholder="e.g. 20" value="${escapeHtml(maxMarksVal)}"></label>
                        <span class="score-percentage" role="status">${pctHtml}</span>
                    </form>
                    <form action="/delete-assessment/${subject.id}/${assessment.id}" method="POST"><button class="delete-button" aria-label="Delete ${escapeHtml(assessment.name)} in ${escapeHtml(subject.name)}">Delete</button></form>
                </div>`;
                                      })
                                      .join("")
                                : "<p>No assessments added.</p>") +
                            `
                <form action="/add-assessment/${subject.id}" method="POST" class="form-row">
                    <label class="grow">New assessment<input name="assessment" placeholder="Assessment name" required></label>
                    <button class="secondary-button" aria-label="+ Add Assessment for ${escapeHtml(subject.name)}">+ Add Assessment</button>
                </form>`
                          : "<p>Non-CGPA activity / Pass / 10 points. This credit is excluded from GPA.</p>";

                      return `
        <details class="card subject-card" id="subject-${subject.id}" ${idx === 0 ? "open" : ""}>
            <summary><span>${escapeHtml(subject.name)}</span><span class="muted">${escapeHtml(subject.credits)} credits${!isCounted ? " / Non-CGPA" : ""}</span></summary>
            <details class="subject-edit" id="edit-subject-${subject.id}">
            <summary>Edit subject</summary>
            <div class="subject-tools">
                <form action="/update-subject/${subject.id}" method="POST" class="form-row grow">
                    <label class="grow">Subject name<input name="subject" value="${escapeHtml(subject.name)}" required></label>
                    <label>Credits<input type="number" inputmode="decimal" name="credits" min="0.01" step="any" value="${escapeHtml(subject.credits)}" required></label>
                    <button class="secondary-button" aria-label="Save Subject for ${escapeHtml(subject.name)}">Save Subject</button>
                </form>
                <form action="/delete-subject/${subject.id}" method="POST"><button class="delete-button" aria-label="Delete Subject for ${escapeHtml(subject.name)}">Delete Subject</button></form>
            </div>
            </details>
            ${isCounted ? `${renderPlanner(subject)}
                <div class="help-heading marks-heading">
                    <h3>Assessments</h3>
                    <details class="hint" id="marks-help-${subject.id}">
                        <summary>How to enter marks</summary>
                        <div class="bubble">
                            <p>For <strong>15 out of 20</strong>, enter <strong>15</strong> in Score or marks and <strong>20</strong> in Total marks. You can also type <strong>15/20</strong>. Both entries give you 75%.</p>
                            <p>For a percentage, leave Total marks blank. For a pending exam, enter only its total to see the marks you need. A score of zero counts as completed.</p>
                        </div>
                    </details>
                </div>
                <p class="muted weight-total">Marks save automatically. Total weight: ${totalWeight}% / 100%</p>` : ""}
            ${assessmentsHtml}
        </details>`;
                  })
                  .join("")
            : '<div class="empty-state">Add a semester or create a subject to get started.</div>';

        let gpaContentHtml;
        if (summary && results && Object.keys(results).length > 0) {
            let targetComparison;
            if (summary.maximum_gpa !== null && summary.maximum_gpa < targetGpa) {
                targetComparison = "This target is unreachable with the current scores.";
            } else if (summary.projected_gpa !== null && summary.projected_gpa >= targetGpa) {
                targetComparison = "Your projection meets the target.";
            } else if (summary.projected_gpa !== null) {
                targetComparison = "Your projection is below the target. Try a higher pending score in Settings.";
            } else {
                targetComparison = "Add GPA-counted subjects to calculate a semester GPA.";
            }

            const resultItemsHtml = subjects
                .map(subject => {
                    const result = results[String(subject.id)];
                    if (!result) return "";
                    if (result.status === "excluded") {
                        return `<article class="card result-item"><h3>${escapeHtml(subject.name)}</h3><p>Pass / 10 points / Excluded from GPA</p></article>`;
                    }
                    let reqText;
                    if (result.status === "possible") {
                        reqText = `<p>Required average on remaining assessments: <strong>${result.required_marks}%</strong></p>`;
                    } else if (result.status === "achieved") {
                        reqText = "<p>Target already achieved.</p>";
                    } else {
                        reqText = "<p>Target is mathematically unreachable.</p>";
                    }
                    return `<article class="card result-item"><h3>${escapeHtml(subject.name)}</h3>
                        <p>${result.final ? "Final" : "Projected"} percentage: ${result.percentage}%</p>
                        <p>Grade: ${escapeHtml(result.grade)} / Grade points: ${result.points}</p>
                        <p>Target: ${result.target}%</p>
                        <p>Completed contribution: ${result.completed_contribution}%</p>
                        <p>Remaining weight: ${result.remaining_weight}%</p>
                        <p>Maximum possible percentage: ${result.maximum_possible}%</p>
                        ${reqText}</article>`;
                })
                .join("");

            gpaContentHtml = `
            <section class="card results-card">
                <div class="section-heading"><h3>Your semester</h3><a href="#export" id="export-csv" download="gpa-results.csv">Download CSV</a></div>
                <div class="gpa-grid">
                    <p class="gpa-metric">${summary.complete ? "Semester GPA" : "GPA for fully graded subjects"}: ${summary.gpa !== null ? summary.gpa : "No fully graded subjects yet"}</p>
                    <p class="gpa-metric">Projected semester GPA: ${summary.projected_gpa !== null ? summary.projected_gpa : "Not available"}</p>
                    <p class="gpa-metric">Maximum possible GPA: ${summary.maximum_gpa !== null ? summary.maximum_gpa : "Not available"}</p>
                </div>
                <p>Projection assumes ${pendingScore}% on every pending assessment. EAA is excluded.</p>
                <p>Target GPA: ${targetGpa}. ${targetComparison}</p>
            </section>
            <div class="result-grid">${resultItemsHtml}</div>`;
        } else {
            gpaContentHtml =
                '<div class="empty-state">Enter your marks, then choose Calculate GPA. Each subject\'s weights must total 100%.</div>';
        }

        const scaleText = scale.map(([min, grade, pts]) => `${min}, ${grade}, ${pts}`).join("\n") + "\n";

        return `
    <header class="page-header">
        <h1>SNU GPA Calculator</h1>
    </header>
    <nav class="menu" aria-label="Calculator menus">
        <a href="#subjects" data-tab="subjects">Subjects &amp; marks</a>
        <a href="#gpa" data-tab="gpa">GPA calculator</a>
        <a href="#settings" data-tab="settings">Settings</a>
    </nav>
    <div id="feedback">${feedbackHtml}</div>

    <section id="subjects" data-panel aria-labelledby="subjects-heading">
        <div class="panel-heading"><h2 id="subjects-heading">Subjects &amp; marks</h2>
            <span class="count-label">${subjects.length} subjects</span>
        </div>
        <section class="card semester-preset">
            <div><h3>Semester presets</h3>
            <p class="muted">Loading a different preset clears all subjects, marks and unsaved edits. Your saved settings stay the same.</p></div>
            <form action="/semester" method="POST" class="form-row">
                <label class="grow">B.Tech curriculum<select name="program" required>
                    <option value="">Choose a program and year</option>
                    ${Object.entries(getDefaults().curricula).map(([key, item]) =>
                        `<option value="${escapeHtml(key)}"${state.preset?.program === key ? " selected" : ""}>${escapeHtml(item.label)}</option>`
                    ).join("")}
                </select></label>
                <label>Semester<select name="semester" required>
                    ${Array.from({ length: 8 }, (_, i) =>
                        `<option value="${i+1}"${state.preset?.semester === i+1 ? " selected" : ""}>Semester ${i+1}</option>`
                    ).join("")}
                </select></label>
                <button class="primary-button">Load semester</button>
            </form>
            <details id="original-it"><summary>Original IT shortcut</summary>
                <form action="/semester-1" method="POST" class="form-row">
                    <span class="muted">IT with AR/VR · 21 GPA credits + 1 EAA credit</span>
                    <button class="secondary-button">+ Semester 1</button>
                </form>
            </details>
        </section>
        <details class="card" id="new-subject" ${subjects.length === 0 ? "open" : ""}>
            <summary>Add subject</summary>
            <form action="/add-subject" method="POST" class="form-row">
                <label class="grow">Subject name<input name="subject" placeholder="Subject name" required></label>
                <label>Credits<input type="number" inputmode="decimal" name="credits" min="0.01" step="any" placeholder="Credits" required></label>
                <button class="primary-button">+ Add Subject</button>
            </form>
        </details>
        ${subjectCardsHtml}
        ${subjects.length ? '<form action="/calculate" method="POST" class="proceed"><button class="primary-button">Proceed to calculate GPA</button></form>' : ""}
    </section>

    <section id="gpa" data-panel aria-labelledby="gpa-heading">
        <div class="panel-heading"><h2 id="gpa-heading" tabindex="-1">GPA calculator</h2>
        ${subjects.length ? '<form action="/calculate" method="POST"><button class="primary-button">Calculate GPA</button></form>' : ""}</div>
        ${gpaContentHtml}
    </section>

    <section id="settings" data-panel aria-labelledby="settings-heading">
        <div class="panel-heading"><h2 id="settings-heading">Settings</h2></div>
        <section class="card"><h3>Default subject target</h3><p>Used by subjects without their own target.</p>
            <form action="/set-target" method="POST" class="form-row"><label>Target percentage<input type="number" inputmode="decimal" name="target" min="0" max="100" step="0.01" value="${escapeHtml(target)}" required></label><button class="primary-button">Save Target</button></form>
        </section>
        <section class="card"><h3>Grading and projections</h3><p>Final marks round to the nearest whole number, then use your grading scale. The default is the supplied SNU grading system.</p>
            <form action="/settings" method="POST">
                <div class="form-row"><label class="grow">Expected score on pending assessments (%)<input type="number" inputmode="decimal" name="pending_score" min="0" max="100" step="0.01" value="${escapeHtml(pendingScore)}" required></label>
                <label class="grow">Target semester GPA<input type="number" inputmode="decimal" name="target_gpa" min="0" step="0.01" value="${escapeHtml(targetGpa)}" required></label></div>
                <label>Grade bands: minimum percentage, grade, points<textarea name="scale" rows="8" required>${escapeHtml(scaleText)}</textarea></label>
                <button class="primary-button">Save Settings</button>
            </form>
        </section>
        <section class="card"><h3>Saved data</h3><p>Export results from the GPA menu before clearing saved data.</p>
            <form action="/clear" method="POST"><button class="delete-button">Clear All Data</button></form>
        </section>
    </section>
    <footer class="site-footer">Made by <strong>Pranav Ramkumar</strong></footer>`;
    }

    function loadState(storage) {
        let state = createInitialState();
        try {
            const raw = storage?.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === "object") {
                    state = Object.assign(state, parsed);
                }
            }
        } catch {
            state = createInitialState();
        }
        const split = splitTcpCias(state.subjects || []);
        if (split.changed) {
            state.subjects = split.subjects;
            invalidateResults(state);
            if (split.copiedScores) {
                state.notice =
                    "Combined CIA scores were copied to CIA 1 and CIA 2. Update them with your individual marks.";
            }
            saveState(storage, state);
        }
        return state;
    }

    function saveState(storage, state) {
        try {
            if (!storage) return;
            const persistable = Object.assign({}, state);
            delete persistable.error;
            delete persistable.notice;
            storage.setItem(STORAGE_KEY, JSON.stringify(persistable));
            return true;
        } catch {
            return false;
        }
    }

    function initBrowserApp() {
        if (typeof document === "undefined" || typeof window === "undefined") return;
        const container = document.getElementById("calculator");
        if (!container) return;

        let appState = loadState(window.localStorage);

        function activateTab(name, updateHash = false) {
            const panels = [...document.querySelectorAll("[data-panel]")];
            if (!panels.some(panel => panel.id === name)) name = "subjects";
            document.querySelector(".menu")?.setAttribute("role", "tablist");
            for (const panel of panels) {
                panel.hidden = panel.id !== name;
                panel.setAttribute("role", "tabpanel");
                panel.setAttribute("aria-labelledby", `menu-${panel.id}`);
            }
            for (const link of document.querySelectorAll(".menu [data-tab]")) {
                link.id = `menu-${link.dataset.tab}`;
                link.setAttribute("role", "tab");
                link.setAttribute("aria-controls", link.dataset.tab);
                link.setAttribute("tabindex", link.dataset.tab === name ? "0" : "-1");
                link.setAttribute("aria-selected", String(link.dataset.tab === name));
                link.setAttribute("aria-current", link.dataset.tab === name ? "page" : "false");
            }
            if (updateHash) history.replaceState(null, "", `#${name}`);
        }

        function showStatus(message, isError = false, form = null) {
            let status = document.getElementById("save-status");
            if (!status) {
                status = document.createElement("div");
                status.id = "save-status";
                status.setAttribute("aria-atomic", "true");
                document.body.append(status);
            }
            status.className = isError ? "save-status is-error" : "save-status";
            status.setAttribute("role", isError ? "alert" : "status");
            if (form && window.matchMedia?.("(max-width: 760px)").matches) {
                form.append(status);
            }
            status.hidden = false;
            status.textContent = message;
            window.clearTimeout?.(status.hideTimer);
            if (!isError && status.parentElement === document.body) status.hideTimer = window.setTimeout?.(() => { status.hidden = true; }, 4000);
        }

        function captureDrafts(excludeForm = null) {
            return [...document.querySelectorAll("form")]
                .filter(form => form !== excludeForm)
                .flatMap(form =>
                    [...form.elements]
                        .filter(field => field.name && field.dataset.dirty === "true")
                        .map(field => ({
                            action: form.getAttribute("action"),
                            name: field.name,
                            value: field.value,
                        }))
                );
        }

        function restoreDrafts(drafts) {
            for (const draft of drafts) {
                const form = [...document.forms].find(item => item.getAttribute("action") === draft.action);
                const field = form?.elements.namedItem(draft.name);
                if (field && "value" in field) {
                    field.value = draft.value;
                    field.dataset.dirty = "true";
                }
            }
        }

        function render(activeTab) {
            container.innerHTML = renderCalculatorHtml(appState);
            activateTab(activeTab);
        }

        render(location.hash.slice(1));

        document.addEventListener("click", event => {
            const exportLink = event.target.closest("#export-csv");
            if (exportLink) {
                event.preventDefault();
                try {
                    const csv = generateCsv(appState);
                    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
                    const url = URL.createObjectURL(blob);
                    const temp = document.createElement("a");
                    temp.href = url;
                    temp.download = "gpa-results.csv";
                    document.body.appendChild(temp);
                    temp.click();
                    temp.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                } catch (error) {
                    appState.error = error.message;
                    const activeTab = document.querySelector(".menu [aria-selected='true']")?.dataset.tab || "gpa";
                    render(activeTab);
                    showStatus(error.message, true);
                }
                return;
            }
            const link = event.target.closest("[data-tab]");
            if (!link) return;
            event.preventDefault();
            activateTab(link.dataset.tab, true);
            if (link.dataset.totalFor) {
                const row = document.getElementById(link.dataset.totalFor);
                if (!row) return;
                row.closest("details").open = true;
                const total = row.querySelector('[name="max_marks"]');
                total.focus({ preventScroll: true });
                total.scrollIntoView({ block: "center" });
            }
        });

        document.addEventListener("keydown", event => {
            const link = event.target.closest(".menu [data-tab]");
            if (link && event.key === " ") {
                event.preventDefault();
                activateTab(link.dataset.tab, true);
                return;
            }
            if (!link || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const links = [...document.querySelectorAll(".menu [data-tab]")];
            const index = links.indexOf(link);
            const next =
                event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? links.length - 1
                      : (index + (event.key === "ArrowRight" ? 1 : -1) + links.length) % links.length;
            activateTab(links[next].dataset.tab, true);
            links[next].focus();
        });

        window.addEventListener("hashchange", () => activateTab(location.hash.slice(1)));

        document.addEventListener("input", event => {
            if (event.target.form) event.target.dataset.dirty = "true";
            marks.edit(event.target);
        });

        let saving = false;
        const marks = assessmentEditor((form, data) => {
            const outcome = applyAction(appState, form.getAttribute("action"), data);
            if (outcome.isError) throw new Error(outcome.statusMessage);
            if (!saveState(window.localStorage, outcome.state)) throw new Error("Could not save in this browser.");
            appState = outcome.state;
            return new DOMParser().parseFromString(renderCalculatorHtml(appState), "text/html");
        }, activateTab, () => saving);

        document.addEventListener("submit", async event => {
            const form = event.target;
            if (form.method.toLowerCase() !== "post" || !form.closest("#calculator")) return;
            event.preventDefault();
            if (saving) return;
            saving = true;

            try {
                const action = form.getAttribute("action");
                if (!await marks.beforeSubmit(action)) return;
                const data = new FormData(form);
                const activeTab = document.querySelector(".menu [aria-selected='true']")?.dataset.tab || "subjects";
                const details = new Map(
                    [...document.querySelectorAll("details")].map(detail => [detail.id, detail.open])
                );
                const anchor = form.closest(".assessment-row, .subject-card, article[id], [data-panel]");
                const anchorId = anchor?.id;
                const anchorTop = anchor?.getBoundingClientRect().top ?? 0;
                const oldScroll = window.scrollY;
                const focused = document.activeElement;
                const focusAction = focused?.form?.getAttribute("action") || action;
                const focusedName = focused?.name;

                const outcome = applyAction(appState, action, data);
                appState = outcome.state;
                saveState(window.localStorage, appState);

                const drafts = outcome.clearDrafts ? [] : captureDrafts(outcome.isError ? null : form);
                render(activeTab);

                for (const detail of document.querySelectorAll("details")) {
                    if (!outcome.clearDrafts && details.has(detail.id)) detail.open = details.get(detail.id);
                }
                if (outcome.openSubjectId) {
                    const newCard = document.getElementById(`subject-${outcome.openSubjectId}`);
                    if (newCard) newCard.open = true;
                }
                restoreDrafts(drafts);
                if (!outcome.isError && action.startsWith("/subject-target/")) {
                    const breakdown = document.getElementById("breakdown-" + action.split("/").pop());
                    if (breakdown) breakdown.open = true;
                }

                if (action === "/calculate" && !outcome.isError) {
                    marks.showGpa();
                    showStatus(outcome.statusMessage);
                    return;
                }
                const updatedForm = [...document.forms].find(item => item.getAttribute("action") === focusAction);
                const focusTarget = focusedName
                    ? updatedForm?.elements.namedItem(focusedName)
                    : updatedForm?.querySelector("button");
                const fallback = anchorId && document.getElementById(anchorId)?.querySelector?.("summary");
                (focusTarget || fallback || document.getElementById("menu-" + activeTab))?.focus({ preventScroll: true });

                const updatedAnchor = anchorId ? document.getElementById(anchorId) : null;
                const offset = updatedAnchor ? updatedAnchor.getBoundingClientRect().top - anchorTop : 0;
                window.scrollTo({ top: oldScroll + offset, behavior: "instant" });

                showStatus(outcome.statusMessage, outcome.isError, updatedForm);
            } catch (error) {
                showStatus(error.message || "Couldn't save your changes.", true);
            } finally {
                saving = false;
            }
        });
    }

    initBrowserApp();

    if (typeof module !== "undefined" && module.exports) {
        module.exports = {
            DEFAULT_SCHEMAS,
            DEFAULT_COURSES,
            DEFAULT_GRADING_SCALE,
            parseScore,
            validateScale,
            percentageToGrade,
            calculateGpa,
            calculateRequiredMarks,
            assessmentPlan,
            semesterSummary,
            addSemesterOne,
            splitTcpCias,
            generateCsv,
            createInitialState,
            applyAction,
            renderCalculatorHtml,
            loadState,
            saveState,
        };
    }
})(typeof globalThis !== "undefined" ? globalThis : window);
