import { uid, nowIso, dateKey, dueCards, currentStreak, levelFromXp, periodChallengesForState } from './engine.js';

const V2_KEY = 'airzo.v2';
const PAPER_QUESTION_START = /^\s*(?:(?:Q(?:uestion)?\s*)\d+\s*[.):-]?|\d+\s*(?:[.)]:?|-|:))(?=\s)/i;
const DEFAULT_DATA = {
  bookmarks: [],
  paperAttempts: [],
  annotations: {},
  profile: { name: '', avatar: 'A', theme: 'lime' },
  claims: {},
  restDays: [],
  lastStudy: null,
  updated_at: null,
};

function readData() {
  try {
    const saved = JSON.parse(localStorage.getItem(V2_KEY) || '{}');
    return {
      ...DEFAULT_DATA,
      ...saved,
      bookmarks: Array.isArray(saved.bookmarks) ? saved.bookmarks : [],
      paperAttempts: Array.isArray(saved.paperAttempts) ? saved.paperAttempts : [],
      restDays: Array.isArray(saved.restDays) ? saved.restDays : [],
      profile: { ...DEFAULT_DATA.profile, ...(saved.profile || {}) },
      annotations: saved.annotations && typeof saved.annotations === 'object' ? saved.annotations : {},
      claims: saved.claims && typeof saved.claims === 'object' ? saved.claims : {},
    };
  } catch {
    return structuredClone(DEFAULT_DATA);
  }
}

export function parsePaperQuestions(text) {
  const source = String(text || '').replace(/\r/g, '\n');
  const inlineQuestion = /\?\s+(?=(?:(?:Q(?:uestion)?\s*)\d+\s*[.):-]?|\d+\s*[.)]:?)(?=\s))/gi;
  const lines = source.split('\n').flatMap((line) => {
    const parts = line.split(inlineQuestion);
    return parts.map((part, index) => index < parts.length - 1 ? `${part}?` : part);
  });
  const chunks = [];
  let current = null;
  for (const line of lines) {
    if (PAPER_QUESTION_START.test(line)) {
      if (current) chunks.push(current.join(' ').trim());
      current = [line.trim()];
    } else if (current) {
      current.push(line.trim());
    }
  }
  if (current) chunks.push(current.join(' ').trim());
  let questions = chunks.filter((chunk) => chunk.length > 3);
  if (!questions.length) {
    questions = source.split(/(?<=\?)\s+/).map((question) => question.trim()).filter((question) => question.length > 12);
  }
  return questions.slice(0, 50).map((question, index) => ({ id: `q${index + 1}`, text: question }));
}

export function paperRevisionResults(results = []) {
  if (!Array.isArray(results)) return [];
  return results.filter((result) => {
    if (!result || result.awarded === null || result.awarded === undefined) return false;
    const awarded = Number(result.awarded);
    const max = Number(result.max) || 1;
    return Number.isFinite(awarded) && Number.isFinite(max) && max > 0 && awarded >= 0 && awarded <= max && awarded < max;
  });
}

export function normalizeMarkingResults(results = []) {
  if (!Array.isArray(results)) return [];
  return results.map((result, index) => {
    const rawMax = Number(result?.max);
    const max = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : 1;
    const rawAwarded = Number(result?.awarded);
    const awarded = Number.isFinite(rawAwarded) ? Math.min(max, Math.max(0, rawAwarded)) : 0;
    return {
      question: String(result?.question || `Question ${index + 1}`),
      awarded,
      max,
      feedback: String(result?.feedback || ''),
      modelAnswer: String(result?.modelAnswer || ''),
    };
  });
}

export function encodeClip(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeClip(encoded) {
  if (typeof encoded !== 'string' || !encoded) throw new Error('Missing clip payload.');
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const clip = JSON.parse(new TextDecoder().decode(bytes));
  if (!clip || typeof clip !== 'object' || Array.isArray(clip)) throw new Error('Invalid clip payload.');
  return {
    title: String(clip.title || 'Web clip').slice(0, 200),
    url: String(clip.url || '').slice(0, 2000),
    text: String(clip.text || '').slice(0, 20000),
  };
}

export function normalizeWebUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function mergeV2Data(local = {}, remote = {}) {
  const merged = { ...local, ...remote };
  merged.bookmarks = Array.isArray(merged.bookmarks) ? merged.bookmarks : [];
  merged.paperAttempts = Array.isArray(merged.paperAttempts) ? merged.paperAttempts : [];
  merged.restDays = Array.isArray(merged.restDays) ? merged.restDays : [];
  merged.annotations = merged.annotations && typeof merged.annotations === 'object' ? merged.annotations : {};
  merged.claims = merged.claims && typeof merged.claims === 'object' ? merged.claims : {};
  merged.profile = { ...DEFAULT_DATA.profile, ...(local.profile || {}), ...(remote.profile || {}) };
  merged.updated_at = remote.updated_at || local.updated_at || null;
  return merged;
}

export function initV2(ctx) {
  const { state, $, esc, toast, saveLocal, scheduleSync, showView, startReview, startFocusSession, callFunction, extractPdfText, addXp, logActivity, syncGamification, renderXp, currentBadges, wsDecks, wsNotes, wsCards, wsTracker, createDeck, addCards, supabase } = ctx;
  const data = readData();
  let pdfDoc = null;
  let pdfPage = 1;
  let pdfName = '';
  let pdfAnnotations = [];
  let pdfObjectUrl = '';
  let currentSelection = null;
  let paperSession = null;
  let paperResults = [];
  let markingResults = [];
  let markingReviewed = false;
  let loadedProfileUser = null;
  let remoteSyncTimer = null;

  function applyData(next) {
    Object.assign(data, next);
    state.bookmarks = data.bookmarks;
    state.paperAttempts = data.paperAttempts;
    state.pdfAnnotations = data.annotations;
    state.profile = data.profile;
    state.challengeClaims = data.claims;
    state.restDays = data.restDays;
    state.lastStudy = data.lastStudy;
  }

  applyData(data);

  async function syncRemote() {
    if (!state.session?.user?.id) return;
    try {
      data.updated_at = data.updated_at || nowIso();
      localStorage.setItem(V2_KEY, JSON.stringify(data));
      const { error } = await supabase.from('airzo_v2_state').upsert({
        user_id: state.session.user.id,
        document_key: 'v2',
        payload: data,
        updated_at: data.updated_at,
      }, { onConflict: 'user_id,document_key' });
      if (error) throw error;
    } catch {}
  }

  function scheduleRemoteSync() {
    if (!state.session?.user?.id) return;
    clearTimeout(remoteSyncTimer);
    remoteSyncTimer = setTimeout(() => { syncRemote().catch(() => {}); }, 1200);
  }

  async function loadRemote() {
    if (!state.session?.user?.id) return;
    try {
      const { data: row, error } = await supabase.from('airzo_v2_state')
        .select('payload,updated_at')
        .eq('document_key', 'v2')
        .maybeSingle();
      if (error) return;
      if (!row?.payload || typeof row.payload !== 'object' || Array.isArray(row.payload)) {
        scheduleRemoteSync();
        return;
      }
      const localTime = Date.parse(data.updated_at || '') || 0;
      const remoteTime = Date.parse(row.updated_at || '') || 0;
      if (remoteTime && remoteTime <= localTime) {
        if (localTime > remoteTime) scheduleRemoteSync();
        return;
      }
      const remote = { ...row.payload, updated_at: row.updated_at || row.payload.updated_at };
      applyData(mergeV2Data(data, remote));
      localStorage.setItem(V2_KEY, JSON.stringify(data));
      applyTheme();
    } catch {}
  }

  function persist() {
    data.bookmarks = state.bookmarks;
    data.paperAttempts = state.paperAttempts;
    data.annotations = state.pdfAnnotations;
    data.profile = state.profile;
    data.claims = state.challengeClaims;
    data.restDays = state.restDays;
    data.lastStudy = state.lastStudy;
    data.updated_at = nowIso();
    localStorage.setItem(V2_KEY, JSON.stringify(data));
    saveLocal();
    scheduleRemoteSync();
  }

  function challenges() {
    return periodChallengesForState({
      xp: state.xp || 0,
      activity: state.activity || {},
      focusStats: state.focusStats || {},
      cards: state.cards || [],
      focusLog: state.focusLog || [],
    });
  }

  function challengeCard(challenge, compact = false) {
    const claimed = Boolean(state.challengeClaims[challenge.id]);
    const percent = Math.min(100, Math.round((challenge.value / challenge.target) * 100));
    return `<article class="challenge-card ${challenge.earned ? 'ready' : ''} ${compact ? 'compact' : ''}">
      <div class="challenge-icon" aria-hidden="true">${challenge.icon}</div>
      <div class="challenge-copy"><strong>${esc(challenge.title)}</strong><p>${esc(challenge.description)}</p><div class="challenge-track"><span style="width:${percent}%"></span></div><small>${esc(challenge.progress)} · +${challenge.rewardXp} XP</small></div>
      <button type="button" class="btn btn-ghost" data-claim-challenge="${esc(challenge.id)}" ${claimed || !challenge.earned ? 'disabled' : ''}>${claimed ? 'Claimed' : challenge.earned ? 'Claim' : 'Keep going'}</button>
    </article>`;
  }

  function renderChallenges(target, items) {
    const el = $(target);
    if (el) el.innerHTML = items.map((challenge) => challengeCard(challenge)).join('');
  }

  function renderHome() {
    if (!$('homeDueCount')) return;
    const due = dueCards(wsCards()).length;
    const streak = currentStreak(state.activity, new Date());
    const next = wsTracker().filter((item) => item.due_at).sort((a, b) => new Date(a.due_at) - new Date(b.due_at))[0];
    const hour = new Date().getHours();
    $('homeGreeting').textContent = hour < 12 ? 'Good morning. Ready to recall?' : hour < 18 ? 'Good afternoon. Keep the momentum.' : 'Good evening. One session is enough.';
    $('homeDueCount').textContent = String(due);
    $('homeStreak').textContent = String(streak);
    $('homeXp').textContent = String(state.xp);
    $('homeRecommendation').textContent = due
      ? `${due} card${due === 1 ? '' : 's'} are ready. A short review is the fastest way to keep momentum.`
      : next
        ? `Next up: ${next.title}. Prepare now, then review while it is fresh.`
        : 'No cards due right now. Choose a focus sprint or preview your next deck.';
    $('homeStartBtn').textContent = due ? 'Start due review →' : next ? 'Prepare next exam →' : 'Start 10-minute focus →';
    const last = state.lastStudy;
    $('homeContinue').innerHTML = last
      ? `<p class="muted">${esc(last.label || 'Your last study session')}</p><button type="button" class="btn btn-secondary" data-resume-study="${esc(last.type)}" data-resume-id="${esc(last.id || '')}">Resume →</button>`
      : '<p class="muted">Open a deck or note and Airzo will keep your place here.</p>';
    $('homeNextUp').innerHTML = next
      ? `<p class="muted">Next deadline</p><strong>${esc(next.title)}</strong><p class="muted">${new Date(next.due_at).toLocaleDateString()}</p><a class="btn btn-ghost" href="#/tracker">Open tracker →</a>`
      : '<p class="muted">Add an exam or assignment in Tracker to see it here.</p><a class="btn btn-ghost" href="#/tracker">Open tracker →</a>';
    $('homeBookmarks').innerHTML = state.bookmarks.length
      ? state.bookmarks.map((bookmark) => `<div class="bookmark-row"><button type="button" class="bookmark-open" data-open-bookmark="${bookmark.id}">${bookmark.type === 'url' ? '🔗' : bookmark.type === 'note' ? '📝' : '📚'} ${esc(bookmark.title)}</button><button type="button" class="icon-btn" data-remove-bookmark="${bookmark.id}" aria-label="Remove bookmark">✕</button></div>`).join('')
      : '<p class="muted">Pin a deck, note, or web source to keep it one click away.</p>';
    renderBookmarkOptions();
    const periodic = challenges();
    renderChallenges('homeQuests', periodic.filter((challenge) => challenge.period === 'week').slice(0, 3));
  }

  function renderBookmarkOptions() {
    const select = $('bookmarkSource');
    if (!select) return;
    const current = select.value;
    select.innerHTML = '<option value="">Choose a deck or note…</option>'
      + `<optgroup label="Decks">${wsDecks().map((deck) => `<option value="deck:${deck.id}">${esc(deck.name)}</option>`).join('')}</optgroup>`
      + `<optgroup label="Notes">${wsNotes().map((note) => `<option value="note:${note.id}">${esc(note.title || 'Untitled note')}</option>`).join('')}</optgroup>`
      + '<option value="url">Web link…</option>';
    if (current) select.value = current;
    $('bookmarkUrlWrap').hidden = select.value !== 'url';
  }

  function trackStudy(type, id, label) {
    state.lastStudy = { type, id: id || '', label };
    data.lastStudy = state.lastStudy;
    data.updated_at = nowIso();
    localStorage.setItem(V2_KEY, JSON.stringify(data));
    scheduleRemoteSync();
  }

  function startRecommended() {
    const due = dueCards(wsCards()).length;
    if (due) {
      location.hash = '#/review/all';
      return;
    }
    const next = wsTracker().filter((item) => item.due_at).sort((a, b) => new Date(a.due_at) - new Date(b.due_at))[0];
    if (next) {
      location.hash = '#/tracker';
      toast(`Prepare for ${next.title} — your due cards will be ready next.`);
      return;
    }
    location.hash = '#/focus';
    startFocusSession(10);
  }

  function renderPapers() {
    const attempts = Array.isArray(state.paperAttempts) ? state.paperAttempts : [];
    const history = $('paperHistory');
    if (history) history.innerHTML = attempts.length
      ? attempts.slice(0, 10).map((attempt) => {
        const date = new Date(attempt.date);
        const dateLabel = Number.isNaN(date.getTime()) ? 'Unknown date' : date.toLocaleDateString();
        const questionCount = Array.isArray(attempt.results) ? attempt.results.length : Array.isArray(attempt.questions) ? attempt.questions.length : 0;
        const cardsButton = attempt.id && Array.isArray(attempt.results) && attempt.results.length
          ? `<button type="button" class="btn btn-ghost" data-paper-history-cards="${esc(attempt.id)}">Create revision cards</button>`
          : '';
        return `<div class="annotation-note"><strong>${esc(attempt.title || 'Paper attempt')}</strong><p class="muted">${esc(attempt.type === 'marking' ? 'Reviewed AI marking' : 'Past paper')} · ${esc(dateLabel)} · ${questionCount} question${questionCount === 1 ? '' : 's'}</p><span class="type-badge">${Number(attempt.score) || 0} / ${Number(attempt.max) || 0}</span>${cardsButton}</div>`;
      }).join('')
      : '<p class="muted">Save a graded paper attempt to see it here.</p>';
  }

  function renderProfile() {
    if (!$('profileBadges')) return;
    loadSession();
    const { level } = levelFromXp(state.xp);
    const badges = currentBadges();
    const earned = badges.filter((badge) => badge.earned).length;
    $('profileDisplayName').textContent = state.profile.name || 'Airzo student';
    $('profileLevel').textContent = `Level ${level} · ${levelFromXp(state.xp).intoLevel}/${levelFromXp(state.xp).needed} XP to next level`;
    $('profileNameInput').value = state.profile.name || '';
    $('profileAvatarSelect').value = state.profile.avatar || 'A';
    $('profileThemeSelect').value = state.profile.theme || 'lime';
    const profileStats = `<span class="file-chip">⚡ ${state.xp} XP</span><span class="file-chip">🔥 ${currentStreak(state.activity, new Date())}-day streak</span><span class="file-chip">🏅 ${earned} badges</span>`;
    if ($('profileStats')) $('profileStats').innerHTML = profileStats;
    if ($('profileBadgeStats')) $('profileBadgeStats').innerHTML = `<span class="file-chip">🏅 ${earned} badges unlocked</span>`;
    $('profileBadges').innerHTML = badges.map((badge) => `<div class="badge-card ${badge.earned ? 'earned' : 'locked'}"><span class="badge-icon" aria-hidden="true">${badge.icon}</span><span class="badge-name">${esc(badge.name)}</span><span class="badge-status">${badge.earned ? '✓ Earned' : esc(badge.progress || 'Locked')}</span></div>`).join('');
    const decks = wsDecks().slice(0, 8);
    $('profileSkills').innerHTML = decks.length ? decks.map((deck) => {
      const cards = wsCards().filter((card) => card.deck_id === deck.id);
      const reps = cards.reduce((total, card) => total + (card.reps || 0), 0);
      const mastery = Math.min(100, Math.round((reps / Math.max(1, cards.length)) * 25));
      return `<div class="skill-row"><div><strong>${esc(deck.name)}</strong><small>${mastery >= 75 ? 'Mastered' : mastery >= 40 ? 'Growing' : mastery >= 15 ? 'Building' : 'Starter'}</small></div><div class="challenge-track"><span style="width:${mastery}%"></span></div><small>${mastery}%</small></div>`;
    }).join('') : '<p class="muted">Create a deck to start your subject skill tree.</p>';
    const monthly = challenges().filter((challenge) => challenge.period === 'month');
    $('profileSeason').innerHTML = `<p class="muted">Season pass · ${new Date().toLocaleDateString(undefined, { month: 'long' })}</p>${monthly.slice(0, 3).map((challenge) => `<div class="season-row"><span>${challenge.icon} ${esc(challenge.title)}</span><strong>${esc(challenge.progress)}</strong></div>`).join('')}<p class="muted">${state.restDays.length} rest day${state.restDays.length === 1 ? '' : 's'} logged. Recovery is part of the journey.</p>`;
    renderChallenges('profileChallenges', challenges());
    const avatar = $('profileAvatarSelect');
    [...avatar.options].forEach((option) => {
      option.disabled = level < Number(option.dataset.level || 1);
    });
    const theme = $('profileThemeSelect');
    [...theme.options].forEach((option) => {
      option.disabled = level < Number(option.dataset.level || 1);
    });
  }

  function loadSession() {
    const user = state.session?.user;
    if (!user || loadedProfileUser === user.id) return;
    loadedProfileUser = user.id;
    const meta = user.user_metadata?.profile;
    if (meta) state.profile = { ...state.profile, ...meta };
    applyTheme();
  }

  function applyTheme() {
    document.body.dataset.theme = state.profile.theme || 'lime';
    const avatar = state.profile.avatar || 'A';
    if ($('profileAvatar')) $('profileAvatar').textContent = avatar;
  }

  function claimChallenge(id) {
    const challenge = challenges().find((item) => item.id === id);
    if (!challenge) return;
    if (state.challengeClaims[id]) return toast('This quest reward is already claimed.', 'error');
    if (!challenge.earned) return toast('Keep going — this quest is not complete yet.', 'error');
    state.challengeClaims[id] = nowIso();
    persist();
    addXp(challenge.rewardXp);
    logActivity();
    syncGamification();
    renderHome();
    renderProfile();
    toast(`${challenge.icon} ${challenge.title} claimed · +${challenge.rewardXp} XP`);
  }

  function route(parts) {
    const page = parts[0] || '';
    if (page === 'deck' && parts[1]) {
      const deck = wsDecks().find((item) => item.id === parts[1]);
      trackStudy('deck', parts[1], deck?.name || 'Deck');
      return false;
    }
    if (page === 'notes') {
      const note = wsNotes().find((item) => item.id === parts[1]);
      trackStudy('note', parts[1] || '', note?.title || 'Your notes');
      return false;
    }
    if (page === 'review') {
      trackStudy('review', '', 'Due review');
      return false;
    }
    if (page === 'focus') {
      trackStudy('focus', '', 'Focus session');
      return false;
    }
    if (page === 'papers') {
      showView('papers');
      renderPapers();
      return true;
    }
    if (page === 'profile') {
      showView('profile');
      renderProfile();
      return true;
    }
    if (page === 'study') {
      startRecommended();
      return true;
    }
    return false;
  }

  function handleClip() {
    const params = new URLSearchParams(location.search);
    const encoded = params.get('clip');
    if (!encoded) return false;
    try {
      const clip = decodeClip(encoded);
      const note = {
        id: uid(),
        workspace_id: state.activeWorkspaceId,
        parent_note_id: null,
        title: clip.title || 'Web clip',
        content: `Source: ${clip.url || 'Unknown'}\n\n${clip.text || ''}`,
        folder: 'Web clips',
        created_at: nowIso(),
        updated_at: nowIso(),
      };
      state.notes.unshift(note);
      persist();
      scheduleSync();
      params.delete('clip');
      const query = params.toString();
      history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
      location.hash = '#/notes';
      toast('Web clip saved to Notes.');
    } catch {
      toast('That clip link is invalid or incomplete.', 'error');
    }
    return true;
  }

  async function fileText(file) {
    if (!file) return '';
    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) return extractPdfText(file);
    return file.text();
  }

  async function loadAnnotator(file) {
    if (!file) return;
    const button = $('annotatorUploadBtn');
    button.disabled = true;
    button.textContent = 'Loading PDF…';
    try {
      const pdfjs = await import('https://esm.sh/pdfjs-dist@4/build/pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = 'https://esm.sh/pdfjs-dist@4/build/pdf.worker.min.mjs';
      const documentTask = pdfjs.getDocument({ data: await file.arrayBuffer() });
      pdfDoc = await documentTask.promise;
      pdfName = file.name;
      pdfPage = 1;
      pdfAnnotations = state.pdfAnnotations[file.name] || [];
      if (pdfObjectUrl) URL.revokeObjectURL(pdfObjectUrl);
      pdfObjectUrl = URL.createObjectURL(file);
      $('annotatorOriginal').href = pdfObjectUrl;
      $('annotatorEmpty').hidden = true;
      $('annotatorWorkspace').hidden = false;
      await renderPdfPage(pdfjs);
      renderAnnotationNotes();
      toast(`Loaded ${file.name}. Select text to highlight or annotate.`);
    } catch (error) {
      toast(error.message || 'Could not open this PDF.', 'error');
    } finally {
      button.disabled = false;
      button.textContent = 'Choose PDF';
    }
  }

  async function renderPdfPage(pdfjs) {
    if (!pdfDoc) return;
    const page = await pdfDoc.getPage(pdfPage);
    const viewport = page.getViewport({ scale: 1.35 });
    const canvas = $('annotatorCanvas');
    const stage = $('pdfStage');
    const layer = $('pdfTextLayer');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    stage.style.width = `${viewport.width}px`;
    stage.style.height = `${viewport.height}px`;
    layer.style.width = `${viewport.width}px`;
    layer.style.height = `${viewport.height}px`;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    const content = await page.getTextContent();
    layer.innerHTML = '';
    for (const item of content.items) {
      const transform = pdfjs.Util.transform(viewport.transform, item.transform);
      const fontHeight = Math.hypot(transform[2], transform[3]);
      const span = document.createElement('span');
      span.className = 'pdf-text-span';
      span.textContent = item.str;
      span.style.left = `${transform[4]}px`;
      span.style.top = `${transform[5] - fontHeight}px`;
      span.style.fontSize = `${fontHeight}px`;
      layer.appendChild(span);
    }
    $('annotatorPageLabel').textContent = `Page ${pdfPage} / ${pdfDoc.numPages}`;
    $('annotatorPrev').disabled = pdfPage <= 1;
    $('annotatorNext').disabled = pdfPage >= pdfDoc.numPages;
    renderAnnotationOverlays();
  }

  function renderAnnotationOverlays() {
    const layer = $('pdfTextLayer');
    layer.querySelectorAll('.pdf-highlight').forEach((el) => el.remove());
    for (const annotation of pdfAnnotations.filter((item) => item.page === pdfPage)) {
      for (const rect of annotation.rects || []) {
        const highlight = document.createElement('div');
        highlight.className = 'pdf-highlight';
        highlight.style.left = `${rect.left}px`;
        highlight.style.top = `${rect.top}px`;
        highlight.style.width = `${rect.width}px`;
        highlight.style.height = `${rect.height}px`;
        highlight.title = annotation.note || annotation.text;
        layer.appendChild(highlight);
      }
    }
  }

  function captureSelection() {
    const selection = window.getSelection();
    const stage = $('pdfStage');
    if (!selection?.toString().trim() || !stage.contains(selection.anchorNode)) {
      currentSelection = null;
      return;
    }
    const range = selection.getRangeAt(0);
    const stageRect = stage.getBoundingClientRect();
    currentSelection = {
      text: selection.toString().trim(),
      rects: [...range.getClientRects()].map((rect) => ({
        left: rect.left - stageRect.left,
        top: rect.top - stageRect.top,
        width: rect.width,
        height: rect.height,
      })).filter((rect) => rect.width && rect.height),
    };
  }

  function addAnnotation(withNote = false) {
    captureSelection();
    if (!currentSelection?.text || !currentSelection.rects.length) return toast('Select text in the PDF first.', 'error');
    const note = withNote ? prompt('Annotation note:', '') : '';
    if (withNote && note === null) return;
    pdfAnnotations.push({ id: uid(), page: pdfPage, text: currentSelection.text, note: note || '', rects: currentSelection.rects });
    renderAnnotationOverlays();
    renderAnnotationNotes();
    currentSelection = null;
    window.getSelection()?.removeAllRanges();
  }

  function renderAnnotationNotes() {
    const target = $('annotationNotes');
    if (!target) return;
    const notes = pdfAnnotations.filter((annotation) => annotation.page === pdfPage);
    target.innerHTML = notes.length ? notes.map((annotation) => `<div class="annotation-note"><strong>${esc(annotation.text)}</strong>${annotation.note ? `<p>${esc(annotation.note)}</p>` : ''}<button type="button" class="icon-btn" data-delete-annotation="${annotation.id}">Remove</button></div>`).join('') : '<p class="muted">No annotations on this page yet.</p>';
  }

  function saveAnnotations() {
    if (!pdfName) return;
    state.pdfAnnotations[pdfName] = pdfAnnotations;
    persist();
    toast('Annotations saved on this device.');
  }

  function exportAnnotations() {
    if (!pdfAnnotations.length) return toast('There are no annotations to export.', 'error');
    const markdown = `# ${pdfName || 'PDF annotations'}\n\n${pdfAnnotations.map((annotation) => `## Page ${annotation.page}\n> ${annotation.text}${annotation.note ? `\n\n${annotation.note}` : ''}`).join('\n\n')}`;
    const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${(pdfName || 'airzo-pdf').replace(/\.pdf$/i, '')}-annotations.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function parsePaper() {
    const questions = parsePaperQuestions($('paperTextInput').value);
    if (!questions.length) return toast('Add paper text or upload a text-based PDF first.', 'error');
    const minutes = Number($('paperMinutes').value) || 10;
    if (paperSession?.timer) clearInterval(paperSession.timer);
    paperResults = [];
    paperSession = {
      title: $('paperPdfInput').files[0]?.name || 'Pasted paper',
      questions,
      answers: Array(questions.length).fill(''),
      index: 0,
      endsAt: Date.now() + minutes * 60000,
      submitted: false,
      saved: false,
      timer: null,
    };
    $('paperPractice').hidden = false;
    $('paperResults').hidden = true;
    renderPaperQuestion();
    paperSession.timer = setInterval(() => {
      if (!paperSession || paperSession.submitted) return;
      const remaining = Math.max(0, Math.round((paperSession.endsAt - Date.now()) / 1000));
      $('paperTimer').textContent = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
      if (!remaining) submitPaper();
    }, 1000);
  }

  function renderPaperQuestion() {
    if (!paperSession) return;
    const question = paperSession.questions[paperSession.index];
    const label = PAPER_QUESTION_START.test(question.text) ? '' : `${paperSession.index + 1}. `;
    $('paperQuestion').textContent = `${label}${question.text}`;
    $('paperAnswer').value = paperSession.answers[paperSession.index] || '';
    $('paperProgress').textContent = `${paperSession.index + 1} / ${paperSession.questions.length}`;
    $('paperPrev').disabled = paperSession.index === 0;
    $('paperNext').disabled = paperSession.index === paperSession.questions.length - 1;
    const remaining = Math.max(0, Math.round((paperSession.endsAt - Date.now()) / 1000));
    $('paperTimer').textContent = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
  }

  function savePaperAnswer() {
    if (!paperSession) return;
    paperSession.answers[paperSession.index] = $('paperAnswer').value;
  }

  function submitPaper() {
    if (!paperSession || paperSession.submitted) return;
    savePaperAnswer();
    paperSession.submitted = true;
    clearInterval(paperSession.timer);
    paperSession.timer = null;
    paperResults = paperSession.questions.map((question, index) => ({
      question: question.text,
      answer: paperSession.answers[index] || '',
      awarded: null,
      max: 1,
      feedback: '',
      modelAnswer: '',
    }));
    $('paperPractice').hidden = true;
    $('paperResults').hidden = false;
    renderPaperResults();
  }

  function renderPaperResults() {
    $('paperResults').innerHTML = `<div class="app-row"><h3>Review your paper</h3><strong id="paperScore">${paperResults.filter((result) => result.awarded === 1).length} / ${paperResults.length}</strong></div>
      ${paperResults.map((result, index) => `<div class="paper-result" data-paper-result="${index}"><p><strong>${esc(result.question)}</strong></p><p class="muted">Your answer: ${esc(result.answer || 'No answer')}</p><input type="text" data-paper-model="${index}" placeholder="Correct answer / marking point" value="${esc(result.modelAnswer)}"><div class="app-row"><button type="button" class="btn btn-secondary" data-paper-grade="correct" data-index="${index}">Correct</button><button type="button" class="btn btn-ghost" data-paper-grade="review" data-index="${index}">Needs review</button></div><span class="type-badge">${result.awarded === 1 ? 'Correct' : result.awarded === 0 ? 'Review' : 'Not graded'}</span></div>`).join('')}
      <div class="app-row"><button type="button" class="btn btn-primary" id="savePaperAttemptBtn" ${paperSession?.saved ? 'disabled' : ''}>${paperSession?.saved ? 'Attempt saved' : 'Save attempt'}</button><button type="button" class="btn btn-secondary" id="paperMakeCardsBtn">Create revision cards</button><button type="button" class="btn btn-ghost" id="newPaperBtn">Back to paper setup</button></div>`;
  }

  function updatePaperScore() {
    const score = $('paperScore');
    if (score) score.textContent = `${paperResults.filter((result) => result.awarded === 1).length} / ${paperResults.length}`;
  }

  function savePaperAttempt() {
    if (!paperSession?.submitted) return toast('Submit the paper before saving an attempt.', 'error');
    if (paperSession.saved) return toast('This paper attempt is already saved.');
    if (paperResults.some((result) => result.awarded === null)) return toast('Grade every question before saving.', 'error');
    const score = paperResults.reduce((total, result) => total + Number(result.awarded || 0), 0);
    state.paperAttempts.unshift({
      id: uid(),
      type: 'practice',
      title: paperSession.title,
      date: nowIso(),
      questions: paperSession.questions,
      answers: paperSession.answers,
      results: paperResults,
      score,
      max: paperResults.length,
    });
    paperSession.saved = true;
    persist();
    addXp(10);
    logActivity();
    renderPapers();
    const button = $('savePaperAttemptBtn');
    if (button) {
      button.disabled = true;
      button.textContent = 'Attempt saved';
    }
    toast(`Paper attempt saved · ${score}/${paperResults.length}`);
  }

  function createRevisionCards(title, results, fallbackAnswer = '') {
    const wrong = paperRevisionResults(results).filter((result) => result.modelAnswer || result.feedback || fallbackAnswer);
    if (!wrong.length) return toast('Add correct answers or marking points for questions to review.', 'error');
    const deck = wsDecks().find((item) => item.name === title) || createDeck(title, 'Past papers');
    addCards(deck.id, wrong.map((result) => ({ type: 'qa', question: result.question, answer: result.modelAnswer || result.feedback || fallbackAnswer })));
    toast(`Created ${wrong.length} revision card${wrong.length === 1 ? '' : 's'} in ${deck.name}.`);
  }

  function makePaperCards() {
    if (!paperSession) return;
    createRevisionCards(`Paper review: ${paperSession.title}`, paperResults);
  }

  function makeHistoryCards(id) {
    const attempt = state.paperAttempts.find((item) => item.id === id);
    if (!attempt) return toast('That paper attempt could not be found.', 'error');
    createRevisionCards(`Paper review: ${attempt.title || 'Paper attempt'}`, attempt.results, attempt.type === 'marking' ? 'Review the mark scheme.' : '');
  }

  function resetPaper() {
    if (paperSession?.timer) clearInterval(paperSession.timer);
    paperSession = null;
    paperResults = [];
    $('paperResults').hidden = true;
    $('paperResults').innerHTML = '';
    $('paperPractice').hidden = true;
    $('paperAnswer').value = '';
    $('paperTextInput').focus();
  }

  async function readMarkFile(input, target) {
    const file = input.files[0];
    if (!file) return;
    try {
      $(target).value = await fileText(file);
      toast(`Loaded ${file.name}.`);
    } catch (error) {
      toast(error.message || 'Could not read that file.', 'error');
    }
  }

  function renderMarkingResults() {
    markingReviewed = false;
    $('markResults').hidden = false;
    $('markResults').innerHTML = `<div class="app-row"><h3>Review suggested marks</h3><strong id="markTotal"></strong></div>${markingResults.map((result, index) => `<div class="paper-result"><p><strong>${esc(result.question)}</strong></p>${result.modelAnswer ? `<p class="muted">Expected: ${esc(result.modelAnswer)}</p>` : ''}<div class="app-row"><label>Awarded <input type="number" min="0" max="${result.max}" step="any" data-mark-index="${index}" data-mark-field="awarded" value="${Number(result.awarded) || 0}"></label><span>/ <input type="number" min="1" step="any" data-mark-index="${index}" data-mark-field="max" value="${Number(result.max) || 1}"></span></div><textarea data-mark-index="${index}" data-mark-field="feedback" placeholder="Feedback">${esc(result.feedback || '')}</textarea></div>`).join('')}<label class="review-confirm"><input type="checkbox" id="markReviewConfirm"> I reviewed every suggested mark and feedback note.</label><div class="app-row"><button type="button" class="btn btn-primary" id="saveMarkingBtn" disabled>Save reviewed marks</button><button type="button" class="btn btn-secondary" id="markingCardsBtn">Create revision cards</button></div>`;
    updateMarkTotal();
  }

  function updateMarkTotal() {
    const total = $('markTotal');
    if (total) total.textContent = `${markingResults.reduce((sum, result) => sum + (Number(result.awarded) || 0), 0)} / ${markingResults.reduce((sum, result) => sum + (Number(result.max) || 0), 0)}`;
  }

  async function submitMarking() {
    const questionPaper = $('markPaperText').value.trim();
    const markScheme = $('markSchemeText').value.trim();
    const answers = $('markAnswersText').value.trim();
    if (!questionPaper || !markScheme || !answers) return toast('Add the question paper, mark scheme, and student answers.', 'error');
    const button = $('markSubmitBtn');
    button.disabled = true;
    button.textContent = 'Marking…';
    try {
      const data = await callFunction({ action: 'mark', questionPaper, markScheme, answers });
      if (!data || !Array.isArray(data.results) || !data.results.length) throw new Error('The marking response was invalid.');
      markingResults = normalizeMarkingResults(data.results);
      renderMarkingResults();
      toast('Suggested marks ready — review and edit them before saving.');
    } catch (error) {
      toast(error.message || 'AI marking is unavailable right now.', 'error');
    } finally {
      button.disabled = false;
      button.textContent = 'Suggest marks with AI';
    }
  }

  function saveMarking() {
    if (!markingResults.length) return;
    if (!markingReviewed) return toast('Review every suggested mark before saving.', 'error');
    const invalid = markingResults.some((result) => {
      const awarded = Number(result.awarded);
      const max = Number(result.max);
      return !Number.isFinite(awarded) || !Number.isFinite(max) || max <= 0 || awarded < 0 || awarded > max;
    });
    if (invalid) return toast('Each mark must be between zero and its maximum.', 'error');
    const attempt = {
      id: uid(),
      title: 'AI-marked paper',
      date: nowIso(),
      results: markingResults,
      score: markingResults.reduce((sum, result) => sum + (Number(result.awarded) || 0), 0),
      max: markingResults.reduce((sum, result) => sum + (Number(result.max) || 0), 0),
      type: 'marking',
    };
    state.paperAttempts.unshift(attempt);
    persist();
    addXp(15);
    logActivity();
    renderPapers();
    toast('Reviewed marks saved.');
  }

  function makeMarkingCards() {
    if (!markingReviewed) return toast('Review the suggested marks before creating revision cards.', 'error');
    createRevisionCards('AI paper review', markingResults, 'Review the mark scheme.');
  }

  function renderProfileChallenges(target = 'profileChallenges') {
    renderChallenges(target, challenges());
  }

  function saveProfile() {
    const level = levelFromXp(state.xp).level;
    const avatar = $('profileAvatarSelect');
    const theme = $('profileThemeSelect');
    if (level < Number(avatar.selectedOptions[0].dataset.level || 1) || level < Number(theme.selectedOptions[0].dataset.level || 1)) {
      return toast('Reach a higher level to unlock that cosmetic.', 'error');
    }
    state.profile = { name: $('profileNameInput').value.trim(), avatar: avatar.value, theme: theme.value };
    persist();
    applyTheme();
    if (state.session) supabase.auth.updateUser({ data: { profile: state.profile } }).then(() => {});
    renderProfile();
    toast('Profile saved.');
  }

  function logRestDay() {
    const today = dateKey(new Date());
    if (state.restDays.includes(today)) return toast('Rest day already logged today.', 'error');
    state.restDays.push(today);
    persist();
    renderProfile();
    toast('Rest day logged. Recovery counts too.');
  }

  async function shareProfile() {
    const { level } = levelFromXp(state.xp);
    const earned = currentBadges().filter((badge) => badge.earned).length;
    const text = `${state.profile.name || 'Airzo student'} · Level ${level} · ${state.xp} XP · ${earned} badges\nJoin my study crew on Airzo: ${location.origin}${location.pathname}#/profile`;
    try {
      await navigator.clipboard.writeText(text);
      toast('Profile invite copied.');
    } catch {
      prompt('Copy your profile invite', text);
    }
  }

  function on(id, event, handler) {
    const el = $(id);
    if (el) el.addEventListener(event, handler);
  }

  on('homeStartBtn', 'click', startRecommended);
  on('homeVoiceBtn', 'click', () => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return toast('Voice start is not supported in this browser.', 'error');
    const recognition = new Recognition();
    recognition.onresult = (event) => {
      if (/start|study|review|focus/i.test(event.results[0][0].transcript)) startRecommended();
    };
    try {
      recognition.start();
    } catch {
      toast('Voice start could not start. Try the buttons instead.', 'error');
    }
  });
  on('homeOfflineBtn', 'click', async () => {
    try {
      const cache = await caches.open('airzo-v2');
      await cache.addAll(['./', 'app.html', 'app.js', 'v2.js', 'engine.js', 'welcome.css', 'manifest.json', 'icon.svg']);
      toast('Offline study pack saved.');
    } catch {
      toast('Offline pack is unavailable in this browser.', 'error');
    }
  });
  document.querySelectorAll('[data-energy]').forEach((button) => button.addEventListener('click', () => {
    location.hash = '#/focus';
    startFocusSession(Number(button.dataset.energy));
  }));
  on('bookmarkSource', 'change', renderBookmarkOptions);
  on('bookmarkForm', 'submit', (event) => {
    event.preventDefault();
    const source = $('bookmarkSource').value;
    const title = $('bookmarkTitle').value.trim();
    if (!source) return toast('Choose a source to pin.', 'error');
    if (source === 'url') {
      const url = normalizeWebUrl($('bookmarkUrl').value.trim());
      if (!url) return toast('Paste a valid http or https web address first.', 'error');
      state.bookmarks.push({ id: uid(), type: 'url', title: title || url, url });
    } else {
      const [type, id] = source.split(':');
      const item = type === 'deck' ? wsDecks().find((deck) => deck.id === id) : wsNotes().find((note) => note.id === id);
      if (!item) return toast('That source no longer exists.', 'error');
      state.bookmarks.push({ id: uid(), type, ref: id, title: title || item.name || item.title || 'Untitled source' });
    }
    persist();
    $('bookmarkForm').reset();
    renderHome();
    toast('Source pinned to Study Home.');
  });
  on('homeBookmarks', 'click', (event) => {
    const remove = event.target.closest('[data-remove-bookmark]');
    if (remove) {
      state.bookmarks = state.bookmarks.filter((bookmark) => bookmark.id !== remove.dataset.removeBookmark);
      persist();
      renderHome();
      return;
    }
    const open = event.target.closest('[data-open-bookmark]');
    if (!open) return;
    const bookmark = state.bookmarks.find((item) => item.id === open.dataset.openBookmark);
    if (!bookmark) return;
    if (bookmark.type === 'url') {
      const url = normalizeWebUrl(bookmark.url);
      if (url) window.open(url, '_blank', 'noopener');
      else toast('That bookmark has an invalid web address.', 'error');
    } else location.hash = bookmark.type === 'deck' ? `#/deck/${bookmark.ref}` : `#/notes/${bookmark.ref}`;
  });
  on('homeContinue', 'click', (event) => {
    const button = event.target.closest('[data-resume-study]');
    if (!button || !state.lastStudy) return;
    const { type, id } = state.lastStudy;
    location.hash = type === 'deck' ? `#/deck/${id}` : type === 'note' ? `#/notes/${id}` : type === 'review' ? '#/review/all' : '#/focus';
  });
  document.addEventListener('click', (event) => {
    const claim = event.target.closest('[data-claim-challenge]');
    if (claim) claimChallenge(claim.dataset.claimChallenge);
  });

  const paperTabs = [...document.querySelectorAll('[data-paper-tab]')];
  const paperPanelId = (tab) => `paperTab${tab.dataset.paperTab[0].toUpperCase()}${tab.dataset.paperTab.slice(1)}`;
  function selectPaperTab(button, focus = false) {
    paperTabs.forEach((tab) => {
      const selected = tab === button;
      tab.classList.toggle('active', selected);
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    document.querySelectorAll('.paper-panel').forEach((panel) => { panel.hidden = panel.id !== paperPanelId(button); });
    if (focus) button.focus();
  }
  paperTabs.forEach((button, index) => {
    button.addEventListener('click', () => selectPaperTab(button));
    button.addEventListener('keydown', (event) => {
      let nextIndex;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % paperTabs.length;
      else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + paperTabs.length) % paperTabs.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = paperTabs.length - 1;
      else return;
      event.preventDefault();
      selectPaperTab(paperTabs[nextIndex], true);
    });
  });
  on('annotatorUploadBtn', 'click', () => $('annotatorPdfInput').click());
  on('annotatorPdfInput', 'change', (event) => loadAnnotator(event.target.files[0]));
  on('annotatorPrev', 'click', async () => {
    if (!pdfDoc || pdfPage <= 1) return;
    pdfPage -= 1;
    const pdfjs = await import('https://esm.sh/pdfjs-dist@4/build/pdf.min.mjs');
    await renderPdfPage(pdfjs);
    renderAnnotationNotes();
  });
  on('annotatorNext', 'click', async () => {
    if (!pdfDoc || pdfPage >= pdfDoc.numPages) return;
    pdfPage += 1;
    const pdfjs = await import('https://esm.sh/pdfjs-dist@4/build/pdf.min.mjs');
    await renderPdfPage(pdfjs);
    renderAnnotationNotes();
  });
  on('pdfStage', 'mouseup', captureSelection);
  on('highlightSelectionBtn', 'click', () => addAnnotation(false));
  on('annotationNoteBtn', 'click', () => addAnnotation(true));
  on('saveAnnotationsBtn', 'click', saveAnnotations);
  on('exportAnnotationsBtn', 'click', exportAnnotations);
  on('annotationNotes', 'click', (event) => {
    const button = event.target.closest('[data-delete-annotation]');
    if (!button) return;
    pdfAnnotations = pdfAnnotations.filter((annotation) => annotation.id !== button.dataset.deleteAnnotation);
    renderAnnotationOverlays();
    renderAnnotationNotes();
  });
  on('paperPdfInput', 'change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      $('paperTextInput').value = await fileText(file);
      toast(`Loaded ${file.name}.`);
    } catch (error) {
      toast(error.message || 'Could not read that paper.', 'error');
    }
  });
  on('loadPaperBtn', 'click', () => {
    if (!$('paperTextInput').value.trim() && !$('paperPdfInput').files[0]) return toast('Upload a PDF or paste paper text.', 'error');
    parsePaper();
  });
  on('paperPrev', 'click', () => {
    if (!paperSession || paperSession.submitted || paperSession.index <= 0) return;
    savePaperAnswer();
    paperSession.index -= 1;
    renderPaperQuestion();
  });
  on('paperNext', 'click', () => {
    if (!paperSession || paperSession.submitted || paperSession.index >= paperSession.questions.length - 1) return;
    savePaperAnswer();
    paperSession.index += 1;
    renderPaperQuestion();
  });
  on('paperAnswer', 'input', savePaperAnswer);
  on('paperSubmit', 'click', submitPaper);
  on('paperResults', 'click', (event) => {
    const grade = event.target.closest('[data-paper-grade]');
    if (grade) {
      const result = paperResults[Number(grade.dataset.index)];
      if (!result) return;
      result.awarded = grade.dataset.paperGrade === 'correct' ? 1 : 0;
      result.max = 1;
      const row = grade.closest('[data-paper-result]');
      row.querySelector('.type-badge').textContent = result.awarded ? 'Correct' : 'Review';
      updatePaperScore();
      return;
    }
    if (event.target.closest('#savePaperAttemptBtn')) savePaperAttempt();
    if (event.target.closest('#paperMakeCardsBtn')) makePaperCards();
    if (event.target.closest('#newPaperBtn')) resetPaper();
  });
  on('paperHistory', 'click', (event) => {
    const button = event.target.closest('[data-paper-history-cards]');
    if (button) makeHistoryCards(button.dataset.paperHistoryCards);
  });
  on('paperResults', 'input', (event) => {
    const input = event.target.closest('[data-paper-model]');
    const result = input ? paperResults[Number(input.dataset.paperModel)] : null;
    if (result) result.modelAnswer = input.value;
  });
  on('markPaperFile', 'change', (event) => readMarkFile(event.target, 'markPaperText'));
  on('markSchemeFile', 'change', (event) => readMarkFile(event.target, 'markSchemeText'));
  on('markAnswersFile', 'change', (event) => readMarkFile(event.target, 'markAnswersText'));
  on('markSubmitBtn', 'click', submitMarking);
  on('markResults', 'change', (event) => {
    if (!event.target.closest('#markReviewConfirm')) return;
    markingReviewed = event.target.checked;
    const save = $('saveMarkingBtn');
    if (save) save.disabled = !markingReviewed;
  });
  on('markResults', 'input', (event) => {
    const input = event.target.closest('[data-mark-field]');
    if (!input) return;
    const result = markingResults[Number(input.dataset.markIndex)];
    if (!result) return;
    const field = input.dataset.markField;
    result[field] = field === 'feedback' ? input.value : Number(input.value);
    markingReviewed = false;
    const confirmation = $('markReviewConfirm');
    if (confirmation) confirmation.checked = false;
    const save = $('saveMarkingBtn');
    if (save) save.disabled = true;
    updateMarkTotal();
  });
  on('markResults', 'click', (event) => {
    if (event.target.closest('#saveMarkingBtn')) saveMarking();
    if (event.target.closest('#markingCardsBtn')) makeMarkingCards();
  });
  on('saveProfileBtn', 'click', saveProfile);
  on('restDayBtn', 'click', logRestDay);
  on('shareProfileBtn', 'click', shareProfile);

  applyTheme();
  return { route, renderHome, renderPapers, renderProfile, loadSession, loadRemote, handleClip, renderChallenges: renderProfileChallenges };
}
