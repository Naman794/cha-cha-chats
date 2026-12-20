# Encryption and security review — engineering assessment, not an independent audit

Scope: static source review of the current Cove architecture and the new messaging, device and PWA changes, plus automated in-memory API tests. No third-party cryptography assessor, penetration testing, real Atlas or production device test was performed. Do not advertise independently audited or production-ready encryption based on this report.

## Findings and launch gates

| Priority | Finding | Action |
|---|---|---|
| Critical | Static per-contact ECDH has no forward secrecy or post-compromise security. Linked devices retain the shared channel keys. | Replace the custom protocol with a maintained, independently audited messaging protocol supporting per-device keys, session rotation and a ratchet; design versioned migration. |
| High | Revocation blocks future server sessions but cannot revoke knowledge of existing channel secrets. | Design authenticated device-specific key rotation and rekey contacts on removal; avoid saying historical keys are destroyed. |
| High | Server-supplied JS and first-contact directory are trusted. A compromised origin can substitute code/keys. | Independent threat model, reproducible builds, transparent key changes and authenticated device identity; encourage out-of-band fingerprint comparison. |
| High | No replay protection or authenticated message IDs; old encrypted envelopes can be replayed and appended. | Introduce protocol-level unique authenticated counters/IDs and replay detection, with backwards-compatible migration. |
| High | First browser registration after upgrade requires original browser first; if a linked browser registers first, the original may be unable to link again. | Test migration with existing accounts and design proof-of-original-key registration before broad public launch. |
| High | Public abuse controls and account recovery are incomplete; four-digit PIN is low entropy despite throttling. | Add service-wide rate limits, abuse protection, recovery design and stronger authentication. |
| Medium | Contact graph, message sizes/timing, typing activity, push endpoints and device data are visible to the service. | Publish accurate privacy and retention policies; minimize and expire unnecessary metadata. |
| Medium | 72-hour expiry cannot remove browser copies, backups or downloaded files. | Clearly communicate the limit; validate retention and backup policy. |
| Medium | Push endpoints are provider-allowlisted, HTTPS-only and redirects are refused, but live delivery is untested. | Exercise actual iOS/Android subscriptions, provider error handling and rate limiting. |

## Implemented defenses and checks

- Existing non-exportable private CryptoKey and directional AES-GCM encryption; tests cover tampering and expiry.
- Device registration and account-bound single-use transfer codes; unregistered browsers cannot access messages before claiming a code. Revoked device sessions and push endpoints are disabled.
- Block/remove authorization and re-invite timeline cutoff; receipt and typing operations require an accepted, unblocked pair.
- Notification payload is empty and the service worker displays only a generic message. VAPID credentials remain server-side. Push requests are bounded by timeout, provider hostname allowlist and no redirects.
- No service worker caching of conversations. Voice recordings travel through the same encrypted attachment envelope.

Reference guidance: OWASP Cryptographic Storage Cheat Sheet (https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html), OWASP Key Management Cheat Sheet (https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html). Engage an independent cryptography/security firm and complete the launch gates above before marketing to the general public.
