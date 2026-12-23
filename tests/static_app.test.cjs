const { test } = require("node:test");
const assert = require("node:assert/strict");

const app = require("../static/js/static_app.js");

function makeFormData(entries) {
    const map = new Map(Object.entries(entries));
    return {
        get(name) {
            return map.has(name) ? map.get(name) : null;
        },
        has(name) {
            return map.has(name);
        },
    };
}

test("parseScore handles percentages, fractions, blanks, and invalid inputs", () => {
    assert.equal(app.parseScore("14/20"), 70);
    assert.equal(app.parseScore(" 14.5 / 20 "), 72.5);
    assert.equal(app.parseScore("70"), 70);
    assert.equal(app.parseScore("0"), 0);
    assert.equal(app.parseScore(" "), null);

    for (const bad of ["14/0", "21/20", "-1/20", "bad", "nan", "inf", "101", "-1", "14px", "1/2/3"]) {
        assert.throws(() => app.parseScore(bad), /Enter a percentage/);
    }
});

test("grade scale validation and GPA calculation match Python behavior", () => {
    assert.deepEqual(app.percentageToGrade(95), ["O", 10]);
    assert.deepEqual(app.percentageToGrade(50.5), ["B", 6]);
    assert.deepEqual(app.percentageToGrade(50), ["C", 5]);
    assert.deepEqual(app.percentageToGrade(49.4), ["F", 0]);

    assert.equal(
        app.calculateGpa([
            { credits: 4, percentage: 95 },
            { credits: 3, percentage: 85 },
            { credits: 3, percentage: 75 },
        ]),
        9.1
    );

    assert.throws(() => app.validateScale([]), /Add at least one/);
    assert.throws(() => app.validateScale([[10, "A", 4]]), /0% band/);
    assert.throws(() => app.validateScale([[0, "F", 4], [90, "A", 0]]), /fewer points/);
});

test("assessmentPlan and semesterSummary match expected projections and EAA exclusion", () => {
    const plan = app.assessmentPlan(
        [
            { id: 1, name: "Quiz", weight: 20, score: 70 },
            { id: 2, name: "Mid", weight: 30, score: null, max_marks: 50 },
            { id: 3, name: "Final", weight: 50, score: null, max_marks: 100 },
        ],
        80,
        80
    );
    assert.equal(plan.assessments[0].percentage, 86.67);
    assert.equal(plan.assessments[0].marks, 43.34);
    assert.equal(plan.assessments[1].marks, 84);

    let state = app.createInitialState();
    state = app.applyAction(state, "/semester-1", makeFormData({})).state;
    assert.equal(state.subjects.length, 9);
    assert.deepEqual(
        state.subjects[2].assessments.map(a => a.weight),
        [5, 5, 20, 40, 30]
    );
    const calcOutcome = app.applyAction(state, "/calculate", makeFormData({}));
    assert.equal(calcOutcome.isError, false);
    assert.equal(calcOutcome.state.summary.projected_gpa, 9);
    assert.equal(calcOutcome.state.results["8"].status, "excluded");
    assert.equal(calcOutcome.state.results["8"].points, 10);
});

test("CRUD workflow, CSV formula escaping, and TCP CIA split work as expected", () => {
    let state = app.createInitialState();
    state = app.applyAction(state, "/add-subject", makeFormData({ subject: "=1+1", credits: "4" })).state;
    state = app.applyAction(state, "/add-assessment/1", makeFormData({ assessment: "Exam" })).state;
    state = app.applyAction(
        state,
        "/update-assessment/1/1",
        makeFormData({ assessment: "Exam", weight: "100", score: "18/20", max_marks: "" })
    ).state;

    assert.equal(state.subjects[0].assessments[0].score, 90);
    assert.equal(state.subjects[0].assessments[0].max_marks, 20);

    const csv = app.generateCsv(state);
    assert.match(csv, /'=1\+1,4,Final,90,A\+,9,81,0,90/);

    const split = app.splitTcpCias([
        {
            id: 1,
            name: "English",
            credits: 3,
            schema: "TCP",
            assessments: [
                { id: 1, name: "CIA 1 & CIA 2 (Combined)", weight: 10, score: 70, score_input: "14/20" },
                { id: 2, name: "Mid", weight: 90, score: null },
            ],
        },
    ]);
    assert.equal(split.changed, true);
    assert.equal(split.copiedScores, true);
    assert.equal(split.subjects[0].assessments[0].name, "CIA 1");
    assert.equal(split.subjects[0].assessments[1].name, "CIA 2");
    assert.equal(split.subjects[0].assessments[0].weight, 5);
});

test("localStorage persistence round-trips without storing transient errors", () => {
    const store = new Map();
    const storage = {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, v),
    };
    let state = app.createInitialState();
    state = app.applyAction(state, "/add-subject", makeFormData({ subject: "Math", credits: "4" })).state;
    state.error = "Temporary error";
    app.saveState(storage, state);

    const loaded = app.loadState(storage);
    assert.equal(loaded.subjects.length, 1);
    assert.equal(loaded.subjects[0].name, "Math");
    assert.equal(loaded.error, null);
});

test("renderCalculatorHtml escapes user-supplied HTML", () => {
    let state = app.createInitialState();
    state = app.applyAction(state, "/add-subject", makeFormData({ subject: '<img src=x onerror=alert(1)>', credits: "3" })).state;
    const html = app.renderCalculatorHtml(state);
    assert.equal(html.includes("<img src=x"), false);
    assert.equal(html.includes("&lt;img src=x onerror=alert(1)&gt;"), true);
});

test("two-box marks convert to a percentage and reject scores above the total", () => {
    let state = app.applyAction(app.createInitialState(), "/semester-1", makeFormData({})).state;
    const save = score => app.applyAction(state, "/update-assessment/1/1",
        makeFormData({ weight: "10", score, max_marks: "20" }));
    for (const [raw, pct] of [["0", 0], ["14.5", 72.5], ["15", 75]]) {
        state = save(raw).state;
        const row = state.subjects[0].assessments[0];
        assert.equal(row.score, pct);
        assert.equal(row.score_input, raw);
        assert.equal(row.max_marks, 20);
    }
    assert.equal(save("21").isError, true);
    assert.equal(save("21").state.subjects[0].assessments[0].score, 75);
    assert.equal(app.parseScore("150", "200"), 75);
    assert.equal(app.parseScore("15/20", "50"), 75);
});

test("all curriculum presets load, calculate and skip duplicates", t => {
    const curricula = require("../curricula.json");
    globalThis.__GPA_DEFAULTS__ = { curricula };
    t.after(() => { delete globalThis.__GPA_DEFAULTS__; });
    for (const [program, { semesters }] of Object.entries(curricula)) {
        semesters.forEach((courses, index) => {
            const data = makeFormData({ program, semester: String(index + 1) });
            const added = app.applyAction(app.createInitialState(), "/semester", data);
            assert.equal(added.state.subjects.length, courses.length);
            const repeated = app.applyAction(added.state, "/semester", data);
            assert.deepEqual(repeated.state.subjects, added.state.subjects);
            assert.equal(app.semesterSummary(added.state.subjects).projected_gpa, 9);
        });
    }
    const html = app.renderCalculatorHtml(app.createInitialState());
    assert.match(html, /value="ece26"/);
    assert.match(html, /Semester 8/);
});

test("switching presets drops custom subjects, marks, results and drafts", t => {
    const curricula = require("../curricula.json");
    globalThis.__GPA_DEFAULTS__ = { curricula };
    t.after(() => { delete globalThis.__GPA_DEFAULTS__; });
    let state = app.createInitialState();
    state.target_gpa = 8;
    for (const [program, semester] of [["it25", 1], ["cse25", 1], ["cse25", 2], ["it", 1], ["it25", 2]]) {
        const action = program === "it" ? "/semester-1" : "/semester";
        const data = makeFormData({ program, semester });
        const loaded = app.applyAction(state, action, data);
        state = loaded.state;
        const courses = program === "it" ? app.DEFAULT_COURSES : curricula[program].semesters[semester - 1];
        assert.deepEqual(state.subjects.map(s => s.name), courses.map(c => c[0]));
        assert.equal(loaded.clearDrafts, true);
        assert.equal(state.summary, null);
        assert.equal(state.target_gpa, 8);
        assert.ok(state.subjects.every(s => s.assessments.every(a => a.score === null)));
        state.subjects[0].assessments[0].score = 75;
        state = app.applyAction(state, "/add-subject", makeFormData({ subject: "Custom", credits: "2" })).state;
        state = app.applyAction(state, "/calculate", makeFormData({})).state;
        const repeat = app.applyAction(state, action, data);
        assert.equal(repeat.clearDrafts, false);
        assert.deepEqual(repeat.state.subjects, state.subjects);
    }
});

test("loading revised IT presets replaces old PDF rows and keeps original shortcut edits", t => {
    const curricula = require("../curricula.json");
    globalThis.__GPA_DEFAULTS__ = { curricula };
    t.after(() => { delete globalThis.__GPA_DEFAULTS__; });
    const load = (state, semester) => app.applyAction(state, "/semester", makeFormData({ program: "it25", semester }));
    const first = load(app.createInitialState(), 1).state;
    assert.deepEqual(first.subjects.map(s => [s.name, s.credits, s.schema]), app.DEFAULT_COURSES);
    first.subjects[0].assessments[0].score = 80;
    assert.deepEqual(app.applyAction(first, "/semester-1", makeFormData({})).state.subjects, first.subjects);
    const old = { ...first, preset: { program: "it25", semester: 2 } };
    const second = load(old, 2);
    assert.equal(second.clearDrafts, true);
    assert.equal(second.state.subjects.some(s => /AR\/?VR/.test(s.name)), false);
    const physics = second.state.subjects.find(s => s.name === "Engineering Physics");
    assert.equal(physics.credits, 3);
    assert.equal(physics.schema, "THEORY");
});

test("assessment controls and planner shortcuts identify the subject and row", () => {
    const state = app.applyAction(app.createInitialState(), "/semester-1", makeFormData({})).state;
    const html = app.renderCalculatorHtml(state);
    assert.match(html, /Proceed to calculate GPA/);
    assert.ok(!html.includes(">Save</button>"));
    assert.match(html, /aria-label="Delete CIA 1 in Mathematics I"/);
    assert.match(html, /name="score" inputmode="decimal"/);
    assert.match(html, /data-total-for="assessment-1-1" aria-label="Add total marks for CIA 1 in Mathematics I"/);
});

test("subject planner updates after saving, restores defaults and skips EAA", () => {
    let state = app.createInitialState();
    const submit = (action, data) => {
        state = app.applyAction(state, action, makeFormData(data)).state;
    };
    submit("/semester-1", {});
    submit("/subject-target/1", { target: "85" });
    submit("/update-assessment/1/1", { weight: "10", score: "15", max_marks: "20" });
    const html = app.renderCalculatorHtml(state);
    const first = html.split('id="subject-1"')[1].split('id="subject-2"')[0];
    assert.match(first, /id="target-1"/);
    assert.match(first, /86\.11%/);
    assert.match(first, /id="breakdown-1"/);
    assert.match(first, /How to enter marks/);
    assert.doesNotMatch(html, /id="target-8"|data-tab="targets"/);
    submit("/subject-target/1", { target: "" });
    assert.match(app.renderCalculatorHtml(state), /81\.67%/);
});
