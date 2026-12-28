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
    }
    else if (grade === 'easy') {
        reps += 1;
        ease += 0.15;
        interval = reps === 1 ? 4 : Math.max(4, Math.round(interval * ease * 1.3));
        due = now + interval * DAY_MS;
    }
    else {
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
    return JSON.stringify({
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
    }, null, 2);
}
const DEFINITION_VERBS = /^(.{2,80}?)\s+(is|are|means|refers to|defined as|describes)\s+(.{3,200})$/i;
const DEFINITION_BLOCKLIST = new Set(['this', 'that', 'there', 'it', 'he', 'she', 'they', 'these', 'those', 'then', 'thus', 'the', 'a', 'an']);
export function formatMinutes(mins) {
    const total = Math.round(mins);
    const h = Math.floor(total / 60);
    const m = total % 60;
    if (h && m)
        return `${h}h ${m}m`;
    if (h)
        return `${h}h`;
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
    if (!count)
        return 0;
    if (count < 5)
        return 1;
    if (count < 10)
        return 2;
    if (count < 20)
        return 3;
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
    if (!activity[dateKey(cursor)])
        cursor.setDate(cursor.getDate() - 1);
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
        }
        else {
            run = 1;
        }
        best = Math.max(best, run);
        prev = key;
    }
    return best;
}
export function periodChallengesForState({ xp = 0, activity = {}, focusStats = {}, cards = [], focusLog = [] } = {}, now = new Date()) {
    const weekStart = new Date(now);
    const day = (weekStart.getDay() + 6) % 7;
    weekStart.setDate(weekStart.getDate() - day);
    weekStart.setHours(0, 0, 0, 0);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const inPeriod = (key, start) => {
        const date = new Date(`${key}T12:00:00`);
        return date >= start && date <= now;
    };
    const weekEntries = Object.entries(activity).filter(([key]) => inPeriod(key, weekStart));
    const monthEntries = Object.entries(activity).filter(([key]) => inPeriod(key, monthStart));
    const sum = (entries) => entries.reduce((total, [, count]) => total + Math.max(0, Number(count) || 0), 0);
    const weekFocus = focusLog.filter((entry) => inPeriod(dateKey(new Date(entry.at)), weekStart)).reduce((total, entry) => total + Math.max(0, Number(entry.minutes) || 0), 0);
    const monthFocus = focusLog.filter((entry) => inPeriod(dateKey(new Date(entry.at)), monthStart)).reduce((total, entry) => total + Math.max(0, Number(entry.minutes) || 0), 0);
    const reviews = cards.reduce((total, card) => total + Math.max(0, Number(card.reps) || 0), 0);
    const weekKey = dateKey(weekStart);
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const definitions = [
        { id: `week-${weekKey}-consistency`, period: 'week', icon: '📅', title: 'Week warrior', description: 'Study on 3 different days this week', value: weekEntries.length, target: 3, rewardXp: 20 },
        { id: `week-${weekKey}-recall`, period: 'week', icon: '🎯', title: 'Recall sprint', description: 'Complete 10 study actions this week', value: sum(weekEntries), target: 10, rewardXp: 20 },
        { id: `week-${weekKey}-focus`, period: 'week', icon: '⏱️', title: 'Focus founder', description: 'Focus for 25 minutes this week', value: weekFocus, target: 25, rewardXp: 25 },
        { id: `month-${monthKey}-scholar`, period: 'month', icon: '🗂️', title: 'Month scholar', description: 'Study on 10 different days this month', value: monthEntries.length, target: 10, rewardXp: 50 },
        { id: `month-${monthKey}-momentum`, period: 'month', icon: '⚡', title: 'Monthly momentum', description: 'Reach 500 total XP', value: xp, target: 500, rewardXp: 50 },
        { id: `month-${monthKey}-deep-work`, period: 'month', icon: '🧘', title: 'Monthly deep work', description: 'Focus for 120 minutes this month', value: monthFocus, target: 120, rewardXp: 60 },
        { id: `month-${monthKey}-reviews`, period: 'month', icon: '🎯', title: 'Review machine', description: 'Review 25 cards', value: reviews, target: 25, rewardXp: 40 },
    ];
    return definitions.map((challenge) => ({
        ...challenge,
        earned: challenge.value >= challenge.target,
        progress: `${Math.min(challenge.value, challenge.target)} / ${challenge.target}`,
    }));
}
export function badgesForState({ xp = 0, activity = {}, focusStats = {}, cards = [], focusLog = [], includePeriodBadges = false } = {}, now = new Date()) {
    const streak = bestStreak(activity);
    const sessions = Math.max(0, Number(focusStats.sessions) || 0);
    const reviews = cards.reduce((total, card) => total + Math.max(0, Number(card.reps) || 0), 0);
    const level = levelFromXp(xp).level;
    const definitions = [
        { id: 'first-spark', icon: '🌱', name: 'First Spark', description: 'Earn your first 10 XP', value: xp, target: 10 },
        { id: 'streak-3', icon: '🔥', name: 'On a Roll', description: 'Study 3 days in a row', value: streak, target: 3 },
        { id: 'streak-7', icon: '⚡', name: 'Week Warrior', description: 'Study 7 days in a row', value: streak, target: 7 },
        { id: 'focus-1', icon: '🧘', name: 'Deep Work', description: 'Complete 1 focus session', value: sessions, target: 1 },
        { id: 'focus-5', icon: '🏔️', name: 'Focus Master', description: 'Complete 5 focus sessions', value: sessions, target: 5 },
        { id: 'review-25', icon: '🎯', name: 'Sharpshooter', description: 'Review 25 cards', value: reviews, target: 25 },
        { id: 'level-5', icon: '👑', name: 'Scholar', description: 'Reach level 5', value: level, target: 5 },
    ];
    const badges = definitions.map((badge) => ({
        ...badge,
        earned: badge.value >= badge.target,
        progress: `${Math.min(badge.value, badge.target)} / ${badge.target}`,
    }));
    if (!includePeriodBadges)
        return badges;
    const periodBadges = periodChallengesForState({ xp, activity, focusStats, cards, focusLog }, now)
        .filter((challenge) => challenge.earned)
        .map((challenge) => ({
        id: challenge.id,
        icon: challenge.icon,
        name: challenge.title,
        description: challenge.description,
        earned: true,
        progress: challenge.progress,
        period: challenge.period,
    }));
    return [...badges, ...periodBadges];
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
    if (distractors.length < 2)
        return null;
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
        if (!card.question || !card.answer || seen.has(key))
            return;
        seen.add(key);
        cards.push(card);
    };
    for (const sentence of sentences) {
        if (cards.length >= count)
            break;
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
        if (words.length < 6)
            continue;
        let longestIndex = -1;
        let longest = 0;
        words.forEach((word, i) => {
            const clean = word.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
            if (clean.length >= 4 && clean.length > longest) {
                longest = clean.length;
                longestIndex = i;
            }
        });
        if (longestIndex === -1)
            continue;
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
    if (!Array.isArray(list))
        throw new Error('AI response did not contain a cards array');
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
    if (!match)
        return null;
    const question = match[1].trim();
    const answer = match[2].trim();
    return question && answer ? { question, answer } : null;
}
export function paragraphIndexAt(content, position) {
    const before = String(content ?? '').slice(0, Math.max(0, position));
    return before.split(/\n{2,}/).length - 1;
}
export function normalizeText(text) {
    return String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}
export function cardHash(card) {
    return `${normalizeText(card.question)}::${normalizeText(card.answer)}`;
}
export function dedupeNewCards(existingCards, newCards) {
    const seen = new Set(existingCards.map(cardHash));
    const fresh = [];
    for (const card of newCards) {
        const hash = cardHash(card);
        if (!card.question || !card.answer || seen.has(hash))
            continue;
        seen.add(hash);
        fresh.push(card);
    }
    return fresh;
}
export function examPacing({ due = 0, fresh = 0, daysUntil = 0 } = {}) {
    const total = Math.max(0, due) + Math.max(0, fresh);
    if (daysUntil <= 0)
        return { total, perDay: total, cap: 1, daysUntil: 0, status: 'cram' };
    const cap = Math.max(1, Math.floor(daysUntil * 0.8));
    const perDay = Math.ceil(total / daysUntil);
    const status = daysUntil <= 2 || perDay > 60 ? 'cram' : perDay > 30 ? 'behind' : 'on-track';
    return { total, perDay, cap, daysUntil, status };
}
export function daysUntilDate(dateLike, now = Date.now()) {
    const target = new Date(dateLike);
    if (Number.isNaN(target.getTime()))
        return null;
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const startOfTarget = new Date(target);
    startOfTarget.setHours(0, 0, 0, 0);
    return Math.round((startOfTarget.getTime() - startOfToday.getTime()) / DAY_MS);
}
export function cramWindowAvailable(daysUntil) {
    return daysUntil !== null && daysUntil >= 0 && daysUntil <= 2;
}
export function chunkText(text, size = 6000) {
    const clean = String(text ?? '');
    if (clean.length <= size)
        return [clean];
    const chunks = [];
    let i = 0;
    while (i < clean.length) {
        let end = Math.min(i + size, clean.length);
        if (end < clean.length) {
            const breakAt = clean.lastIndexOf('\n\n', end);
            if (breakAt > i + size / 2)
                end = breakAt;
        }
        chunks.push(clean.slice(i, end).trim());
        i = end;
    }
    return chunks.filter(Boolean);
}
export function parsePageLinks(content) {
    const links = [];
    const seen = new Set();
    const regex = /\[\[([^\]]+)\]\]/g;
    let match;
    while ((match = regex.exec(String(content ?? '')))) {
        const title = match[1].trim();
        const key = normalizeText(title);
        if (title && !seen.has(key)) {
            seen.add(key);
            links.push(title);
        }
    }
    return links;
}
export function comboMultiplier(streak) {
    return Math.min(4, 1 + Math.floor(Math.max(0, streak) / 3));
}
export const DAILY_MISSION_POOL = [
    { id: 'reviews', icon: '🎯', title: 'Recall 15 cards', description: 'Answer 15 cards correctly today', metric: 'reviews', target: 15, rewardCoins: 15 },
    { id: 'focus', icon: '🧘', title: 'Deep work session', description: 'Complete 1 focus session', metric: 'focusSessions', target: 1, rewardCoins: 10 },
    { id: 'quiz', icon: '🧠', title: 'Quiz master', description: 'Finish one timed quiz', metric: 'quizzes', target: 1, rewardCoins: 10 },
    { id: 'streak', icon: '🔥', title: 'On fire', description: 'Hit a 5-answer streak in review', metric: 'bestStreak', target: 5, rewardCoins: 15 },
    { id: 'xp', icon: '⚡', title: 'XP hunter', description: 'Earn 40 XP today', metric: 'xp', target: 40, rewardCoins: 20 },
];
export function dailyMissionsForState(counters = {}, now = new Date()) {
    const start = new Date(now.getFullYear(), 0, 0);
    const dayOfYear = Math.floor((now.getTime() - start.getTime()) / DAY_MS);
    const pool = DAILY_MISSION_POOL;
    const picks = [0, 2, 4].map((offset) => pool[((dayOfYear + offset) % pool.length + pool.length) % pool.length]);
    return picks.map((mission) => {
        const value = Math.max(0, Number(counters[mission.metric]) || 0);
        return {
            ...mission,
            value,
            earned: value >= mission.target,
            progress: `${Math.min(value, mission.target)} / ${mission.target}`,
        };
    });
}
export function icsEscape(value) {
    return String(value ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}
export function toIcsDate(dateLike) {
    return new Date(dateLike).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}
export function buildIcs(events) {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Airzo//Study Calendar//EN', 'CALSCALE:GREGORIAN'];
    for (const event of events) {
        lines.push('BEGIN:VEVENT');
        lines.push(`UID:${icsEscape(event.id)}@airzo`);
        lines.push(`DTSTAMP:${toIcsDate(event.updated_at || event.created_at || Date.now())}`);
        lines.push(`DTSTART:${toIcsDate(event.start_at)}`);
        if (event.end_at)
            lines.push(`DTEND:${toIcsDate(event.end_at)}`);
        lines.push(`SUMMARY:${icsEscape(event.title)}`);
        if (event.rrule)
            lines.push(`RRULE:${icsEscape(event.rrule)}`);
        const reminder = Number(event.reminder_mins);
        if (reminder > 0) {
            lines.push('BEGIN:VALARM');
            lines.push(`TRIGGER:-PT${reminder}M`);
            lines.push('ACTION:DISPLAY');
            lines.push(`DESCRIPTION:${icsEscape(event.title)}`);
            lines.push('END:VALARM');
        }
        lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
}
export function remindersDue(events, now, leadMinutes, snoozes = {}) {
    const due = [];
    for (const event of events) {
        const start = new Date(event.start_at).getTime();
        if (!Number.isFinite(start))
            continue;
        const snoozeUntil = Number(snoozes[event.id] || 0);
        if (snoozeUntil && now < snoozeUntil)
            continue;
        const lead = Math.max(0, Number(event.reminder_mins ?? leadMinutes) || 0);
        const delta = start - now;
        if (lead > 0 ? delta > 0 && delta <= lead * 60000 : delta <= 0 && delta > -60000) {
            due.push(event);
        }
    }
    return due;
}
export function noteSourceForCard(card, note) {
    if (!note)
        return {};
    const content = note.content || '';
    const anchor = [card.answer, card.question].find((value) => value && content.includes(value)) || '';
    const position = anchor ? content.indexOf(anchor) : 0;
    return {
        note_id: note.id,
        note_paragraph: paragraphIndexAt(content, position),
        note_anchor: anchor,
    };
}
