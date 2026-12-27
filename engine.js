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
