/* practice.js — Full Practice Session Logic */

// ── Load Settings ─────────────────────────────────────────────────────
const raw = sessionStorage.getItem('practiceSettings');
if (!raw) { window.location.href = 'index.html'; }
const S = JSON.parse(raw);

// ── Session State ──────────────────────────────────────────────────────
let state = {
  current: 0,
  total: S.count,
  score: 0,
  correct: 0,
  wrong: 0,
  skipped: 0,
  streak: 0,
  bestStreak: 0,
  history: [],
  timerSeconds: S.timer,
  timerInterval: null,
  currentQuestion: null,
  answered: false,
};

// ── Prefetch Cache ─────────────────────────────────────────────────────
// Holds a Promise for the NEXT question so it's ready by the time
// the user finishes reading feedback and clicks "Next".
let prefetchPromise = null;

function buildFetchBody() {
  return JSON.stringify({
    classLevel: S.classLevel || '11',
    subject: S.subject,
    examType: S.examType,
    questionType: S.questionType,
    difficulty: S.difficulty,
    topic: S.topic || '',
  });
}

function prefetchNext() {
  // Don't prefetch if we're already on the last question
  if (state.current + 1 >= state.total) return;
  prefetchPromise = fetch('/api/generate-question', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: buildFetchBody(),
  })
    .then(r => r.json())
    .catch(() => null); // silently ignore prefetch errors
}

// ── DOM Refs ───────────────────────────────────────────────────────────
const $loading = document.getElementById('loading-card');
const $errorCard = document.getElementById('error-card');
const $questionPane = document.getElementById('question-pane');
const $answerPane = document.getElementById('answer-pane');
const $progress = document.getElementById('progress-fill');
const $progressTxt = document.getElementById('progress-text');
const $score = document.getElementById('hdr-score');
const $streak = document.getElementById('streak-count');
const $timerVal = document.getElementById('timer-val');
const $timerWrap = document.getElementById('timer-wrap');
const $feedback = document.getElementById('feedback-panel');
const $nextBtn = document.getElementById('next-btn');
const $skipBtn = document.getElementById('skip-btn');
const $optGrid = document.getElementById('options-grid');
const $numWrap = document.getElementById('numerical-input-wrap');
const $shortWrap = document.getElementById('short-input-wrap');
const $doneOverlay = document.getElementById('session-done-overlay');

// ── Header Init ────────────────────────────────────────────────────────
document.getElementById('hdr-subject').textContent = S.subject;
document.getElementById('hdr-exam').textContent = S.examType;
if (S.timer === 0) $timerWrap.classList.add('hidden');

// ── Utility ────────────────────────────────────────────────────────────
function show(el) { el.classList.remove('hidden'); }
function hide(el) { el.classList.add('hidden'); }
function updateProgress() {
  const pct = (state.current / state.total) * 100;
  $progress.style.width = pct + '%';
  $progressTxt.textContent = `${state.current} / ${state.total}`;
  $score.textContent = state.score;
  $streak.textContent = state.streak;
}

// ── Safe math text setter ──────────────────────────────────────────────
// NEVER use innerHTML for LaTeX content — it corrupts $ delimiters and
// backslashes via HTML parsing BEFORE MathJax can process them.
// Always set LaTeX strings via textContent so MathJax gets the raw text.
function setMathText(el, text) {
  el.textContent = String(text || '');
}

// Build a <li> element with LaTeX-safe textContent
function makeMathLi(text) {
  const li = document.createElement('li');
  li.textContent = String(text || '');
  return li;
}

function triggerMathJax() {
  if (window.MathJax && window.MathJax.typesetPromise) {
    window.MathJax.typesetPromise().catch(err => console.error('MathJax error:', err));
  }
}

// ── Timer ──────────────────────────────────────────────────────────────
function startTimer() {
  if (S.timer === 0) return;
  clearInterval(state.timerInterval);
  state.timerSeconds = S.timer;
  $timerVal.className = 'timer-val';
  $timerVal.textContent = formatTime(state.timerSeconds);

  state.timerInterval = setInterval(() => {
    state.timerSeconds--;
    $timerVal.textContent = formatTime(state.timerSeconds);

    if (state.timerSeconds <= 10) $timerVal.className = 'timer-val critical';
    else if (state.timerSeconds <= 20) $timerVal.className = 'timer-val warning';

    if (state.timerSeconds <= 0) {
      clearInterval(state.timerInterval);
      if (!state.answered) timeUp();
    }
  }, 1000);
}

function stopTimer() { clearInterval(state.timerInterval); }

function formatTime(s) {
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return m > 0 ? `${m}:${String(sec).padStart(2, '0')}` : `${s}s`;
}

function timeUp() {
  state.answered = true;
  state.skipped++;
  addHistory('skipped', 'Time Up');
  showFeedback('skip');
  showNextRow();
}

// ── Load Question (with prefetch support) ─────────────────────────────
async function loadNextQuestion() {
  hide($errorCard);
  hide($questionPane);
  hide($answerPane);
  show($loading);

  try {
    let data;

    if (prefetchPromise) {
      document.getElementById('loading-sub').textContent = 'Loading next question...';
      data = await prefetchPromise;
      prefetchPromise = null;
      if (!data || !data.success) {
        console.warn('Prefetch failed, doing a manual retry...');
        data = null; // force a manual fetch below
      }
    }

    if (!data) {
      document.getElementById('loading-sub').textContent = `Question ${state.current + 1} of ${state.total} — ${S.subject}`;
      const res = await fetch('/api/generate-question', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: buildFetchBody(),
      });
      data = await res.json();
      if (!data.success) throw new Error(data.error || 'Failed to generate question');
    }

    state.currentQuestion = data.question;
    renderQuestion(data.question);
    hide($loading);
    show($questionPane);
    show($answerPane);
    updateProgress();
    startTimer();

  } catch (err) {
    hide($loading);
    show($errorCard);
    document.getElementById('error-title').textContent = 'Failed to generate question';
    document.getElementById('error-msg').textContent = err.message;
    prefetchPromise = null;
    console.error(err);
  }
}

// ── Render Question ────────────────────────────────────────────────────
function renderQuestion(q) {
  // Reset
  state.answered = false;
  $optGrid.innerHTML = '';
  hide($numWrap);
  hide($shortWrap);
  hide($feedback);
  hide($nextBtn);
  show($skipBtn);
  document.getElementById('assertion-block').classList.add('hidden');
  document.getElementById('given-block').classList.add('hidden');
  document.getElementById('deeper-result').classList.add('hidden');
  document.getElementById('steps-block').classList.add('hidden');
  document.getElementById('keypoints-block').classList.add('hidden');
  document.getElementById('correct-ans-block').classList.add('hidden');

  // Meta
  const typeLabels = { mcq: 'MCQ', numerical: 'Numerical', assertion: 'Assertion-Reason', short: 'Short Answer', predict: 'Predict Output' };
  document.getElementById('q-type-badge').textContent = typeLabels[q.type] || q.type.toUpperCase();
  document.getElementById('q-topic').textContent = q.topic || S.subject;
  const diffEl = document.getElementById('q-diff');
  diffEl.textContent = q.difficulty || S.difficulty;
  diffEl.className = 'p-q-diff ' + (q.difficulty || S.difficulty).toLowerCase();

  // Question number
  const qNumDisplay = document.getElementById('q-num-display');
  if (qNumDisplay) qNumDisplay.textContent = `Q${state.current + 1}`;

  // Question content
  if (q.type === 'assertion') {
    document.getElementById('q-text-main').textContent = '';
    const ab = document.getElementById('assertion-block');
    ab.classList.remove('hidden');
    document.getElementById('assertion-stmt').textContent = q.assertion;
    document.getElementById('reason-stmt').textContent = q.reason;
  } else {
    document.getElementById('q-text-main').textContent = q.question;
  }

  // Given values (numerical) — use DOM nodes, NOT innerHTML, to preserve LaTeX
  if (q.type === 'numerical' && q.given && q.given.length) {
    const gb = document.getElementById('given-block');
    const gl = document.getElementById('given-list');
    gl.innerHTML = '';
    q.given.forEach(g => gl.appendChild(makeMathLi(g)));
    gb.classList.remove('hidden');
  }

  // Render by type
  if (q.type === 'mcq' || q.type === 'assertion') {
    renderOptions(q);
  } else if (q.type === 'numerical') {
    show($numWrap);
    const numInput = document.getElementById('num-answer');
    const numBtn = document.getElementById('submit-num-btn');
    numInput.value = '';
    numInput.disabled = false;
    numBtn.disabled = false;
    numInput.focus();
  } else if (q.type === 'short' || q.type === 'predict') {
    show($shortWrap);
    const shortArea = document.getElementById('short-answer');
    const shortBtn = document.getElementById('submit-short-btn');
    shortArea.value = '';
    shortArea.disabled = false;
    shortBtn.disabled = false;

    // Dynamic placeholder
    if (q.type === 'predict') {
      shortArea.placeholder = "Write the exact expected output here...";
    } else {
      shortArea.placeholder = "Write your answer here...";
    }

    shortArea.focus();
  }

  // Animate panes in
  $questionPane.classList.remove('animate-in');
  $answerPane.classList.remove('animate-in');
  void $questionPane.offsetWidth;
  $questionPane.classList.add('animate-in');
  show($questionPane);
  show($answerPane);
  
  // Reset scroll position for independent panels
  const rightPanel = document.getElementById('p-right');
  const leftPanel = document.getElementById('p-left');
  if (rightPanel) rightPanel.scrollTop = 0;
  if (leftPanel) leftPanel.scrollTop = 0;

  // Trigger MathJax after DOM update
  triggerMathJax();
  if (typeof switchFeedbackTab === 'function') switchFeedbackTab('solution');

  // 🚀 Start fetching the NEXT question RIGHT NOW while the user reads this one
  // By the time they answer, the next question will already be ready
  prefetchNext();
}

// ── Render MCQ / Assertion Options ────────────────────────────────────
function renderOptions(q) {
  // Guard: if options are missing or malformed, trigger a retry
  if (!q.options || !Array.isArray(q.options) || q.options.length < 2) {
    console.warn('Bad options data, retrying...', q.options);
    hide($questionPane);
    hide($answerPane);
    show($errorCard);
    document.getElementById('error-title').textContent = 'Question format error — retrying...';
    document.getElementById('error-msg').textContent = 'The AI returned a malformed question. Click Retry.';
    return;
  }

  const isAssertion = q.type === 'assertion';
  $optGrid.className = isAssertion ? 'options-grid full-width' : 'options-grid';

  q.options.forEach((opt, i) => {
    const letters = ['A', 'B', 'C', 'D'];
    const btn = document.createElement('button');
    btn.className = 'option-btn';
    btn.id = `opt-${i}`;

    // Build letter badge
    const letterSpan = document.createElement('span');
    letterSpan.className = 'p-opt-letter';
    letterSpan.textContent = letters[i];

    // Build text span — use textContent so LaTeX $...$ reaches MathJax intact
    const textSpan = document.createElement('span');
    textSpan.className = 'p-opt-text';
    // Strip leading "A) " prefix. Normalise literal \n to space.
    // Fix LLM hallucinations: \v is invalid LaTeX but often used for velocity.
    let text = String(opt).replace(/^[A-Da-d][\)\.]?\s*/, '').replace(/\\n/g, ' ');
    text = text.replace(/\\v(?![a-zA-Z])/g, 'v');
    textSpan.textContent = text;

    btn.appendChild(letterSpan);
    btn.appendChild(textSpan);
    btn.onclick = () => checkMCQ(letters[i], btn, q);
    $optGrid.appendChild(btn);
  });
}

// ── MCQ Answer Check ──────────────────────────────────────────────────
function checkMCQ(chosen, btn, q) {
  if (state.answered) return;
  state.answered = true;
  stopTimer();

  const correct = (chosen.toUpperCase() === String(q.correct).trim().toUpperCase().charAt(0));
  btn.classList.add(correct ? 'correct' : 'wrong');

  if (!correct) {
    // Highlight correct answer button green
    const letters = ['A', 'B', 'C', 'D'];
    const ci = letters.indexOf(q.correct.toUpperCase());
    if (ci >= 0) {
      const cb = document.getElementById(`opt-${ci}`);
      if (cb) cb.classList.add('correct');
    }
    // Show the correct answer text cleanly
    const correctOptionRaw = (q.options[ci] || '');
    const correctOptionText = correctOptionRaw.replace(/^[A-Da-d][\)\.]\s*/, '');
    document.getElementById('correct-ans-block').classList.remove('hidden');
    document.getElementById('correct-ans-text').textContent = `${q.correct.toUpperCase()}) ${correctOptionText}`;
  }

  // Disable all options
  $optGrid.querySelectorAll('.option-btn').forEach(b => b.disabled = true);

  // Update score
  if (correct) {
    state.correct++;
    state.streak++;
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    state.score += 10 + (state.streak > 2 ? (state.streak - 2) * 2 : 0); // streak bonus
    addHistory('correct', chosen);
    showFeedback('correct');
  } else {
    state.wrong++;
    state.streak = 0;
    addHistory('wrong', chosen);
    showFeedback('wrong');
  }
  $streak.textContent = state.streak;
  $score.textContent = state.score;
  showNextRow();
}

// ── Helper: extract numeric value from strings like "3696 cm³" or "9.8 m/s²"
function extractNumber(str) {
  const match = String(str).replace(/,/g, '').match(/[-+]?\d*\.?\d+/);
  return match ? parseFloat(match[0]) : null;
}

// ── Numerical Answer Check ─────────────────────────────────────────────
function submitNumerical() {
  if (state.answered) return;
  const ans = document.getElementById('num-answer').value.trim();
  if (!ans) return;
  state.answered = true;
  stopTimer();

  const q = state.currentQuestion;
  document.getElementById('num-answer').disabled = true;
  document.getElementById('submit-num-btn').disabled = true;

  // Always show correct answer + steps
  document.getElementById('correct-ans-block').classList.remove('hidden');
  document.getElementById('correct-ans-text').textContent = q.correct;

  if (q.steps && q.steps.length) {
    document.getElementById('steps-block').classList.remove('hidden');
    const sl = document.getElementById('steps-list');
    sl.innerHTML = '';
    q.steps.forEach(s => sl.appendChild(makeMathLi(s)));
  }

  // ── Smart numeric comparison with 2% tolerance ────────────────────────
  // Handles rounding differences (e.g. π = 3.14 vs 22/7 = 3.142...)
  const userNum = extractNumber(ans);
  const correctNum = extractNumber(q.correct);

  let isCorrect = false;
  if (userNum !== null && correctNum !== null && correctNum !== 0) {
    isCorrect = Math.abs(userNum - correctNum) / Math.abs(correctNum) <= 0.02;
  } else if (userNum !== null && correctNum === 0) {
    isCorrect = Math.abs(userNum) < 0.01;
  } else {
    // Fallback: string match (for answers like "infinite", "undefined")
    isCorrect = ans.toLowerCase().replace(/\s/g, '') === String(q.correct).toLowerCase().replace(/\s/g, '');
  }

  if (isCorrect) {
    state.correct++;
    state.streak++;
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    state.score += 10 + (state.streak > 2 ? (state.streak - 2) * 2 : 0);
    addHistory('correct', ans);
    showFeedback('correct');
  } else {
    state.wrong++;
    state.streak = 0;
    addHistory('wrong', ans);
    showFeedback('wrong');
  }

  $streak.textContent = state.streak;
  $score.textContent = state.score;
  showNextRow();
}

// ── Short Answer Check ─────────────────────────────────────────────────
function submitShort() {
  if (state.answered) return;
  const ans = document.getElementById('short-answer').value.trim();
  if (!ans) return;
  state.answered = true;
  stopTimer();

  const q = state.currentQuestion;
  document.getElementById('short-answer').disabled = true;
  document.getElementById('submit-short-btn').disabled = true;

  // Show key points to self-evaluate — DOM nodes to preserve LaTeX
  if (q.key_points && q.key_points.length) {
    document.getElementById('keypoints-block').classList.remove('hidden');
    const kpl = document.getElementById('kp-list');
    kpl.innerHTML = '';
    q.key_points.forEach(p => kpl.appendChild(makeMathLi(p)));
  }

  // Show the actual model answer/code fix
  if (q.answer || q.correct) {
    document.getElementById('correct-ans-block').classList.remove('hidden');
    document.getElementById('correct-ans-text').textContent = q.answer || q.correct;
  }

  addHistory('correct', ans); // self-evaluated
  showFeedback('short');
  showNextRow();
}

// ── Skip ──────────────────────────────────────────────────────────────
function skipQuestion() {
  if (state.answered) return;
  state.answered = true;
  stopTimer();
  state.skipped++;
  state.streak = 0;
  $streak.textContent = state.streak;
  addHistory('skipped', '–');
  showFeedback('skip');
  showNextRow();
}

// ── Feedback Panel ─────────────────────────────────────────────────────
function showFeedback(type) {
  const q = state.currentQuestion;
  const header = document.getElementById('feedback-header');
  const icon = document.getElementById('feedback-icon');
  const title = document.getElementById('feedback-title');
  const points = document.getElementById('feedback-points');

  if (type === 'correct') {
    header.className = 'p-verdict correct-bg';
    icon.textContent = '✅';
    title.textContent = state.streak > 2 ? `Correct! 🔥 ${state.streak} streak!` : 'Correct!';
    title.style.color = 'var(--emerald)';
    points.textContent = `+${10 + (state.streak > 2 ? (state.streak - 2) * 2 : 0)}`;
  } else if (type === 'wrong') {
    header.className = 'p-verdict wrong-bg';
    icon.textContent = '❌';
    title.textContent = 'Incorrect';
    title.style.color = 'var(--red)';
    points.textContent = '+0';
  } else if (type === 'short') {
    header.className = 'p-verdict';
    header.style.background = 'rgba(139,92,246,0.1)';
    icon.textContent = '📝';
    title.textContent = 'Self-evaluate your answer:';
    title.style.color = 'var(--purple-light)';
    points.textContent = '';
  } else {
    header.className = 'p-verdict skip-bg';
    icon.textContent = '⏭';
    title.textContent = type === 'skip' && state.answered && state.skipped > 0 ? 'Skipped' : 'Time Up!';
    title.style.color = 'var(--text-muted)';
    points.textContent = '+0';
  }

  // Explanation (replace literal \n with real newline for proper white-space pre-wrap)
  let exp = String(q.explanation || '').replace(/\\n/g, '\n');
  // Handle cases where the AI forgot newlines entirely (e.g. "B WRONG:", "C WRONG:")
  exp = exp.replace(/\s?([A-D]\sWRONG:)/g, '\n\n$1');
  exp = exp.replace(/^(CORRECT:)/g, '$1');
  document.getElementById('exp-text').textContent = exp.trim();
  
  document.getElementById('deeper-btn').disabled = false;
  document.getElementById('deeper-btn').textContent = '🔍 Explain More Deeply';

  show($feedback);
  
  // Scroll the right panel down smoothly to show feedback
  const rightPanel = document.getElementById('p-right');
  if (rightPanel) {
    rightPanel.scrollTo({ top: rightPanel.scrollHeight, behavior: 'smooth' });
  }
  
  triggerMathJax();
}

function switchFeedbackTab(tab) {
  document.getElementById('tab-btn-solution').classList.toggle('active', tab === 'solution');
  document.getElementById('tab-btn-analysis').classList.toggle('active', tab === 'analysis');
  
  document.getElementById('tab-solution').classList.toggle('active', tab === 'solution');
  document.getElementById('tab-analysis').classList.toggle('active', tab === 'analysis');
}

function showNextRow() {
  hide($skipBtn);
  show($nextBtn);
  // Prefetch already started when this question was displayed (in renderQuestion)
}

// ── Next Question ─────────────────────────────────────────────────────
function nextQuestion() {
  state.current++;
  if (state.current >= state.total) {
    showSessionDone();
  } else {
    loadNextQuestion();
  }
}

// ── Deeper Explanation ─────────────────────────────────────────────────
async function getDeeperExplanation() {
  const btn = document.getElementById('deeper-btn');
  const resultEl = document.getElementById('deeper-result');
  const textEl = document.getElementById('deeper-text');

  btn.disabled = true;
  btn.textContent = '⏳ Loading...';
  show(resultEl);
  textEl.textContent = 'Fetching deeper explanation...';

  try {
    const res = await fetch('/api/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: state.currentQuestion, subject: S.subject, examType: S.examType }),
    });
    const data = await res.json();
    if (data.success) {
      textEl.textContent = data.explanation;
      btn.textContent = '✓ Explained';
      triggerMathJax();
    } else {
      textEl.textContent = 'Could not fetch deeper explanation. ' + (data.error || '');
      btn.disabled = false;
      btn.textContent = '🔍 Retry';
    }
  } catch (err) {
    textEl.textContent = 'Network error: ' + err.message;
    btn.disabled = false;
    btn.textContent = '🔍 Retry';
  }
}

// ── History ────────────────────────────────────────────────────────────
function addHistory(result, userAnswer) {
  state.history.push({
    question: state.currentQuestion,
    result,
    userAnswer,
    qNumber: state.current + 1,
  });
}

// ── Session Done ──────────────────────────────────────────────────────
function showSessionDone() {
  updateProgress();
  stopTimer();

  const total = state.correct + state.wrong + state.skipped;
  const pct = total > 0 ? Math.round((state.correct / total) * 100) : 0;

  document.getElementById('fs-correct').textContent = state.correct;
  document.getElementById('fs-wrong').textContent = state.wrong;
  document.getElementById('fs-skipped').textContent = state.skipped;
  document.getElementById('fs-streak').textContent = state.bestStreak;
  document.getElementById('ring-pct').textContent = pct + '%';

  // Emoji based on score
  const emojis = ['😓', '😐', '🙂', '😊', '🎉', '🏆'];
  const ei = Math.min(Math.floor(pct / 20), 5);
  document.getElementById('done-emoji').textContent = emojis[ei];

  // Animate ring
  setTimeout(() => {
    const fill = document.getElementById('ring-fill-el');
    const circumference = 314;
    fill.style.strokeDashoffset = circumference - (pct / 100) * circumference;
  }, 100);

  show($doneOverlay);

  // Save results for results page
  const resultsData = {
    settings: S,
    score: state.score,
    correct: state.correct,
    wrong: state.wrong,
    skipped: state.skipped,
    bestStreak: state.bestStreak,
    pct,
    history: state.history,
    date: new Date().toISOString(),
  };
  sessionStorage.setItem('practiceResults', JSON.stringify(resultsData));
}

function goToResults() {
  window.location.href = 'results.html';
}

function restartSession() {
  state = {
    current: 0, total: S.count, score: 0, correct: 0,
    wrong: 0, skipped: 0, streak: 0, bestStreak: 0,
    history: [], timerSeconds: S.timer, timerInterval: null,
    currentQuestion: null, answered: false,
  };
  hide($doneOverlay);
  loadNextQuestion();
}

// ── Enter key for numerical input ────────────────────────────────────
document.getElementById('num-answer').addEventListener('keydown', e => {
  if (e.key === 'Enter') submitNumerical();
});

// ── SVG Gradient for ring ────────────────────────────────────────────
document.querySelector('.ring-svg').insertAdjacentHTML('beforeend', `
  <defs>
    <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#8b5cf6"/>
      <stop offset="100%" stop-color="#22d3ee"/>
    </linearGradient>
  </defs>
`);

// ── Start ─────────────────────────────────────────────────────────────
loadNextQuestion();
