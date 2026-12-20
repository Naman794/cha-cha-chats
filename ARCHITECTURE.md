# Cove • design before implementation

One Render Free Node service connects to MongoDB Atlas over TLS. A unique username index and deterministic pair IDs prevent duplicates. Same-origin HTTPS requests and short polling keep clients synchronized. One instance only. No external scripts or media providers.

Google authorization code flow → Google userinfo subject → keyed pseudonymous identifier → opaque HttpOnly session. Profile registration binds a unique handle, optional raster avatar and one browser-generated P-256 public key. Server checks a throttled four-digit PIN with scrypt before granting access. Lock revokes session access. Browser retains a non-exportable private CryptoKey in IndexedDB. No key escrow or second-device recovery.

Exact handle invite → pending pair → recipient accepts or declines → accepted pair authorizes reads and writes. Browser ECDH and HKDF derive directional AES-256-GCM keys. Random 96-bit nonce per envelope. Bind pair and sender. Pin contact keys locally and expose a shared fingerprint for comparison elsewhere. Encrypt text, file metadata and bytes together after optional lossless compression. Separate timeline metadata from on-demand encrypted payload reads.

Each envelope expires 72 hours from server receipt. Filter on read and use MongoDB TTL indexes on BSON expiry dates for message metadata, encrypted chunks and sessions. Sessions last 24 hours. Write 8 MiB chunks before publishing the timeline entry. Partial uploads expire independently. Serialize sends in one server process for ordered pagination. Retain profiles and relationships. No guarantees for snapshots, saved copies or offline clients.

Trust boundaries: service sees social graph, timing, sizes and public profiles. Trust initial key directory and delivered JS. No forward secrecy, endpoint compromise protection or independent audit. PIN protects app access, not key material against a local adversary.
