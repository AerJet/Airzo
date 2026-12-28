# Airzo browser companion

This is an unpacked Manifest V3 extension for clipping web pages into Airzo notes and pausing selected sites during a focus session.

## Load locally

1. Open `chrome://extensions` in Chrome or Edge.
2. Enable Developer mode.
3. Choose **Load unpacked** and select this `extension` directory.
4. Open the Airzo companion popup. Set the Airzo app URL to the deployment you want to use.
5. Leave **Open in guest mode** enabled for local-only clips, or disable it when using an authenticated Airzo session.
6. Add domains to the focus list and start a session. Matching domains and their subdomains open the extension's break page until the timer ends or you stop the session.

Clipping uses a base64url-encoded JSON payload in the Airzo app URL. The companion saves up to 12,000 characters of the active page's main text. Airzo stores the resulting note locally in guest mode; authenticated sync depends on the app's existing Supabase sync.

The extension is not published to a web store by this repository change. Focus blocking is a browser companion, not a network-wide blocker, and it only runs while the extension and browser are available.
