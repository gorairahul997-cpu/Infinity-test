/* home.js — Landing page logic */

// ── State ────────────────────────────────────────────────────────────
let selectedClass   = null;
let selectedSubject = null;
let selectedExam    = null;
let selectedQType   = null;
let selectedDiff    = 'Medium';

// ── Selectors ────────────────────────────────────────────────────────
function selectClass(btn) {
  document.querySelectorAll('.class-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  selectedClass = btn.dataset.class;
  clearError();
}

function selectSubject(btn) {
  document.querySelectorAll('.subj-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  selectedSubject = btn.dataset.subject;
  clearError();
}

function selectPill(btn, groupId) {
  document.querySelectorAll(`#${groupId} .pill-btn`).forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  if (groupId === 'exam-group') { selectedExam = btn.dataset.value; clearError(); }
  if (groupId === 'diff-group') { selectedDiff = btn.dataset.value; }
}

function selectQType(btn) {
  document.querySelectorAll('.fmt-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  selectedQType = btn.dataset.value;
  clearError();
}

function updateCount(input) {
  document.getElementById('count-display').textContent = input.value;
}

// ── Validation & Start ────────────────────────────────────────────────
function startPractice() {
  clearError();
  if (!selectedClass)   return showError('Please select your class (9, 10, 11, or 12).');
  if (!selectedSubject) return showError('Please select a subject.');
  if (!selectedExam)    return showError('Please select a target exam.');
  if (!selectedQType)   return showError('Please choose a question format.');

  const settings = {
    classLevel:   selectedClass,
    subject:      selectedSubject,
    examType:     selectedExam,
    questionType: selectedQType,
    difficulty:   selectedDiff,
    count:        parseInt(document.getElementById('q-count').value, 10),
    timer:        parseInt(document.getElementById('timer-select').value, 10),
    topic:        document.getElementById('topic-input').value.trim(),
  };

  sessionStorage.setItem('practiceSettings', JSON.stringify(settings));
  window.location.href = 'practice.html';
}

function showError(msg) {
  const el = document.getElementById('setup-error');
  el.textContent = msg;
  el.classList.remove('hidden');
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function clearError() {
  document.getElementById('setup-error').classList.add('hidden');
}

// ── API Status Check ─────────────────────────────────────────────────
async function checkApiStatus() {
  const dot  = document.querySelector('.badge-dot');
  const text = document.getElementById('api-status-text');
  try {
    const res  = await fetch('/api/status');
    const data = await res.json();
    if (data.keySet) {
      dot.classList.add('online');
      text.textContent = 'AI Ready';
    } else {
      dot.classList.add('offline');
      text.textContent = 'API Key Missing';
    }
  } catch {
    dot.classList.add('offline');
    text.textContent = 'Server Offline';
  }
}

// ── Init ─────────────────────────────────────────────────────────────
checkApiStatus();

// Default pill selections
document.querySelector('#diff-group .pill-btn[data-value="Medium"]').classList.add('active');
