const requestedUrl = new URLSearchParams(location.search).get('url') || '';
document.getElementById('blockedUrl').textContent = requestedUrl;
document.getElementById('stopBtn').addEventListener('click', async () => {
  const response = await chrome.runtime.sendMessage({ type: 'stopFocus' });
  document.getElementById('status').textContent = response?.ok ? 'Focus ended. You can return to your site.' : response?.error || 'Could not end the session.';
});
