/* results.js — Results Page Logic */

// ── Load Results ──────────────────────────────────────────────────────
const raw = sessionStorage.getItem('practiceResults');
if (!raw) { window.location.href = 'index.html'; }
const R = JSON.parse(raw);

// ── Render Meta ────────────────────────────────────────────────────────
document.getElementById('results-meta').innerHTML = `
  <span>${R.settings.subject}</span>
  <span>·</span>
  <span>${R.settings.examType}</span>
  <span>·</span>
  <span>${new Date(R.date).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' })}</span>
`;

function triggerMathJax() {
  if (window.MathJax && window.MathJax.typesetPromise) {
    window.MathJax.typesetPromise().catch(err => console.error('MathJax error:', err));
  }
}

// ── Score Ring & Grade ─────────────────────────────────────────────────
function getGrade(pct) {
  if (pct >= 80) return { cls: 'grade-a', label: '🏆 Excellent!', msg: 'Outstanding performance! You\'re exam-ready.' };
  if (pct >= 60) return { cls: 'grade-b', label: '👍 Good Job!',  msg: 'Great work! A bit more practice and you\'ll ace it.' };
  if (pct >= 40) return { cls: 'grade-c', label: '📚 Keep Going', msg: 'You\'re on the right track. Review the wrong answers.' };
  return                 { cls: 'grade-d', label: '💪 Keep Trying', msg: 'Don\'t give up! Every expert was once a beginner.' };
}

const grade = getGrade(R.pct);
const circumference = 427; // 2π×68

// Animate score ring
document.getElementById('sr-pct').textContent   = R.pct + '%';
document.getElementById('sr-pct').className     = 'sr-pct ' + grade.cls;
document.getElementById('score-grade').textContent = grade.label;
document.getElementById('score-grade').className   = 'score-grade ' + grade.cls;
document.getElementById('score-msg').textContent   = grade.msg;

document.getElementById('r-correct').textContent = R.correct;
document.getElementById('r-wrong').textContent   = R.wrong;
document.getElementById('r-skipped').textContent = R.skipped;
document.getElementById('r-streak').textContent  = R.bestStreak;

setTimeout(() => {
  const fill = document.getElementById('sr-fill');
  fill.className = 'sr-fill ' + grade.cls;
  fill.style.strokeDashoffset = circumference - (R.pct / 100) * circumference;
}, 200);

// ── Topic Performance Bars ─────────────────────────────────────────────
function buildTopicBars() {
  const topicMap = {};
  R.history.forEach(h => {
    if (!h.question) return;
    const t = h.question.topic || 'General';
    if (!topicMap[t]) topicMap[t] = { correct: 0, total: 0 };
    topicMap[t].total++;
    if (h.result === 'correct') topicMap[t].correct++;
  });

  const container = document.getElementById('topic-bars');
  const entries   = Object.entries(topicMap).sort((a, b) => b[1].total - a[1].total);

  if (entries.length === 0) {
    container.innerHTML = '<p style="color:var(--text-faint);font-size:0.88rem;">No topic data available.</p>';
    return;
  }

  entries.forEach(([topic, data]) => {
    const pct = Math.round((data.correct / data.total) * 100);
    const cls  = pct >= 70 ? 'high' : pct >= 40 ? 'med' : 'low';

    const item = document.createElement('div');
    item.className = 'topic-bar-item';
    item.innerHTML = `
      <div class="topic-bar-header">
        <span class="topic-bar-name">${topic}</span>
        <span class="topic-bar-stat">${data.correct}/${data.total} · ${pct}%</span>
      </div>
      <div class="topic-bar-track">
        <div class="topic-bar-fill ${cls}" data-pct="${pct}"></div>
      </div>
    `;
    container.appendChild(item);
  });

  // Animate bars
  setTimeout(() => {
    document.querySelectorAll('.topic-bar-fill').forEach(el => {
      el.style.width = el.dataset.pct + '%';
    });
  }, 300);
}

buildTopicBars();

// ── Question Review ────────────────────────────────────────────────────
let currentFilter = 'all';

function buildReviewList(filter = 'all') {
  const container = document.getElementById('review-list');
  container.innerHTML = '';

  const filtered = R.history.filter(h => filter === 'all' || h.result === filter);

  if (filtered.length === 0) {
    container.innerHTML = `<p style="color:var(--text-faint);font-size:0.88rem;text-align:center;padding:1rem;">No questions in this category.</p>`;
    return;
  }

  filtered.forEach((h, idx) => {
    if (!h.question) return;
    const q    = h.question;
    const icon = h.result === 'correct' ? '✅' : h.result === 'wrong' ? '❌' : '⏭';
    const qText = q.question || (q.assertion ? `A: ${q.assertion}` : 'Question');

    const item = document.createElement('div');
    item.className = `review-item ${h.result}`;
    item.innerHTML = `
      <div class="ri-header" onclick="toggleReview(this)">
        <span class="ri-icon">${icon}</span>
        <span class="ri-q-text">Q${h.qNumber}. ${qText}</span>
        <span class="ri-topic">${q.topic || ''}</span>
        <span class="ri-expand">▼</span>
      </div>
      <div class="ri-body">
        ${buildAnswerBlock(h, q)}
        ${q.explanation ? `<div class="ri-explanation">💡 ${q.explanation}</div>` : ''}
      </div>
    `;
    container.appendChild(item);
  });

  triggerMathJax();
}

function buildAnswerBlock(h, q) {
  let html = '';

  if (q.type === 'mcq' || q.type === 'assertion') {
    html += `<div class="ri-answer">✅ <strong>Correct:</strong> ${q.correct}) ${getOptionText(q, q.correct)}</div>`;
    if (h.result === 'wrong') {
      html += `<div class="ri-your-ans wrong-ans">Your answer: <strong>${h.userAnswer}) ${getOptionText(q, h.userAnswer)}</strong></div>`;
    }
  } else if (q.type === 'numerical') {
    html += `<div class="ri-answer">✅ <strong>Answer:</strong> ${q.correct}</div>`;
    if (q.steps && q.steps.length) {
      html += `<div style="margin-top:0.5rem"><small style="color:var(--text-faint);text-transform:uppercase;font-size:0.7rem;letter-spacing:.05em">Solution steps</small>
        <ol style="padding-left:1.2rem;margin-top:0.3rem">${q.steps.map(s => `<li style="font-size:0.83rem;color:var(--text-muted);margin-bottom:0.2rem">${s}</li>`).join('')}</ol></div>`;
    }
  } else if (q.type === 'short') {
    html += `<div class="ri-answer">✅ <strong>Model Answer:</strong> ${q.answer}</div>`;
    if (q.key_points && q.key_points.length) {
      html += `<div style="margin-top:0.4rem"><small style="color:var(--text-faint)">Key points: </small>${q.key_points.map(p => `<span style="font-size:0.8rem;color:var(--text-muted)"> · ${p}</span>`).join('')}</div>`;
    }
  }

  if (h.result === 'skipped') {
    html += `<div class="ri-your-ans" style="color:var(--text-faint)">⏭ Skipped / Time Up</div>`;
  }

  return html;
}

function getOptionText(q, letter) {
  if (!q.options || !letter) return '';
  const letters = ['A','B','C','D'];
  const idx = letters.indexOf(letter);
  return idx >= 0 ? (q.options[idx] || '').replace(/^[A-D]\)\s*/, '') : '';
}

function toggleReview(header) {
  const item = header.closest('.review-item');
  item.classList.toggle('open');
}

function filterReview(btn) {
  document.querySelectorAll('.rf-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  currentFilter = btn.dataset.filter;
  buildReviewList(currentFilter);
}

// ── Practice Again ─────────────────────────────────────────────────────
function practiceAgain() {
  sessionStorage.setItem('practiceSettings', JSON.stringify(R.settings));
  window.location.href = 'practice.html';
}

// ── Init ──────────────────────────────────────────────────────────────
buildReviewList('all');
