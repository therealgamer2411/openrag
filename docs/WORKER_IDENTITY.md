# Worker Identity — Coordinator enrollment

## Status

The Ed25519 proof-of-possession primitive is now connected to an opt-in
Coordinator enrollment flow and the Worker Agent. Existing workers remain
compatible when `OPENRAG_WORKER_IDENTITY_KEY_FILE` is not configured.

## Enrollment flow

1. The worker authenticates with its existing unique per-worker bearer token.
2. It submits its stable worker ID and Ed25519 public key to
   `POST /api/worker/identity/challenge`.
3. The Coordinator validates the key, checks the existing pinned fingerprint,
   applies a per-worker challenge rate limit, and issues a random 32-byte
   challenge with a 60-second expiry.
4. The worker signs the challenge, worker ID, timestamp, and null transport
   peer ID using its local private key.
5. The worker submits the proof to `POST /api/worker/identity/verify`.
6. The Coordinator consumes the challenge before asynchronous persistence,
   verifies the proof, and atomically stores the public key and fingerprint.
7. After enrollment, every worker HTTP API request must carry an Ed25519
   signature over the worker ID, HTTP method, API path, timestamp, unique nonce,
   and canonical request-body hash. The existing bearer token remains required.

A challenge can be used only once. An enrolled worker cannot silently replace
its key; a different key receives HTTP 409 and requires a future explicit
rotation procedure.

## Configuration

On the Coordinator, configure `OPENRAG_WORKER_TOKENS` as a JSON map of stable
worker IDs to unique secrets of at least 32 characters. Identity enrollment is
rejected unless the worker has its own entry in this map. The shared
`OPENRAG_WORKER_TOKEN` fallback is intentionally insufficient for enrollment.

Set `OPENRAG_WORKER_IDENTITIES_FILE` to a persistent private file location.
The default is `./data/worker-identities.json`; the file is written with
owner-only permissions and atomically replaced.

On the worker, set `OPENRAG_WORKER_ID` to a stable ID,
`OPENRAG_WORKER_TOKEN` to that ID's unique secret, and
`OPENRAG_WORKER_IDENTITY_KEY_FILE` to a persistent path. The Worker Agent
creates an Ed25519 private key on first startup and reuses it on subsequent
starts. In the supplied Docker Compose deployment, a named volume persists
this key at `/var/lib/openrag`. Back up the key securely; losing it requires
an administrator-approved future rotation process.

## API

- `POST /api/worker/identity/challenge` — authenticated worker submits
  `{ workerId, publicKey }`; returns `{ challengeId, challenge, expiresAt }`.
- `POST /api/worker/identity/verify` — authenticated worker submits
  `{ workerId, challengeId, proof }`; returns the pinned fingerprint and
  registration timestamps.

The Coordinator limits each worker to five challenge requests per minute and
bounds pending challenges to 10,000. Expired challenges are pruned when a new
challenge is requested. Challenge state is intentionally in memory; after a
Coordinator restart, workers simply request a fresh challenge.

For enrolled workers, signed HTTP requests use a 30-second clock-skew window.
Each request nonce is persisted with the worker identity record before the API
handler runs, retained for 60 seconds, and bounded to the most recent 512
nonces per worker. A duplicate nonce is rejected, including after a Coordinator
restart.

## Security boundaries

This proves possession of the enrolled private key, pins the public key to a
worker ID, and binds authenticated worker API requests to that key. Existing
per-worker bearer tokens remain required as a second authentication factor. It does not bind a WebRTC/PeerJS peer ID
yet, and a software key does not prove hardware identity or machine integrity.

Key rotation/revocation, hardware-backed keys, Sybil resistance, transactional
multi-coordinator challenge storage, and live peer transport challenge-response
remain future work. Do not describe this as production P2P identity or
trustless compute.
