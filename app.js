import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  uid, nowIso, newCard, gradeCard, dueCards,
  toCSV, toMarkdown, toJSON, parseGeneratedCards, generateLocalCards, buildOptions, xpForAnswer, levelFromXp, breakMinutes, focusXp, formatClock, formatMinutes, dateKey, buildHeatmap, currentStreak, bestStreak, shuffle,
} from './engine.js';

const SUPABASE_URL = 'https://ugybfkckyxjwqkmyvzwz.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_pXlctYCCkPobf7pAJZH8MQ_aGP0Uw21';
const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/airzo-ai`;
const LS_DECKS = 'airzo.decks';
const LS_CARDS = 'airzo.cards';
const LS_NOTES = 'airzo.notes';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { flowType: 'implicit', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

const state = { decks: [], cards: [], notes: [], session: null, xp: 0, focusStats: { minutes: 0, sessions: 0 }, activity: {} };
let generated = [];
let generatedDeckId = null;
let review = null;
let quiz = null;
let currentNoteId = null;
let currentFolder = '';
let noteSearchQuery = '';
let sidebarInited = false;
let noteGenerated = [];
let noteGeneratedDeckId = null;
let notesSyncTimer = null;
let cmdCommands = [];
let cmdMatches = [];
let cmdIndex = 0;
let syncTimer = null;
let xpSyncTimer = null;
let alertTimer = null;

function renderXp() {
  const { level } = levelFromXp(state.xp);
  $('xpChip').textContent = `⚡ ${state.xp} XP · Lvl ${level}`;
}

function addXp(amount) {
  state.xp += amount;
  localStorage.setItem('airzo.xp', String(state.xp));
  renderXp();
  if (!state.session) return;
  clearTimeout(xpSyncTimer);
  xpSyncTimer = setTimeout(() => {
    supabase.auth.updateUser({ data: { xp: state.xp } }).then(() => {});
  }, 1500);
}

function toast(message, type = 'success') {
  const el = $('appAlert');
  el.textContent = message;
  el.className = `app-alert ${type}`;
  clearTimeout(alertTimer);
  alertTimer = setTimeout(() => { el.className = 'app-alert'; }, 6000);
}

function loadLocal() {
  try {
    state.decks = JSON.parse(localStorage.getItem(LS_DECKS) || '[]');
    state.cards = JSON.parse(localStorage.getItem(LS_CARDS) || '[]');
    state.notes = JSON.parse(localStorage.getItem(LS_NOTES) || '[]');
  } catch {
    state.decks = [];
    state.cards = [];
    state.notes = [];
  }
}

function saveLocal() {
  localStorage.setItem(LS_DECKS, JSON.stringify(state.decks));
  localStorage.setItem(LS_CARDS, JSON.stringify(state.cards));
  localStorage.setItem(LS_NOTES, JSON.stringify(state.notes));
}

function scheduleSync() {
  if (!state.session) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 800);
}

async function syncNow() {
  if (!state.session) return;
  const userId = state.session.user.id;
  await supabase.from('decks').upsert(
    state.decks.map((d) => ({ ...d, user_id: userId }))
  ).then(async (res) => {
    if (res.error) return res;
    return supabase.from('cards').upsert(
      state.cards.map((c) => ({ ...c, user_id: userId }))
    );
  });
}

async function pullMerge() {
  const [decksRes, cardsRes, notesRes] = await Promise.all([
    supabase.from('decks').select('*'),
    supabase.from('cards').select('*'),
    supabase.from('notes').select('*'),
  ]);
  if (decksRes.error || cardsRes.error) return;
  const merge = (local, remote) => {
    const map = new Map(local.map((item) => [item.id, item]));
    for (const row of remote) {
      const existing = map.get(row.id);
      if (!existing || String(row.updated_at) > String(existing.updated_at)) map.set(row.id, row);
    }
    return [...map.values()];
  };
  state.decks = merge(state.decks, decksRes.data || []);
  state.cards = merge(state.cards, cardsRes.data || []);
  if (!notesRes.error) state.notes = merge(state.notes, notesRes.data || []);
  saveLocal();
  await syncNow();
  if (!notesRes.error) await syncNotesNow();
}

async function callFunction(payload) {
  const res = await fetch(FUNCTION_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${state.session.access_token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function deckCards(deckId) {
  return state.cards.filter((c) => c.deck_id === deckId);
}

function createDeck(name) {
  const deck = { id: uid(), name: name.trim(), created_at: nowIso(), updated_at: nowIso() };
  state.decks.push(deck);
  saveLocal();
  scheduleSync();
  return deck;
}

function addCards(deckId, cards) {
  const now = Date.now();
  for (const c of cards) {
    state.cards.push(newCard({ ...c, deck_id: deckId }, now));
  }
  saveLocal();
  scheduleSync();
}

function deleteCard(id) {
  state.cards = state.cards.filter((c) => c.id !== id);
  saveLocal();
  if (state.session) supabase.from('cards').delete().eq('id', id).then(() => scheduleSync());
  render();
}

function deleteDeck(id) {
  const cardIds = deckCards(id).map((c) => c.id);
  state.decks = state.decks.filter((d) => d.id !== id);
  state.cards = state.cards.filter((c) => c.deck_id !== id);
  saveLocal();
  if (state.session) {
    supabase.from('cards').delete().in('id', cardIds.length ? cardIds : ['00000000-0000-0000-0000-000000000000']).then(scheduleSync);
    supabase.from('decks').delete().eq('id', id).then(scheduleSync);
  }
  location.hash = '#/';
  render();
}

function renderDeckGrid() {
  const grid = $('deckGrid');
  $('emptyDecks').hidden = state.decks.length > 0;
  grid.innerHTML = state.decks.map((d, i) => {
    const cards = deckCards(d.id);
    const due = dueCards(cards).length;
    return `
      <article class="bento-card deck-card" style="animation-delay:${i * 60}ms">
        <div class="bento-tag">DECK</div>
        <h3>${esc(d.name)}</h3>
        <span class="deck-meta">${cards.length} cards · ${due} due</span>
        <div class="deck-actions">
          <a class="btn btn-primary" href="#/review/${d.id}">Review</a>
          <a class="btn btn-secondary" href="#/deck/${d.id}">Open</a>
          <button type="button" class="btn btn-ghost" data-action="quiz" data-deck="${d.id}">Quiz</button>
        </div>
      </article>`;
  }).join('');
}

function renderDeckSelect() {
  const select = $('ingestDeck');
  select.innerHTML = state.decks.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('');
  $('generateBtn').disabled = state.decks.length === 0;
  if (state.decks.length === 0) {
    select.innerHTML = '<option value="">Create a deck first</option>';
  }
}

function renderGenerated() {
  $('generatedArea').hidden = generated.length === 0;
  $('generatedList').innerHTML = generated.map((c, i) => `
    <div class="generated-item">
      <div>
        <span class="type-badge ${c.type}">${c.type}</span>
        <div class="card-q" style="margin-top:6px;">${esc(c.question)}</div>
        <div class="card-a">${esc(c.answer)}</div>
      </div>
      <button type="button" class="icon-btn" data-remove="${i}">Remove</button>
    </div>`).join('');
  $('addGeneratedBtn').textContent = `Add ${generated.length} card${generated.length === 1 ? '' : 's'} to deck`;
}

function renderDeck(id) {
  const deck = state.decks.find((d) => d.id === id);
  if (!deck) {
    location.hash = '#/';
    return;
  }
  const cards = deckCards(id);
  $('deckTitle').textContent = deck.name;
  $('deckReviewLink').href = `#/review/${id}`;
  $('deckQuizLink').href = `#/quiz/${id}`;
  $('emptyCards').hidden = cards.length > 0;
  $('cardList').innerHTML = cards.map((c) => `
    <div class="card-row">
      <div>
        <span class="type-badge ${c.type}">${c.type}</span>
        <div class="card-q" style="margin-top:6px;">${esc(c.question)}</div>
        <div class="card-a">${esc(c.answer)}</div>
        <div class="card-meta">due ${new Date(c.due).toLocaleDateString()} · ease ${c.ease} · interval ${c.interval}d · reps ${c.reps}</div>
      </div>
      <button type="button" class="icon-btn" data-delete-card="${c.id}">Delete</button>
    </div>`).join('');
}

function showView(name) {
  const views = { library: 'viewLibrary', deck: 'viewDeck', review: 'viewReview', quiz: 'viewQuiz', focus: 'viewFocus', progress: 'viewProgress', notes: 'viewNotes' };
  for (const [key, id] of Object.entries(views)) {
    const el = $(id);
    el.hidden = key !== name;
    if (key === name) {
      el.classList.remove('view-enter');
      void el.offsetWidth;
      el.classList.add('view-enter');
    }
  }
}

function showLibrary() {
  review = null;
  showView('library');
  renderDeckGrid();
  renderDeckSelect();
  $('weakCount').textContent = state.cards.filter((c) => c.lapses > 0).length;
}

function exportDeck(deckId, format) {
  const deck = state.decks.find((d) => d.id === deckId);
  if (!deck) return;
  const cards = deckCards(deckId);
  if (!cards.length) {
    toast('Deck is empty — nothing to export.', 'error');
    return;
  }
  const formats = {
    json: { content: toJSON(deck, cards), ext: 'json', mime: 'application/json' },
    md: { content: toMarkdown(deck, cards), ext: 'md', mime: 'text/markdown' },
    csv: { content: toCSV(cards), ext: 'csv', mime: 'text/csv' },
  };
  const f = formats[format];
  const blob = new Blob([f.content], { type: f.mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${deck.name.replace(/[^\w\- ]+/g, '')}.${f.ext}`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function reviewDistractorPool() {
  const pool = review.deckId ? deckCards(review.deckId) : state.cards;
  return pool.length >= 3 ? pool : state.cards;
}

function startReview(deckId) {
  const weakOnly = deckId === 'weak';
  const deck = !weakOnly && deckId && deckId !== 'all' ? state.decks.find((d) => d.id === deckId) : null;
  const pool = weakOnly
    ? state.cards.filter((c) => c.lapses > 0).sort((a, b) => b.lapses - a.lapses)
    : deck ? deckCards(deck.id) : state.cards;
  const distractorPool = pool.length >= 3 ? pool : state.cards;
  const duePool = weakOnly ? pool : dueCards(pool);
  const queue = duePool
    .filter((c) => buildOptions(c, distractorPool) !== null)
    .map((c) => c.id);
  if (!queue.length) {
    const message = weakOnly
      ? 'No weak cards — nice work! Cards you miss will appear here.'
      : pool.length < 3
        ? 'Add at least 3 cards with different answers to start reviewing.'
        : 'No cards due right now — nice work!';
    toast(message, 'success');
    location.hash = '#/';
    return;
  }
  review = {
    queue,
    idx: 0,
    deckId: weakOnly ? null : deck ? deck.id : null,
    deckName: weakOnly ? 'Weak cards' : deck ? deck.name : 'All decks',
    streak: 0,
    bestStreak: 0,
    stats: { good: 0, again: 0 },
    answered: false,
    hadWrong: false,
  };
  showView('review');
  $('reviewSession').hidden = false;
  $('reviewDone').hidden = true;
  renderReviewCard();
}

function currentReviewCard() {
  return state.cards.find((c) => c.id === review.queue[review.idx]);
}

function renderReviewCard() {
  const card = currentReviewCard();
  if (!card) return;
  review.options = buildOptions(card, reviewDistractorPool()) || [];
  review.answered = false;
  review.hadWrong = false;
  $('reviewProgress').textContent = `${review.idx + 1} / ${review.queue.length}`;
  $('reviewDeckChip').textContent = `📚 ${review.deckName}`;
  $('reviewStreakChip').textContent = `🔥 ${review.streak} streak`;
  $('reviewQLabel').textContent = `${card.type === 'cloze' ? 'CLOZE RECALL' : 'Q&A RECALL'} · PRESS 1–3 OR CLICK`;
  if (card.question.includes('[...]')) {
    const [before, after] = card.question.split('[...]');
    $('reviewQuestion').innerHTML = `${esc(before)}<span class="cloze-blank" id="clozeSlot">[ &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; ]</span>${esc(after)}`;
  } else {
    $('reviewQuestion').textContent = card.question;
  }
  $('reviewOptions').innerHTML = review.options.map((option, i) => `
    <button type="button" class="choice-btn" data-key="${i + 1}" data-correct="${option === card.answer}">
      <kbd>${i + 1}</kbd>
      <span>${esc(option)}</span>
    </button>`).join('');
  $('reviewStatus').textContent = 'Press 1, 2, or 3 to answer';
  $('reviewNextBtn').hidden = true;
}

function chooseOption(btn) {
  if (!review || review.answered) return;
  const card = currentReviewCard();
  const cardEl = $('reviewCard');
  cardEl.classList.remove('pop', 'shake');
  void cardEl.offsetWidth;
  if (btn.dataset.correct === 'true') {
    review.answered = true;
    btn.classList.add('is-correct');
    const slot = document.getElementById('clozeSlot');
    if (slot) {
      slot.textContent = card.answer;
      slot.classList.add('revealed');
    }
    const grade = review.hadWrong ? 'again' : 'good';
    const updated = gradeCard(card, grade);
    state.cards = state.cards.map((c) => (c.id === card.id ? updated : c));
    saveLocal();
    scheduleSync();
    const gained = xpForAnswer(review.hadWrong);
    addXp(gained);
    logActivity();
    review.stats[grade] += 1;
    review.streak = review.hadWrong ? review.streak : review.streak + 1;
    review.bestStreak = Math.max(review.bestStreak, review.streak);
    $('reviewStreakChip').textContent = `🔥 ${review.streak} streak`;
    $('reviewStatus').textContent = `Nice. +${gained} XP — press Enter for next card.`;
    $('reviewNextBtn').hidden = false;
    cardEl.classList.add('pop');
  } else {
    review.hadWrong = true;
    review.streak = 0;
    btn.classList.add('is-wrong');
    $('reviewStreakChip').textContent = '🔥 0 streak';
    $('reviewStatus').textContent = 'Close—try another key.';
    cardEl.classList.add('shake');
  }
}

function nextReviewCard() {
  if (!review || !review.answered) return;
  review.idx += 1;
  if (review.idx >= review.queue.length) {
    $('reviewSession').hidden = true;
    $('reviewDone').hidden = false;
    $('reviewProgress').textContent = '';
    const s = review.stats;
    $('reviewSummary').textContent = `${s.good} good · ${s.again} needs review · best streak ${review.bestStreak}`;
    review = null;
  } else {
    renderReviewCard();
  }
}

async function extractPdfText(file) {
  const pdfjs = await import('https://esm.sh/pdfjs-dist@4/build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = 'https://esm.sh/pdfjs-dist@4/build/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => item.str).join(' '));
  }
  return pages.join('\n\n');
}

function route() {
  const parts = (location.hash || '#/').replace(/^#\//, '').split('/');
  if (parts[0] !== 'quiz') cancelQuiz();
  if (parts[0] === 'deck' && parts[1]) {
    showView('deck');
    renderDeck(parts[1]);
  } else if (parts[0] === 'review') {
    startReview(parts[1] || 'all');
  } else if (parts[0] === 'quiz' && parts[1]) {
    showView('quiz');
    renderQuiz(parts[1]);
  } else if (parts[0] === 'focus') {
    showView('focus');
    renderFocus();
  } else if (parts[0] === 'progress') {
    showView('progress');
    renderHeatmap();
  } else if (parts[0] === 'notes') {
    showNotes();
  } else {
    showLibrary();
  }
}

let focusSession = null;
let audioCtx = null;
let focusStatsSyncTimer = null;

function ensureAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch {}
}

function playChime() {
  try {
    ensureAudio();
    const now = audioCtx.currentTime;
    [660, 880].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.frequency.value = freq;
      const t = now + i * 0.18;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      osc.start(t);
      osc.stop(t + 0.4);
    });
  } catch {}
}

function ensureNotificationPermission() {
  if (!('Notification' in window) || Notification.permission !== 'default') return;
  try {
    const result = Notification.requestPermission();
    if (result && result.catch) result.catch(() => {});
  } catch {}
}

function notify(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body });
  } catch {}
}

function renderFocusStats() {
  const stats = state.focusStats;
  $('focusStats').innerHTML = `
    <span class="file-chip">🕒 ${formatMinutes(stats.minutes)} focused</span>
    <span class="file-chip">✅ ${stats.sessions} session${stats.sessions === 1 ? '' : 's'}</span>`;
}

function saveFocusStats() {
  localStorage.setItem('airzo.focusStats', JSON.stringify(state.focusStats));
  renderFocusStats();
  if (!state.session) return;
  clearTimeout(focusStatsSyncTimer);
  focusStatsSyncTimer = setTimeout(() => {
    supabase.auth.updateUser({ data: { focus: state.focusStats } }).then(() => {});
  }, 1500);
}

function renderFocus() {
  if (focusSession) {
    $('focusSetup').hidden = true;
    $('focusTimer').hidden = false;
    $('focusDone').hidden = true;
    updateFocusClock();
  } else {
    $('focusSetup').hidden = false;
    $('focusTimer').hidden = true;
    $('focusDone').hidden = true;
  }
}

function startFocusSession(minutes) {
  ensureAudio();
  ensureNotificationPermission();
  const totalSeconds = Math.round(minutes * 60);
  focusSession = {
    phase: 'focus',
    minutes,
    totalSeconds,
    remaining: totalSeconds,
    endAt: Date.now() + totalSeconds * 1000,
    paused: false,
    timerId: null,
  };
  $('focusSetup').hidden = true;
  $('focusDone').hidden = true;
  $('focusTimer').hidden = false;
  $('focusXpPreview').textContent = `⚡ +${focusXp(minutes)} XP on finish`;
  $('focusPauseBtn').textContent = 'Pause';
  updateFocusPhaseLabel();
  focusSession.timerId = setInterval(tickFocus, 250);
  updateFocusClock();
}

function updateFocusPhaseLabel() {
  $('focusPhase').textContent = focusSession.phase === 'focus'
    ? `Focus · ${focusSession.minutes} min`
    : `Break · ${breakMinutes(focusSession.minutes)} min`;
  $('focusHint').textContent = focusSession.phase === 'focus'
    ? 'Stay with it — your break starts automatically.'
    : 'Break time — stretch, breathe, then review.';
}

function updateFocusClock() {
  if (focusSession) $('focusClock').textContent = formatClock(focusSession.remaining);
}

function tickFocus() {
  if (!focusSession || focusSession.paused) return;
  focusSession.remaining = Math.max(0, Math.round((focusSession.endAt - Date.now()) / 1000));
  updateFocusClock();
  if (focusSession.remaining <= 0) completeFocusPhase();
}

function completeFocusPhase() {
  clearInterval(focusSession.timerId);
  if (focusSession.phase === 'focus') {
    const gained = focusXp(focusSession.minutes);
    addXp(gained);
    state.focusStats.sessions += 1;
    state.focusStats.minutes += focusSession.minutes;
    saveFocusStats();
    logActivity();
    playChime();
    const breakMins = breakMinutes(focusSession.minutes);
    notify('Focus complete!', `+${gained} XP · break: ${breakMins} min`);
    toast(`Focus complete! +${gained} XP. Break: ${breakMins} min.`);
    const breakSeconds = Math.round(breakMins * 60);
    focusSession.phase = 'break';
    focusSession.totalSeconds = breakSeconds;
    focusSession.remaining = breakSeconds;
    focusSession.endAt = Date.now() + breakSeconds * 1000;
    focusSession.paused = false;
    $('focusPauseBtn').textContent = 'Pause';
    updateFocusPhaseLabel();
    focusSession.timerId = setInterval(tickFocus, 250);
    updateFocusClock();
  } else {
    playChime();
    notify('Break over!', 'Time to review your due cards.');
    focusSession = null;
    showFocusDone();
  }
}

function showFocusDone() {
  $('focusTimer').hidden = true;
  $('focusSetup').hidden = true;
  $('focusDone').hidden = false;
  const due = dueCards(state.cards).length;
  $('focusDoneTitle').textContent = 'Break over!';
  $('focusDoneText').textContent = due
    ? `${due} card${due === 1 ? '' : 's'} due for spaced repetition — ready when you are.`
    : 'No cards due right now. Nice work!';
}

$('focusForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const minutes = Number($('focusMinutes').value);
  if (!minutes || minutes <= 0 || minutes > 180) {
    return toast('Enter a focus time between 1 and 180 minutes.', 'error');
  }
  startFocusSession(minutes);
});

$('focusPauseBtn').addEventListener('click', () => {
  if (!focusSession) return;
  if (focusSession.paused) {
    focusSession.paused = false;
    focusSession.endAt = Date.now() + focusSession.remaining * 1000;
    $('focusPauseBtn').textContent = 'Pause';
  } else {
    focusSession.remaining = Math.max(0, Math.round((focusSession.endAt - Date.now()) / 1000));
    focusSession.paused = true;
    $('focusPauseBtn').textContent = 'Resume';
  }
  updateFocusClock();
});

$('focusCancelBtn').addEventListener('click', () => {
  if (focusSession) clearInterval(focusSession.timerId);
  focusSession = null;
  $('focusDone').hidden = true;
  renderFocus();
});

let activitySyncTimer = null;

function logActivity() {
  const key = dateKey(new Date());
  state.activity[key] = (state.activity[key] || 0) + 1;
  localStorage.setItem('airzo.activity', JSON.stringify(state.activity));
  if (!state.session) return;
  clearTimeout(activitySyncTimer);
  activitySyncTimer = setTimeout(() => {
    supabase.auth.updateUser({ data: { activity: state.activity } }).then(() => {});
  }, 2000);
}

function renderHeatmap() {
  const today = new Date();
  const cells = buildHeatmap(state.activity, today, 26);
  const streak = currentStreak(state.activity, today);
  const best = bestStreak(state.activity);
  const activeDays = Object.keys(state.activity).filter((k) => state.activity[k] > 0).length;
  $('streakLabel').textContent = `🔥 ${streak}-day streak · 🏆 best ${best} · 🗓 ${activeDays} active day${activeDays === 1 ? '' : 's'}`;
  const todayCount = state.activity[dateKey(today)] || 0;
  $('streakCta').textContent = todayCount
    ? '✅ Studied today — come back tomorrow to grow your streak!'
    : streak > 0
      ? `📚 Study today to keep your ${streak}-day streak alive!`
      : '📚 Study today to start your streak!';
  $('heatmap').innerHTML = cells.map((c) => `<span class="heat-cell l${c.level}${c.future ? ' future' : ''}" title="${c.date}: ${c.count}"></span>`).join('');
}

function cancelQuiz() {
  if (quiz) {
    clearInterval(quiz.timerId);
    quiz = null;
  }
}

function renderQuiz(deckId) {
  if (quiz && !quiz.done) {
    $('quizSetup').hidden = true;
    $('quizPlay').hidden = false;
    $('quizDone').hidden = true;
    updateQuizTimer();
    return;
  }
  quiz = null;
  $('quizSetup').hidden = false;
  $('quizPlay').hidden = true;
  $('quizDone').hidden = true;
  $('quizDeck').innerHTML = state.decks.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('');
  if (deckId && state.decks.some((d) => d.id === deckId)) $('quizDeck').value = deckId;
}

function startQuiz(deckId, count, minutes) {
  const deck = state.decks.find((d) => d.id === deckId);
  if (!deck) return toast('Choose a deck first.', 'error');
  const pool = deckCards(deckId);
  const distractorPool = pool.length >= 3 ? pool : state.cards;
  const eligible = pool.filter((c) => buildOptions(c, distractorPool) !== null);
  if (!eligible.length) return toast('This deck needs at least 3 cards with different answers to quiz.', 'error');
  const n = Math.max(1, Math.min(count || 10, eligible.length));
  const items = shuffle(eligible).slice(0, n).map((c) => ({ cardId: c.id, options: buildOptions(c, distractorPool) }));
  quiz = {
    deckId,
    deckName: deck.name,
    items,
    idx: 0,
    answers: [],
    endsAt: Date.now() + (minutes || 5) * 60000,
    timerId: null,
    done: false,
  };
  $('quizSetup').hidden = true;
  $('quizDone').hidden = true;
  $('quizPlay').hidden = false;
  $('quizDeckChip').textContent = `📚 ${deck.name}`;
  quiz.timerId = setInterval(tickQuiz, 250);
  renderQuizPlay();
}

function renderQuizPlay() {
  const item = quiz.items[quiz.idx];
  const card = state.cards.find((c) => c.id === item.cardId);
  if (!card) return;
  $('quizProgress').textContent = `Question ${quiz.idx + 1} / ${quiz.items.length}`;
  $('quizQuestion').textContent = card.question;
  $('quizOptions').innerHTML = item.options.map((option, i) => `
    <button type="button" class="choice-btn" data-key="${i + 1}" data-index="${i}">
      <kbd>${i + 1}</kbd>
      <span>${esc(option)}</span>
    </button>`).join('');
  updateQuizTimer();
}

function answerQuiz(index) {
  if (!quiz || quiz.done) return;
  const item = quiz.items[quiz.idx];
  const card = state.cards.find((c) => c.id === item.cardId);
  quiz.answers.push({ cardId: card.id, correct: item.options[index] === card.answer });
  quiz.idx += 1;
  if (quiz.idx >= quiz.items.length) finishQuiz();
  else renderQuizPlay();
}

function tickQuiz() {
  if (!quiz || quiz.done) return;
  updateQuizTimer();
  if (Date.now() >= quiz.endsAt) finishQuiz();
}

function updateQuizTimer() {
  if (!quiz) return;
  const remaining = Math.max(0, Math.round((quiz.endsAt - Date.now()) / 1000));
  $('quizTimer').textContent = formatClock(remaining);
}

function finishQuiz() {
  if (!quiz || quiz.done) return;
  clearInterval(quiz.timerId);
  quiz.done = true;
  let correctCount = 0;
  const results = quiz.items.map((item) => {
    const card = state.cards.find((c) => c.id === item.cardId);
    const answer = quiz.answers.find((a) => a.cardId === item.cardId);
    const correct = Boolean(answer && answer.correct);
    const updated = gradeCard(card, correct ? 'good' : 'again');
    state.cards = state.cards.map((c) => (c.id === card.id ? updated : c));
    if (correct) {
      correctCount += 1;
      logActivity();
    }
    return { question: card.question, answer: card.answer, correct };
  });
  saveLocal();
  scheduleSync();
  const gained = correctCount * xpForAnswer(false);
  if (gained) addXp(gained);
  $('quizPlay').hidden = true;
  $('quizSetup').hidden = true;
  $('quizDone').hidden = false;
  $('quizProgress').textContent = '';
  $('quizScore').textContent = `${correctCount} / ${quiz.items.length} correct`;
  $('quizSummary').textContent = `+${gained} XP · wrong and unanswered cards rescheduled in spaced repetition`;
  $('quizReviewList').innerHTML = results.map((r) => `
    <div class="card-row">
      <div>
        <div class="card-q">${esc(r.question)}</div>
        <div class="card-a">Answer: ${esc(r.answer)}</div>
      </div>
      <span class="card-meta">${r.correct ? '✓ Correct' : '✗ Missed'}</span>
    </div>`).join('');
}

function buildCommands() {
  const cmds = [
    { label: 'Go to Library', run: () => { location.hash = '#/'; } },
    { label: 'Review due cards', run: () => { location.hash = '#/review/all'; } },
    { label: 'Weak cards trainer', run: () => { location.hash = '#/review/weak'; } },
    { label: 'Focus timer', run: () => { location.hash = '#/focus'; } },
    { label: 'My notes', run: () => { location.hash = '#/notes'; } },
    { label: 'New deck', run: () => { location.hash = '#/'; $('newDeckForm').hidden = false; $('newDeckName').focus(); } },
  ];
  for (const d of state.decks) {
    cmds.push({ label: `Open deck: ${d.name}`, run: () => { location.hash = `#/deck/${d.id}`; } });
    cmds.push({ label: `Review deck: ${d.name}`, run: () => { location.hash = `#/review/${d.id}`; } });
    cmds.push({ label: `Quiz deck: ${d.name}`, run: () => { location.hash = `#/quiz/${d.id}`; } });
  }
  cmds.push({ label: 'Log out', run: () => { supabase.auth.signOut().then(() => { location.href = 'auth.html'; }); } });
  return cmds;
}

function openPalette() {
  cmdCommands = buildCommands();
  cmdMatches = [];
  cmdIndex = 0;
  $('cmdOverlay').hidden = false;
  $('cmdInput').value = '';
  renderCmdList('');
  $('cmdInput').focus();
}

function closePalette() {
  $('cmdOverlay').hidden = true;
}

function renderCmdList(filter) {
  const q = filter.toLowerCase();
  cmdMatches = cmdCommands.filter((c) => c.label.toLowerCase().includes(q));
  if (cmdIndex >= cmdMatches.length) cmdIndex = 0;
  $('cmdList').innerHTML = cmdMatches.length
    ? cmdMatches.map((c, i) => `<li data-index="${i}" class="${i === cmdIndex ? 'active' : ''}">${esc(c.label)}</li>`).join('')
    : '<li class="muted">No matches</li>';
}

function runCommand(index) {
  const cmd = cmdMatches[index];
  closePalette();
  if (cmd) cmd.run();
}

function scheduleNotesSync() {
  if (!state.session) return;
  clearTimeout(notesSyncTimer);
  notesSyncTimer = setTimeout(syncNotesNow, 800);
}

async function syncNotesNow() {
  if (!state.session) return;
  const userId = state.session.user.id;
  await supabase.from('notes').upsert(state.notes.map((n) => ({ ...n, user_id: userId })));
}

function showNotes() {
  showView('notes');
  renderNoteDeckSelect();
  if (!sidebarInited) {
    setSidebarOpen(window.innerWidth >= 900);
    sidebarInited = true;
  }
  renderSidebar();
  renderNotes(currentNoteId);
}

function getVisibleNotes() {
  const query = noteSearchQuery.trim().toLowerCase();
  return state.notes
    .filter((n) => !currentFolder || (n.folder || '') === currentFolder)
    .filter((n) => !query || `${n.title || ''} ${n.content || ''} ${n.folder || ''}`.toLowerCase().includes(query))
    .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
}

function formatNoteDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function renderNotes(selectId) {
  const visible = getVisibleNotes();
  currentNoteId = visible.some((n) => n.id === selectId) ? selectId : (visible[0] ? visible[0].id : null);
  renderNoteList();
  renderNoteEditor();
}

function renderNoteList() {
  const visible = getVisibleNotes();
  $('notesCount').textContent = `${visible.length} note${visible.length === 1 ? '' : 's'}`;
  $('notesFolderLabel').textContent = currentFolder || 'All notes';
  $('notesList').innerHTML = visible.length
    ? visible.map((n) => {
      const snippet = (n.content || '').trim() || 'No content yet';
      const date = formatNoteDate(n.updated_at);
      return `
        <button type="button" class="note-item ${n.id === currentNoteId ? 'active' : ''}" data-note="${n.id}">
          <span class="note-item-title">${esc(n.title || 'Untitled note')}</span>
          <span class="note-item-snippet">${esc(snippet)}</span>
          <span class="note-item-meta">${esc(n.folder || 'Unfiled')}${date ? ` · ${esc(date)}` : ''}</span>
        </button>`;
    }).join('')
    : `<p class="notes-list-empty">${noteSearchQuery.trim() ? 'No notes match your search.' : currentFolder ? 'No notes in this folder yet.' : 'No notes yet — create your first note.'}</p>`;
}

function renderNoteDetails(note) {
  const content = note.content || '';
  const words = content.trim() ? content.trim().split(/\s+/).length : 0;
  $('noteWordCount').textContent = `${words} word${words === 1 ? '' : 's'}`;
  $('noteFolderBadge').textContent = note.folder || 'Unfiled';
  $('noteUpdated').textContent = note.updated_at ? `Edited ${formatNoteDate(note.updated_at)}` : '';
}

function renderNoteEditor() {
  const note = state.notes.find((n) => n.id === currentNoteId);
  $('noteEditor').hidden = !note;
  $('notesEmpty').hidden = Boolean(note);
  if (!note) return;
  $('noteTitle').value = note.title || '';
  $('noteContent').value = note.content || '';
  $('noteFolder').value = note.folder || '';
  renderNoteDetails(note);
}

function renderNoteDeckSelect() {
  $('noteDeck').innerHTML = state.decks.length
    ? state.decks.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')
    : '<option value="">Create a deck first</option>';
}

function createNote() {
  const note = { id: uid(), title: 'Untitled note', content: '', folder: currentFolder, created_at: nowIso(), updated_at: nowIso() };
  state.notes.unshift(note);
  saveLocal();
  scheduleNotesSync();
  currentNoteId = note.id;
  noteSearchQuery = '';
  $('noteSearch').value = '';
  renderSidebar();
  renderNoteEditor();
  $('noteTitle').focus();
}

function updateNote(id, fields) {
  const note = state.notes.find((n) => n.id === id);
  if (!note) return;
  Object.assign(note, fields, { updated_at: nowIso() });
  saveLocal();
  scheduleNotesSync();
  renderNoteList();
  renderFolders();
  renderNoteDetails(note);
}

function deleteNote(id) {
  state.notes = state.notes.filter((n) => n.id !== id);
  saveLocal();
  if (state.session) supabase.from('notes').delete().eq('id', id).then(scheduleNotesSync);
}

function renderFolders() {
  const folders = [...new Set(state.notes.map((n) => n.folder).filter(Boolean))].sort();
  $('foldersList').innerHTML = [
    `<button type="button" class="folder-item ${currentFolder === '' ? 'active' : ''}" data-folder="">All notes <span>${state.notes.length}</span></button>`,
    ...folders.map((f) => `<button type="button" class="folder-item ${currentFolder === f ? 'active' : ''}" data-folder="${esc(f)}">${esc(f)} <span>${state.notes.filter((n) => n.folder === f).length}</span></button>`),
  ].join('');
  $('folderOptions').innerHTML = folders.map((f) => `<option value="${esc(f)}">`).join('');
}

function renderSidebar() {
  renderFolders();
  renderNoteList();
}

function setSidebarOpen(open) {
  $('notesSidebar').classList.toggle('hidden', !open);
  $('notesPage').classList.toggle('with-sidebar', open);
}

function renderNoteGenerated() {
  $('noteGeneratedArea').hidden = noteGenerated.length === 0;
  $('noteGeneratedList').innerHTML = noteGenerated.map((c, i) => `
    <div class="generated-item">
      <div>
        <span class="type-badge ${c.type}">${c.type}</span>
        <div class="card-q" style="margin-top:6px;">${esc(c.question)}</div>
        <div class="card-a">${esc(c.answer)}</div>
      </div>
      <button type="button" class="icon-btn" data-note-remove="${i}">Remove</button>
    </div>`).join('');
  $('noteAddGeneratedBtn').textContent = `Add ${noteGenerated.length} card${noteGenerated.length === 1 ? '' : 's'} to deck`;
}

$('newNoteBtn').addEventListener('click', createNote);

$('notesList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-note]');
  if (!btn) return;
  currentNoteId = btn.dataset.note;
  renderNoteList();
  renderNoteEditor();
});

$('foldersList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-folder]');
  if (!btn) return;
  currentFolder = btn.dataset.folder;
  const visible = getVisibleNotes();
  if (!visible.some((n) => n.id === currentNoteId)) currentNoteId = visible[0] ? visible[0].id : null;
  renderSidebar();
  renderNoteEditor();
});

$('noteSearch').addEventListener('input', () => {
  noteSearchQuery = $('noteSearch').value;
  renderNoteList();
});

$('notesSidebarToggle').addEventListener('click', () => {
  setSidebarOpen($('notesSidebar').classList.contains('hidden'));
});

$('notesSidebarClose').addEventListener('click', () => setSidebarOpen(false));

$('noteFolder').addEventListener('input', () => {
  if (currentNoteId) updateNote(currentNoteId, { folder: $('noteFolder').value.trim() });
});

$('noteTitle').addEventListener('input', () => {
  if (currentNoteId) updateNote(currentNoteId, { title: $('noteTitle').value });
});

$('noteContent').addEventListener('input', () => {
  if (currentNoteId) updateNote(currentNoteId, { content: $('noteContent').value });
});

$('noteDeleteBtn').addEventListener('click', () => {
  const note = state.notes.find((n) => n.id === currentNoteId);
  if (!note) return;
  if (!confirm(`Delete note "${note.title || 'Untitled note'}"?`)) return;
  deleteNote(currentNoteId);
  const visible = getVisibleNotes();
  currentNoteId = visible[0] ? visible[0].id : null;
  renderSidebar();
  renderNoteEditor();
});

$('noteManualBtn').addEventListener('click', () => {
  $('noteManualForm').hidden = !$('noteManualForm').hidden;
});

$('noteManualForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const deckId = $('noteDeck').value;
  if (!deckId) return toast('Create a deck first.', 'error');
  const card = {
    type: $('noteCardType').value,
    question: $('noteCardQ').value.trim(),
    answer: $('noteCardA').value.trim(),
  };
  if (!card.question || !card.answer) return;
  addCards(deckId, [card]);
  $('noteCardQ').value = '';
  $('noteCardA').value = '';
  $('noteManualForm').hidden = true;
  const deck = state.decks.find((d) => d.id === deckId);
  toast(`Card added to "${deck ? deck.name : 'deck'}".`);
});

$('noteAiBtn').addEventListener('click', async () => {
  const note = state.notes.find((n) => n.id === currentNoteId);
  const text = note ? note.content.trim() : '';
  if (!text) return toast('Write some note content first.', 'error');
  if (!state.decks.length) return toast('Create a deck first.', 'error');
  $('noteAiBtn').disabled = true;
  $('noteAiBtn').textContent = 'Generating…';
  try {
    let cards;
    try {
      const data = await callFunction({ action: 'generate', text, count: 8 });
      cards = parseGeneratedCards(data);
    } catch (err) {
      cards = generateLocalCards(text, 8);
      if (!cards.length) throw err;
      toast(`AI unavailable (${err.message}) — generated ${cards.length} cards locally.`, 'error');
    }
    noteGenerated = cards;
    noteGeneratedDeckId = $('noteDeck').value;
    renderNoteGenerated();
    if (cards.length) toast(`Generated ${cards.length} cards — review them below.`);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    $('noteAiBtn').disabled = false;
    $('noteAiBtn').textContent = '✨ Generate with AI';
  }
});

$('noteGeneratedList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-note-remove]');
  if (!btn) return;
  noteGenerated.splice(Number(btn.dataset.noteRemove), 1);
  renderNoteGenerated();
});

$('noteAddGeneratedBtn').addEventListener('click', () => {
  if (!noteGenerated.length) return;
  const deckId = noteGeneratedDeckId || $('noteDeck').value;
  addCards(deckId, noteGenerated);
  const deck = state.decks.find((d) => d.id === deckId);
  noteGenerated = [];
  renderNoteGenerated();
  toast(`Added cards to "${deck ? deck.name : 'deck'}".`);
});

$('weakBtn').addEventListener('click', () => { location.hash = '#/review/weak'; });

$('quizForm').addEventListener('submit', (e) => {
  e.preventDefault();
  startQuiz($('quizDeck').value, Number($('quizCount').value), Number($('quizMinutes').value));
});

$('quizExitBtn').addEventListener('click', () => {
  cancelQuiz();
  location.hash = '#/';
});

$('quizOptions').addEventListener('click', (e) => {
  const btn = e.target.closest('.choice-btn');
  if (btn) answerQuiz(Number(btn.dataset.index));
});

document.addEventListener('keydown', (e) => {
  if (!$('cmdOverlay').hidden) return;
  if ($('viewQuiz').hidden || !quiz || quiz.done) return;
  if (['1', '2', '3'].includes(e.key)) {
    const btn = $('quizOptions').querySelector(`.choice-btn[data-key="${e.key}"]`);
    if (btn) answerQuiz(Number(btn.dataset.index));
  }
});

$('cmdBtn').addEventListener('click', openPalette);

$('cmdInput').addEventListener('input', () => {
  cmdIndex = 0;
  renderCmdList($('cmdInput').value);
});

$('cmdInput').addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') closePalette();
  else if (e.key === 'ArrowDown') {
    e.preventDefault();
    cmdIndex = Math.min(cmdIndex + 1, cmdMatches.length - 1);
    renderCmdList($('cmdInput').value);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    cmdIndex = Math.max(0, cmdIndex - 1);
    renderCmdList($('cmdInput').value);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    runCommand(cmdIndex);
  }
});

$('cmdList').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-index]');
  if (li) runCommand(Number(li.dataset.index));
});

$('cmdOverlay').addEventListener('click', (e) => {
  if (e.target === $('cmdOverlay')) closePalette();
});

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if ($('cmdOverlay').hidden) openPalette();
    else closePalette();
  }
});

$('logoutBtn').addEventListener('click', async () => {
  await supabase.auth.signOut();
  location.href = 'auth.html';
});

$('newDeckBtn').addEventListener('click', () => {
  $('newDeckForm').hidden = false;
  $('newDeckName').focus();
});

$('cancelDeckBtn').addEventListener('click', () => { $('newDeckForm').hidden = true; });

$('newDeckForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('newDeckName').value.trim();
  if (!name) return;
  createDeck(name);
  $('newDeckName').value = '';
  $('newDeckForm').hidden = true;
  render();
  toast(`Deck "${name}" created.`);
});

$('deckGrid').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action="quiz"]');
  if (btn) location.hash = `#/quiz/${btn.dataset.deck}`;
});

$('generateBtn').addEventListener('click', async () => {
  const text = $('ingestText').value.trim();
  const deckId = $('ingestDeck').value;
  if (!text) return toast('Paste some notes or fetch a transcript first.', 'error');
  if (!deckId) return toast('Create a deck first.', 'error');
  generatedDeckId = deckId;
  $('generateBtn').disabled = true;
  $('generateBtn').textContent = 'Generating…';
  try {
    let cards;
    let usedFallback = false;
    try {
      const data = await callFunction({ action: 'generate', text, count: 8 });
      cards = parseGeneratedCards(data);
    } catch (err) {
      cards = generateLocalCards(text, 8);
      if (!cards.length) throw err;
      usedFallback = true;
      toast(`AI unavailable (${err.message}) — generated ${cards.length} cards locally instead.`, 'error');
    }
    generated = cards;
    if (!generated.length) throw new Error('No cards generated — try more text.');
    $('ingestDetails').open = true;
    renderGenerated();
    if (!usedFallback) toast(`Generated ${generated.length} cards — review them below.`);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    $('generateBtn').disabled = false;
    $('generateBtn').textContent = 'Generate flashcards with AI →';
  }
});

$('generatedList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-remove]');
  if (!btn) return;
  generated.splice(Number(btn.dataset.remove), 1);
  renderGenerated();
});

$('addGeneratedBtn').addEventListener('click', () => {
  if (!generated.length) return;
  const deckId = generatedDeckId || $('ingestDeck').value;
  addCards(deckId, generated);
  const deck = state.decks.find((d) => d.id === deckId);
  generated = [];
  renderGenerated();
  $('ingestDetails').open = false;
  toast(`Added cards to "${deck ? deck.name : 'deck'}".`);
  render();
});

$('pdfBtn').addEventListener('click', () => $('pdfInput').click());

$('pdfInput').addEventListener('change', async () => {
  const file = $('pdfInput').files[0];
  if (!file) return;
  $('pdfBtn').disabled = true;
  $('pdfBtn').textContent = 'Extracting…';
  try {
    const text = await extractPdfText(file);
    if (!text.trim()) throw new Error('No text found in this PDF (scanned pages need OCR).');
    $('ingestText').value = ($('ingestText').value + '\n\n' + text).trim();
    toast(`Extracted text from ${file.name} — edit and generate.`);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    $('pdfBtn').disabled = false;
    $('pdfBtn').textContent = 'Upload PDF';
    $('pdfInput').value = '';
  }
});

$('ytBtn').addEventListener('click', async () => {
  const url = $('ytUrl').value.trim();
  if (!url) return toast('Paste a YouTube URL first.', 'error');
  $('ytBtn').disabled = true;
  $('ytBtn').textContent = 'Fetching…';
  try {
    const data = await callFunction({ action: 'transcript', url });
    if (!data.text) throw new Error('Empty transcript.');
    $('ingestText').value = ($('ingestText').value + '\n\n' + data.text).trim();
    toast('Transcript fetched — edit and generate.');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    $('ytBtn').disabled = false;
    $('ytBtn').textContent = 'Fetch transcript';
  }
});

$('addCardForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const parts = location.hash.replace(/^#\//, '').split('/');
  const deckId = parts[1];
  const card = {
    type: $('newCardType').value,
    question: $('newCardQ').value.trim(),
    answer: $('newCardA').value.trim(),
  };
  if (!deckId || !card.question || !card.answer) return;
  addCards(deckId, [card]);
  $('newCardQ').value = '';
  $('newCardA').value = '';
  renderDeck(deckId);
});

$('cardList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-delete-card]');
  if (btn) deleteCard(btn.dataset.deleteCard);
});

$('viewDeck').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-export]');
  if (!btn) return;
  const deckId = location.hash.replace(/^#\//, '').split('/')[1];
  exportDeck(deckId, btn.dataset.export);
});

$('deleteDeckBtn').addEventListener('click', () => {
  const deckId = location.hash.replace(/^#\//, '').split('/')[1];
  const deck = state.decks.find((d) => d.id === deckId);
  if (deck && confirm(`Delete deck "${deck.name}" and all its cards?`)) deleteDeck(deckId);
});

$('reviewOptions').addEventListener('click', (e) => {
  const btn = e.target.closest('.choice-btn');
  if (btn) chooseOption(btn);
});
$('reviewNextBtn').addEventListener('click', nextReviewCard);

document.addEventListener('keydown', (e) => {
  if (!$('cmdOverlay').hidden) return;
  if ($('viewReview').hidden || !review) return;
  if (['1', '2', '3'].includes(e.key)) {
    const btn = $('reviewOptions').querySelector(`.choice-btn[data-key="${e.key}"]`);
    if (btn) chooseOption(btn);
  } else if ((e.key === 'Enter' || e.code === 'Space') && review.answered) {
    e.preventDefault();
    nextReviewCard();
  }
});

window.addEventListener('hashchange', route);

function waitForSession() {
  return supabase.auth.getSession().then(({ data: { session } }) => {
    if (session) return session;
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        subscription.subscription.unsubscribe();
        resolve(null);
      }, 4000);
      const { data: subscription } = supabase.auth.onAuthStateChange((event, nextSession) => {
        if (event === 'SIGNED_IN' && nextSession) {
          clearTimeout(timeout);
          subscription.subscription.unsubscribe();
          resolve(nextSession);
        }
      });
    });
  });
}

function storageAvailable() {
  try {
    localStorage.setItem('__airzo_test', '1');
    localStorage.removeItem('__airzo_test');
    return true;
  } catch {
    return false;
  }
}

async function initApp() {
  const queryParams = new URLSearchParams(location.search);
  const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
  const errorParams = queryParams.get('error') ? queryParams : hashParams.get('error') ? hashParams : null;
  if (errorParams) {
    location.href = `auth.html?${errorParams.toString()}`;
    return;
  }
  let session = null;
  try {
    session = await waitForSession();
  } catch {
    session = null;
  }
  if (!session) {
    location.href = `auth.html?reason=${storageAvailable() ? 'auth' : 'storage'}`;
    return;
  }
  state.session = session;
  const metaXp = Number(session.user.user_metadata?.xp || 0);
  const localXp = Number(localStorage.getItem('airzo.xp') || 0);
  state.xp = Math.max(metaXp, localXp);
  localStorage.setItem('airzo.xp', String(state.xp));
  renderXp();
  const metaFocus = session.user.user_metadata?.focus || {};
  let localStats = {};
  try {
    localStats = JSON.parse(localStorage.getItem('airzo.focusStats') || '{}');
  } catch {}
  state.focusStats = {
    minutes: Math.max(Number(localStats.minutes || 0), Number(metaFocus.minutes || 0)),
    sessions: Math.max(Number(localStats.sessions || 0), Number(metaFocus.sessions || 0)),
  };
  localStorage.setItem('airzo.focusStats', JSON.stringify(state.focusStats));
  renderFocusStats();
  let localActivity = {};
  try {
    localActivity = JSON.parse(localStorage.getItem('airzo.activity') || '{}');
  } catch {}
  const metaActivity = session.user.user_metadata?.activity || {};
  const activity = { ...localActivity };
  for (const [k, v] of Object.entries(metaActivity)) {
    activity[k] = Math.max(activity[k] || 0, Number(v) || 0);
  }
  state.activity = activity;
  localStorage.setItem('airzo.activity', JSON.stringify(activity));
  loadLocal();
  route();
  await pullMerge();
  route();
}

initApp();

supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') location.href = 'auth.html?reason=signed-out';
});
