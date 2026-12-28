// Study HQ: coins, daily missions, power-ups, and the boss battle (v1.5).
import { uid, nowIso, dateKey, dailyMissionsForState, daysUntilDate } from './engine.js';

const HQ_KEY = 'airzo.hq';

const DEFAULT_DATA = {
  coins: 0,
  powerUps: { fiftyFifty: 1, extraTime: 1, shield: 1 },
  inventory: [],
  claimedMissions: {}, // dateKey -> [missionId]
  dailyStats: {}, // dateKey -> { reviews, focusSessions, quizzes, bestStreak, xp }
  bossesFelled: 0,
  updated_at: null,
};

export const SHOP_ITEMS = [
  { id: 'fiftyFifty', icon: '✂️', name: '50/50', description: 'Removes two wrong answers in review.', cost: 30 },
  { id: 'extraTime', icon: '⏱️', name: 'Time Freeze', description: '+30 seconds in a speed round.', cost: 40 },
  { id: 'shield', icon: '🛡️', name: 'Streak Shield', description: 'Protects your review streak once.', cost: 50 },
  { id: 'streakFreeze', icon: '❄️', name: 'Streak Freeze', description: 'Keeps your day-streak alive on a missed day.', cost: 80 },
  { id: 'doubleXp', icon: '⚡', name: 'Double XP', description: '2x XP for your next review session.', cost: 120 },
];

export function initHQ(ctx) {
  const {
    state, $, esc, toast, addXp, playTone, playChime, logActivity,
    syncGamification, currentBadges, dueCards, wsCards, wsDecks, wsTracker,
    supabase,
  } = ctx;

  let data = readData();
  let syncTimer = null;

  function readData() {
    try {
      const saved = JSON.parse(localStorage.getItem(HQ_KEY) || '{}');
      return {
        ...structuredClone(DEFAULT_DATA),
        ...saved,
        powerUps: { ...DEFAULT_DATA.powerUps, ...(saved.powerUps || {}) },
        inventory: Array.isArray(saved.inventory) ? saved.inventory : [],
        claimedMissions: saved.claimedMissions && typeof saved.claimedMissions === 'object' ? saved.claimedMissions : {},
        dailyStats: saved.dailyStats && typeof saved.dailyStats === 'object' ? saved.dailyStats : {},
      };
    } catch {
      return structuredClone(DEFAULT_DATA);
    }
  }

  function persist() {
    data.updated_at = nowIso();
    localStorage.setItem(HQ_KEY, JSON.stringify(data));
    scheduleRemoteSync();
  }

  async function syncRemote() {
    if (!state.session?.user?.id) return;
    try {
      const { error } = await supabase.from('airzo_v2_state').upsert({
        user_id: state.session.user.id,
        document_key: 'hq',
        payload: data,
        updated_at: data.updated_at,
      }, { onConflict: 'user_id,document_key' });
      if (error) throw error;
    } catch {}
  }

  async function loadRemote() {
    if (!state.session?.user?.id) return;
    try {
      const { data: row, error } = await supabase.from('airzo_v2_state')
        .select('payload,updated_at')
        .eq('document_key', 'hq')
        .maybeSingle();
      if (error) return;
      if (!row?.payload || typeof row.payload !== 'object' || Array.isArray(row.payload)) return;
      const localTime = Date.parse(data.updated_at || '') || 0;
      const remoteTime = Date.parse(row.updated_at || '') || 0;
      if (remoteTime && remoteTime > localTime) {
        data = { ...readData(), ...row.payload };
        persist();
        renderHQ();
      }
    } catch {}
  }

  function todayStats() {
    const key = dateKey(new Date());
    if (!data.dailyStats[key] || typeof data.dailyStats[key] !== 'object') {
      data.dailyStats[key] = { reviews: 0, focusSessions: 0, quizzes: 0, bestStreak: 0, xp: 0 };
      pruneStats();
    }
    return data.dailyStats[key];
  }

  function pruneStats() {
    const keys = Object.keys(data.dailyStats).sort();
    while (keys.length > 60) delete data.dailyStats[keys.shift()];
  }

  // ---- events from app.js ----

  function onReviewAnswered(correct, { firstTry } = {}) {
    const stats = todayStats();
    if (correct) stats.reviews += 1;
    if (firstTry) stats.bestStreak = Math.max(stats.bestStreak, reviewBestStreak);
    checkMissionCompletions();
    persist();
  }

  function onQuizFinished() {
    const stats = todayStats();
    stats.quizzes += 1;
    checkMissionCompletions();
    persist();
  }

  function onFocusFinished(minutes) {
    const stats = todayStats();
    stats.focusSessions += 1;
    checkMissionCompletions();
    persist();
  }

  function onXpGained(amount) {
    const stats = todayStats();
    stats.xp += Math.max(0, Number(amount) || 0);
    checkMissionCompletions();
    persist();
  }

  let reviewBestStreak = 0;
  function setReviewStreak(streak) {
    reviewBestStreak = Math.max(reviewBestStreak, streak);
    const stats = todayStats();
    stats.bestStreak = Math.max(stats.bestStreak, streak);
  }

  function checkMissionCompletions() {
    const missions = dailyMissionsForState(todayStats());
    const key = dateKey(new Date());
    const claimed = data.claimedMissions[key] || [];
    for (const mission of missions) {
      if (mission.earned && !claimed.includes(mission.id)) {
        claimed.push(mission.id);
        data.coins += mission.rewardCoins;
        toast(`Mission complete: ${mission.title} · +${mission.rewardCoins} coins`);
        playChime();
      }
    }
    data.claimedMissions[key] = claimed;
  }

  // ---- review power-ups ----

  function powerUpBar() {
    const p = data.powerUps;
    return `
      <div class="hq-powerbar" id="hqPowerBar" hidden>
        <button type="button" class="hq-powerup" data-powerup="fiftyFifty" title="50/50 — remove two wrong answers">✂️ <span>${p.fiftyFifty}</span></button>
        <button type="button" class="hq-powerup" data-powerup="extraTime" title="Time Freeze — +30s in speed rounds">⏱️ <span>${p.extraTime}</span></button>
        <button type="button" class="hq-powerup" data-powerup="shield" title="Streak Shield — protect your streak once">🛡️ <span>${p.shield}</span></button>
      </div>`;
  }

  function mountPowerBar() {
    const host = $('reviewFooterLeft');
    if (!host || $('hqPowerBar')) return;
    host.insertAdjacentHTML('afterbegin', powerUpBar());
    $('hqPowerBar').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-powerup]');
      if (btn) usePowerUp(btn.dataset.powerup);
    });
  }

  function showPowerBar(on) {
    const bar = $('hqPowerBar');
    if (bar) bar.hidden = !on;
  }

  function usePowerUp(kind) {
    if (!reviewHooks.inReview) return;
    if ((data.powerUps[kind] || 0) <= 0) {
      toast(`No ${SHOP_ITEMS.find((i) => i.id === kind)?.name || kind} left — grab one in the Shop.`, 'error');
      return;
    }
    const applied = reviewHooks.applyPowerUp(kind);
    if (!applied) return;
    data.powerUps[kind] -= 1;
    persist();
    renderHQ();
  }

  const reviewHooks = {
    inReview: false,
    applyPowerUp: () => false,
  };

  function setReviewHooks(hooks) { Object.assign(reviewHooks, hooks); }

  // ---- boss battle ----

  let boss = null;

  function bossDue(item) {
    const deckIds = item.pinned_deck_ids || [];
    const cards = deckIds.length ? wsCards().filter((c) => deckIds.includes(c.deck_id)) : wsCards();
    return dueCards(cards).length;
  }

  function nextBoss() {
    const upcoming = wsTracker()
      .filter((item) => item.due_at && (daysUntilDate(item.due_at) ?? -1) >= 0)
      .sort((a, b) => new Date(a.due_at) - new Date(b.due_at));
    const item = upcoming[0];
    if (!item) return null;
    const hp = bossDue(item);
    if (!boss || boss.id !== item.id) {
      boss = { id: item.id, title: item.title, days: daysUntilDate(item.due_at), hp, maxHp: Math.max(hp, 10) };
    } else {
      boss.hp = hp;
      boss.days = daysUntilDate(item.due_at);
      boss.maxHp = Math.max(boss.maxHp, hp);
    }
    return boss;
  }

  function checkBossHit() {
    const b = nextBoss();
    if (!b) return;
    if (b.hp === 0 && (b.maxHp > 0 || b.days >= 0)) {
      const reward = 40 + Math.max(0, b.days) * 5;
      data.bossesFelled += 1;
      data.coins += reward;
      toast(`🏆 Boss defeated: ${b.title} · +${reward} coins`);
      playChime();
      boss = null;
      persist();
      renderHQ();
    }
  }

  function bossCardHtml() {
    const b = nextBoss();
    if (!b) {
      return `<div class="hq-boss hq-boss-idle">
        <span class="hq-boss-face" aria-hidden="true">🐲</span>
        <div><strong>No boss in sight</strong><p class="muted">Add an exam in the Tracker and its due cards become its HP. Review them to deal damage.</p></div>
      </div>`;
    }
    const maxHp = Math.max(1, b.maxHp);
    const pct = Math.max(0, Math.min(100, Math.round((b.hp / maxHp) * 100)));
    return `
      <div class="hq-boss ${b.days <= 2 ? 'hq-boss-enraged' : ''}">
        <span class="hq-boss-face" aria-hidden="true">${b.days <= 2 ? '👹' : '🐲'}</span>
        <div class="hq-boss-info">
          <strong>${esc(b.title)}</strong>
          <p class="muted">${b.days === 0 ? 'Attack today' : b.days === 1 ? 'Attacks in 1 day' : `Attacks in ${b.days} days`} · defeat it by clearing its due cards</p>
          <div class="hq-boss-hp"><span style="width:${pct}%"></span></div>
          <small class="muted">${b.hp} / ${maxHp} HP</small>
        </div>
        <a class="btn btn-primary" href="#/review/all">⚔️ Attack</a>
      </div>`;
  }

  // ---- rendering ----

  function missionCardHtml(mission) {
    const key = dateKey(new Date());
    const claimed = (data.claimedMissions[key] || []).includes(mission.id);
    const pct = Math.min(100, Math.round((mission.value / mission.target) * 100));
    return `
      <div class="hq-mission ${mission.earned ? 'done' : ''}">
        <span class="hq-mission-icon" aria-hidden="true">${mission.icon}</span>
        <div class="hq-mission-copy">
          <strong>${esc(mission.title)}</strong>
          <p class="muted">${esc(mission.description)}</p>
          <div class="challenge-track"><span style="width:${pct}%"></span></div>
        </div>
        <span class="hq-mission-reward ${claimed ? 'claimed' : ''}">${claimed ? '✓' : `🪙 ${mission.rewardCoins}`}</span>
      </div>`;
  }

  function renderHQ() {
    const coinEls = [ $('hqCoinCount'), $('shopCoinCount') ];
    for (const el of coinEls) if (el) el.textContent = String(data.coins);

    const missionsEl = $('hqMissions');
    if (missionsEl) missionsEl.innerHTML = dailyMissionsForState(todayStats()).map(missionCardHtml).join('');

    const shopEl = $('hqShopGrid');
    if (shopEl) {
      shopEl.innerHTML = SHOP_ITEMS.map((item) => {
        const owned = item.id === 'streakFreeze' || item.id === 'doubleXp'
          ? data.inventory.filter((i) => i.id === item.id).length
          : (data.powerUps[item.id] || 0);
        const affordable = data.coins >= item.cost;
        return `
          <div class="hq-shop-item">
            <span class="hq-shop-icon" aria-hidden="true">${item.icon}</span>
            <strong>${esc(item.name)}</strong>
            <p class="muted">${esc(item.description)}</p>
            <button type="button" class="btn ${affordable ? 'btn-primary' : 'btn-ghost'}" data-buy="${item.id}" ${affordable ? '' : 'disabled'}>🪙 ${item.cost}${owned ? ` · own ${owned}` : ''}</button>
          </div>`;
      }).join('');
    }

    const bossEl = $('hqBoss');
    if (bossEl) bossEl.innerHTML = bossCardHtml();

    const badgeEl = $('hqBossBadge');
    if (badgeEl) badgeEl.textContent = String(data.bossesFelled);
  }

  function buy(itemId) {
    const item = SHOP_ITEMS.find((i) => i.id === itemId);
    if (!item) return;
    if (data.coins < item.cost) return toast('Not enough coins yet — clear a mission to earn more.', 'error');
    data.coins -= item.cost;
    if (item.id === 'streakFreeze' || item.id === 'doubleXp') {
      data.inventory.push({ id: item.id, at: nowIso() });
    } else {
      data.powerUps[item.id] = (data.powerUps[item.id] || 0) + 1;
    }
    playTone(660);
    toast(`Bought ${item.name} for ${item.cost} coins.`);
    persist();
    renderHQ();
  }

  function maybeConsumeStreakFreeze() {
    const idx = data.inventory.findIndex((i) => i.id === 'streakFreeze');
    if (idx === -1) return false;
    data.inventory.splice(idx, 1);
    persist();
    toast('❄️ Streak Freeze used — your day streak survived.');
    return true;
  }

  function maybeConsumeDoubleXp() {
    const idx = data.inventory.findIndex((i) => i.id === 'doubleXp');
    if (idx === -1) return 1;
    data.inventory.splice(idx, 1);
    toast('⚡ Double XP active for this session!');
    return 2;
  }

  function celebrateBossFelled() {
    data.bossesFelled += 1;
    const b = boss || nextBoss();
    const reward = b ? b.rewardCoins : 30;
    data.coins += reward;
    toast(`🏆 Boss defeated: ${b?.title || 'Exam'} · +${reward} coins`);
    playChime();
    persist();
    renderHQ();
  }

  // ---- wire up ----

  document.addEventListener('click', (e) => {
    const buyBtn = e.target.closest('[data-buy]');
    if (buyBtn) buy(buyBtn.dataset.buy);
  });

  function bindNav() {
    const shopBtn = $('hqShopBtn');
    if (shopBtn && !shopBtn.dataset.hqBound) {
      shopBtn.dataset.hqBound = '1';
      shopBtn.addEventListener('click', () => {
        renderHQ();
        $('hqShopOverlay').hidden = false;
      });
    }
    const closeBtn = $('hqShopClose');
    if (closeBtn && !closeBtn.dataset.hqBound) {
      closeBtn.dataset.hqBound = '1';
      closeBtn.addEventListener('click', () => { $('hqShopOverlay').hidden = true; });
    }
    const overlay = $('hqShopOverlay');
    if (overlay && !overlay.dataset.hqBound) {
      overlay.dataset.hqBound = '1';
      overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.hidden = true; });
    }
  }

  renderHQ();
  bindNav();

  return {
    renderHQ,
    loadRemote,
    onReviewAnswered,
    onQuizFinished,
    onFocusFinished,
    onXpGained,
    setReviewStreak,
    setReviewHooks,
    mountPowerBar,
    showPowerBar,
    checkBossHit,
    maybeConsumeStreakFreeze,
    maybeConsumeDoubleXp,
    celebrateBossFelled,
    nextBoss,
    shopOpen: () => { renderHQ(); bindNav(); $('hqShopOverlay').hidden = false; },
  };
}
