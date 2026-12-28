export const DAY_MS = 86400000;
export const DEFAULT_EASE = 2.5;

export function uid() {
  return crypto.randomUUID();
}

export function nowIso(now = Date.now()) {
  return new Date(now).toISOString();
}

export function newCard(fields, now = Date.now()) {
  return {
    id: uid(),
    type: fields.type === 'cloze' ? 'cloze' : 'qa',
    question: String(fields.question || '').trim(),
    answer: String(fields.answer || '').trim(),
    ease: DEFAULT_EASE,
    interval: 0,
    due: now,
    reps: 0,
    lapses: 0,
    created_at: nowIso(now),
    updated_at: nowIso(now),
    ...fields,
  };
}

export function gradeCard(card, grade, now = Date.now()) {
  let { ease = DEFAULT_EASE, interval = 0, reps = 0, lapses = 0 } = card;
  let due;

  if (grade === 'again') {
    lapses += 1;
    ease = Math.max(1.3, ease - 0.2);
    interval = 0;
    due = now + 10 * 60000;
  } else if (grade === 'easy') {
    reps += 1;
    ease += 0.15;
    interval = reps === 1 ? 4 : Math.max(4, Math.round(interval * ease * 1.3));
    due = now + interval * DAY_MS;
  } else {
    reps += 1;
    interval = reps === 1 ? 1 : reps === 2 ? 3 : Math.max(1, Math.round(interval * ease));
    due = now + interval * DAY_MS;
  }

  return {
    ...card,
    ease: Math.round(ease * 100) / 100,
    interval,
    due,
    reps,
    lapses,
    updated_at: nowIso(now),
  };
}

export function dueCards(cards, now = Date.now()) {
  return cards.filter((c) => c.due <= now);
}

function csvCell(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

export function toCSV(cards) {
  const rows = cards.map((c) => [c.question, c.answer, c.type].map(csvCell).join(','));
  return ['question,answer,type', ...rows].join('\n');
}

export function toMarkdown(deck, cards) {
  const lines = [`# ${deck.name}`, ''];
  cards.forEach((c, i) => {
    lines.push(`${i + 1}. **Q:** ${c.question}`);
    lines.push(`   **A:** ${c.answer}`);
    lines.push('');
  });
  return lines.join('\n');
}

export function toJSON(deck, cards) {
  return JSON.stringify(
    {
      deck: { id: deck.id, name: deck.name },
      cards: cards.map((c) => ({
        type: c.type,
        question: c.question,
        answer: c.answer,
        ease: c.ease,
        interval: c.interval,
        reps: c.reps,
        lapses: c.lapses,
      })),
    },
    null,
    2
  );
}

const DEFINITION_VERBS = /^(.{2,80}?)\s+(is|are|means|refers to|defined as|describes)\s+(.{3,200})$/i;
const DEFINITION_BLOCKLIST = new Set(['this', 'that', 'there', 'it', 'he', 'she', 'they', 'these', 'those', 'then', 'thus', 'the', 'a', 'an']);

export function formatMinutes(mins) {
  const total = Math.round(mins);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

export function breakMinutes(focusMinutes) {
  return Math.round((focusMinutes / 5) * 10) / 10;
}

export function focusXp(focusMinutes) {
  return Math.max(1, Math.round(focusMinutes));
}

export function formatClock(totalSeconds) {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function xpForAnswer(hadWrong) {
  return hadWrong ? 5 : 10;
}

export function levelFromXp(xp) {
  return { level: Math.floor(xp / 100) + 1, intoLevel: xp % 100, needed: 100 };
}

export function dateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function activityLevel(count) {
  if (!count) return 0;
  if (count < 5) return 1;
  if (count < 10) return 2;
  if (count < 20) return 3;
  return 4;
}

export function buildHeatmap(activity, today, weeks = 12) {
  const start = new Date(today);
  start.setDate(start.getDate() - (weeks * 7 - 1));
  const todayKey = dateKey(today);
  const cells = [];
  for (let i = 0; i < weeks * 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const key = dateKey(d);
    const count = activity[key] || 0;
    cells.push({ date: key, count, level: count ? activityLevel(count) : 0, future: key > todayKey });
  }
  return cells;
}

export function currentStreak(activity, today) {
  const cursor = new Date(today);
  if (!activity[dateKey(cursor)]) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (activity[dateKey(cursor)]) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function bestStreak(activity) {
  const days = Object.keys(activity).filter((k) => activity[k] > 0).sort();
  let best = 0;
  let run = 0;
  let prev = null;
  for (const key of days) {
    if (prev) {
      const next = new Date(`${prev}T12:00:00`);
      next.setDate(next.getDate() + 1);
      run = dateKey(next) === key ? run + 1 : 1;
    } else {
      run = 1;
    }
    best = Math.max(best, run);
    prev = key;
  }
  return best;
}

export function shuffle(items, random = Math.random) {
  return shuffled(items, random);
}

function shuffled(items, random) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function buildOptions(card, pool, random = Math.random) {
  const distractors = [...new Set(pool.map((c) => c.answer).filter((a) => a && a !== card.answer))];
  if (distractors.length < 2) return null;
  const chosen = shuffled(distractors, random).slice(0, 2);
  return shuffled([card.answer, ...chosen], random);
}

export function generateLocalCards(text, count = 8) {
  const sentences = text
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?])\s+/))
    .map((s) => s.trim())
    .filter((s) => s.length > 2);
  const cards = [];
  const seen = new Set();
  const push = (card) => {
    const key = card.question.toLowerCase();
    if (!card.question || !card.answer || seen.has(key)) return;
    seen.add(key);
    cards.push(card);
  };

  for (const sentence of sentences) {
    if (cards.length >= count) break;
    const def = sentence.match(DEFINITION_VERBS);
    if (def) {
      const term = def[1].trim().replace(/^(the|a|an)\s+/i, '').replace(/\.+$/, '');
      const answer = def[3].trim().replace(/\.+$/, '');
      const firstWord = term.split(' ')[0].toLowerCase();
      if (!DEFINITION_BLOCKLIST.has(firstWord) && term.split(' ').length <= 8 && answer) {
        const questionWord = def[2].toLowerCase() === 'are' ? 'What are' : 'What is';
        push({ type: 'qa', question: `${questionWord} ${term}?`, answer });
        continue;
      }
    }
    if (sentence.includes('=') && sentence.length < 120) {
      const [left, ...rest] = sentence.split('=');
      const right = rest.join('=').trim();
      if (left.trim() && right) {
        push({ type: 'cloze', question: `${left.trim()} = [...]`, answer: right });
        continue;
      }
    }
    const words = sentence.split(' ');
    if (words.length < 6) continue;
    let longestIndex = -1;
    let longest = 0;
    words.forEach((word, i) => {
      const clean = word.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
      if (clean.length >= 4 && clean.length > longest) {
        longest = clean.length;
        longestIndex = i;
      }
    });
    if (longestIndex === -1) continue;
    const answer = words[longestIndex].replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
    const questionWords = [...words];
    questionWords[longestIndex] = '[...]';
    push({ type: 'cloze', question: questionWords.join(' '), answer });
  }
  return cards.slice(0, count);
}

export function parseGeneratedCards(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
    data = JSON.parse(cleaned);
  }
  const list = Array.isArray(data) ? data : data.cards;
  if (!Array.isArray(list)) throw new Error('AI response did not contain a cards array');
  return list
    .map((entry) => ({
      type: entry.type === 'cloze' ? 'cloze' : 'qa',
      question: String(entry.question ?? entry.front ?? '').trim(),
      answer: String(entry.answer ?? entry.back ?? '').trim(),
    }))
    .filter((c) => c.question && c.answer);
}

export function parseInlineCard(line) {
  const match = String(line ?? '').match(/^(.*?)\s*::\s*(.*?)$/);
  if (!match) return null;
  const question = match[1].trim();
  const answer = match[2].trim();
  return question && answer ? { question, answer } : null;
}

export function paragraphIndexAt(content, position) {
  const before = String(content ?? '').slice(0, Math.max(0, position));
  return before.split(/\n{2,}/).length - 1;
}

export function noteSourceForCard(card, note) {
  if (!note) return {};
  const content = note.content || '';
  const anchor = [card.answer, card.question].find((value) => value && content.includes(value)) || '';
  const position = anchor ? content.indexOf(anchor) : 0;
  return {
    note_id: note.id,
    note_paragraph: paragraphIndexAt(content, position),
    note_anchor: anchor,
  };
}
