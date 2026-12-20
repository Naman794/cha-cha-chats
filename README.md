# Cove

Invite-only browser chat. Read ARCHITECTURE.md before deployment. Treat this version as a private pilot pending independent security review.

## Existing Render Free web service

In Render → Environment → Secret Files add `atlas-credentials.env` with the complete Atlas export. Quoted values and comments are supported. The app reads MONGODB_URI first. If omitted, it builds a connection to the configured cluster from MONGODB_USERNAME and MONGODB_PASSWORD. Keep credentials current after password rotation. Never commit the export.

The Atlas file takes precedence over the older mongo-password file and dashboard variables. Use one source. If using the file, skip the URI configuration in steps 2 and 3 below and keep your Google credentials and SECRET unchanged.

1. In Atlas create a database user with readWrite on a dedicated database named cha-cha-chats. In Network Access allow your Render service's outbound IP ranges (Render dashboard → service → Connect → Outbound).
2. Choose Atlas → Connect → Drivers → Node.js. Copy the URI, replace the password placeholder with the URL-encoded database password and use /cha-cha-chats before the query string. A missing database name defaults to cha-cha-chats.
3. In the existing Render service add MONGODB_URI with the entire URI, without quotes. Preserve SECRET, GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. Remove DATABASE_URL and DATA. Never commit a filled environment file.
4. Set build command `npm install --omit=dev && npm test`, start command `npm start` and health check `/health`. Deploy latest main. No disk required. The app creates collections and indexes on startup. Existing SQL records are not imported.
5. Register the exact service HTTPS URL plus /callback in Google Cloud as a Web client redirect URI. For a custom domain set ORIGIN without a trailing slash and register its callback. Changing domains strands browser keys.
6. Confirm /health returns ok and complete the checks below. Monitor Atlas storage, especially with media. The app buffers uploads in memory. Apply rate and storage limits before public use.

New services can use render.yaml as a Blueprint. Enter MONGODB_URI and both Google credentials when prompted. Render generates SECRET. Keep it stable across redeploys.

## Local

Use Node 24. Run npm install and npm test. Tests ignore MONGODB_URI and default to in-memory test doubles. For an Atlas integration run set TEST_MONGODB_URI locally to a dedicated test database. Tests create randomly prefixed collections and drop only those collections afterwards. Never set TEST_MONGODB_URI on Render. For live sign-in add http://localhost:3000/callback in Google and create an ignored .env with MONGODB_URI, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and SECRET on separate KEY=value lines. Generate SECRET once with openssl rand -hex 32. Launch with node --env-file=.env server.js and open http://localhost:3000.

## Acceptance checks

Use two separate persistent Chrome profiles and two Google accounts. Never use incognito for an account you want to keep.

- Create usernames, pictures and PINs. Verify neither Google name nor email appears. Sign out, return and check the PIN.
- Invite by exact username. Decline, invite again and accept. Compare Verify keys on both devices over a trusted channel.
- Exchange emoji, GIF, photo, document and short video. Click + to attach, then Send. Open larger files manually. Download and compare the originals. A 16 MiB limit applies before compression and a 128 MiB per sender rolling allowance covers encrypted messages. Lossless gzip may save little on encoded video. Unsupported codecs require downloading.
- Check manual lock and five-minute inactivity lock. Refresh to confirm history. Verify disappearance after 72 hours. Server reads enforce expiry. Atlas TTL cleanup is asynchronous and continues when the app sleeps. Snapshots, downloaded files and already decrypted client copies can persist.
- Run npm test for simulated OAuth, pair authorization, encrypted round trip, tampering, expiry and PIN checks. The suite invokes the handler directly without external services.

## Security limits

Use a trusted device. Choose Link device in the original unlocked browser. Sign in with the same Google account elsewhere and enter the five-minute device code before your PIN. Repeat via Update linked chats for new contacts. Keep the original browser for new connections. Clearing its site data permanently loses the original key. Only link trusted devices. Signing out clears the session but leaves local keys. There is no remote device revocation. The PIN gates server access and does not encrypt the private key. Profile pictures are public to contacts and invite recipients. Files can be unsafe. Only open trusted attachments.

The browser uses Web Crypto with static ECDH and directional authenticated encryption. No forward secrecy or replay protection. A malicious server could change delivered JavaScript. No independent security audit. Do not use for high-risk communications.
