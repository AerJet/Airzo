import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  uid, nowIso, newCard, gradeCard, dueCards,
  toCSV, toMarkdown, toJSON, parseGeneratedCards, generateLocalCards, buildOptions, xpForAnswer, levelFromXp, badgesForState, breakMinutes, focusXp, formatClock, formatMinutes, dateKey, buildHeatmap, currentStreak, bestStreak, shuffle,
  parseInlineCard, paragraphIndexAt, noteSourceForCard,
  dedupeNewCards, examPacing, daysUntilDate, cramWindowAvailable, parsePageLinks, comboMultiplier, buildIcs, remindersDue, chunkText,
} from './engine.js';
import { initV2 } from './v2.js';
import { initHQ } from './hq.js';

const SUPABASE_URL = 'https://ugybfkckyxjwqkmyvzwz.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_pXlctYCCkPobf7pAJZH8MQ_aGP0Uw21';
const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/airzo-ai`;
const LS_DECKS = 'airzo.decks';
const LS_CARDS = 'airzo.cards';
const LS_NOTES = 'airzo.notes';
const LS_WORKSPACES = 'airzo.workspaces';
const LS_TRACKER = 'airzo.tracker';
const LS_EVENTS = 'airzo.events';
const LS_ACTIVE_WORKSPACE = 'airzo.activeWorkspace';
const LS_NOTIFIED = 'airzo.notifiedReminders';
const LS_SNOOZES = 'airzo.snoozes';
const LS_FOCUS_LOG = 'airzo.focusLog';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { flowType: 'implicit', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

const state = { decks: [], cards: [], notes: [], workspaces: [], tracker: [], events: [], activeWorkspaceId: null, session: null, xp: 0, focusStats: { minutes: 0, sessions: 0 }, focusLog: [], activity: {} };
let v2 = null;
let hq = null;

const WORKSPACE_LABELS = {
  student: { tracker: 'Exams & Assignments', nav: 'Tracker', exam: 'Exam', assignment: 'Assignment', newItem: 'New exam or assignment' },
  personal: { tracker: 'Goals & Projects', nav: 'Goals', exam: 'Goal', assignment: 'Project', newItem: 'New goal or project' },
  company: { tracker: 'Deadlines & Onboarding', nav: 'Deadlines', exam: 'Deadline', assignment: 'Onboarding', newItem: 'New deadline or onboarding item' },
};

function workspaceLabels() {
  const ws = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
  return WORKSPACE_LABELS[ws?.type] || WORKSPACE_LABELS.student;
}

function wsDecks() { return state.decks.filter((d) => d.workspace_id === state.activeWorkspaceId); }
function wsCards() { return state.cards.filter((c) => c.workspace_id === state.activeWorkspaceId); }
function wsNotes() { return state.notes.filter((n) => n.workspace_id === state.activeWorkspaceId); }
function wsTracker() { return state.tracker.filter((t) => t.workspace_id === state.activeWorkspaceId && !t.deleted_at); }
function wsEvents() { return state.events.filter((e) => e.workspace_id === state.activeWorkspaceId && !e.deleted_at); }
let generated = [];
let generatedDeckId = null;
let review = null;
let quiz = null;
let currentNoteId = null;
let currentFolder = '';
let currentDeckFolder = '';
let inlineCardDraft = null;
let pendingNoteAnchor = '';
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

let gamificationSnapshot = null;

function currentBadges() {
  return badgesForState({
    xp: state.xp,
    activity: state.activity,
    focusStats: state.focusStats,
    focusLog: state.focusLog,
    includePeriodBadges: true,
    cards: state.cards,
  });
}

function levelTitle(level) {
  if (level >= 10) return 'Airzo Legend';
  if (level >= 5) return 'Scholar';
  if (level >= 3) return 'Focus Fighter';
  if (level === 2) return 'Consistent Learner';
  return 'Curious Learner';
}

function renderGamification(badgeList = currentBadges()) {
  const { level, intoLevel, needed } = levelFromXp(state.xp);
  const earnedCount = badgeList.filter((badge) => badge.earned).length;
  $('xpChip').textContent = `${state.xp} XP · Lvl ${level}`;
  $('xpChip').title = `${earnedCount} badges earned · ${intoLevel}/${needed} XP to next level`;
  const panel = $('xpCard');
  if (!panel) return;
  const nextBadge = badgeList.find((badge) => !badge.earned);
  $('xpLevelTitle').textContent = `Level ${level} · ${levelTitle(level)}`;
  $('xpLevelMessage').textContent = nextBadge
    ? `Next up: ${nextBadge.icon} ${nextBadge.name} — ${nextBadge.description}.`
    : 'All badges unlocked — you’re an Airzo legend!';
  $('xpTotal').textContent = `${state.xp} XP`;
  $('xpProgressBar').style.width = `${Math.min(100, (intoLevel / needed) * 100)}%`;
  $('xpProgressTrack').setAttribute('aria-valuenow', String(intoLevel));
  $('xpProgressTrack').setAttribute('aria-valuemax', String(needed));
  $('xpProgressTrack').setAttribute('aria-valuetext', `${intoLevel} of ${needed} XP to level ${level + 1}`);
  $('xpProgressLabel').textContent = `${intoLevel} / ${needed} XP to Level ${level + 1} · ${earnedCount} / ${badgeList.length} badges earned`;
  $('badgeGrid').innerHTML = badgeList.map((badge) => `
    <div class="badge-card ${badge.earned ? 'earned' : 'locked'}" title="${esc(badge.description)}">
      <span class="badge-icon" aria-hidden="true">${badge.icon}</span>
      <span class="badge-name">${esc(badge.name)}</span>
      <span class="badge-status">${badge.earned ? '✓ Earned' : esc(badge.progress)}</span>
    </div>`).join('');
}

function renderXp() {
  renderGamification();
}

function syncGamification({ announce = true } = {}) {
  const level = levelFromXp(state.xp).level;
  const badgeList = currentBadges();
  const earnedIds = badgeList.filter((badge) => badge.earned).map((badge) => badge.id);
  const previous = gamificationSnapshot;
  gamificationSnapshot = { level, earnedIds };
  renderGamification(badgeList);
  if (!announce || !previous) return;
  const unlocked = badgeList.filter((badge) => badge.earned && !previous.earnedIds.includes(badge.id));
  const messages = [];
  if (level > previous.level) messages.push(`Level ${level} · ${levelTitle(level)}`);
  if (unlocked.length) {
    messages.push(`Badge${unlocked.length === 1 ? '' : 's'} unlocked: ${unlocked.map((badge) => `${badge.icon} ${badge.name}`).join(', ')}`);
  }
  if (!messages.length) return;
  const message = messages.join(' · ');
  toast(message, 'success');
  playChime();
  notify('Airzo achievement unlocked', message);
}

function addXp(amount) {
  state.xp += amount;
  localStorage.setItem('airzo.xp', String(state.xp));
  syncGamification();
  hq?.onXpGained(amount);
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
  const parse = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key) || '') || fallback; } catch { return fallback; }
  };
  state.decks = parse(LS_DECKS, []);
  state.cards = parse(LS_CARDS, []);
  state.notes = parse(LS_NOTES, []);
  state.workspaces = parse(LS_WORKSPACES, []);
  state.tracker = parse(LS_TRACKER, []);
  state.events = parse(LS_EVENTS, []);
  state.activeWorkspaceId = localStorage.getItem(LS_ACTIVE_WORKSPACE) || null;
  const focusLog = parse(LS_FOCUS_LOG, []);
  if (Array.isArray(focusLog)) state.focusLog = focusLog;
}

function saveLocal() {
  localStorage.setItem(LS_DECKS, JSON.stringify(state.decks));
  localStorage.setItem(LS_CARDS, JSON.stringify(state.cards));
  localStorage.setItem(LS_NOTES, JSON.stringify(state.notes));
  localStorage.setItem(LS_WORKSPACES, JSON.stringify(state.workspaces));
  localStorage.setItem(LS_TRACKER, JSON.stringify(state.tracker));
  localStorage.setItem(LS_EVENTS, JSON.stringify(state.events));
  localStorage.setItem(LS_FOCUS_LOG, JSON.stringify(state.focusLog));
}

function scheduleSync() {
  if (!state.session) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncAllNow, 2500);
}

function missingColumnError(error, column) {
  const message = String(error?.message || '').toLowerCase();
  return message.includes(column.toLowerCase()) || message.includes('schema cache');
}

async function upsertRows(table, rows) {
  if (!state.session || !rows.length) return;
  const withUser = rows.map((row) => ({ ...row, user_id: state.session.user.id }));
  let res = await supabase.from(table).upsert(withUser);
  if (res.error) {
    const optionalCols = ['folder', 'note_id', 'note_paragraph', 'note_anchor', 'workspace_id', 'deleted_at', 'parent_note_id'];
    const missing = optionalCols.filter((col) => missingColumnError(res.error, col));
    if (missing.length) {
      res = await supabase.from(table).upsert(withUser.map((row) => {
        const copy = { ...row };
        for (const col of missing) delete copy[col];
        return copy;
      }));
    }
  }
  return res;
}

async function syncNow() {
  await upsertRows('decks', state.decks);
  return upsertRows('cards', state.cards);
}

async function syncWorkspaceDataNow() {
  await upsertRows('workspaces', state.workspaces);
  await upsertRows('tracker_items', state.tracker);
  return upsertRows('calendar_events', state.events);
}

async function syncAllNow() {
  await syncNow();
  await syncNotesNow();
  await syncWorkspaceDataNow();
}

function mergeByUpdatedAt(local, remote, keepKeys = []) {
  const map = new Map(local.map((item) => [item.id, item]));
  for (const row of remote) {
    const existing = map.get(row.id);
    if (!existing || String(row.updated_at) > String(existing.updated_at)) {
      const merged = { ...row };
      for (const key of keepKeys) {
        if (row[key] === undefined && existing?.[key] !== undefined) merged[key] = existing[key];
      }
      map.set(row.id, merged);
    }
  }
  return [...map.values()];
}

async function pullMerge() {
  const [decksRes, cardsRes, notesRes, workspacesRes, trackerRes, eventsRes] = await Promise.all([
    supabase.from('decks').select('*'),
    supabase.from('cards').select('*'),
    supabase.from('notes').select('*'),
    supabase.from('workspaces').select('*'),
    supabase.from('tracker_items').select('*'),
    supabase.from('calendar_events').select('*'),
  ]);
  if (decksRes.error || cardsRes.error) return;
  const keepCardKeys = ['folder', 'note_id', 'note_paragraph', 'note_anchor'];
  state.decks = mergeByUpdatedAt(state.decks, decksRes.data || [], ['folder']);
  state.cards = mergeByUpdatedAt(state.cards, cardsRes.data || [], keepCardKeys);
  if (!notesRes.error) state.notes = mergeByUpdatedAt(state.notes, notesRes.data || [], ['folder', 'parent_note_id']);
  if (!workspacesRes.error) state.workspaces = mergeByUpdatedAt(state.workspaces, workspacesRes.data || []);
  if (!trackerRes.error) state.tracker = mergeByUpdatedAt(state.tracker, trackerRes.data || []);
  if (!eventsRes.error) state.events = mergeByUpdatedAt(state.events, eventsRes.data || []);
  saveLocal();
  await syncAllNow();
}

function starterPackFor(type) {
  if (type === 'company') {
    return { name: 'Team Playbook · Starter', folder: 'Playbooks', cards: [
      { type: 'qa', question: 'What is our standard onboarding checklist?', answer: 'Outline, draft, proofread, then sign-off.' },
      { type: 'qa', question: 'Where do team SOPs live?', answer: 'In the Team Playbooks workspace notes.' },
      { type: 'cloze', question: 'Every playbook review ends with [...]', answer: 'a readiness score' },
    ] };
  }
  if (type === 'personal') {
    return { name: 'Personal · Starter', folder: 'Projects', cards: [
      { type: 'qa', question: 'What is the next milestone of my current project?', answer: 'The next action I can finish this week.' },
      { type: 'cloze', question: 'A goal without a next step is just a [...]', answer: 'wish' },
      { type: 'qa', question: 'How will I review this project weekly?', answer: 'A 25-minute Friday review session.' },
    ] };
  }
  return { name: 'Biology 101 · Starter', folder: 'Subjects', cards: [
    { type: 'qa', question: 'What is the powerhouse of the cell?', answer: 'The mitochondrion.' },
    { type: 'qa', question: 'What does photosynthesis convert light energy into?', answer: 'Chemical energy stored in glucose.' },
    { type: 'cloze', question: 'The Krebs cycle takes place in the [...]', answer: 'mitochondrial matrix' },
    { type: 'qa', question: 'What is the basic unit of heredity?', answer: 'The gene.' },
    { type: 'cloze', question: "DNA's sugar is [...]", answer: 'deoxyribose' },
  ] };
}

function ensureWorkspace() {
  if (!state.workspaces.length) {
    const role = ['student', 'personal', 'company'].includes(state.session?.user?.user_metadata?.role)
      ? state.session.user.user_metadata.role
      : 'student';
    const workspace = { id: uid(), type: role, name: role === 'student' ? 'Student space' : role === 'personal' ? 'Personal space' : 'Company space', created_at: nowIso(), updated_at: nowIso() };
    state.workspaces.push(workspace);
    state.activeWorkspaceId = workspace.id;
    if (!state.decks.length) {
      const pack = starterPackFor(role);
      const deck = { id: uid(), workspace_id: workspace.id, name: pack.name, folder: pack.folder, created_at: nowIso(), updated_at: nowIso() };
      state.decks.push(deck);
      addCards(deck.id, pack.cards);
    }
    saveLocal();
    if (state.session) syncWorkspaceDataNow();
  }
  if (!state.workspaces.some((w) => w.id === state.activeWorkspaceId)) {
    state.activeWorkspaceId = state.workspaces[0].id;
  }
  let backfilled = false;
  for (const item of [...state.decks, ...state.cards, ...state.notes, ...state.tracker, ...state.events]) {
    if (!item.workspace_id) { item.workspace_id = state.activeWorkspaceId; backfilled = true; }
  }
  if (backfilled) { saveLocal(); scheduleSync(); }
  renderWorkspaceSwitcher();
}

function renderWorkspaceSwitcher() {
  const switcher = $('workspaceSwitcher');
  switcher.hidden = state.workspaces.length === 0;
  $('workspaceSelect').innerHTML = state.workspaces.map((w) =>
    `<option value="${w.id}" ${w.id === state.activeWorkspaceId ? 'selected' : ''}>${esc(w.name)} · ${esc(w.type)}</option>`).join('')
    + '<option value="__new">＋ New workspace…</option>';
  const labels = workspaceLabels();
  $('navTracker').textContent = labels.nav;
}

function switchWorkspace(id) {
  if (id === '__new') {
    const name = prompt('Workspace name:', 'New workspace');
    if (!name) { renderWorkspaceSwitcher(); return; }
    const type = (prompt('Type: student, personal or company:', 'personal') || 'personal').trim().toLowerCase();
    const workspace = { id: uid(), type: ['student', 'personal', 'company'].includes(type) ? type : 'personal', name: name.trim(), created_at: nowIso(), updated_at: nowIso() };
    state.workspaces.push(workspace);
    state.activeWorkspaceId = workspace.id;
    localStorage.setItem(LS_ACTIVE_WORKSPACE, workspace.id);
    saveLocal();
    scheduleSync();
    renderWorkspaceSwitcher();
    route();
    toast(`Workspace "${workspace.name}" created.`);
    return;
  }
  state.activeWorkspaceId = id;
  localStorage.setItem(LS_ACTIVE_WORKSPACE, id);
  currentNoteId = null;
  currentFolder = '';
  renderWorkspaceSwitcher();
  route();
}

function askSelect(title, options, { multiple = false } = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box">
        <h3>${esc(title)}</h3>
        <select id="askSelectInput" ${multiple ? 'multiple size="6"' : ''} style="width:100%;padding:12px 14px;border:1.5px solid var(--ink);border-radius:10px;background:var(--bg);color:var(--ink);">
          ${options.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}
        </select>
        <div class="app-row" style="margin:16px 0 0;justify-content:flex-end;">
          <button type="button" class="btn btn-ghost" data-ask="cancel">Cancel</button>
          <button type="button" class="btn btn-primary" data-ask="ok">Done</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const done = (value) => { overlay.remove(); resolve(value); };
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('[data-ask="cancel"]')) return done(multiple ? [] : null);
      if (e.target.closest('[data-ask="ok"]')) {
        const select = overlay.querySelector('#askSelectInput');
        const value = multiple
          ? [...select.selectedOptions].map((o) => o.value)
          : select.value || null;
        done(value);
      }
    });
  });
}

async function callFunction(payload) {
  if (!state.session?.access_token) throw new Error('Sign in to use Airzo AI.');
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

function createDeck(name, folder = '') {
  const deck = { id: uid(), workspace_id: state.activeWorkspaceId, name: name.trim(), folder: folder.trim(), created_at: nowIso(), updated_at: nowIso() };
  state.decks.push(deck);
  saveLocal();
  scheduleSync();
  return deck;
}

function addCards(deckId, cards) {
  const now = Date.now();
  const existing = state.cards.filter((c) => c.deck_id === deckId);
  const fresh = dedupeNewCards(existing, cards);
  const skipped = cards.length - fresh.length;
  for (const c of fresh) {
    state.cards.push(newCard({ ...c, deck_id: deckId, workspace_id: state.activeWorkspaceId }, now));
  }
  saveLocal();
  scheduleSync();
  if (skipped > 0) toast(`${skipped} duplicate card${skipped === 1 ? '' : 's'} skipped.`, 'error');
  return fresh.length;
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

function renderDeckFilters() {
  const decks = wsDecks();
  const folders = [...new Set(decks.map((d) => d.folder).filter(Boolean))].sort();
  if (currentDeckFolder && !folders.includes(currentDeckFolder)) currentDeckFolder = '';
  $('deckFilters').hidden = decks.length === 0;
  $('deckFilters').innerHTML = [
    `<button type="button" class="deck-filter ${currentDeckFolder === '' ? 'active' : ''}" data-deck-folder="">All decks <span>${decks.length}</span></button>`,
    ...folders.map((folder) => `<button type="button" class="deck-filter ${currentDeckFolder === folder ? 'active' : ''}" data-deck-folder="${esc(folder)}">${esc(folder)} <span>${decks.filter((d) => d.folder === folder).length}</span></button>`),
  ].join('');
}

function examPillsForDeck(deckId) {
  return wsTracker()
    .filter((t) => (t.pinned_deck_ids || []).includes(deckId))
    .map((t) => {
      const days = daysUntilDate(t.due_at);
      return `<span class="exam-pill">📌 ${esc(t.title)} · ${days === null ? 'no date' : `${days}d`}</span>`;
    })
    .join('');
}

function renderDeadlineStrip() {
  const upcoming = wsTracker()
    .filter((t) => t.due_at && daysUntilDate(t.due_at) !== null && daysUntilDate(t.due_at) >= 0)
    .sort((a, b) => new Date(a.due_at) - new Date(b.due_at))
    .slice(0, 2);
  const strip = $('deadlineStrip');
  strip.hidden = upcoming.length === 0;
  strip.innerHTML = upcoming.map((t) => {
    const days = daysUntilDate(t.due_at);
    return `<a class="deadline-pill" href="#/tracker">📌 ${esc(t.title)} <span class="days">${days === 0 ? 'today' : `${days}d left`}</span></a>`;
  }).join('');
}

function renderDeckGrid() {
  renderDeckFilters();
  renderDeadlineStrip();
  const grid = $('deckGrid');
  const decks = wsDecks();
  const visible = currentDeckFolder ? decks.filter((d) => d.folder === currentDeckFolder) : decks;
  $('emptyDecks').hidden = visible.length > 0;
  $('emptyDecks').textContent = decks.length ? 'No decks in this folder.' : 'No decks yet — create one below or generate cards from your notes.';
  grid.innerHTML = visible.map((d, i) => {
    const cards = deckCards(d.id);
    const due = dueCards(cards).length;
    return `
      <article class="bento-card deck-card" style="animation-delay:${i * 60}ms">
        <div class="bento-tag">DECK</div>
        <h3>${esc(d.name)}</h3>
        <span class="deck-meta">${d.folder ? `${esc(d.folder)} · ` : ''}${cards.length} cards · ${due} due</span>
        ${examPillsForDeck(d.id)}
        <div class="deck-actions">
          <a class="btn btn-primary" href="#/review/${d.id}">Review</a>
          <a class="btn btn-secondary" href="#/deck/${d.id}">Open</a>
          <button type="button" class="btn btn-ghost" data-action="quiz" data-deck="${d.id}">Quiz</button>
        </div>
      </article>`;
  }).join('');
}

function renderDeckSelect() {
  const decks = wsDecks();
  const select = $('ingestDeck');
  select.innerHTML = decks.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('');
  $('generateBtn').disabled = decks.length === 0;
  if (decks.length === 0) {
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
  $('deckFolder').value = deck.folder || '';
  $('deckReviewLink').href = `#/review/${id}`;
  $('deckQuizLink').href = `#/quiz/${id}`;
  $('deckCramLink').href = `#/review/${id}/cram`;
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
  const views = { library: 'viewLibrary', deck: 'viewDeck', review: 'viewReview', quiz: 'viewQuiz', focus: 'viewFocus', progress: 'viewProgress', notes: 'viewNotes', tracker: 'viewTracker', calendar: 'viewCalendar', papers: 'viewPapers', profile: 'viewProfile' };
  for (const [key, id] of Object.entries(views)) {
    const el = $(id);
    if (!el) continue;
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
  $('weakCount').textContent = wsCards().filter((c) => c.lapses > 0).length;
  v2?.renderHome();
}

function render() {
  const parts = (location.hash || '#/').replace(/^#\//, '').split('/');
  if (parts[0] === 'deck' && parts[1]) renderDeck(parts[1]);
  else showLibrary();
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
  const pool = review.deckId ? deckCards(review.deckId) : wsCards();
  return pool.length >= 3 ? pool : wsCards();
}

function startReview(deckId, drill = false) {
  const weakOnly = deckId === 'weak';
  const deck = !weakOnly && deckId && deckId !== 'all' ? state.decks.find((d) => d.id === deckId) : null;
  const pool = weakOnly
    ? wsCards().filter((c) => c.lapses > 0).sort((a, b) => b.lapses - a.lapses)
    : deck ? deckCards(deck.id) : wsCards();
  const distractorPool = pool.length >= 3 ? pool : wsCards();
  const duePool = weakOnly ? pool : dueCards(pool);
  const eligible = duePool.filter((c) => buildOptions(c, distractorPool) !== null);
  const queue = (drill ? shuffle(eligible).slice(0, 10) : eligible).map((c) => c.id);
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
    deckName: drill ? 'Weak-card speed round' : weakOnly ? 'Weak cards' : deck ? deck.name : 'All decks',
    streak: 0,
    bestStreak: 0,
    stats: { good: 0, again: 0 },
    answered: false,
    hadWrong: false,
    drill,
    score: 0,
    xpEarned: 0,
    endsAt: drill ? Date.now() + 60000 : null,
    timerId: null,
  };
  showView('review');
  $('reviewSession').hidden = false;
  $('reviewDone').hidden = true;
  renderReviewCard();
  if (drill) review.timerId = setInterval(tickWeakDrill, 250);
}

function currentReviewCard() {
  if (!review) return null;
  return state.cards.find((c) => c.id === review.queue[review.idx]);
}

function renderReviewCard() {
  const card = currentReviewCard();
  if (!card) return;
  review.options = buildOptions(card, reviewDistractorPool()) || [];
  review.answered = false;
  review.hadWrong = false;
  if (review.drill) {
    const remaining = Math.max(0, Math.round((review.endsAt - Date.now()) / 1000));
    $('reviewProgress').textContent = `${formatClock(remaining)} · ${review.idx + 1}/${review.queue.length}`;
    $('reviewStreakChip').textContent = `⚡ ${review.score} correct`;
  } else if (review.cram) {
    $('reviewProgress').textContent = `Cram · ${review.idx + 1}/${review.queue.length}`;
    $('reviewStreakChip').textContent = `🔥 ${review.streak} streak`;
  } else {
    $('reviewProgress').textContent = `${review.idx + 1} / ${review.queue.length}`;
    $('reviewStreakChip').textContent = `🔥 ${review.streak} streak`;
  }
  $('reviewDeckChip').textContent = `📚 ${review.deckName}`;
  $('reviewQLabel').textContent = `${review.cram ? 'CRAM MODE · ' : review.drill ? 'SPEED ROUND · ' : ''}${card.type === 'cloze' ? 'CLOZE RECALL' : 'Q&A RECALL'} · PRESS 1–4 OR CLICK`;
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
  $('reviewStatus').textContent = review.drill ? 'Answer quickly — first-try correct answers earn +5 bonus XP.' : 'Press 1, 2, or 3 to answer';
  $('reviewNextBtn').hidden = true;
  $('reviewNoteBtn').hidden = !card.note_id || !state.notes.some((note) => note.id === card.note_id);
  hq?.showPowerBar(true);
}

function finishReviewSession() {
  hq?.showPowerBar(false);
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
    let gained = 0;
    if (review.cram) {
      review.stats.good += 1;
    } else {
      const grade = review.hadWrong ? 'again' : 'good';
      const updated = gradeCard(card, grade);
      state.cards = state.cards.map((c) => (c.id === card.id ? updated : c));
      saveLocal();
      scheduleSync();
      const firstTryDrill = review.drill && !review.hadWrong;
      gained = xpForAnswer(review.hadWrong) + (firstTryDrill ? 5 : 0);
      addXp(gained);
      logActivity();
      review.stats[grade] += 1;
      if (review.drill) review.xpEarned += gained;
      if (firstTryDrill) review.score += 1;
    }
    review.streak = review.hadWrong ? review.streak : review.streak + 1;
    review.bestStreak = Math.max(review.bestStreak, review.streak);
    hq?.onReviewAnswered(true, { firstTry: !review.hadWrong });
    hq?.setReviewStreak(review.bestStreak);
    hq?.checkBossHit();
    $('reviewStreakChip').textContent = review.drill ? `⚡ ${review.score} correct` : `🔥 ${review.streak} streak`;
    $('reviewStatus').textContent = review.cram
      ? 'Correct — press Enter for the next card (cram mode never changes due dates).'
      : `Nice. +${gained} XP — press Enter for next card.`;
    $('reviewNextBtn').hidden = false;
    cardEl.classList.add('pop');
  } else {
    review.hadWrong = true;
    review.streak = 0;
    btn.classList.add('is-wrong');
    $('reviewStreakChip').textContent = review.drill ? `⚡ ${review.score} correct` : '🔥 0 streak';
    $('reviewStatus').textContent = 'Close—try another key.';
    cardEl.classList.add('shake');
  }
}

function nextReviewCard() {
  if (!review || !review.answered) return;
  review.idx += 1;
  if (review.idx >= review.queue.length) {
    if (review.cram) {
      const cards = review.queue.map((id) => state.cards.find((c) => c.id === id)).filter(Boolean);
      review.queue = shuffle(cards).map((c) => c.id);
      review.idx = 0;
      renderReviewCard();
      return;
    }
    if (review.drill) return finishWeakDrill();
    $('reviewSession').hidden = true;
    $('reviewDone').hidden = false;
    $('reviewProgress').textContent = '';
    $('reviewDoneTitle').textContent = 'Session complete.';
    const s = review.stats;
    $('reviewSummary').textContent = `${s.good} good · ${s.again} needs review · best streak ${review.bestStreak}`;
    review = null;
  } else {
    renderReviewCard();
  }
}

function finishWeakDrill() {
  if (!review?.drill) return;
  clearInterval(review.timerId);
  const { score, bestStreak, xpEarned } = review;
  $('reviewSession').hidden = true;
  $('reviewDone').hidden = false;
  $('reviewProgress').textContent = '';
  $('reviewDoneTitle').textContent = 'Speed round complete!';
  $('reviewSummary').textContent = `${score} correct · best streak ${bestStreak} · +${xpEarned} XP`;
  review = null;
}

function tickWeakDrill() {
  if (!review?.drill) return;
  const remaining = Math.max(0, Math.round((review.endsAt - Date.now()) / 1000));
  $('reviewProgress').textContent = `${formatClock(remaining)} · ${review.idx + 1}/${review.queue.length}`;
  if (remaining <= 0) finishWeakDrill();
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
  if (review?.timerId) clearInterval(review.timerId);
  if (parts[0] !== 'review') review = null;
  if (parts[0] !== 'quiz') cancelQuiz();
  if (v2?.route(parts)) return;
  if (parts[0] === 'deck' && parts[1]) {
    showView('deck');
    renderDeck(parts[1]);
  } else if (parts[0] === 'review') {
    if (parts[2] === 'cram' && parts[1]) {
      const deck = state.decks.find((d) => d.id === parts[1]);
      startCram([parts[1]], deck ? `Cram: ${deck.name}` : 'Cram mode');
    } else {
      startReview(parts[1] || 'all', parts[2] === 'drill');
    }
  } else if (parts[0] === 'tracker') {
    showView('tracker');
    renderTracker();
  } else if (parts[0] === 'calendar') {
    showView('calendar');
    renderCalendar();
  } else if (parts[0] === 'quiz' && parts[1]) {
    showView('quiz');
    renderQuiz(parts[1]);
  } else if (parts[0] === 'focus') {
    showView('focus');
    renderFocus();
  } else if (parts[0] === 'progress') {
    showView('progress');
    renderHeatmap();
    v2?.renderChallenges('progressChallenges');
  } else if (parts[0] === 'notes') {
    showNotes(parts[1] || currentNoteId, parts[2] === undefined ? null : Number(parts[2]));
  } else {
    showLibrary();
  }
}

let focusSession = null;
let audioCtx = null;
let focusStatsSyncTimer = null;
let focusLogSyncTimer = null;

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

function playTone(freq, duration = 0.12) {
  try {
    ensureAudio();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.frequency.value = freq;
    const t = audioCtx.currentTime;
    gain.gain.setValueAtTime(0.15, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.start(t);
    osc.stop(t + duration + 0.05);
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

async function pullFocusLog() {
  if (!state.session?.user?.id) return;
  try {
    const { data: row, error } = await supabase.from('airzo_v2_state')
      .select('payload,updated_at')
      .eq('document_key', 'focusLog')
      .maybeSingle();
    if (error || !row || !Array.isArray(row.payload)) return;
    const remoteTime = Date.parse(row.updated_at || '') || 0;
    const localTime = Number(localStorage.getItem('airzo.focusLogUpdatedAt') || 0);
    if (remoteTime <= localTime) return;
    const entries = new Map();
    for (const entry of [...state.focusLog, ...row.payload]) {
      if (!entry || typeof entry !== 'object') continue;
      entries.set(`${entry.at || ''}:${Number(entry.minutes) || 0}:${entry.deckId || ''}`, entry);
    }
    state.focusLog = [...entries.values()]
      .sort((a, b) => Date.parse(a.at || '') - Date.parse(b.at || ''))
      .slice(-500);
    localStorage.setItem(LS_FOCUS_LOG, JSON.stringify(state.focusLog));
    localStorage.setItem('airzo.focusLogUpdatedAt', String(remoteTime));
  } catch {}
}

function scheduleFocusLogSync() {
  if (!state.session?.user?.id) return;
  const userId = state.session.user.id;
  clearTimeout(focusLogSyncTimer);
  focusLogSyncTimer = setTimeout(() => {
    const updatedAt = nowIso();
    supabase.from('airzo_v2_state').upsert({
      user_id: userId,
      document_key: 'focusLog',
      payload: state.focusLog,
      updated_at: updatedAt,
    }, { onConflict: 'user_id,document_key' }).then(({ error }) => {
      if (!error) localStorage.setItem('airzo.focusLogUpdatedAt', String(Date.parse(updatedAt) || Date.now()));
    }).catch(() => {});
  }, 1200);
}

function saveFocusStats() {
  localStorage.setItem('airzo.focusStats', JSON.stringify(state.focusStats));
  localStorage.setItem(LS_FOCUS_LOG, JSON.stringify(state.focusLog));
  scheduleFocusLogSync();
  renderFocusStats();
  syncGamification();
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
  if (focusSession?.timerId) clearInterval(focusSession.timerId);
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
    state.focusLog.push({ at: nowIso(), minutes: focusSession.minutes });
    state.focusLog = state.focusLog.slice(-500);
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
  syncGamification();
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
  renderXp();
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
  $('quizDeck').innerHTML = wsDecks().map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('');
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
    streak: 0,
    comboXP: 0,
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
  $('quizNoteBtn').hidden = !card.note_id || !state.notes.some((note) => note.id === card.note_id);
  updateQuizCombo();
  updateQuizTimer();
}

function updateQuizCombo() {
  if (!quiz) return;
  const combo = comboMultiplier(quiz.streak);
  $('quizCombo').textContent = quiz.streak >= 3 ? `⚡ x${combo} combo · ${quiz.streak} in a row` : '';
}

function answerQuiz(index) {
  if (!quiz || quiz.done) return;
  const item = quiz.items[quiz.idx];
  const card = state.cards.find((c) => c.id === item.cardId);
  const correct = item.options[index] === card.answer;
  quiz.answers.push({ cardId: card.id, correct });
  if (correct) {
    quiz.streak += 1;
    quiz.comboXP += xpForAnswer(false) * comboMultiplier(quiz.streak);
    playTone(880);
  } else {
    quiz.streak = 0;
    playTone(220, 0.2);
  }
  updateQuizCombo();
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
  const gained = quiz.comboXP || correctCount * xpForAnswer(false);
  if (gained) addXp(gained);
  hq?.onQuizFinished();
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

let cardModalDeckId = null;
let cardModalNoteId = null;

function openCardModal(deckId, noteId = null) {
  if (!deckId) return toast('Create a deck first.', 'error');
  cardModalDeckId = deckId;
  cardModalNoteId = noteId;
  $('cardModalForm').reset();
  $('cardModal').hidden = false;
  $('modalCardQ').focus();
}

function closeCardModal() {
  $('cardModal').hidden = true;
}

function startCram(deckIds, label) {
  const ids = Array.isArray(deckIds) ? deckIds : [deckIds];
  const cards = state.cards.filter((c) => ids.includes(c.deck_id));
  if (!cards.length) return toast('No cards pinned here to cram.', 'error');
  const weak = shuffle(cards.filter((c) => c.lapses > 0));
  const rest = shuffle(cards.filter((c) => !c.lapses));
  review = {
    queue: [...weak, ...rest].map((c) => c.id),
    idx: 0,
    deckId: null,
    deckName: label,
    streak: 0,
    bestStreak: 0,
    stats: { good: 0, again: 0 },
    answered: false,
    hadWrong: false,
    drill: false,
    cram: true,
    score: 0,
    xpEarned: 0,
    endsAt: null,
    timerId: null,
  };
  showView('review');
  $('reviewSession').hidden = false;
  $('reviewDone').hidden = true;
  renderReviewCard();
}

function trackerPacing(item) {
  const deckIds = item.pinned_deck_ids || [];
  const cards = state.cards.filter((c) => deckIds.includes(c.deck_id));
  const due = dueCards(cards).length;
  const fresh = cards.filter((c) => !c.reps).length;
  const daysUntil = daysUntilDate(item.due_at);
  return { ...examPacing({ due, fresh, daysUntil: daysUntil ?? 0 }), daysUntil, cards: cards.length };
}

function defaultChecklist(kind) {
  return kind === 'assignment'
    ? ['Outline', 'Draft', 'Proofread'].map((text) => ({ id: uid(), text, done: false }))
    : ['Revise notes', 'Drill weak cards', 'Final review'].map((text) => ({ id: uid(), text, done: false }));
}

function renderTracker() {
  const labels = workspaceLabels();
  $('trackerTitle').textContent = labels.tracker;
  $('trackerKind').innerHTML = `<option value="exam">${labels.exam}</option><option value="assignment">${labels.assignment}</option>`;
  $('newTrackerBtn').textContent = `＋ ${labels.newItem}`;
  const items = wsTracker().sort((a, b) => new Date(a.due_at || 0) - new Date(b.due_at || 0));
  $('emptyTracker').hidden = items.length > 0;
  $('trackerGrid').innerHTML = items.map((item) => {
    const pacing = trackerPacing(item);
    const days = daysUntilDate(item.due_at);
    const kindLabel = item.kind === 'assignment' ? labels.assignment : labels.exam;
    const pinnedDecks = (item.pinned_deck_ids || []).map((id) => state.decks.find((d) => d.id === id)).filter(Boolean);
    const pinnedNotes = (item.pinned_note_ids || []).map((id) => state.notes.find((n) => n.id === id)).filter(Boolean);
    const chips = [
      ...pinnedDecks.map((d) => `<span class="pin-chip">📚 ${esc(d.name)} <button type="button" data-untrack="deck" data-id="${d.id}" data-item="${item.id}" aria-label="Unpin deck">✕</button></span>`),
      ...pinnedNotes.map((n) => `<span class="pin-chip">📝 ${esc(n.title || 'Untitled note')} <button type="button" data-untrack="note" data-id="${n.id}" data-item="${item.id}" aria-label="Unpin note">✕</button></span>`),
    ].join('');
    const checklist = (item.checklist_json || []).map((entry) => `
      <li class="${entry.done ? 'done' : ''}">
        <input type="checkbox" ${entry.done ? 'checked' : ''} data-check="${entry.id}" data-item="${item.id}" id="check-${entry.id}">
        <label for="check-${entry.id}"><span>${esc(entry.text)}</span></label>
      </li>`).join('');
    return `
      <article class="bento-card tracker-card">
        <div class="bento-tag">${esc(kindLabel.toUpperCase())}</div>
        <h3>${esc(item.title)}</h3>
        <span class="deck-meta">Due ${item.due_at ? new Date(item.due_at).toLocaleDateString() : '—'} · ${days === null ? '' : days === 0 ? 'today' : `${days}d left`}</span>
        <span class="deck-meta">
          <span class="status-chip ${pacing.status}">${pacing.status === 'on-track' ? 'On Track' : pacing.status === 'behind' ? 'Slightly Behind' : 'Cram Alert'}</span>
          ${pacing.cards ? `${pacing.perDay} cards/day · interval cap ${pacing.cap}d · ${pacing.cards} cards pinned` : 'Pin decks to see pacing'}
        </span>
        ${chips ? `<div class="pin-row">${chips}</div>` : ''}
        ${checklist ? `<ul class="checklist">${checklist}</ul>` : ''}
        <div class="deck-actions">
          <button type="button" class="btn btn-secondary" data-track-action="pin" data-item="${item.id}">📌 Pin decks &amp; notes</button>
          ${cramWindowAvailable(days) && pacing.cards ? `<button type="button" class="btn btn-primary" data-track-action="cram" data-item="${item.id}">Start Final Review</button>` : ''}
          <button type="button" class="btn btn-ghost" data-track-action="focus" data-item="${item.id}">⏱ Focus</button>
          <button type="button" class="btn btn-ghost" data-track-action="add-check" data-item="${item.id}">＋ Sub-task</button>
          <button type="button" class="btn btn-ghost" data-track-action="delete" data-item="${item.id}">Delete</button>
        </div>
      </article>`;
  }).join('');
}

function touchTrackerItem(item) {
  item.updated_at = nowIso();
  saveLocal();
  scheduleSync();
}

async function pinTrackerItem(item) {
  const options = [
    ...wsDecks().map((d) => ({ label: `📚 Deck: ${d.name}`, value: `deck:${d.id}` })),
    ...wsNotes().map((n) => ({ label: `📝 Note: ${n.title || 'Untitled note'}`, value: `note:${n.id}` })),
  ];
  if (!options.length) return toast('Create a deck or note first.', 'error');
  const selected = await askSelect(`Pin to ${item.title}`, options, { multiple: true });
  for (const value of selected) {
    const [kind, id] = value.split(':');
    if (kind === 'deck') item.pinned_deck_ids = [...new Set([...(item.pinned_deck_ids || []), id])];
    if (kind === 'note') item.pinned_note_ids = [...new Set([...(item.pinned_note_ids || []), id])];
  }
  touchTrackerItem(item);
  renderTracker();
}

let calCursor = new Date();
calCursor.setDate(1);

function calendarEventsForDay(day) {
  const key = dateKey(day);
  const events = wsEvents()
    .filter((e) => dateKey(new Date(e.start_at)) === key)
    .map((e) => ({ ...e, kind: 'event' }));
  for (const item of wsTracker()) {
    if (item.due_at && dateKey(new Date(item.due_at)) === key) {
      events.push({ id: `tracker:${item.id}`, title: `📌 ${item.title} (due)`, category: 'deadline', start_at: item.due_at, kind: 'tracker' });
    }
  }
  return events.sort((a, b) => new Date(a.start_at) - new Date(b.start_at));
}

function renderCalendarDraggables() {
  $('calendarDraggables').innerHTML = [
    ...wsDecks().map((d) => `<div class="calendar-chip" draggable="true" data-drag="deck:${d.id}">📚 ${esc(d.name)}</div>`),
    ...wsTracker().map((t) => `<div class="calendar-chip" draggable="true" data-drag="tracker:${t.id}">📌 ${esc(t.title)}</div>`),
  ].join('') || '<p class="muted" style="font-size:0.8rem;">No decks or tracker items yet.</p>';
}

function renderCalendar() {
  const year = calCursor.getFullYear();
  const month = calCursor.getMonth();
  $('calLabel').textContent = calCursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  renderCalendarDraggables();
  const startDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cellCount = Math.ceil((startDay + daysInMonth) / 7) * 7;
  const todayKey = dateKey(new Date());
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const cells = dow.map((d) => `<div class="calendar-dow">${d}</div>`).join('');
  let days = '';
  for (let i = 0; i < cellCount; i++) {
    const day = new Date(year, month, 1 - startDay + i);
    const key = dateKey(day);
    const classes = ['calendar-day'];
    if (day.getMonth() !== month) classes.push('other');
    if (key === todayKey) classes.push('today');
    const events = calendarEventsForDay(day);
    days += `
      <div class="${classes.join(' ')}" data-date="${key}">
        <span class="calendar-day-num">${day.getDate()}</span>
        ${events.map((e) => `<div class="calendar-event ${e.category}" ${e.kind === 'event' ? `data-event="${e.id}"` : 'data-tracker-link="1"'}>${esc(e.title)}</div>`).join('')}
      </div>`;
  }
  $('calendarGrid').innerHTML = cells + days;
}

function addStudyBlock(from, dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const start = new Date(y, m - 1, d, 16, 0);
  let title;
  let trackerItemId = null;
  if (from.startsWith('deck:')) {
    const deck = state.decks.find((dc) => dc.id === from.slice(5));
    if (!deck) return;
    title = `Study: ${deck.name}`;
  } else {
    const item = state.tracker.find((t) => t.id === from.slice(8));
    if (!item) return;
    title = item.title;
    trackerItemId = item.id;
  }
  state.events.push({
    id: uid(),
    workspace_id: state.activeWorkspaceId,
    tracker_item_id: trackerItemId,
    category: 'study',
    title,
    start_at: start.toISOString(),
    end_at: new Date(start.getTime() + 50 * 60000).toISOString(),
    rrule: null,
    reminder_mins: 15,
    created_at: nowIso(),
    updated_at: nowIso(),
  });
  saveLocal();
  scheduleSync();
  renderCalendar();
  toast(`Study block added on ${start.toLocaleDateString()} at 16:00 (50 min).`);
}

function getSnoozes() {
  try { return JSON.parse(localStorage.getItem(LS_SNOOZES) || '{}'); } catch { return {}; }
}

function getNotified() {
  try { return new Set(JSON.parse(localStorage.getItem(LS_NOTIFIED) || '[]')); } catch { return new Set(); }
}

function markNotified(key) {
  const set = getNotified();
  set.add(key);
  localStorage.setItem(LS_NOTIFIED, JSON.stringify([...set].slice(-200)));
}

let activeReminderEvent = null;

function checkReminders() {
  const due = remindersDue(wsEvents(), Date.now(), 15, getSnoozes())
    .filter((e) => !getNotified().has(`${e.id}:${e.start_at}`));
  if (!due.length) return;
  const event = due[0];
  for (const e of due) markNotified(`${e.id}:${e.start_at}`);
  activeReminderEvent = event;
  playChime();
  notify('Study session soon', event.title);
  const time = new Date(event.start_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  $('reminderText').textContent = `⏰ ${event.title} starts at ${time} — ${event.reminder_mins ?? 15}-minute heads-up.`;
  $('reminderBanner').hidden = false;
}

function buildCommands() {
  const cmds = [
    { label: 'Go to Study Home', run: () => { location.hash = '#/'; } },
    { label: 'Open Paper Studio', run: () => { location.hash = '#/papers'; } },
    { label: 'Open student profile', run: () => { location.hash = '#/profile'; } },
    { label: 'Review due cards', run: () => { location.hash = '#/review/all'; } },
    { label: 'Weak cards trainer', run: () => { location.hash = '#/review/weak'; } },
    { label: 'Drill weak cards (60s speed round)', run: () => { location.hash = '#/review/weak/drill'; } },
    { label: 'Focus timer', run: () => { location.hash = '#/focus'; } },
    { label: 'My notes', run: () => { location.hash = '#/notes'; } },
    { label: 'New note', run: () => { location.hash = '#/notes'; createNote(); } },
    { label: 'Go to Tracker', run: () => { location.hash = '#/tracker'; } },
    { label: 'Go to Calendar', run: () => { location.hash = '#/calendar'; } },
    { label: 'New deck', run: () => { location.hash = '#/'; $('newDeckForm').hidden = false; $('newDeckName').focus(); } },
  ];
  for (const d of wsDecks()) {
    cmds.push({ label: `Open deck: ${d.name}`, run: () => { location.hash = `#/deck/${d.id}`; } });
    cmds.push({ label: `Review deck: ${d.name}`, run: () => { location.hash = `#/review/${d.id}`; } });
    cmds.push({ label: `Quiz deck: ${d.name}`, run: () => { location.hash = `#/quiz/${d.id}`; } });
    cmds.push({ label: `Cram deck (no date changes): ${d.name}`, run: () => { location.hash = `#/review/${d.id}/cram`; } });
  }
  for (const n of wsNotes()) {
    cmds.push({ label: `Open note: ${n.title || 'Untitled note'}`, run: () => { location.hash = `#/notes/${n.id}`; } });
  }
  for (const t of wsTracker()) {
    cmds.push({ label: `Tracker: ${t.title}`, run: () => { location.hash = '#/tracker'; } });
  }
  for (const e of wsEvents()) {
    cmds.push({ label: `Calendar: ${e.title}`, run: () => { location.hash = '#/calendar'; } });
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

function noteParagraphRange(content, index) {
  const ranges = [];
  const separator = /\n{2,}/g;
  let start = 0;
  let match;
  while ((match = separator.exec(content))) {
    ranges.push({ start, end: match.index });
    start = separator.lastIndex;
  }
  ranges.push({ start, end: content.length });
  return ranges[index] || ranges[0] || { start: 0, end: content.length };
}

function focusNoteParagraph(index, anchor = '') {
  const note = state.notes.find((n) => n.id === currentNoteId);
  if (!note) return;
  const content = note.content || '';
  const range = noteParagraphRange(content, index);
  let start = range.start;
  let end = range.end;
  if (anchor) {
    const position = content.indexOf(anchor, range.start);
    if (position >= range.start && position + anchor.length <= range.end) {
      start = position;
      end = position + anchor.length;
    }
  }
  const editor = $('noteContent');
  editor.focus();
  editor.setSelectionRange(start, end);
  const line = content.slice(0, start).split('\n').length - 1;
  const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 24;
  editor.scrollTop = Math.max(0, line * lineHeight - editor.clientHeight / 2);
}

function openNoteSource(card) {
  if (!card?.note_id) return toast('This card does not have a note source.', 'error');
  const note = state.notes.find((n) => n.id === card.note_id);
  if (!note) return toast('The source note is no longer available.', 'error');
  currentFolder = '';
  pendingNoteAnchor = card.note_anchor || '';
  const paragraph = Number.isInteger(card.note_paragraph) ? card.note_paragraph : 0;
  const hash = `#/notes/${note.id}/${paragraph}`;
  if (location.hash === hash) showNotes(note.id, paragraph);
  else location.hash = hash;
}

function showNotes(selectId = currentNoteId, paragraphIndex = null) {
  showView('notes');
  renderNoteDeckSelect();
  if (!sidebarInited) {
    setSidebarOpen(window.innerWidth >= 900);
    sidebarInited = true;
  }
  renderSidebar();
  renderNotes(selectId);
  updateNotesBackdrop();
  if (paragraphIndex !== null) {
    focusNoteParagraph(paragraphIndex, pendingNoteAnchor);
    pendingNoteAnchor = '';
  }
}

function renderNotes(selectId) {
  const notes = wsNotes();
  currentNoteId = selectId || (notes[0] ? notes[0].id : null);
  renderNoteList();
  renderNoteEditor();
}

function renderNoteList() {
  const notes = wsNotes();
  const visible = currentFolder ? notes.filter((n) => (n.folder || '') === currentFolder) : notes;
  $('notesList').innerHTML = visible.length
    ? visible.map((n) => `
      <button type="button" class="note-item ${n.id === currentNoteId ? 'active' : ''}" data-note="${n.id}">
        <span class="note-item-title">${esc(n.title || 'Untitled note')}</span>
        <span class="note-item-snippet">${esc((n.content || '').slice(0, 60))}</span>
      </button>`).join('')
    : '<p class="muted">No notes yet — create your first note.</p>';
}

function syncLinkedCards(note) {
  const content = note.content || '';
  let changed = false;
  for (const card of state.cards.filter((c) => c.note_id === note.id && c.note_anchor)) {
    if (content.includes(card.note_anchor)) continue;
    const range = noteParagraphRange(content, card.note_paragraph || 0);
    const line = content.slice(range.start, range.end).split('\n').find((l) => l.includes('::'));
    const parsed = line ? parseInlineCard(line) : null;
    if (parsed && (parsed.question !== card.question || parsed.answer !== card.answer)) {
      card.question = parsed.question;
      card.answer = parsed.answer;
      card.note_anchor = line.trim();
      card.updated_at = nowIso();
      changed = true;
    }
  }
  if (changed) {
    saveLocal();
    scheduleSync();
  }
}

function renderBreadcrumbs(note) {
  const trail = [];
  let cursor = note;
  while (cursor) {
    trail.unshift(cursor);
    cursor = state.notes.find((n) => n.id === cursor.parent_note_id);
  }
  const parts = ['<button type="button" data-crumb="root">Notes</button>'];
  trail.forEach((n, i) => {
    if (i < trail.length - 1) parts.push(`<button type="button" data-crumb="${n.id}">${esc(n.title || 'Untitled note')}</button>`);
    else parts.push(`<span>${esc(n.title || 'Untitled note')}</span>`);
  });
  $('noteBreadcrumbs').innerHTML = parts.join('<span>/</span>');
  $('noteBreadcrumbs').hidden = false;
  $('notePinBtn').hidden = false;
}

function renderLinkedPages(note) {
  const linkTitles = parsePageLinks(note.content || '');
  const children = wsNotes().filter((n) => n.parent_note_id === note.id);
  const chips = [];
  for (const title of linkTitles) {
    chips.push(`<button type="button" class="linked-page-chip" data-page="${esc(title)}">[[ ${esc(title)} ]]</button>`);
  }
  for (const child of children) {
    if (linkTitles.some((t) => t.toLowerCase() === (child.title || '').toLowerCase())) continue;
    chips.push(`<button type="button" class="linked-page-chip" data-page="${esc(child.title || 'Untitled note')}">[[ ${esc(child.title || 'Untitled note')} ]]</button>`);
  }
  $('linkedPages').innerHTML = chips.join('');
  $('linkedPages').hidden = chips.length === 0;
}

let zenOn = false;

function setZen(on) {
  zenOn = on;
  $('notesPage').classList.toggle('zen', on);
  setSidebarOpen(on ? false : window.innerWidth >= 900);
}

function renderNoteEditor() {
  const note = state.notes.find((n) => n.id === currentNoteId);
  $('noteEditor').hidden = !note;
  $('notesEmpty').hidden = Boolean(note);
  if (!note) {
    $('noteBreadcrumbs').hidden = true;
    $('notePinBtn').hidden = true;
    $('linkedPages').hidden = true;
    return;
  }
  $('noteTitle').value = note.title;
  $('noteContent').value = note.content;
  $('noteFolder').value = note.folder || '';
  inlineCardDraft = null;
  $('inlineCardPreview').hidden = true;
  renderBreadcrumbs(note);
  renderLinkedPages(note);
}

function inlineLineAtCursor() {
  const editor = $('noteContent');
  const content = editor.value;
  const cursor = editor.selectionStart ?? content.length;
  const lineStart = cursor === 0 ? 0 : content.lastIndexOf('\n', cursor - 1) + 1;
  const nextBreak = content.indexOf('\n', cursor);
  const lineEnd = nextBreak === -1 ? content.length : nextBreak;
  const line = content.slice(lineStart, lineEnd);
  const parsed = parseInlineCard(line);
  if (!parsed) return null;
  return { ...parsed, line: line.trim(), paragraph: paragraphIndexAt(content, lineStart) };
}

function updateInlineCardPreview() {
  inlineCardDraft = inlineLineAtCursor();
  $('inlineCardPreview').hidden = !inlineCardDraft;
  if (inlineCardDraft) $('inlineCardPreviewText').textContent = `${inlineCardDraft.question} → ${inlineCardDraft.answer}`;
}

function createInlineCard() {
  const draft = inlineLineAtCursor();
  if (!draft) return toast('Type Question :: Answer on the current line first.', 'error');
  const deckId = $('noteDeck').value;
  if (!deckId) return toast('Create a deck first.', 'error');
  const note = state.notes.find((n) => n.id === currentNoteId);
  const source = note ? { note_id: note.id, note_paragraph: draft.paragraph, note_anchor: draft.line } : {};
  addCards(deckId, [{ type: 'qa', question: draft.question, answer: draft.answer, ...source }]);
  inlineCardDraft = null;
  $('inlineCardPreview').hidden = true;
  const deck = state.decks.find((d) => d.id === deckId);
  toast(`Card added to "${deck ? deck.name : 'deck'}".`);
}

function createClozeFromSelection() {
  const editor = $('noteContent');
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  if (start === end) return toast('Highlight the text you want to turn into a cloze first.', 'error');
  const deckId = $('noteDeck').value;
  if (!deckId) return toast('Create a deck first.', 'error');
  const note = state.notes.find((n) => n.id === currentNoteId);
  if (!note) return;
  const content = editor.value;
  const raw = content.slice(start, end);
  const answer = raw.trim();
  if (!answer) return;
  const leading = raw.match(/^\s*/)[0];
  const trailing = raw.match(/\s*$/)[0];
  const paragraph = paragraphIndexAt(content, start);
  const lineStart = start === 0 ? 0 : content.lastIndexOf('\n', start - 1) + 1;
  const nextBreak = content.indexOf('\n', end);
  const block = raw.includes('\n') ? noteParagraphRange(content, paragraph) : { start: lineStart, end: nextBreak === -1 ? content.length : nextBreak };
  const question = `${content.slice(block.start, start)}[...]${content.slice(end, block.end)}`.trim();
  const newContent = `${content.slice(0, start)}${leading}[...]${trailing}${content.slice(end)}`;
  editor.value = newContent;
  updateNote(note.id, { content: newContent });
  addCards(deckId, [{
    type: 'cloze',
    question,
    answer,
    note_id: note.id,
    note_paragraph: paragraph,
    note_anchor: answer,
  }]);
  editor.setSelectionRange(start + leading.length, start + leading.length + 5);
  inlineCardDraft = null;
  $('inlineCardPreview').hidden = true;
  toast('Cloze card added and linked to this paragraph.');
}

function renderNoteDeckSelect() {
  const decks = wsDecks();
  $('noteDeck').innerHTML = decks.length
    ? decks.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')
    : '<option value="">Create a deck first</option>';
}

function createNote(parentNoteId = null, title = 'Untitled note') {
  const note = { id: uid(), workspace_id: state.activeWorkspaceId, parent_note_id: parentNoteId, title, content: '', folder: currentFolder, created_at: nowIso(), updated_at: nowIso() };
  state.notes.unshift(note);
  saveLocal();
  scheduleNotesSync();
  currentNoteId = note.id;
  renderNoteList();
  renderNoteEditor();
}

function updateNote(id, fields) {
  const note = state.notes.find((n) => n.id === id);
  if (!note) return;
  Object.assign(note, fields, { updated_at: nowIso() });
  saveLocal();
  scheduleNotesSync();
  renderNoteList();
  renderFolders();
}

function deleteNote(id) {
  state.notes = state.notes.filter((n) => n.id !== id);
  saveLocal();
  if (state.session) supabase.from('notes').delete().eq('id', id).then(scheduleNotesSync);
}

function renderFolders() {
  const notes = wsNotes();
  const folders = [...new Set(notes.map((n) => n.folder).filter(Boolean))].sort();
  $('foldersList').innerHTML = [
    `<button type="button" class="folder-item ${currentFolder === '' ? 'active' : ''}" data-folder="">All notes <span>${notes.length}</span></button>`,
    ...folders.map((f) => `<button type="button" class="folder-item ${currentFolder === f ? 'active' : ''}" data-folder="${esc(f)}">${esc(f)} <span>${notes.filter((n) => n.folder === f).length}</span></button>`),
  ].join('');
  $('folderOptions').innerHTML = folders.map((f) => `<option value="${esc(f)}">`).join('');
}

function renderSidebar() {
  renderFolders();
  renderNoteList();
}

const notesBackdrop = document.createElement('div');
notesBackdrop.style.cssText = 'position:fixed;inset:0;z-index:40;background:rgba(17,24,39,0.25);display:none;';
document.body.appendChild(notesBackdrop);
notesBackdrop.addEventListener('click', () => setSidebarOpen(false));

function updateNotesBackdrop() {
  const sidebarOpen = !$('notesSidebar').classList.contains('hidden');
  const visible = sidebarOpen && window.innerWidth < 900 && !$('viewNotes').hidden;
  notesBackdrop.style.display = visible ? 'block' : 'none';
}

function setSidebarOpen(open) {
  $('notesSidebar').classList.toggle('hidden', !open);
  $('notesPage').classList.toggle('with-sidebar', open);
  updateNotesBackdrop();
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

$('newNoteBtn').addEventListener('click', () => createNote());
$('inlineCardBtn').addEventListener('click', createInlineCard);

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
  renderSidebar();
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
  if (currentNoteId) {
    updateNote(currentNoteId, { content: $('noteContent').value });
    const note = state.notes.find((n) => n.id === currentNoteId);
    if (note) {
      syncLinkedCards(note);
      renderLinkedPages(note);
    }
  }
  updateInlineCardPreview();
});

$('noteContent').addEventListener('click', updateInlineCardPreview);
$('noteContent').addEventListener('select', updateInlineCardPreview);

$('noteContent').addEventListener('keydown', (e) => {
  if (!currentNoteId || !(e.metaKey || e.ctrlKey)) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    createInlineCard();
  } else if (e.key.toLowerCase() === 'e') {
    e.preventDefault();
    createClozeFromSelection();
  }
});

$('noteDeleteBtn').addEventListener('click', () => {
  const note = state.notes.find((n) => n.id === currentNoteId);
  if (!note) return;
  if (!confirm(`Delete note "${note.title || 'Untitled note'}"?`)) return;
  deleteNote(currentNoteId);
  currentNoteId = wsNotes()[0] ? wsNotes()[0].id : null;
  renderSidebar();
  renderNoteEditor();
});

$('noteManualBtn').addEventListener('click', () => {
  openCardModal($('noteDeck').value, currentNoteId);
});

$('deckAddCardBtn').addEventListener('click', () => {
  const deckId = location.hash.replace(/^#\//, '').split('/')[1];
  openCardModal(deckId);
});

$('cardModalForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const card = {
    type: $('modalCardType').value,
    question: $('modalCardQ').value.trim(),
    answer: $('modalCardA').value.trim(),
  };
  if (!card.question || !card.answer) return;
  if (cardModalNoteId) {
    Object.assign(card, noteSourceForCard(card, state.notes.find((n) => n.id === cardModalNoteId)));
  }
  addCards(cardModalDeckId, [card]);
  closeCardModal();
  const deck = state.decks.find((d) => d.id === cardModalDeckId);
  toast(`Card added to "${deck ? deck.name : 'deck'}".`);
  if (!$('viewDeck').hidden) renderDeck(cardModalDeckId);
});

$('cardModalCancel').addEventListener('click', closeCardModal);

$('cardModal').addEventListener('click', (e) => {
  if (e.target === $('cardModal')) closeCardModal();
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
    noteGenerated = cards.map((card) => ({ ...card, ...noteSourceForCard(card, note) }));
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

$('weakBtn').addEventListener('click', () => { location.hash = '#/review/weak/drill'; });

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
  if (['1', '2', '3', '4'].includes(e.key)) {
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
  if (new URLSearchParams(location.search).get('guest') === '1') {
    location.href = 'index.html';
    return;
  }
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
  createDeck(name, $('newDeckFolder').value);
  $('newDeckName').value = '';
  $('newDeckFolder').value = '';
  $('newDeckForm').hidden = true;
  render();
  toast(`Deck "${name}" created.`);
});

$('deckFilters').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-deck-folder]');
  if (!btn) return;
  currentDeckFolder = btn.dataset.deckFolder;
  renderDeckGrid();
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
    const chunks = chunkText(text);
    try {
      if (chunks.length > 1) {
        cards = [];
        for (const chunk of chunks.slice(0, 6)) {
          const data = await callFunction({ action: 'generate', text: chunk, count: 8 });
          cards.push(...parseGeneratedCards(data));
        }
      } else {
        const data = await callFunction({ action: 'generate', text, count: 8 });
        cards = parseGeneratedCards(data);
      }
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
    toast(`Could not fetch a transcript for this video — captions may be disabled. (${err.message})`, 'error');
  } finally {
    $('ytBtn').disabled = false;
    $('ytBtn').textContent = 'Fetch transcript';
  }
});



$('cardList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-delete-card]');
  if (btn) deleteCard(btn.dataset.deleteCard);
});

$('deckFolder').addEventListener('change', () => {
  const deckId = location.hash.replace(/^#\//, '').split('/')[1];
  const deck = state.decks.find((d) => d.id === deckId);
  if (!deck) return;
  deck.folder = $('deckFolder').value.trim();
  deck.updated_at = nowIso();
  saveLocal();
  scheduleSync();
  renderDeckGrid();
  renderDeck(deckId);
  toast(deck.folder ? `Deck grouped under "${deck.folder}".` : 'Deck removed from its folder.');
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

$('reviewNoteBtn').addEventListener('click', () => openNoteSource(currentReviewCard()));
$('quizNoteBtn').addEventListener('click', () => {
  if (!quiz || quiz.done) return;
  const item = quiz.items[quiz.idx];
  if (item) openNoteSource(state.cards.find((card) => card.id === item.cardId));
});

$('reviewOptions').addEventListener('click', (e) => {
  const btn = e.target.closest('.choice-btn');
  if (btn) chooseOption(btn);
});
$('reviewNextBtn').addEventListener('click', nextReviewCard);

document.addEventListener('keydown', (e) => {
  if (!$('cmdOverlay').hidden) return;
  if ($('viewReview').hidden || !review) return;
  if (['1', '2', '3', '4'].includes(e.key)) {
    const btn = $('reviewOptions').querySelector(`.choice-btn[data-key="${e.key}"]`);
    if (btn) chooseOption(btn);
  } else if ((e.key === 'Enter' || e.code === 'Space') && review.answered) {
    e.preventDefault();
    nextReviewCard();
  }
});

$('workspaceSelect').addEventListener('change', (e) => switchWorkspace(e.target.value));

$('newTrackerBtn').addEventListener('click', () => {
  $('trackerForm').hidden = !$('trackerForm').hidden;
});

$('cancelTrackerBtn').addEventListener('click', () => { $('trackerForm').hidden = true; });

$('trackerForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = $('trackerTitleInput').value.trim();
  const due = $('trackerDue').value;
  if (!title || !due) return;
  const kind = $('trackerKind').value;
  const item = {
    id: uid(),
    workspace_id: state.activeWorkspaceId,
    kind,
    title,
    due_at: new Date(`${due}T23:59:00`).toISOString(),
    pinned_deck_ids: [],
    pinned_note_ids: [],
    checklist_json: defaultChecklist(kind),
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  state.tracker.push(item);
  saveLocal();
  scheduleSync();
  $('trackerTitleInput').value = '';
  $('trackerDue').value = '';
  $('trackerForm').hidden = true;
  renderTracker();
  toast(`${item.title} added to ${workspaceLabels().tracker}.`);
});

$('trackerGrid').addEventListener('click', async (e) => {
  const untrack = e.target.closest('[data-untrack]');
  if (untrack) {
    const item = state.tracker.find((t) => t.id === untrack.dataset.item);
    if (!item) return;
    if (untrack.dataset.untrack === 'deck') item.pinned_deck_ids = (item.pinned_deck_ids || []).filter((id) => id !== untrack.dataset.id);
    else item.pinned_note_ids = (item.pinned_note_ids || []).filter((id) => id !== untrack.dataset.id);
    touchTrackerItem(item);
    renderTracker();
    return;
  }
  const btn = e.target.closest('[data-track-action]');
  if (!btn) return;
  const item = state.tracker.find((t) => t.id === btn.dataset.item);
  if (!item) return;
  const action = btn.dataset.trackAction;
  if (action === 'pin') return pinTrackerItem(item);
  if (action === 'cram') {
    const deckIds = item.pinned_deck_ids || [];
    return startCram(deckIds, `Final review: ${item.title}`);
  }
  if (action === 'focus') {
    location.hash = '#/focus';
    return toast(`Focus timer ready — plan your ${item.title} session.`);
  }
  if (action === 'add-check') {
    const text = prompt('Sub-task:', '');
    if (!text) return;
    item.checklist_json = [...(item.checklist_json || []), { id: uid(), text: text.trim(), done: false }];
    touchTrackerItem(item);
    renderTracker();
    return;
  }
  if (action === 'delete') {
    if (!confirm(`Delete "${item.title}"?`)) return;
    state.tracker = state.tracker.filter((t) => t.id !== item.id);
    saveLocal();
    if (state.session) supabase.from('tracker_items').update({ deleted_at: nowIso() }).eq('id', item.id).then(() => {});
    renderTracker();
  }
});

$('trackerGrid').addEventListener('change', (e) => {
  const checkbox = e.target.closest('[data-check]');
  if (!checkbox) return;
  const item = state.tracker.find((t) => t.id === checkbox.dataset.item);
  if (!item) return;
  item.checklist_json = (item.checklist_json || []).map((entry) =>
    entry.id === checkbox.dataset.check ? { ...entry, done: checkbox.checked } : entry);
  touchTrackerItem(item);
  renderTracker();
});

$('notePinBtn').addEventListener('click', async () => {
  const note = state.notes.find((n) => n.id === currentNoteId);
  if (!note) return;
  const items = wsTracker();
  if (!items.length) return toast(`Create a ${workspaceLabels().exam.toLowerCase()} or ${workspaceLabels().assignment.toLowerCase()} in Tracker first.`, 'error');
  const choice = await askSelect('Pin note to…', items.map((t) => ({
    label: `${t.title} (due ${t.due_at ? new Date(t.due_at).toLocaleDateString() : 'no date'})`,
    value: t.id,
  })));
  if (!choice) return;
  const item = state.tracker.find((t) => t.id === choice);
  if (!item) return;
  item.pinned_note_ids = [...new Set([...(item.pinned_note_ids || []), note.id])];
  touchTrackerItem(item);
  toast(`Note pinned to "${item.title}".`);
});

$('linkedPages').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-page]');
  if (!btn) return;
  const title = btn.dataset.page;
  const existing = wsNotes().find((n) => (n.title || '').toLowerCase() === title.toLowerCase());
  if (existing) {
    currentNoteId = existing.id;
    renderNoteList();
    renderNoteEditor();
    return;
  }
  createNote(currentNoteId, title);
});

$('noteBreadcrumbs').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-crumb]');
  if (!btn) return;
  if (btn.dataset.crumb === 'root') {
    currentNoteId = null;
    renderNotes(null);
    return;
  }
  currentNoteId = btn.dataset.crumb;
  renderNoteList();
  renderNoteEditor();
});

$('zenToggleBtn').addEventListener('click', () => setZen(!zenOn));

$('newEventBtn').addEventListener('click', () => { $('eventForm').hidden = !$('eventForm').hidden; });

$('cancelEventBtn').addEventListener('click', () => { $('eventForm').hidden = true; });

$('eventForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = $('eventTitle').value.trim();
  const date = $('eventDate').value;
  if (!title || !date) return;
  const start = new Date(`${date}T${$('eventStart').value || '16:00'}:00`);
  const minutes = Number($('eventDuration').value) || 50;
  state.events.push({
    id: uid(),
    workspace_id: state.activeWorkspaceId,
    tracker_item_id: null,
    category: $('eventCategory').value,
    title,
    start_at: start.toISOString(),
    end_at: new Date(start.getTime() + minutes * 60000).toISOString(),
    rrule: null,
    reminder_mins: Number($('eventReminder').value),
    created_at: nowIso(),
    updated_at: nowIso(),
  });
  saveLocal();
  scheduleSync();
  $('eventTitle').value = '';
  $('eventForm').hidden = true;
  calCursor = new Date(start);
  calCursor.setDate(1);
  renderCalendar();
  toast(`Event "${title}" added.`);
});

$('icsExportBtn').addEventListener('click', () => {
  const events = wsEvents();
  if (!events.length) return toast('No calendar events to export yet.', 'error');
  const blob = new Blob([buildIcs(events)], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'airzo-calendar.ics';
  a.click();
  URL.revokeObjectURL(a.href);
});

$('calPrevBtn').addEventListener('click', () => {
  calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() - 1, 1);
  renderCalendar();
});

$('calNextBtn').addEventListener('click', () => {
  calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() + 1, 1);
  renderCalendar();
});

$('calendarDraggables').addEventListener('dragstart', (e) => {
  const chip = e.target.closest('[data-drag]');
  if (!chip) return;
  e.dataTransfer.setData('text/plain', chip.dataset.drag);
});

$('calendarGrid').addEventListener('dragover', (e) => {
  const day = e.target.closest('.calendar-day');
  if (!day) return;
  e.preventDefault();
  day.classList.add('drop-target');
});

$('calendarGrid').addEventListener('dragleave', (e) => {
  const day = e.target.closest('.calendar-day');
  if (day) day.classList.remove('drop-target');
});

$('calendarGrid').addEventListener('drop', (e) => {
  const day = e.target.closest('.calendar-day');
  if (!day) return;
  e.preventDefault();
  day.classList.remove('drop-target');
  const data = e.dataTransfer.getData('text/plain');
  if (data) addStudyBlock(data, day.dataset.date);
});

$('calendarGrid').addEventListener('click', (e) => {
  const eventEl = e.target.closest('[data-event]');
  if (eventEl) {
    const event = state.events.find((ev) => ev.id === eventEl.dataset.event);
    if (!event) return;
    if (event.category === 'study') {
      const minutes = Math.max(1, Math.round((new Date(event.end_at) - new Date(event.start_at)) / 60000) || 50);
      location.hash = '#/focus';
      startFocusSession(minutes);
    } else {
      toast(`${event.title} · ${new Date(event.start_at).toLocaleString()}`);
    }
    return;
  }
  if (e.target.closest('[data-tracker-link]')) location.hash = '#/tracker';
});

$('reminderEarlyBtn').addEventListener('click', () => {
  const event = activeReminderEvent;
  $('reminderBanner').hidden = true;
  if (!event) return;
  if (event.category === 'study') {
    const minutes = Math.max(1, Math.round((new Date(event.end_at) - new Date(event.start_at)) / 60000) || 50);
    location.hash = '#/focus';
    startFocusSession(minutes);
  } else if (event.tracker_item_id) {
    location.hash = '#/tracker';
  } else {
    location.hash = '#/calendar';
  }
});

$('reminderSnoozeBtn').addEventListener('click', () => {
  if (activeReminderEvent) {
    const snoozes = getSnoozes();
    snoozes[activeReminderEvent.id] = Date.now() + 10 * 60000;
    localStorage.setItem(LS_SNOOZES, JSON.stringify(snoozes));
  }
  $('reminderBanner').hidden = true;
});

$('reminderDismissBtn').addEventListener('click', () => { $('reminderBanner').hidden = true; });

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('viewNotes').hidden && !$('notesSidebar').classList.contains('hidden')) {
    setSidebarOpen(false);
  }
  if ((e.metaKey || e.ctrlKey) && e.key === '\\' && !$('viewNotes').hidden) {
    e.preventDefault();
    setZen(!zenOn);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (focusSession) tickFocus();
  if (quiz && !quiz.done) tickQuiz();
  if (review?.drill) tickWeakDrill();
});

window.addEventListener('beforeunload', (e) => {
  if ((quiz && !quiz.done) || focusSession) {
    e.preventDefault();
    e.returnValue = '';
  }
});

window.addEventListener('blur', () => {
  if (state.session) syncAllNow();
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
  const guestMode = queryParams.get('guest') === '1';
  let session = null;
  if (!guestMode) {
    try {
      session = await waitForSession();
    } catch {
      session = null;
    }
    if (!session) {
      location.href = `auth.html?reason=${storageAvailable() ? 'auth' : 'storage'}`;
      return;
    }
  }
  state.session = session;
  $('logoutBtn').textContent = guestMode ? 'Exit guest' : 'Log out';
  const metadata = session?.user?.user_metadata || {};
  const metaXp = Number(metadata.xp || 0);
  const localXp = Number(localStorage.getItem('airzo.xp') || 0);
  state.xp = Math.max(metaXp, localXp) || 0;
  localStorage.setItem('airzo.xp', String(state.xp));
  renderXp();
  const metaFocus = metadata.focus || {};
  let localStats = {};
  try {
    localStats = JSON.parse(localStorage.getItem('airzo.focusStats') || '{}');
  } catch {}
  state.focusStats = {
    minutes: Math.max(Number(localStats.minutes || 0), Number(metaFocus.minutes || 0)) || 0,
    sessions: Math.max(Number(localStats.sessions || 0), Number(metaFocus.sessions || 0)) || 0,
  };
  localStorage.setItem('airzo.focusStats', JSON.stringify(state.focusStats));
  renderFocusStats();
  let localActivity = {};
  try {
    localActivity = JSON.parse(localStorage.getItem('airzo.activity') || '{}');
  } catch {}
  const metaActivity = metadata.activity || {};
  const activity = { ...localActivity };
  for (const [k, v] of Object.entries(metaActivity)) {
    activity[k] = Math.max(activity[k] || 0, Number(v) || 0);
  }
  state.activity = activity;
  localStorage.setItem('airzo.activity', JSON.stringify(activity));
  loadLocal();
  if (session) {
    await pullMerge();
    await pullFocusLog();
  }
  ensureWorkspace();
  v2?.loadSession();
  if (!hq) {
    hq = initHQ({
      state, $, esc, toast, addXp, playTone, playChime, logActivity,
      syncGamification, currentBadges, dueCards, wsCards, wsDecks, wsTracker,
      supabase,
    });
  }
  if (session) await hq.loadRemote();
  if (session) await v2?.loadRemote?.();
  v2?.handleClip();
  syncGamification({ announce: false });
  route();
  setInterval(checkReminders, 20000);
  checkReminders();
  if ('serviceWorker' in navigator) {
    // Reload once when an updated worker replaces an existing one, so stale cached UI never sticks.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return;
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

v2 = initV2({
  state, $, esc, toast, saveLocal, scheduleSync, showView, startReview, startFocusSession,
  callFunction, extractPdfText, addXp, logActivity, syncGamification, renderXp, currentBadges,
  wsDecks, wsNotes, wsCards, wsTracker, createDeck, addCards, supabase,
});
initApp();

supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT' && new URLSearchParams(location.search).get('guest') !== '1') {
    location.href = 'auth.html?reason=signed-out';
  }
});
