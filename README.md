# Cove

Invite-only browser chat. Read ARCHITECTURE.md before deployment. Treat this version as a private pilot pending independent security review.

## Deploy to Render

1. Push the contents of this directory to a private Git repository with render.yaml at its root. Never commit credentials or database files.
2. In Google Cloud configure the Google Auth Platform consent screen and create a Web application OAuth client. For testing, add both Google accounts as test users.
3. In Render, create a Blueprint from the repository. Review the charges for a Starter web service and 10 GB persistent disk. Enter GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET when prompted. The Blueprint generates SECRET. Preserve it across deploys or accounts will become inaccessible. Keep one instance.
4. Copy the assigned HTTPS service URL. Register that URL followed by /callback as an authorized redirect URI in the Google client, for example https://cove-chat-xyz.onrender.com/callback. For a custom domain also set ORIGIN to its full HTTPS origin without a trailing slash, update the callback and use only that domain. Changing origins strands existing device keys.
5. Check /health and complete the checks below before inviting others. Monitor disk capacity. Apply edge rate and request size limits before public use. The single-process server buffers uploads in memory and has no global storage quota.

## Local

Use Node 24. No package installation required. Run npm test. For live sign-in add http://localhost:3000/callback in Google and create an ignored .env with GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and SECRET on separate KEY=value lines. Generate SECRET once with openssl rand -hex 32. Launch with node --env-file=.env server.js and open http://localhost:3000.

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
