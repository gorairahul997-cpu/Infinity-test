require('dotenv').config();
const express = require('express');
const path    = require('path');
const OpenAI  = require('openai');
const { getSyllabusContext } = require('./syllabus');

const app  = express();
const PORT = process.env.PORT || 3000;

const openai = new OpenAI({
  apiKey:  process.env.NVIDIA_API_KEY,
  baseURL: 'https://integrate.api.nvidia.com/v1',
});

const MODEL = process.env.NVIDIA_MODEL || 'meta/llama-3.1-8b-instruct';

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── Helper: call NIM ─────────────────────────────────────────────────
async function askNIM(messages, maxTokens = 1200) {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey || apiKey === 'PASTE_YOUR_KEY_HERE') {
    throw new Error('NVIDIA_API_KEY not set in .env file.');
  }

  const stream = await openai.chat.completions.create({
    model:       MODEL,
    messages,
    temperature: 0.9,   // HIGH — forces the 8b model to vary its output each time
    top_p:       0.95,
    max_tokens:  maxTokens,
    stream:      true,
  });

  let result = '';
  for await (const chunk of stream) {
    result += chunk.choices[0]?.delta?.content || '';
  }
  return result;
}

// ── Helper: fix bad escape sequences & literal control chars in JSON ──
// Regex-based approaches fail for LaTeX because \f (form feed) and \t (tab)
// are valid single-char JSON escapes, so \frac and \text slip through uncorrected.
// A character-by-character scanner is the only reliable solution:
// it validates every \X sequence in full context and fixes only the bad ones.
function sanitizeJsonEscapes(raw) {
  const VALID_SINGLE = new Set(['"', '\\', '/', 'b', 'f', 'n', 'r', 't']);
  let out = '';
  let i = 0;
  const len = raw.length;

  while (i < len) {
    if (raw[i] !== '"') {
      // Outside a string — copy structural JSON chars verbatim
      out += raw[i++];
      continue;
    }

    // ── We're at the opening quote of a JSON string value ────────────
    out += '"';
    i++;                        // consume opening quote

    while (i < len) {
      const ch = raw[i];

      if (ch === '"') {
        // Closing quote — end of string token
        out += '"';
        i++;
        break;

      } else if (ch === '\\') {
        const next = raw[i + 1];

        if (VALID_SINGLE.has(next)) {
          // \b \f \n \r \t \\ \" \/ — but we must check it's not a
          // LaTeX prefix like \frac or \text where the letter continues
          // e.g. \f followed by 'r' means this is \frac, NOT a form-feed.
          const afterNext = raw[i + 2];
          const isTrueEscape =
            next === '"' || next === '\\' || next === '/' ||
            // For \b \f \n \r \t: only treat as true escape when the
            // next character is whitespace, end-of-string, or punctuation
            // (not a letter that would make it a LaTeX word like \frac).
            (afterNext === undefined ||
             afterNext === '"'  ||
             afterNext === ' '  ||
             afterNext === '\t' ||
             afterNext === '\n' ||
             afterNext === '\r' ||
             afterNext === '$'  ||
             afterNext === '_'  ||
             afterNext === '{'  ||
             afterNext === '}'  ||
             afterNext === ','  ||
             afterNext === ':'  ||
             afterNext === ']'  ||
             afterNext === '['  ||
             !/[a-zA-Z]/.test(afterNext));  // not a letter → real escape

          if (isTrueEscape) {
            out += ch + next;   // keep valid escape as-is
            i += 2;
          } else {
            // Looks like a LaTeX word (\frac, \text, \theta…) — double the backslash
            out += '\\\\';
            i++;                // leave `next` to be copied on next iteration
          }

        } else if (next === 'u') {
          // \uXXXX — validate 4 hex digits follow
          const hex = raw.slice(i + 2, i + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            out += '\\u' + hex;
            i += 6;
          } else {
            // Malformed \u — double the backslash
            out += '\\\\';
            i++;
          }

        } else {
          // Any other \X (e.g. \p, \a, \d, \s, \c, \l, \v, \m…) — double it
          out += '\\\\';
          i++;
        }

      } else if (ch === '\n') { out += '\\n';  i++;
      } else if (ch === '\r') { out += '\\r';  i++;
      } else if (ch === '\t') { out += '\\t';  i++;
      } else {
        out += ch;
        i++;
      }
    }
  }
  return out;
}

// ── Helper: safely extract + normalize JSON ──────────────────────────
function extractAndNormalize(text, questionType) {
  // Try to find JSON object in response
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('No JSON in AI response. Raw: ' + text.slice(0, 300));

  let q;
  try {
    q = JSON.parse(sanitizeJsonEscapes(match[0]));
  } catch (e) {
    // Attempt to repair truncated JSON (AI hit max_tokens mid-string)
    let repaired = match[0];
    // Count unclosed quotes — if odd, close the string
    const quoteCount = (repaired.match(/(?<!\\)"/g) || []).length;
    if (quoteCount % 2 !== 0) repaired += '"';
    // Close any unclosed arrays/objects
    const openBraces  = (repaired.match(/\{/g) || []).length;
    const closeBraces = (repaired.match(/\}/g) || []).length;
    const openArrays  = (repaired.match(/\[/g) || []).length;
    const closeArrays = (repaired.match(/\]/g) || []).length;
    for (let i = 0; i < openArrays - closeArrays; i++) repaired += ']';
    for (let i = 0; i < openBraces - closeBraces; i++) repaired += '}';
    try {
      q = JSON.parse(sanitizeJsonEscapes(repaired));
    } catch (e2) {
      throw new Error('Invalid JSON from AI: ' + e.message + ' | Raw: ' + match[0].slice(0, 200));
    }
  }

  // ── Normalize: fix common 8b model quirks ───────────────────────────

  // Ensure type is always set and normalized
  if (!q.type) q.type = questionType;
  q.type = String(q.type).toLowerCase();

  // Fix options: sometimes returned as a single string or object
  if (q.options) {
    if (typeof q.options === 'string') {
      // "A) opt1, B) opt2, C) opt3, D) opt4" → array
      q.options = q.options
        .split(/\s*[,;]\s*(?=[A-Da-d]\))/)
        .map(o => o.trim())
        .filter(Boolean);
    } else if (!Array.isArray(q.options)) {
      // Object like { A: "...", B: "..." } → array
      q.options = Object.entries(q.options).map(([k, v]) => `${k}) ${v}`);
    }
    // Ensure exactly 4 options
    if (q.options.length < 2) throw new Error('AI returned too few options');
  }

  // Fix correct: normalize to single uppercase letter ONLY for MCQ/assertion
  // For numerical/short, keep the full answer string as-is
  if (q.correct) {
    if (q.type === 'mcq' || q.type === 'assertion') {
      q.correct = String(q.correct).trim().toUpperCase().charAt(0);
      if (!['A','B','C','D'].includes(q.correct)) q.correct = 'A';
    } else {
      // Keep numerical/short answers exactly as the AI returns them
      q.correct = String(q.correct).trim();
    }
  }

  // Fix steps / key_points: ensure arrays
  if (q.steps && !Array.isArray(q.steps)) q.steps = [q.steps];
  if (q.key_points && !Array.isArray(q.key_points)) q.key_points = [q.key_points];

  // Fix given: ensure array
  if (q.given && !Array.isArray(q.given)) q.given = [q.given];

  // Fallback topic
  if (!q.topic) q.topic = 'General';

  return q;
}

// ── Route: Generate Question ─────────────────────────────────────────
app.post('/api/generate-question', async (req, res) => {
  const { subject, examType, questionType, difficulty, topic, classLevel } = req.body;
  const cls = classLevel || 'Class 12'; // alias used throughout prompt strings
  // Bloom's Taxonomy mapping based on difficulty
  let cognitiveLevel = '';
  if (difficulty === 'Easy') cognitiveLevel = "Bloom's Level: Understand & Apply. Focus on direct application of a single formula or definition.";
  else if (difficulty === 'Medium') cognitiveLevel = "Bloom's Level: Analyze. Focus on multi-step reasoning, connecting two concepts, or identifying missing variables.";
  else cognitiveLevel = "Bloom's Level: Evaluate & Synthesize. Focus on complex scenarios, edge cases, analyzing incorrect assumptions, or abstract reasoning.";

  // Subject-specific pedagogical rules to force ultra-precise, helpful questions
  let subjectRules = '';
  switch (subject.toLowerCase()) {
    case 'physics':
      subjectRules = `PHYSICS RULES: Focus heavily on conceptual physics, free-body diagrams (mental models), vector notation, and SI units. If numerical, require explicit dimensional analysis. Test laws (e.g., Newton's laws, Thermodynamics) applied to physical systems. CRITICAL: Ensure all necessary parameters (mass, radius, time, etc.) are explicitly provided.`;
      break;
    case 'chemistry':
      subjectRules = `CHEMISTRY RULES: Focus on balanced chemical equations, stoichiometry, oxidation states, and electron pushing mechanisms. For physical chemistry, emphasize standard states and units. For inorganic, focus on periodic trends and orbital logic.`;
      break;
    case 'mathematics':
    case 'maths':
      subjectRules = `MATHEMATICS RULES: Focus on rigorous logical deduction, standard identities, and domain/range restrictions. 
CRITICAL: Use LaTeX for EVERYTHING. 
- For MATRICES: Use \\begin{pmatrix} ... \\end{pmatrix}. NEVER use [[...]] notation. 
- For DIMENSIONS: Use $m \\times n$ notation (e.g., $2 \\times 2$). 
- For CALCULUS: Use proper $\\int$, $\\frac{dy}{dx}$, $\\lim$ notation.`;
      break;
    case 'biology':
      subjectRules = `BIOLOGY RULES: Focus on exact scientific terminology, physiological pathways, and cellular mechanisms. Test understanding of "cause and effect" in biological systems (e.g., what happens if an enzyme is inhibited?).`;
      break;
    case 'computer science':
    case 'cs':
      subjectRules = `COMPUTER SCIENCE RULES: Focus on algorithmic logic, syntax constraints, data structures, and edge cases. Test concepts like time/space complexity, recursion, or OOP principles.`;
      break;
    default:
      subjectRules = `GENERAL RULES: Ensure absolute academic precision, clarity, and factual accuracy.`;
  }

  // Exam-specific questioning style
  const examStyle = examType.toUpperCase().includes('JEE')
    ? 'JEE-style: calculation-heavy, multi-concept, trap-laden options differing by sign/factor/formula.'
    : examType.toUpperCase().includes('NEET')
    ? 'NEET-STYLE (CRITICAL): Strictly NCERT-aligned. 1-2 step calculations ONLY. Use realistic, easy-to-cancel numbers. Highly factual. MUST be solvable in under 1 minute. NO complex calculus unless specifically tested.'
    : 'CBSE-style: application-based, clearly worded, tests understanding of standard concepts.';

  // Rotating seeds for variety — avoids repetitive question types
  const seeds = [
    'a concept students commonly confuse with a similar one',
    'a real-world physical scenario requiring formula application',
    'a multi-step derivation with an unexpected intermediate result',
    'a tricky edge case or exception to a standard rule',
    'a comparison between two related concepts or phenomena',
    'a question that tests the WHY behind a formula, not just its use',
    'a problem where unit analysis or dimensional reasoning is key',
    'a question testing the boundary conditions of a law or theorem',
  ];
  const seed = seeds[Math.floor(Math.random() * seeds.length)];

  const topicHint = topic
    ? `FOCUS: The question MUST specifically target this chapter/topic: "${topic}".`
    : `FOCUS: Choose a HIGH-YIELD chapter from the syllabus above. Prefer topics most frequently tested in ${examType}.`;

  // Inject official syllabus
  const syllabusContext = getSyllabusContext(subject, examType);

  const system = `You are an elite Indian exam question setter crafting questions for ${examType} (${cls}).
${syllabusContext}

Generate ONE ${difficulty}-difficulty question. Rules:
- EXAM STYLE: ${examStyle}
- COGNITIVE LEVEL: ${cognitiveLevel}
- COMPLETENESS: The question MUST contain ALL necessary variables and values required to solve it. NEVER generate unsolvable questions missing key information.
- MATHEMATICAL ACCURACY: You MUST triple-check your final answer. The correct option must precisely match the exact mathematical result of the provided values.
- NO TRIVIAL QUESTIONS: Require the student to apply, analyze, or connect — not just recall.
- SMART DISTRACTORS: Each wrong option must represent a specific, common student mistake.
- ${subjectRules}
- SYLLABUS LOCK: Chapter must be from the official list above.
- LaTeX: Wrap ALL math in $...$. Escape backslashes in JSON as double-backslash (\\\\frac, \\\\sqrt).
- OUTPUT: Return ONLY the raw JSON object. No markdown fences, no extra text.`;

  let userMsg = '';

  let maxTok = 800;  // default for MCQ

  if (questionType === 'mcq') {
    maxTok = 800;
    userMsg = `${difficulty} MCQ. Angle: "${seed}". ${topicHint}
Distractors: B=wrong formula, C=sign/factor error, D=conceptual confusion.

Return ONLY this JSON:
{
  "type": "mcq",
  "question": "...",
  "options": ["A) ...", "B) ...", "C) ...", "D) ..."],
  "correct": "A",
  "explanation": "CORRECT: [working]. B WRONG: [why]. C WRONG: [why]. D WRONG: [why].",
  "topic": "${topic || 'chapter name'}",
  "difficulty": "${difficulty}"
}`;

  } else if (questionType === 'numerical') {
    maxTok = 950;
    userMsg = `${difficulty} numerical problem. Angle: "${seed}". ${topicHint}
Use non-trivial values. Show dimensional analysis. JEE may be non-integer; NEET prefer integers.

Return ONLY this JSON:
{
  "type": "numerical",
  "question": "Problem with given values in $LaTeX$.",
  "given": ["$v = 5 \\\\text{ m/s}$", "$t = 2 \\\\text{ s}$"],
  "correct": "$answer \\\\text{ unit}$",
  "steps": ["Step 1: formula", "Step 2: substitute", "Step 3: result"],
  "explanation": "Concept and principle behind this solution.",
  "topic": "${topic || 'chapter name'}",
  "difficulty": "${difficulty}"
}`;

  } else if (questionType === 'assertion') {
    maxTok = 800;
    userMsg = `${difficulty} Assertion-Reason question. Angle: "${seed}". ${topicHint}
A=non-trivial fact, R=mechanistic explanation. Vary correct answer (not always A). Best: both true but R does NOT explain A (→ answer B).

Return ONLY this JSON:
{
  "type": "assertion",
  "assertion": "Statement A.",
  "reason": "Statement R.",
  "options": ["A) Both true, R explains A","B) Both true, R does NOT explain A","C) A true, R false","D) A false, R true"],
  "correct": "B",
  "explanation": "A TRUTH: [explain]. R TRUTH: [explain]. CAUSAL LINK: [does R explain A and why].",
  "topic": "${topic || 'chapter name'}",
  "difficulty": "${difficulty}"
}`;

  } else if (questionType === 'predict') {
    maxTok = 700;
    userMsg = `${difficulty} Predict-the-Output question. ${topicHint}
Code must be correct and deterministic with one non-obvious trap (scope, overflow, type coercion, recursion, etc).

Return ONLY this JSON:
{
  "type": "predict",
  "question": "What is the output?\\n\\n[code here, \\n for newlines]",
  "answer": "exact output string",
  "key_points": ["execution step", "the trap", "variable state"],
  "explanation": "Line-by-line trace.",
  "topic": "${topic || 'chapter name'}",
  "difficulty": "${difficulty}"
}`;

  } else {
    maxTok = 700;
    userMsg = `${difficulty} short-answer question. Angle: "${seed}". ${topicHint}
Question must demand explanation. Model answer: 2-3 precise sentences. Key points = must-mention concepts for full marks.

Return ONLY this JSON:
{
  "type": "short",
  "question": "Conceptual question requiring explanation.",
  "answer": "2-3 sentence model answer with correct terminology.",
  "key_points": ["concept 1", "concept 2", "common mistake to avoid"],
  "explanation": "Full tutor explanation with exam strategy.",
  "topic": "${topic || 'chapter name'}",
  "difficulty": "${difficulty}"
}`;
  }

  try {
    const raw      = await askNIM([
      { role: 'system', content: system },
      { role: 'user',   content: userMsg },
    ], maxTok);
    const question = extractAndNormalize(raw, questionType);
    console.log(`[Q] ${subject} | ${questionType} | ${difficulty} | topic: ${question.topic}`);
    res.json({ success: true, question });
  } catch (err) {
    console.error('[generate-question ERROR]', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── Route: Deeper Explanation ────────────────────────────────────────
app.post('/api/explain', async (req, res) => {
  const { question, subject, examType } = req.body;

  const system = `You are a brilliant ${subject} teacher for Indian students preparing for ${examType}.
Explain clearly and simply. Keep it under 150 words.
CRITICAL: Use LaTeX ($...$) for every single mathematical variable, constant, equation, or scientific notation. 
NEVER use plain text for math.`;

  const q = question;
  const qText = q.question || q.assertion || 'this question';
  const userMsg = `Explain in a student-friendly way why the answer to this question is "${q.correct || q.answer}":
Question: ${qText}
Correct answer: ${q.correct || q.answer}
Standard explanation: ${q.explanation}`;

  try {
    const explanation = await askNIM([
      { role: 'system', content: system },
      { role: 'user',   content: userMsg },
    ], 350);
    res.json({ success: true, explanation });
  } catch (err) {
    console.error('[explain ERROR]', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── Route: API Status ────────────────────────────────────────────────
app.get('/api/status', (req, res) => {
  const key = process.env.NVIDIA_API_KEY;
  res.json({
    keySet: !!(key && key !== 'PASTE_YOUR_KEY_HERE'),
    model:  MODEL,
  });
});

// ── Start ────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🚀 Infinity Practice is live!`);
  console.log(`   → http://localhost:${PORT}`);
  console.log(`   Model: ${MODEL}`);
  console.log(`   Temp: 0.9 (high variety)\n`);
});
