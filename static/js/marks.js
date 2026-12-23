// Share the same save ordering, field feedback and calculate behavior in both builds.
function assessmentEditor(saveRow, activateTab, isSubmitting) {
    let timer;
    let running;
    const dirtyRows = () => [...document.querySelectorAll('.assessment-form:has([data-dirty="true"])')];

    function schedule() {
        clearTimeout(timer);
        timer = setTimeout(() => {
            if (isSubmitting()) schedule();
            else flush();
        }, 400);
    }

    function edit(field) {
        if (!field.form?.classList?.contains("assessment-form")) return;
        const label = field.form.querySelector(".score-percentage");
        label.textContent = "Saving…";
        label.classList.remove("inline-error");
        const results = document.querySelector("#gpa .results-card");
        if (results) {
            document.querySelector("#gpa .result-grid")?.remove();
            results.className = "empty-state";
            results.textContent = "Marks changed. Calculate GPA again for updated results.";
        }
        schedule();
    }

    function refresh(form, page) {
        const row = form.closest(".assessment-row");
        const card = form.closest(".subject-card");
        const updated = page.getElementById(card.id);
        const saved = page.getElementById(row.id);
        if (!saved || !updated) throw new Error("Could not confirm the saved assessment.");
        // Keep the inputs mounted so typing, focus and unsaved targets survive a save.
        const previous = card.querySelector(".plan-output");
        const replacement = updated.querySelector(".plan-output");
        const breakdown = replacement.querySelector(".breakdown");
        if (breakdown) breakdown.open = !!previous.querySelector(".breakdown")?.open;
        previous.replaceWith(replacement);
        card.querySelector(".weight-total").textContent = updated.querySelector(".weight-total").textContent;
        const label = form.querySelector(".score-percentage");
        label.classList.remove("inline-error");
        label.textContent = saved.querySelector(".score-percentage").textContent.trim() || "Saved";
        if (form.elements.score.value.includes("/")) {
            form.elements.max_marks.value = saved.querySelector('[name="max_marks"]').value;
        }
        for (const field of form.elements) delete field.dataset.dirty;
        row.setAttribute("aria-label", saved.getAttribute("aria-label"));
        row.querySelector(".delete-button").setAttribute("aria-label", saved.querySelector(".delete-button").getAttribute("aria-label"));
        document.getElementById("feedback").replaceChildren();
    }

    async function drain() {
        // Flask stores the whole semester per session. Never overlap writes.
        const failed = new Set();
        while (true) {
            const form = dirtyRows().find(item => !failed.has(item));
            if (!form) return;
            const data = new FormData(form);
            const version = new URLSearchParams(data).toString();
            const changed = () => version !== new URLSearchParams(new FormData(form)).toString();
            try {
                if (!form.checkValidity()) throw new Error("Check the highlighted field.");
                const page = await saveRow(form, data);
                if (!changed()) refresh(form, page);
            } catch (error) {
                if (changed()) continue;
                failed.add(form);
                const label = form.querySelector(".score-percentage");
                label.classList.add("inline-error");
                label.textContent = error.message || "Could not save this row.";
            }
        }
    }

    function flush() {
        clearTimeout(timer);
        if (!running) running = drain().finally(() => { running = null; });
        return running;
    }

    async function beforeSubmit(action) {
        if (running) await running;
        if (["/clear", "/semester", "/semester-1"].includes(action)) return true;
        if (!dirtyRows().length) return true;
        await flush();
        const failed = dirtyRows()[0];
        if (!failed || action.startsWith("/delete-")) return true;
        activateTab("subjects", true);
        failed.closest(".subject-card").open = true;
        const field = failed.querySelector(":invalid") || failed.querySelector('[data-dirty="true"]');
        field.focus();
        field.reportValidity();
        field.scrollIntoView({ block: "center" });
        return false;
    }

    function showGpa() {
        activateTab("gpa", true);
        document.getElementById("gpa-heading").focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: "instant" });
    }

    return { edit, beforeSubmit, showGpa };
}
