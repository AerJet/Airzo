const FOCUS_KEY = 'airzoFocus';
const SETTINGS_KEY = 'airzoSettings';
const DEFAULT_SETTINGS = {
  airzoUrl: 'https://airzo.vercel.app/app.html',
  guestMode: true,
  blockedSites: [],
};
const INACTIVE_FOCUS = { active: false, endsAt: 0, blockedSites: [] };

function normalizeSite(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return '';
  const withoutProtocol = raw.replace(/^https?:\/\//, '').replace(/^\*\./, '').split('/')[0];
  return withoutProtocol.replace(/^\.+/, '');
}

function matchesSite(url, sites) {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    const hostname = parsed.hostname.toLowerCase();
    return sites.some((site) => {
      const normalized = normalizeSite(site);
      return normalized && (hostname === normalized || hostname.endsWith(`.${normalized}`));
    });
  } catch {
    return false;
  }
}

async function getSettings() {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  const settings = { ...DEFAULT_SETTINGS, ...(stored[SETTINGS_KEY] || {}) };
  settings.blockedSites = Array.isArray(settings.blockedSites) ? settings.blockedSites.map(normalizeSite).filter(Boolean) : [];
  return settings;
}

async function getFocus() {
  const stored = await chrome.storage.local.get(FOCUS_KEY);
  const focus = { ...INACTIVE_FOCUS, ...(stored[FOCUS_KEY] || {}) };
  focus.blockedSites = Array.isArray(focus.blockedSites) ? focus.blockedSites.map(normalizeSite).filter(Boolean) : [];
  return focus;
}

async function saveFocus(focus) {
  await chrome.storage.local.set({ [FOCUS_KEY]: focus });
}

function blockedPageUrl(url) {
  return `${chrome.runtime.getURL('blocked.html')}?url=${encodeURIComponent(url)}`;
}

async function redirectBlockedTabs(focus) {
  if (!focus.active || !focus.blockedSites.length) return;
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.filter((tab) => tab.id && matchesSite(tab.url, focus.blockedSites)).map((tab) =>
    Promise.resolve(chrome.tabs.update(tab.id, { url: blockedPageUrl(tab.url) })).catch(() => {})
  ));
}

async function startFocus(minutes, sites) {
  const duration = Number(minutes);
  if (!Number.isFinite(duration) || duration < 1 || duration > 180) throw new Error('Choose a focus time between 1 and 180 minutes.');
  const settings = await getSettings();
  const blockedSites = Array.isArray(sites) ? sites.map(normalizeSite).filter(Boolean) : settings.blockedSites;
  const focus = { active: true, endsAt: Date.now() + duration * 60000, blockedSites };
  await chrome.storage.local.set({ [SETTINGS_KEY]: { ...settings, blockedSites } });
  await saveFocus(focus);
  await chrome.alarms.create('airzo-focus-end', { when: focus.endsAt });
  await redirectBlockedTabs(focus);
  return { ok: true, focus };
}

async function stopFocus() {
  await chrome.alarms.clear('airzo-focus-end');
  await saveFocus(INACTIVE_FOCUS);
  return { ok: true, focus: INACTIVE_FOCUS };
}

function encodeClip(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function clipActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:\/\//.test(tab.url || '')) throw new Error('Open a web page before clipping.');
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const root = document.querySelector('article') || document.querySelector('main') || document.body;
      const text = (root?.innerText || document.body?.innerText || '').replace(/\s+/g, ' ').trim();
      return { title: document.title || 'Web clip', text };
    },
  });
  const settings = await getSettings();
  const clip = {
    title: injection?.result?.title || tab.title || 'Web clip',
    url: tab.url,
    text: String(injection?.result?.text || '').slice(0, 12000),
  };
  const target = new URL(settings.airzoUrl);
  if (settings.guestMode) target.searchParams.set('guest', '1');
  target.searchParams.set('clip', encodeClip(clip));
  await chrome.tabs.create({ url: target.href });
  return { ok: true };
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'airzo-focus-end') stopFocus();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  getFocus().then((focus) => {
    if (focus.active && changeInfo.url && matchesSite(changeInfo.url, focus.blockedSites)) {
      chrome.tabs.update(tabId, { url: blockedPageUrl(changeInfo.url) });
    }
  }).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message?.type) return undefined;
  (async () => {
    if (message.type === 'startFocus') return await startFocus(message.minutes, message.sites);
    if (message.type === 'stopFocus') return await stopFocus();
    if (message.type === 'clipActiveTab') return await clipActiveTab();
    if (message.type === 'getState') return { ok: true, focus: await getFocus(), settings: await getSettings() };
    throw new Error('Unknown extension action.');
  })().then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message }));
  return true;
});
