import {
  letters,
  normalize,
  validate,
  encode,
  decode,
  activityId,
  sanitizeAttempts,
  rowScore,
  totalScore,
  maximum,
  isComplete,
  remainingAnswer,
  revealRemaining,
  restoreAutomaticReveals,
  nextUnfinished,
  fmt,
} from "./core.js?v=1.7.1";
import { confirmationLeft, activeConfirmation } from "./ui.js?v=1.7.1";
import { exportPDF } from "./export.js?v=1.7.11";
const $ = (s) => document.querySelector(s),
  app = $("#app");
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
let storageWarned = false;
function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    if (!storageWarned) {
      storageWarned = true;
      toast(
        "Browser storage is unavailable. Keep this page open; progress may not be restored.",
      );
    }
  }
}
function toast(text) {
  $("#notice").textContent = text;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($("#notice").textContent = ""), 6000);
}
let prefs = {
  theme: "system",
  confirm: true,
  allQuestions: false,
  hideScores: false,
  ...read("sf.preferences", {}),
};
function theme() {
  document.documentElement.dataset.theme =
    prefs.theme === "system"
      ? matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : prefs.theme;
}
theme();
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", theme);
$("#settings-open").onclick = () => {
  for (const option of $("#theme").querySelectorAll("input")) {
    option.checked = option.value === prefs.theme;
  }
  $("#confirm-setting").checked = prefs.confirm;
  $("#confirm-setting").disabled = activeConfirmation(pending) !== null;
  $("#all-questions-setting").checked = prefs.allQuestions;
  $("#score-setting").checked = prefs.hideScores;
  $("#settings").showModal();
};
$("#theme").onchange = (e) => {
  prefs.theme = e.target.value;
  save("sf.preferences", prefs);
  theme();
};
$("#confirm-setting").onchange = (e) => {
  if (activeConfirmation(pending) !== null) {
    e.target.checked = prefs.confirm;
    return;
  }
  prefs.confirm = e.target.checked;
  save("sf.preferences", prefs);
  pending = {};
  if (session && view === "activity") renderActivity();
};
$("#all-questions-setting").onchange = (e) => {
  prefs.allQuestions = e.target.checked;
  const owner = activeConfirmation(pending);
  if (owner !== null) questionIndex = owner;
  save("sf.preferences", prefs);
  if (session && view === "activity") renderActivity();
};
$("#score-setting").onchange = (e) => {
  prefs.hideScores = e.target.checked;
  save("sf.preferences", prefs);
  clearTimeout(toast.timer);
  $("#notice").textContent = "";
  if (session && view === "activity") renderActivity();
};
function feedbackSymbol(correct) {
  return `<span class="feedback-symbol" aria-hidden="true">${correct ? "✓" : "×"}</span>`;
}
for (const d of document.querySelectorAll("dialog"))
  d.addEventListener("click", (e) => {
    if (e.target === d) {
      const r = d.getBoundingClientRect();
      if (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      )
        d.close();
    }
  });
function newDraft() {
  return {
    version: 1,
    title: "",
    description: "",
    startNumber: 1,
    choiceCount: 4,
    points: [6, 2, 1, 0],
    answers: Array(10).fill(null),
  };
}
let draft = read("sf.draft", null);
if (
  !Array.isArray(draft?.answers) ||
  !Array.isArray(draft?.points) ||
  draft.choiceCount < 2 ||
  draft.choiceCount > 10
) {
  draft = newDraft();
}
let session = null,
  view = "creator",
  questionIndex = 0,
  pending = {},
  feedback = {},
  routeGeneration = 0,
  navigationCursor = -1;
const revealTimers = new Map(),
  collapseTimers = new Map(),
  holdOpen = new Set(),
  expandedCompleted = new Set();
function setView(title) {
  document.title = title + " · Scratch Feedback";
}
function landing() {
  clearSessionTimers();
  session = null;
  view = "home";
  setView("Instant feedback");
  app.innerHTML = `<div class="landing"><p class="eyebrow">Simple answer sheets. Immediate feedback.</p><h1>Scratch Feedback</h1><p class="landing-intro">Try an answer. Learn from the feedback. Keep going.</p><p>Create a multiple-choice answer sheet with partial credit, then share it with one link. Students work through the questions and download their completed results.</p><div class="toolbar"><a class="button-link" href="#/create">Create an activity</a><a class="button-link secondary" href="#/example">Try an example</a></div><section class="landing-how"><h2>How it works</h2><ol><li><strong>Set up.</strong> Choose your answer key, numbering, and points for each attempt.</li><li><strong>Share.</strong> Give students the activity link or QR code alongside your questions.</li><li><strong>Learn.</strong> Students receive instant feedback and a PDF of their results when finished.</li></ol></section><p class="muted landing-note">No accounts required. Progress stays in the current browser.</p><a class="source-link" href="https://github.com/cmkrause/scratch-feedback">View the project on GitHub</a></div>`;
}
function example() {
  startSession(
    {
      version: 1,
      title: "Try Scratch Feedback",
      description:
        "Choose an answer for each question. Explore the feedback and settings as you go.",
      startNumber: 1,
      choiceCount: 4,
      points: [6, 2, 1, 0],
      answers: [1, 3, 0],
    },
    null,
    true,
  );
  session.example = true;
  renderActivity();
}
function creator() {
  clearSessionTimers();
  view = "creator";
  session = null;
  setView("Create activity");
  app.innerHTML = `<div class="editor-heading"><h1>Create an activity</h1><button type="button" class="secondary" id="new-activity">New Activity</button></div><p class="muted">Set the key. Share the link. Give instant feedback.</p><form id="creator"><label>Activity title<input id="title" maxlength="160" required placeholder="Unit 3 Group Exam" value="${esc(draft.title)}"></label><label>Description <span class="muted">(optional)</span><textarea id="description" maxlength="2000" rows="2" placeholder="Instructions for students">${esc(draft.description)}</textarea></label><div class="fields"><label>Questions<input id="count" type="number" min="1" max="200" step="1" required value="${draft.answers.length}"></label><label>Starting number<input id="start" type="number" min="1" max="99999" step="1" required value="${draft.startNumber}"></label><label>Answer choices<select id="choices">${Array.from({ length: 9 }, (_, i) => `<option ${draft.choiceCount === i + 2 ? "selected" : ""}>${i + 2}</option>`).join("")}</select></label></div><fieldset><legend>Points by successful attempt</legend><div id="points" class="points"></div></fieldset><div class="section-heading"><h2>Answer key</h2><span id="key-count" class="muted"></span></div><p class="muted">Choose the correct answer for each question. Question text is provided separately.</p><div id="key-grid"></div><p id="form-error" class="error" role="alert"></p><div class="toolbar"><button type="submit">Create link</button><button type="button" class="secondary" id="preview">Preview</button></div></form>`;
  renderPoints();
  renderKey();
  $("#title").oninput = (e) => {
    draft.title = e.target.value;
    storeDraft();
  };
  $("#description").oninput = (e) => {
    draft.description = e.target.value;
    storeDraft();
  };
  $("#count").oninput = (e) => {
    const n = Number(e.target.value);
    if (!Number.isInteger(n) || n < 1 || n > 200) return;
    draft.answers = Array.from(
      { length: n },
      (_, i) => draft.answers[i] ?? null,
    );
    storeDraft();
    renderKey();
  };
  $("#start").oninput = (e) => {
    draft.startNumber = Number(e.target.value);
    storeDraft();
    renderKey();
  };
  $("#choices").onchange = (e) => {
    draft.choiceCount = Number(e.target.value);
    draft.points = Array.from(
      { length: draft.choiceCount },
      (_, i) => draft.points[i] ?? 0,
    );
    let invalid = false;
    draft.answers = draft.answers.map((a) => {
      if (a !== null && a >= draft.choiceCount) {
        invalid = true;
        return null;
      }
      return a;
    });
    storeDraft();
    renderPoints();
    renderKey();
    if (invalid)
      toast(
        "Some correct answers are no longer available. Select replacements before sharing.",
      );
  };
  $("#creator").onsubmit = async (e) => {
    e.preventDefault();
    await makeLink();
  };
  $("#new-activity").onclick = confirmNewActivity;
  $("#preview").onclick = () => {
    try {
      validate(draft);
      startSession(normalize(draft), null, true);
      renderActivity();
    } catch (e) {
      $("#form-error").textContent = e.message;
    }
  };
}
function storeDraft() {
  save("sf.draft", draft);
}
function renderPoints() {
  $("#points").innerHTML = draft.points
    .map(
      (p, i) =>
        `<label>Attempt ${i + 1}<input aria-label="Points for attempt ${i + 1}" type="number" min="0" max="10000" step="0.01" required data-point="${i}" value="${p}"></label>`,
    )
    .join("");
  for (const el of document.querySelectorAll("[data-point]"))
    el.oninput = () => {
      draft.points[Number(el.dataset.point)] =
        el.value === "" ? NaN : Number(el.value);
      storeDraft();
    };
}
function renderKey() {
  const selected = draft.answers.filter((a) => a !== null).length;
  $("#key-count").textContent = `${selected} / ${draft.answers.length} set`;
  $("#key-grid").innerHTML = draft.answers
    .map(
      (a, i) =>
        `<section class="answer-row" aria-label="Question ${draft.startNumber + i}"><h3>Question ${draft.startNumber + i}</h3><div class="choices" role="group" aria-label="Correct answer for question ${draft.startNumber + i}">${Array.from({ length: draft.choiceCount }, (_, j) => `<button type="button" class="choice ${a === j ? "selected" : ""}" aria-pressed="${a === j}" data-row="${i}" data-choice="${j}">${letters[j]}</button>`).join("")}</div></section>`,
    )
    .join("");
  for (const b of document.querySelectorAll("[data-row]"))
    b.onclick = () => {
      draft.answers[+b.dataset.row] = +b.dataset.choice;
      storeDraft();
      const row = +b.dataset.row,
        choice = +b.dataset.choice;
      renderKey();
      document
        .querySelector(`[data-row="${row}"][data-choice="${choice}"]`)
        .focus();
    };
}
async function makeLink() {
  const btn = $("#creator button[type=submit]");
  try {
    validate(draft);
    btn.disabled = true;
    const config = normalize(draft);
    const token = await encode(config),
      editToken = await encode(config, "edit"),
      base = location.href.split("#")[0];
    if (!btn.isConnected) return;
    $("#student-link").value = `${base}#/activity/${token}`;
    $("#edit-link").value = `${base}#/edit/${editToken}`;
    $("#qr").replaceChildren();
    $("#qr-note").textContent = "";
    try {
      const qr = window.qrcode(0, "L");
      qr.addData($("#student-link").value);
      qr.make();
      $("#qr").innerHTML = qr.createSvgTag({
        cellSize: 3,
        margin: 0,
        scalable: true,
      });
    } catch {
      $("#qr-note").textContent =
        "This activity is too large for a QR code. Share the link instead.";
    }
    $("#share").showModal();
  } catch (e) {
    if (btn.isConnected) $("#form-error").textContent = e.message;
  } finally {
    btn.disabled = false;
  }
}
async function copy(selector, status = null) {
  let message;
  try {
    await navigator.clipboard.writeText($(selector).value);
    message = "Link copied.";
  } catch {
    $(selector).focus();
    $(selector).select();
    message = "Select and copy the link above.";
  }
  if (status) status.textContent = message;
  else toast(message);
}
async function confirmNewActivity(event) {
  const button = event.currentTarget;
  const dialog = $("#new-activity-dialog");
  const details = $("#draft-link-details");
  const link = $("#draft-edit-link");
  const copyButton = $("#copy-draft-edit");
  const status = $("#draft-link-status");
  details.open = false;
  link.value = "";
  copyButton.disabled = true;
  status.textContent = "";
  button.disabled = true;
  try {
    const token = await encode(draft, "edit");
    link.value = `${location.href.split("#")[0]}#/edit/${token}`;
    copyButton.disabled = false;
  } catch (error) {
    status.textContent = `Edit link unavailable. ${error.message}`;
  } finally {
    button.disabled = false;
  }
  $("#draft-link-label").hidden = copyButton.disabled;
  copyButton.hidden = copyButton.disabled;
  if (button.isConnected) dialog.showModal();
}
$("#copy-student").onclick = () => copy("#student-link");
$("#copy-edit").onclick = () => copy("#edit-link");
$("#copy-draft-edit").onclick = () => copy("#draft-edit-link", $("#draft-link-status"));
$("#confirm-new-activity").onclick = () => {
  $("#new-activity-dialog").close();
  draft = newDraft();
  storeDraft();
  // Refreshing an edit link would otherwise restore its original activity.
  history.replaceState(history.state, "", "#/create");
  creator();
  $("#title").focus();
};
function startSession(c, token, preview = false, id = "preview") {
  clearSessionTimers();
  const stored = preview ? {} : read("sf.activity." + id, {});
  session = {
    c,
    token,
    preview,
    id,
    attempts: sanitizeAttempts(c, stored.attempts),
  };
  session.autoRevealed = restoreAutomaticReveals(
    c,
    session.attempts,
    stored.autoRevealed,
  );
  questionIndex = 0;
  navigationCursor = -1;
  pending = {};
  feedback = {};
  for (const i of session.autoRevealed) feedback[i] = "auto";
}
function persist() {
  if (!session.preview)
    save("sf.activity." + session.id, {
      attempts: session.attempts,
      autoRevealed: Array.from(session.autoRevealed),
    });
}
function heading() {
  return `${session.example ? '<p class="eyebrow">Example activity · <a href="#/">Back to home</a></p>' : session.preview ? '<p class="preview-note">Preview · attempts here are not saved. <button class="quiet" id="back-editor">Back to editor</button></p>' : ""}<h1>${esc(session.c.title)}</h1>${session.c.description ? `<p class="description">${esc(session.c.description)}</p>` : ""}`;
}
function wirePreview() {
  if ($("#back-editor")) $("#back-editor").onclick = creator;
}
function renderActivity() {
  view = "activity";
  const { c, attempts } = session;
  // Also finish eligible questions restored from a previous visit or an older app version.
  c.answers.forEach((_, i) => {
    if (remainingAnswer(c, attempts, i) !== null) scheduleReveal(i);
  });
  setView(c.title);
  const completed = attempts.filter((a, i) => a.includes(c.answers[i])).length;
  const questionPosition = c.startNumber === 1
    ? `Question ${questionIndex + 1} of ${c.answers.length}`
    : `Question ${c.startNumber + questionIndex}<br>${questionIndex + 1} of ${c.answers.length}`;
  const resultsControl = completed === c.answers.length
    ? '<button id="results">View results</button>'
    : '<span class="results-tooltip" tabindex="0" aria-label="View results unavailable" aria-describedby="results-hint"><button id="results" disabled>View results</button><span id="results-hint" role="tooltip">Complete every question to view results.</span></span>';
  app.innerHTML =
    heading() +
    `<div class="summary activity-summary">${!prefs.hideScores && completed > 0 ? `<span>${completed === c.answers.length ? "Final Score" : "Current Score"} <strong class="score">${fmt(totalScore(c, attempts))} / ${fmt(completed * c.points[0])}</strong></span>` : ""}<span class="activity-progress" role="progressbar" aria-label="Questions completed" aria-valuemin="0" aria-valuenow="${completed}" aria-valuemax="${c.answers.length}" aria-valuetext="${completed} of ${c.answers.length} complete" style="--completion: ${completed / c.answers.length * 100}%"><span>${completed} / ${c.answers.length} complete</span></span></div><div id="questions"></div>${!prefs.allQuestions ? `<nav class="pagination" aria-label="Question navigation"><button class="secondary" id="previous" ${questionIndex === 0 ? "disabled" : ""}>Previous</button><span>${questionPosition}</span><button class="secondary" id="next" ${questionIndex === c.answers.length - 1 ? "disabled" : ""}>Next</button></nav>` : ""}<div class="toolbar">${completed !== c.answers.length ? '<button class="secondary" id="unfinished">Go to next unfinished question</button>' : ""}${resultsControl}</div>`;
  wirePreview();
  const indices = !prefs.allQuestions ? [questionIndex] : c.answers.map((_, i) => i);
  $("#questions").innerHTML = indices
    .map((i) => {
      const tried = attempts[i],
        done = tried.includes(c.answers[i]);
      const collapsed =
        done && prefs.allQuestions && !holdOpen.has(i) && !expandedCompleted.has(i);
      const revealing = remainingAnswer(c, attempts, i) !== null;
      const label = `Question ${c.startNumber + i}`;
      return `<section class="answer-row ${collapsed ? "collapsed" : ""}" id="question-${i}" aria-labelledby="qtitle-${i}"><div class="question-heading"><h2 id="qtitle-${i}">${done && prefs.allQuestions ? `<button class="question-toggle" data-toggle="${i}" aria-expanded="${!collapsed}" aria-controls="qbody-${i}"><span>${label}</span><span class="completion-label">${feedbackSymbol(true)} Complete</span></button>` : label}</h2>${!prefs.hideScores ? `<span class="question-score">${fmt(rowScore(c, attempts, i))} / ${fmt(c.points[0])} points</span>` : ""}</div><div id="qbody-${i}" ${collapsed ? "hidden" : ""}><div class="choices" role="group" aria-label="Answers for question ${c.startNumber + i}">${Array.from(
        { length: c.choiceCount },
        (_, j) => {
          const scratched = tried.includes(j),
            correct = scratched && j === c.answers[i];
          return `<button class="choice ${scratched ? (correct ? "correct" : "wrong") : pending[i] === j ? "selected" : ""} ${correct && session.autoRevealed.has(i) && holdOpen.has(i) ? "auto-reveal" : ""}" data-question="${i}" data-choice="${j}" ${done || scratched || revealing ? "disabled" : ""} ${!scratched ? `aria-pressed="${pending[i] === j}"` : ""} aria-label="${letters[j]}${scratched ? (correct ? ", Correct" : ", Incorrect") : ""}">${letters[j]}${scratched ? " " + feedbackSymbol(correct) : ""}</button>`;
        },
      ).join(
        "",
      )}</div>${!done && !revealing ? `<div class="confirm-row" id="confirm-${i}" ${pending[i] === undefined ? "hidden" : ""}><button data-confirm="${i}">Confirm ${letters[pending[i]] ?? ""}</button><button class="quiet cancel-selection" data-cancel="${i}" aria-label="Cancel selection for question ${c.startNumber + i}">Cancel</button></div>` : ""}<p class="question-feedback ${feedback[i] === undefined ? "" : feedback[i] ? "correct-text" : "wrong-text"}" id="feedback-${i}" role="status" aria-live="polite">${feedback[i] === undefined ? "" : esc(answerFeedback(i))}</p></div></section>`;
    })
    .join("");
  positionConfirmations();
  for (const b of document.querySelectorAll("[data-question]"))
    b.onclick = () => selectChoice(+b.dataset.question, +b.dataset.choice);
  for (const b of document.querySelectorAll("[data-confirm]"))
    b.onclick = () =>
      commitChoice(+b.dataset.confirm, pending[+b.dataset.confirm]);
  for (const b of document.querySelectorAll("[data-cancel]"))
    b.onclick = () => cancelSelection(+b.dataset.cancel);
  for (const b of document.querySelectorAll("[data-toggle]"))
    b.onclick = () => {
      const i = +b.dataset.toggle,
        wasExpanded = b.getAttribute("aria-expanded") === "true";
      clearTimeout(collapseTimers.get(i));
      collapseTimers.delete(i);
      holdOpen.delete(i);
      if (wasExpanded) expandedCompleted.delete(i);
      else expandedCompleted.add(i);
      renderActivityStable();
      document
        .querySelector(`[data-toggle="${i}"]`)
        ?.focus({ preventScroll: true });
    };
  const tooltip = $(".results-tooltip");
  if (tooltip) tooltip.onclick = () => tooltip.focus();
  $("#results").onclick = () => {
    if (!isComplete(c, attempts)) return;
    if (session.preview) renderResults();
    else location.hash = activityRoute("results");
  };
  if ($("#unfinished"))
    $("#unfinished").onclick = () => {
      if (activeConfirmation(pending) !== null) return;
      const i = nextUnfinished(c, attempts, navigationCursor);
      if (i < 0) return;
      navigationCursor = i;
      questionIndex = i;
      if (!prefs.allQuestions) renderActivity();
      const target = $("#qtitle-" + i);
      target.setAttribute("tabindex", "-1");
      target.scrollIntoView({
        block: "center",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
      target.focus({ preventScroll: true });
    };
  if (!prefs.allQuestions) {
    $("#previous").onclick = () => {
      if (activeConfirmation(pending) !== null) return;
      questionIndex--;
      navigationCursor = questionIndex;
      renderActivity();
      focusQuestion(questionIndex);
    };
    $("#next").onclick = () => {
      if (activeConfirmation(pending) !== null) return;
      questionIndex++;
      navigationCursor = questionIndex;
      renderActivity();
      focusQuestion(questionIndex);
    };
  }
  syncConfirmationLock();
}
function syncConfirmationLock() {
  if (!session || view !== "activity") return;
  const owner = activeConfirmation(pending),
    { c, attempts } = session;
  for (const b of document.querySelectorAll("[data-question]")) {
    const i = +b.dataset.question,
      j = +b.dataset.choice;
    const alreadyLocked =
      attempts[i].includes(c.answers[i]) ||
      attempts[i].includes(j) ||
      remainingAnswer(c, attempts, i) !== null;
    const confirmationLocked = owner !== null && i !== owner;
    b.disabled = alreadyLocked || confirmationLocked;
    b.classList.toggle(
      "confirmation-locked",
      confirmationLocked && !alreadyLocked,
    );
  }
  if ($("#previous"))
    $("#previous").disabled = owner !== null || questionIndex === 0;
  if ($("#next"))
    $("#next").disabled =
      owner !== null || questionIndex === c.answers.length - 1;
  if ($("#unfinished")) $("#unfinished").disabled = owner !== null;
  $("#confirm-setting").disabled = owner !== null;
}
function cancelSelection(i) {
  if (activeConfirmation(pending) !== i) return;
  const selected = pending[i];
  delete pending[i];
  renderActivityStable();
  document
    .querySelector(`[data-question="${i}"][data-choice="${selected}"]`)
    ?.focus({ preventScroll: true });
}
function focusQuestion(i) {
  const target = $("#qtitle-" + i);
  if (target) {
    target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }
}
function renderActivityStable() {
  const rows = Array.from(document.querySelectorAll(".answer-row"));
  const anchor =
    rows.find((el) => el.getBoundingClientRect().top >= 0) ??
    rows.find((el) => el.getBoundingClientRect().bottom > 0);
  const top = anchor?.getBoundingClientRect().top,
    id = anchor?.id;
  const active = document.activeElement;
  const question = active?.dataset.question,
    choice = active?.dataset.choice,
    confirm = active?.dataset.confirm,
    toggle = active?.dataset.toggle,
    focusId = active?.id;
  renderActivity();
  if (id && $("#" + id))
    window.scrollBy(0, $("#" + id).getBoundingClientRect().top - top);
  const selector =
    question !== undefined
      ? `[data-question="${question}"][data-choice="${choice}"]`
      : confirm !== undefined
        ? `[data-confirm="${confirm}"]`
        : toggle !== undefined
          ? `[data-toggle="${toggle}"]`
          : focusId
            ? "#" + CSS.escape(focusId)
            : null;
  const target = selector ? document.querySelector(selector) : null;
  if (target && !target.disabled && target.getClientRects().length) {
    if (!target.matches("button, a[href], input, select, textarea, [tabindex]"))
      target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }
}
function clearSessionTimers() {
  pending = {};
  for (const timer of revealTimers.values()) clearTimeout(timer);
  for (const timer of collapseTimers.values()) clearTimeout(timer);
  revealTimers.clear();
  collapseTimers.clear();
  holdOpen.clear();
  expandedCompleted.clear();
}
function keepCompletedOpen(i) {
  const owner = session;
  holdOpen.add(i);
  expandedCompleted.delete(i);
  clearTimeout(collapseTimers.get(i));
  collapseTimers.set(
    i,
    setTimeout(() => {
      collapseTimers.delete(i);
      if (session !== owner) return;
      holdOpen.delete(i);
      if (view === "activity" && prefs.allQuestions) renderActivityStable();
    }, 2000),
  );
}
function scheduleReveal(i) {
  if (revealTimers.has(i)) return;
  const owner = session;
  feedback[i] = false;
  revealTimers.set(
    i,
    setTimeout(() => {
      revealTimers.delete(i);
      if (
        session !== owner ||
        revealRemaining(session.c, session.attempts, i) === null
      )
        return;
      session.autoRevealed.add(i);
      feedback[i] = "auto";
      delete pending[i];
      keepCompletedOpen(i);
      persist();
      if (view === "activity") {
        renderActivityStable();
        announceFeedback(i);
      }
    }, 1000),
  );
}
function answerFeedback(i) {
  const { c, attempts } = session;
  const points = !prefs.hideScores
    ? ` ${fmt(rowScore(c, attempts, i))} points.`
    : "";
  if (feedback[i] === "auto")
    return `${letters[c.answers[i]]} revealed automatically—the only remaining answer.${points}`;
  if (remainingAnswer(c, attempts, i) !== null)
    return `Question ${c.startNumber + i}: Incorrect. Only one choice remains.`;
  return `Question ${c.startNumber + i}: ${feedback[i] ? "Correct." + points : "Incorrect. Try another answer."}`;
}
function announceFeedback(i) {
  const element = $("#feedback-" + i);
  if (!element) return;
  element.textContent = "";
  requestAnimationFrame(() => {
    if (element.isConnected) element.textContent = answerFeedback(i);
  });
}

function positionConfirm(i) {
  const row = $("#confirm-" + i);
  if (!row || row.hidden || pending[i] === undefined || !session) return;
  const choice = document.querySelector(
    `[data-question="${i}"][data-choice="${pending[i]}"]`,
  );
  if (!choice) return;
  const button = row.querySelector("button"),
    bounds = row.getBoundingClientRect(),
    anchor = choice.getBoundingClientRect();
  button.style.marginLeft =
    confirmationLeft(
      anchor.left - bounds.left,
      anchor.width,
      button.getBoundingClientRect().width,
      bounds.width,
      pending[i],
      session.c.choiceCount,
    ) + "px";
  const cancel = row.querySelector("[data-cancel]");
  if (cancel) {
    const left = parseFloat(button.style.marginLeft),
      width = button.getBoundingClientRect().width,
      cancelWidth = cancel.getBoundingClientRect().width;
    let cancelLeft = left + width + 8,
      stacked = false;
    if (cancelLeft + cancelWidth > bounds.width) {
      if (left >= cancelWidth + 8) cancelLeft = left - cancelWidth - 8;
      else {
        cancelLeft = Math.max(0, Math.min(left, bounds.width - cancelWidth));
        stacked = true;
      }
    }
    cancel.style.left = cancelLeft + "px";
    cancel.style.top = stacked ? button.offsetHeight + 8 + "px" : "0";
    row.style.paddingBottom = stacked ? cancel.offsetHeight + 8 + "px" : "";
  }
}
function positionConfirmations() {
  if (view !== "activity") return;
  for (const i of Object.keys(pending)) positionConfirm(Number(i));
}
new ResizeObserver(positionConfirmations).observe(app);
document.fonts.ready.then(positionConfirmations);
function activityRoute(mode) {
  return `/${mode}/${session.token}`;
}

function requireCompletedActivity() {
  if (isComplete(session.c, session.attempts)) return true;
  if (!session.preview && location.hash.startsWith("#/results/"))
    history.replaceState(null, "", "#" + activityRoute("activity"));
  renderActivity();
  return false;
}
function selectChoice(i, j) {
  const owner = activeConfirmation(pending);
  if (owner !== null && owner !== i) return;
  if (remainingAnswer(session.c, session.attempts, i) !== null) return;
  navigationCursor = i;
  if (prefs.confirm) {
    pending[i] = j;
    const section = $("#question-" + i);
    for (const b of section.querySelectorAll("[data-question]"))
      if (!b.disabled) {
        b.classList.toggle("selected", +b.dataset.choice === j);
        b.setAttribute("aria-pressed", String(+b.dataset.choice === j));
      }
    const row = $("#confirm-" + i);
    row.hidden = false;
    row.querySelector("button").textContent = "Confirm " + letters[j];
    positionConfirm(i);
    syncConfirmationLock();
  } else commitChoice(i, j);
}
function commitChoice(i, j) {
  const owner = activeConfirmation(pending);
  if (owner !== null && owner !== i) return;
  const { c, attempts } = session;
  if (
    !Number.isInteger(j) ||
    j < 0 ||
    j >= c.choiceCount ||
    attempts[i].includes(j) ||
    attempts[i].includes(c.answers[i]) ||
    remainingAnswer(c, attempts, i) !== null
  )
    return;
  attempts[i].push(j);
  navigationCursor = i;
  delete pending[i];
  feedback[i] = j === c.answers[i];
  if (feedback[i]) keepCompletedOpen(i);
  persist();
  renderActivity();
  announceFeedback(i);
  const section = $("#question-" + i);
  const target =
    section.querySelector("button:not(:disabled)") ||
    section.querySelector("h2");
  target.setAttribute("tabindex", target.tagName === "BUTTON" ? "0" : "-1");
  target.focus({ preventScroll: true });
}
function renderResults() {
  if (!requireCompletedActivity()) return;
  view = "results";
  const { c, attempts } = session;
  setView("Results");
  app.innerHTML =
    heading() +
    `<div class="summary"><span class="final-score">Final Score <strong class="score">${fmt(totalScore(c, attempts))} / ${fmt(maximum(c))}</strong></span></div><ul class="report-list">${c.answers
      .map((answer, i) => {
        const tried = attempts[i],
          done = tried.includes(answer);
        return `<li><strong>Q${c.startNumber + i}</strong><span class="attempts">${tried.length ? tried.map((a) => `<span class="${a === answer ? "correct-text" : "wrong-text"}">${letters[a]} ${feedbackSymbol(a === answer)}<span class="sr-only"> ${a === answer ? "Correct" : "Incorrect"}</span></span>`).join(" → ") : "Unanswered"}${tried.length && !done ? " · Unfinished" : ""}</span><strong>${fmt(rowScore(c, attempts, i))} / ${fmt(c.points[0])}</strong></li>`;
      })
      .join(
        "",
      )}</ul><div class="toolbar"><button id="pdf">Download Score Report</button><button id="back" class="secondary">Back to activity</button></div>`;
  wirePreview();
  $("#back").onclick = () => {
    if (session.preview) renderActivity();
    else location.hash = activityRoute("activity");
  };
  $("#pdf").onclick = () => runExport("pdf", exportPDF);
}
async function runExport(id, fn) {
  if (!requireCompletedActivity()) return;
  const b = $("#" + id);
  b.disabled = true;
  const label = b.textContent;
  b.textContent = "Preparing…";
  try {
    await fn(session);
    toast("Export ready.");
  } catch (e) {
    toast("Could not export: " + e.message);
  } finally {
    b.disabled = false;
    b.textContent = label;
  }
}
async function route() {
  const generation = ++routeGeneration;
  const hash = location.hash.slice(1) || "/";
  if (hash === "/") {
    landing();
    return;
  }
  if (hash === "/create") {
    creator();
    return;
  }
  if (hash === "/example") {
    example();
    return;
  }
  const match = hash.match(/^\/(activity|results|edit)\/([\w-]+)$/);
  if (!match) {
    showError("This page could not be found.");
    return;
  }
  app.innerHTML = '<p class="muted" role="status">Opening activity…</p>';
  try {
    const [, mode, token] = match;
    const c = await decode(token, mode === "edit" ? "edit" : "activity");
    const id = await activityId(c);
    if (generation !== routeGeneration) return;
    if (mode === "edit") {
      draft = c;
      storeDraft();
      creator();
      return;
    }
    if (!session || session.id !== id || session.preview)
      startSession(c, token, false, id);
    else session.token = token;
    if (mode === "results") renderResults();
    else renderActivity();
  } catch (e) {
    if (generation === routeGeneration)
      showError(
        "This activity link is invalid, incomplete, or unsupported. " +
          (e.message.includes("browser")
            ? e.message
            : "Please ask your instructor for the full link."),
      );
  }
}
function showError(message) {
  clearSessionTimers();
  session = null;
  view = "error";
  setView("Unable to open activity");
  app.innerHTML = `<h1>Unable to open activity</h1><p role="alert">${esc(message)}</p><a href="#/create">Create an activity</a>`;
}
window.addEventListener("hashchange", route);
window.addEventListener("storage", (e) => {
  if (session && !session.preview && e.key === "sf.activity." + session.id) {
    const stored = read(e.key, {});
    session.attempts = sanitizeAttempts(session.c, stored.attempts);
    session.autoRevealed = restoreAutomaticReveals(
      session.c,
      session.attempts,
      stored.autoRevealed,
    );
    pending = {};
    feedback = {};
    for (const i of session.autoRevealed) feedback[i] = "auto";
    if (view === "activity") renderActivity();
    else if (view === "results") renderResults();
    toast("Progress updated from another tab.");
  }
});
route();
