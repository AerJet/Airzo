const $ = (id) => document.getElementById(id);

function status(message, error = false) {
  $('status').textContent = message;
  $('status').className = error ? 'error' : '';
}

async function send(message) {
  return await chrome.runtime.sendMessage(message);
}

function sitesValue() {
  return $('sites').value.split(/[\n,]/).map((site) => site.trim()).filter(Boolean);
}

async function saveSettings() {
  const url = $('airzoUrl').value.trim();
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Enter a valid http or https Airzo app URL.');
  const settings = { airzoUrl: url, guestMode: $('guestMode').checked, blockedSites: sitesValue() };
  await chrome.storage.local.set({ airzoSettings: settings });
  return settings;
}

async function load() {
  const response = await send({ type: 'getState' });
  if (!response?.ok) return status(response?.error || 'Could not load settings.', true);
  $('airzoUrl').value = response.settings.airzoUrl;
  $('guestMode').checked = response.settings.guestMode;
  $('sites').value = response.settings.blockedSites.join(', ');
  if (response.focus.active) status(`Focus active until ${new Date(response.focus.endsAt).toLocaleTimeString()}.`);
}

$('clipBtn').addEventListener('click', async () => {
  $('clipBtn').disabled = true;
  try {
    await saveSettings();
    const response = await send({ type: 'clipActiveTab' });
    if (!response?.ok) throw new Error(response?.error || 'Could not clip this page.');
    status('Clip sent to Airzo.');
  } catch (error) {
    status(error.message, true);
  } finally {
    $('clipBtn').disabled = false;
  }
});

$('startBtn').addEventListener('click', async () => {
  try {
    const settings = await saveSettings();
    const response = await send({ type: 'startFocus', minutes: Number($('minutes').value), sites: settings.blockedSites });
    if (!response?.ok) throw new Error(response?.error || 'Could not start focus.');
    status('Focus started. Blocked sites will open the Airzo break screen.');
  } catch (error) {
    status(error.message, true);
  }
});

$('stopBtn').addEventListener('click', async () => {
  const response = await send({ type: 'stopFocus' });
  status(response?.ok ? 'Focus stopped.' : response?.error || 'Could not stop focus.', !response?.ok);
});

load().catch((error) => status(error.message, true));
