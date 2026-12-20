# Cove

Invite-only browser chat. Read ARCHITECTURE.md before deployment. Treat this version as a private pilot pending independent security review.

## Existing Render Free web service

1. Create a dedicated empty PostgreSQL database at https://console.neon.tech. Choose Connect, enable pooling and copy the connection string. Treat the entire URL as a password.
2. In Render → service → Environment add DATABASE_URL with the complete URL, without quotes. Remove DATA. Preserve SECRET, GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. Never publish the values. If configuring a new service manually generate SECRET once with openssl rand -hex 32.
3. Under Settings use Node, branch main, build command `npm install --omit=dev && npm test`, start command `npm start` and health path `/health`. Save changes and deploy the latest commit. The first startup creates tables. No disk required. Existing SQLite rows are not copied.
4. Register the exact service HTTPS URL plus /callback in Google Cloud as a Web client redirect URI. For a custom domain set ORIGIN without a trailing slash and register its callback. Changing domains strands browser keys.
5. Confirm /health returns ok, complete the checks below and verify your account survives a redeploy. Monitor Neon capacity, especially with media. The app buffers uploads in memory. Apply rate and storage limits before public use.

New services can use render.yaml as a Blueprint. Enter DATABASE_URL and both Google credentials when prompted. Render generates SECRET. Keep this value stable across redeployments.

Age is checked at read time. Physical cleanup runs at startup and once a minute while awake. Render Free can sleep, so expired rows may remain until wake-up. Provider backups can retain data longer.

## Local

Use Node 24. Run npm install and npm test. Tests default to SQLite and ignore DATABASE_URL. For a PostgreSQL integration test set TEST_DATABASE_URL locally to a dedicated Neon test database using a direct, unpooled connection. Tests use session-local temporary tables. Never configure TEST_DATABASE_URL on Render. For live sign-in add http://localhost:3000/callback in Google and create an ignored .env with GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and SECRET on separate KEY=value lines. Generate SECRET once with openssl rand -hex 32. Launch with node --env-file=.env server.js and open http://localhost:3000.

## Acceptance checks

Use two separate persistent Chrome profiles and two Google accounts. Never use incognito for an account you want to keep.

- Create usernames, pictures and PINs. Verify neither Google name nor email appears. Sign out, return and check the PIN.
- Invite by exact username. Decline, invite again and accept. Compare Verify keys on both devices over a trusted channel.
- Exchange emoji, GIF, photo, document and short video. Click + to attach, then Send. Open larger files manually. Download and compare the originals. A 16 MiB limit applies before compression and a 128 MiB per sender rolling allowance covers encrypted messages. Lossless gzip may save little on encoded video. Unsupported codecs require downloading.
- Check manual lock and five-minute inactivity lock. Refresh to confirm history. Verify disappearance after 72 hours. Server reads enforce expiry, cleanup runs every minute. Snapshots, downloaded files and already decrypted client copies can persist.
- Run npm test for simulated OAuth, pair authorization, encrypted round trip, tampering, expiry and PIN checks. The suite invokes the handler directly without external services.

## Security limits

Use a trusted device. One browser profile per account, no reset, backup or migration. Losing IndexedDB access permanently loses the chat key. The PIN gates server access and does not encrypt the private key. Profile pictures are public to contacts and invite recipients. Files can be unsafe. Only open trusted attachments.

The browser uses Web Crypto with static ECDH and directional authenticated encryption. No forward secrecy or replay protection. A malicious server could change delivered JavaScript. No independent security audit. Do not use for high-risk communications.
