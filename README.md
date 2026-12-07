# OpenRAG Grid

**OpenRAG Grid** is an experimental open-source distributed-compute prototype maintained by **Mohamed Abdallah and Stack Core Systems / Media First**.

> **Status: runnable research prototype, not production infrastructure.** It now has a durable coordinator queue and an opt-in worker agent that executes jobs in disposable Docker containers. It is not yet a trustless P2P network, a multi-tenant cloud, or a production-grade compute marketplace.

## What works in this branch

- Express + Socket.IO coordinator with guest, browser-telemetry worker, and developer role tokens, plus optional per-worker HTTP bearer credentials for standalone compute agents.
- Exact-origin allowlisting, payload bounds, connection caps, and developer job-submission rate limits.
- Persistent JSON task state with atomic temp-file replacement, task leasing, retry limits, recovery of interrupted tasks after coordinator restart, and coordinator-measured wall-time records for task attempts.
- Authenticated HTTP API for submitting jobs, claiming leases, heartbeating workers, reporting completion/failure, and retrieving task status.
- Node.js worker agent that polls the coordinator and reports basic host resource telemetry.
- Persistent worker capability registry populated by authenticated heartbeats, recording Docker runtime support and self-reported host metadata with explicit trust labels. See [WORKER_CAPABILITY_REGISTRY.md](docs/WORKER_CAPABILITY_REGISTRY.md).
- JavaScript and Python workloads executed in disposable Docker containers with network disabled, read-only root filesystem, non-root UID, dropped Linux capabilities, no-new-privileges, PID/memory/CPU/file-size limits, bounded output, and hard timeout.
- The coordinator signs each leased task manifest with Ed25519; workers verify the signature and source-code hash before execution.
- Optional worker identity enrollment: workers prove possession of persistent Ed25519 keys through one-time Coordinator challenges; the Coordinator pins each worker public-key fingerprint and requires signed, replay-protected HTTP requests from enrolled workers.
- Successful results enter a verification queue; two distinct worker IDs must return matching stdout and exit code before the task is marked completed. A third worker can break a disagreement with a 2-of-3 majority.
- Developer dashboard submits tasks through the authenticated API and displays returned output.
- Baseline unit and HTTP integration tests plus GitHub Actions CI.

## Important security boundaries and limitations

The worker uses the Docker daemon to start sandbox containers. **Access to the Docker socket is effectively host-root access.** Run worker agents only on dedicated disposable VMs or machines without personal files, credentials, or production workloads. Containers share the host kernel; for hostile multi-tenant workloads, use microVMs or a separate hardened execution provider.

Configure `OPENRAG_WORKER_TOKENS` as a JSON map of stable worker IDs to unique secrets to enable per-worker HTTP credentials and individual revocation by removing an entry and restarting the coordinator. The optional identity-enrollment endpoints require this unique-token map; the shared development fallback is not accepted for identity enrollment. The separate `OPENRAG_WORKER_TOKEN` remains the browser-only telemetry role token; it is not accepted by worker HTTP endpoints while the map is enabled. If the map is unset, that shared token is also accepted by worker HTTP endpoints for local development only. These static bearer credentials are not hardware-backed identity or automated enrollment. Successful output is not published as completed after one worker response. The coordinator requires matching stdout and exit code from two distinct worker IDs; if the first two disagree, a third distinct worker can establish a 2-of-3 majority. This catches a single faulty or dishonest worker response, but it is not cryptographic proof of correctness: one operator can control multiple worker IDs, and two colluding workers can still agree on a false result. Credentials are static bearer tokens, not hardware-backed identities. Task manifests are signed by the coordinator with Ed25519 and verified by each worker before execution; this protects assignment integrity but does not prove that source code is safe or that a worker executed it honestly. There is no trusted hardware attestation, durable accounting ledger, or tenant isolation. Do not run confidential or safety-critical jobs.

Coordinator-observed attempt wall time is persisted and exposed for transparency, but is not CPU/GPU/RAM measurement and is explicitly non-billable. See [RESOURCE_METERING.md](docs/RESOURCE_METERING.md). The JSON store is suitable for a single coordinator instance and modest testing, not horizontal scaling or high write concurrency. Use a transactional database and distributed queue before running multiple coordinator replicas.

## Architecture

```text
Developer dashboard
  | HTTPS + developer bearer token
  v
Coordinator API + Socket.IO
  |-- role authentication / origin allowlist / rate limits
  |-- durable JSON task store / leases / retry policy
  |-- worker heartbeat and dashboard metrics
  |
  | HTTPS + worker bearer token
  v
Opt-in worker agent on dedicated VM
  |-- claim task / report heartbeat
  |-- Docker CLI
  v
Disposable execution container
  |-- Node.js 22 or Python 3.12
  |-- no network / read-only root / non-root / resource caps
  v
stdout + exit status -> coordinator verification queue -> matching independent worker result -> completed task
```

## Coordinator setup

Requirements: Node.js 20.18.1+ and npm.

```bash
git clone https://github.com/therealgamer2411/openrag.git
cd openrag
npm ci
npm run keys:generate
cp .env.example .env
```

Generate independent random secrets for the guest and developer roles, plus one unique secret for every worker (run the command separately for each):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Set the guest and developer secrets as `OPENRAG_GUEST_TOKEN` and `OPENRAG_DEVELOPER_TOKEN`. For workers, prefer `OPENRAG_WORKER_TOKENS` with a JSON object mapping each stable worker ID to its unique token, for example `OPENRAG_WORKER_TOKENS='{"worker-01":"<64-hex-token>"}'`. Set `ALLOWED_ORIGINS` to the exact origin serving the dashboard, such as `http://localhost:3000`. Keep `OPENRAG_MANIFEST_PRIVATE_KEY_FILE=./keys/manifest-private.pem` and the `.env` file private. The key-generation command creates an Ed25519 key pair; never copy the private key to a worker.

Start the coordinator:

```bash
npm test
npm start
```

Open `http://localhost:3000`. The UI prompts for the token corresponding to the selected role. In production, terminate TLS at a trusted reverse proxy and set the exact HTTPS dashboard origin.

Coordinator state is stored at `./data/openrag-state.json` by default. Back up this file securely. Do not commit it.

## Worker setup

Use a dedicated VM or machine with Docker Engine installed. Pre-pull the supported runtime images:

```bash
docker pull node:22-alpine
docker pull python:3.12-alpine
```

Copy only `keys/manifest-public.pem` from the coordinator to the worker host under its local `keys/` directory. Never copy `manifest-private.pem` to a worker. Copy `.env.worker.example` to `.env.worker`, set the coordinator HTTPS URL, the exact worker ID registered in `OPENRAG_WORKER_TOKENS`, that worker's unique token, and `OPENRAG_MANIFEST_PUBLIC_KEY_FILE=/run/openrag-keys/manifest-public.pem`, then start:

```bash
docker compose -f docker-compose.worker.yml up --build -d
```

The compose service mounts the host Docker socket so the agent can launch isolated sibling containers. This grants the agent powerful host control. Never run it on a personal workstation or a server containing valuable secrets. Read [docs/WORKER_SECURITY.md](docs/WORKER_SECURITY.md) before enabling workers.

To inspect logs:

```bash
docker compose -f docker-compose.worker.yml logs -f
```

## API overview

All API calls use HTTPS in deployment and a bearer token.

| Endpoint | Role | Purpose |
|---|---|---|
| `POST /api/jobs` | developer | Submit `{runtime, code, timeoutMs}` |
| `GET /api/jobs` | developer | List recent jobs |
| `GET /api/jobs/:id` | developer | Read status and result |
| `POST /api/worker/identity/challenge` | worker | Request a one-time identity challenge (unique per-worker token required) |
| `POST /api/worker/identity/verify` | worker | Prove possession of the pinned Ed25519 worker key |

After enrollment, worker API requests must include both the worker's unique bearer token and an Ed25519 request signature. The signature binds the method, path, body hash, timestamp, and a persisted one-time nonce. See [WORKER_IDENTITY.md](docs/WORKER_IDENTITY.md).
| `POST /api/worker/heartbeat` | worker | Publish worker health |
| `POST /api/worker/claim` | worker | Claim one queued task lease |
| `POST /api/worker/complete` | worker | Submit output for current lease |
| `POST /api/worker/fail` | worker | Report failed execution |

Supported runtimes are `javascript` and `python`. Source is limited to 64 KiB and execution timeout to 15 seconds. Output is truncated to 32 KiB per stream. Jobs are retried up to three attempts.

## Result verification

The coordinator signs every task lease with Ed25519; workers verify the signature and source hash before executing code. See [TASK_MANIFESTS.md](docs/TASK_MANIFESTS.md) for key setup and [RESULT_VERIFICATION.md](docs/RESULT_VERIFICATION.md) for the cross-worker quorum, state machine, and trust limitations. A successful worker response is not immediately published as completed: the coordinator requires matching output from distinct worker IDs.

## Persistence Lab

[`persistence-lab/`](persistence-lab/README.md) remains a separate research area exploring browser lifecycle constraints, Service Worker and Background Sync behavior, Dedicated Worker probes, and desktop/native adapter scaffolds. Its [`mesh.html` experiment](persistence-lab/mesh.html) adds manual PeerJS/WebRTC multi-hop message relaying with bounded TTL and a local IndexedDB outbox. This is a lab only: it is not integrated into coordinator scheduling, does not provide automatic peer discovery or guaranteed relay, and does not keep a closed browser alive.

## Tests and validation

Run `npm test` for the unit and HTTP suite. Run `npm run smoke` with Docker Engine active to launch a temporary coordinator and two separately authenticated worker agents, execute real JavaScript and Python containers, and verify that each task reaches the completed state only after two worker IDs agree. The smoke test creates temporary credentials and signing keys outside the repository and removes its temporary state when finished. GitHub Actions runs both checks on pushes and pull requests. These checks do not replace physical-device mesh testing, penetration testing, fuzzing, or reviewing the host threat model.

## Roadmap

- [x] Per-worker static credentials, Ed25519-signed task manifests, and cross-worker 2-of-3 result reproducibility quorum (baseline implementation; not trustless proof).
- Automated device enrollment, hardware-backed identity, key rotation, Sybil resistance, and abuse detection.
- PostgreSQL/transactional storage and a distributed queue for multi-coordinator deployments.
- MicroVM execution backend, pinned runtime images, and stronger workload isolation.
- Tenant isolation, quotas, durable auditable accounting, and operational monitoring.
- Production P2P transport, automatic peer discovery, resilient routing, and decentralized coordination (the separate browser mesh lab is experimental only).
- Desktop and mobile agents with explicit consent, safe resource limits, and authenticated task participation.

## Delivery handoff

Review [DELIVERY_HANDOFF.md](docs/DELIVERY_HANDOFF.md) for setup, CI evidence, manual acceptance checks, scope exclusions, and known limitations before submission.

## Contributing and license

Read [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Original project code and documentation are released under the MIT License; see [LICENSE](LICENSE). Third-party dependencies and externally maintained components retain their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the current audit record.

## Open-source program preparation

Maintainers considering the Claude for Open Source program can review [the application preparation brief](docs/CLAUDE_FOR_OSS_APPLICATION.md). It records the current project scope, verified reach snapshot, draft answers, and remaining submission checks. It does not imply program eligibility or endorsement.
