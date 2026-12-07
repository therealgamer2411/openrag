# OpenRAG Grid — Delivery Handoff

**Maintainer:** Mohamed Abdallah and Stack Core Systems / Media First  
**License:** MIT  
**Delivery line:** release/handoff-hardening-v1 (stacked on the reviewed development branches)  
**Status:** runnable research prototype; not certified or production-ready infrastructure.

This document is the handoff checklist for a reviewer or evaluator. It records what is implemented, how to run it, what evidence exists, and what still requires real infrastructure or human verification.

## 1. What is included

### Coordinator and worker execution
- Authenticated Coordinator API with guest, worker, and developer roles.
- Exact browser-origin allowlist, bounded payloads, connection limits, and job rate limiting.
- Persistent JSON task queue, short-lived leases, retry limits, atomic file replacement, and recovery after coordinator restart.
- Standalone Node.js worker agent that claims tasks and reports heartbeats.
- JavaScript and Python execution in disposable Docker containers with network disabled and resource restrictions.

### Task integrity and result checks
- Coordinator-signed Ed25519 task manifests binding task ID, worker ID, runtime, source hash, timeout, phase, and lease timestamps.
- Worker-side signature and source-hash verification before Docker execution.
- Cross-worker result reproducibility: two distinct worker IDs must agree; a third may establish a 2-of-3 majority after disagreement.
- Verification state survives coordinator restart.

### Research experiments
- Browser persistence/lifecycle lab for Service Worker, Background Sync, page lifecycle, and worker capability observation.
- Separate browser WebRTC multi-hop mesh relay lab with manual peer pairing and IndexedDB outbox.
- Windows service heartbeat scaffold and Capacitor background-runner scaffold. Neither is a production compute agent.
- These experiments are intentionally isolated from the production Coordinator/Worker task path.

## 2. Run locally

Requirements:
- Node.js 20.18.1 or newer.
- npm.
- Docker Engine with Compose plugin for actual job execution.

    git clone https://github.com/therealgamer2411/openrag.git
    cd openrag
    npm ci
    npm run keys:generate
    cp .env.example .env

Generate separate random secrets (do not reuse values):

    node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

Set OPENRAG_GUEST_TOKEN, OPENRAG_WORKER_TOKEN, and OPENRAG_DEVELOPER_TOKEN in .env; set ALLOWED_ORIGINS to the exact origin you will use. For worker agents, configure OPENRAG_WORKER_TOKENS as a JSON map of worker IDs to unique secrets. Keep keys/manifest-private.pem and .env private.

Run checks and the full local execution smoke test, then start the coordinator:

    npm test
    npm run smoke
    npm start

The coordinator health endpoint is http://localhost:3000/health. For real job execution, provision a separate disposable worker VM with Docker, copy only keys/manifest-public.pem to it, configure .env.worker, and start the worker with:

    docker compose -f docker-compose.worker.yml up --build -d

Do not run a worker with Docker socket access on a personal workstation or a host containing valuable data. For full deployment details, follow DEPLOYMENT.md and WORKER_SECURITY.md.

## 3. Automated validation evidence

The CI workflow now pulls the Node.js and Python runtime images, runs `npm run smoke` against a temporary coordinator and two independently authenticated worker processes, and verifies actual Docker execution plus cross-worker result agreement for both supported languages. Latest verified run: [47833494033](https://github.com/therealgamer2411/openrag/actions/runs/47833494033) (push) and [47833499669](https://github.com/therealgamer2411/openrag/actions/runs/47833499669) (pull request) — JavaScript and Python tasks both reached verified completion with two distinct worker IDs; 26 automated tests passed, zero failed or skipped, and `npm audit --audit-level=high` reported zero vulnerabilities. This is a real Docker-backed process-level test, but it still runs on one CI host; it is not a multi-host network test or a physical-device mesh test.

The current development PRs report successful CI runs:

| Stage | CI run | Reported tests | Result |
|---|---|---:|---|
| Coordinator / worker hardening | [47776511853](https://github.com/therealgamer2411/openrag/actions/runs/47776511853) | 15 | Passed |
| Signed manifests / result quorum | [47791882419](https://github.com/therealgamer2411/openrag/actions/runs/47791882419) | 21 | Passed |
| Mesh protocol addition | [47792063170](https://github.com/therealgamer2411/openrag/actions/runs/47792063170) | 26 | Passed |

The corresponding pull-request CI runs are linked from PRs #3, #4, and #5. CI covers unit/HTTP tests, source syntax, Docker image builds, Compose validation, and dependency audit. The reported npm audit result was zero vulnerabilities at the time of those runs.

**Important:** these are the CI results recorded by the development PRs. They are not a fresh test run of this handoff branch, not a live multi-host deployment, and not a penetration test.

## 4. Manual acceptance tests required before claiming operational readiness

- [ ] Start coordinator and confirm GET /health returns HTTP 200.
- [x] Automated smoke test: submit and execute a JavaScript task in Docker and verify matching results from two distinct worker IDs.
- [x] Automated smoke test: repeat execution and two-worker verification for Python.
- [ ] Confirm one worker result remains in verifying and is not exposed as completed.
- [ ] Confirm a second distinct worker with matching output completes the task.
- [ ] Confirm a deliberately different result is handled by the third-worker majority rule or ends as verification_failed.
- [ ] Restart the coordinator during a queued, running, and verifying task; verify recovery behavior.
- [ ] Confirm an invalid/tampered manifest is rejected before execution.
- [ ] Revoke one worker credential and verify only that worker loses access.
- [ ] Perform a three-physical-device mesh test: A↔B and B↔C, no A↔C; verify A→B→C delivery and reconnect/outbox behavior.
- [ ] Record OS, browser, Docker, and Node versions with the test evidence.

The browser CI matrix now tests the checked-out persistence lab locally in Chromium, Firefox, and WebKit, including offline outbox persistence across a page reload. Verified matrix run: [47834542765](https://github.com/therealgamer2411/openrag/actions/runs/47834542765) — all three browser jobs passed, with six Playwright tests passing in each browser (18 successful browser test executions). The three-physical-device WebRTC test has not been performed by CI. Browser automation cannot prove real-world NAT traversal, radio/network behavior, or background survival on physical mobile devices.

## 5. Handoff scope

This handoff focuses on the source code, reproducible setup, security boundaries, automated validation evidence, and the remaining technical acceptance checks. Public communications and launch activity are handled separately from this engineering checklist.

## 6. Known limitations

- Coordinator/Worker execution remains centrally scheduled; the browser mesh is not integrated with task leasing.
- The mesh uses manual peer IDs and an external PeerJS signaling service. It has no production discovery, guaranteed TURN relay, or authenticated peer identity.
- Browser JavaScript cannot continue running after the browser process is closed. Service Workers and native background schedulers are OS-controlled and do not promise continuous compute.
- Static worker tokens are not hardware-backed identity; multiple worker IDs may be controlled by one operator.
- Result agreement is reproducibility checking, not proof of correct computation.
- Docker socket access is effectively host-root, and containers share the host kernel.
- JSON persistence is single-coordinator only.
- No multi-tenant isolation, microVM runner, production resource metering, PostgreSQL, independent penetration test, or production SLA is included.

## 7. Submission integrity

- Do not describe this as a production-ready decentralized compute marketplace.
- Do not claim live mesh delivery or mobile background execution until the corresponding physical-device tests are completed.
- Keep private signing keys, worker tokens, and coordinator state out of the repository.
- Review the MIT license and third-party notices before public distribution.
- Merge the stacked PRs in dependency order only after review and explicit maintainer approval. The development branches are not equivalent to changes already present on main.
