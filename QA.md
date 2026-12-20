# QA checklist

## Executed locally

- Node 24, `npm test`: six tests covering simulated OAuth, PIN, access control, ECDH/AES-GCM roundtrip and tampering, retention/chunks, recipient receipts and typing state, registration/claim/revocation across sessions, push endpoint authorization, blocking/unblocking and remove/reinvite isolation, PWA asset routes, database configuration and VAPID signing.
- Syntax checks for all updated JavaScript modules. No live Google or MongoDB credentials used. Chromium browser smoke test could not launch because this runner lacks the actual Chromium executable; no browser or physical phone QA was completed.

## Release acceptance checks (two existing and two fresh accounts, HTTPS)

1. Existing original browser unlocks first, existing companion re-links via QR; validate original and companion key continuity. Verify revocation immediately locks the other browser and blocks its PIN unlock. Do not erase the original keys; verify direct original-first migration before release.
2. Android Chrome: install Cove, enable notifications, background/close app, send from other account, check generic notification, tap to reopen, disable and confirm no further delivery.
3. iOS 16.4+: Add to Home Screen in Safari, start installed app, link it, enable notifications, background/close, confirm same checks. Also check permission denied, browser unsupported and offline behavior.
4. Send several text, image, video, emoji and GIF messages. Compare sent, delivered and read indicators, typing start/expiry, unread counts, scroll and switch chats. Verify after reconnect and reload.
5. Record short and 60-second voice notes; verify stop/send, download/play and microphone release on cancellation, lock or switching chats. Test Safari-format note on Android and vice versa; reject unsupported browser or denied permission gracefully.
6. Block then test both directions; unblock and re-invite; old messages must not reappear. Repeat remove and re-invite. Verify blocked list and invite errors.
7. Test Orbit, Lagoon, Bloom at small mobile and desktop widths, keyboard open, offline/reconnect, install icons and app name.
8. Run `TEST_MONGODB_URI=... npm test` against a dedicated Atlas test database. Never set this variable in production. Verify TTL and rolling quota with real collections.
9. Independent security audit and remediation required before public launch. See SECURITY_REVIEW.md.
