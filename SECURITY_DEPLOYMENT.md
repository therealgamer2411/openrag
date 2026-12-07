# Worker and deployment security guide

This guide describes the current Coordinator/Worker implementation. It intentionally distinguishes implemented controls from research-only experiments and remaining production work.

## Coordinator secrets

Configure three independent random secrets of at least 32 characters:

- OPENRAG_GUEST_TOKEN
- OPENRAG_WORKER_TOKEN
- OPENRAG_DEVELOPER_TOKEN

Set exact browser origins in ALLOWED_ORIGINS; wildcard origins are rejected. Use TLS for every non-local deployment. Keep .env, data/openrag-state.json, and worker environment files private. Rotate any credential that has ever been committed to Git history.

When OPENRAG_WORKER_TOKENS is configured, use a JSON object mapping each stable worker ID to a unique 32+ character token. The shared OPENRAG_WORKER_TOKEN remains the browser telemetry role token and is not accepted by worker HTTP endpoints in this mode. Removing a worker entry and restarting the coordinator revokes that worker's static credential. This is not automated device enrollment or hardware-backed identity.

## Execution and integrity model

The coordinator does not execute submitted source code. It persists a task, grants a short-lived lease to an authenticated worker agent, and accepts a result only from the worker that currently owns that lease. The coordinator signs each lease with Ed25519. The worker verifies the signature and source-code hash before invoking Docker.

The worker invokes a fixed runtime image for the selected language; users cannot choose arbitrary images or Docker arguments. Execution containers use no network, a read-only root filesystem, a non-root UID, dropped capabilities, no-new-privileges, resource limits, bounded output, and a hard timeout. Docker's default seccomp profile remains enabled.

A successful result is held for cross-worker comparison. Two distinct worker IDs must return matching normalized stdout and exit code; after disagreement, a third worker may establish a 2-of-3 majority. This detects some isolated faulty responses but is not a cryptographic proof of computation. One operator can control multiple worker IDs, and colluding workers can agree on a false result.

## Critical Docker host warning

A process with Docker socket access can generally gain root-equivalent control of the host. Do not deploy a worker on a personal computer, shared application host, or machine containing secrets or production data. Use a dedicated disposable VM, restrict host access, patch the host, and monitor it.

Containers share the host kernel. They reduce risk but are not a complete isolation boundary against kernel vulnerabilities or sophisticated hostile code. For public multi-tenant execution, use a dedicated microVM runner (such as Firecracker/Kata or an equivalent hardened provider), not only ordinary Docker containers.

## Persistence and scaling

The coordinator's JSON state file is designed for one coordinator process. Do not run multiple coordinator replicas or horizontally scale this service. A production multi-coordinator deployment requires a transactional database, atomic distributed task leasing, migration/backup procedures, and concurrency tests.

## P2P and background execution boundaries

The browser mesh relay under persistence-lab/ is a separate experiment. It uses manual PeerJS connections and WebRTC data channels; it has no production DHT, automatic peer discovery, guaranteed TURN/NAT traversal, authenticated device identity, or coordinator task-lease integration. It must not be used for confidential, emergency, or safety-critical messages.

The browser persistence lab also demonstrates lifecycle and background-event capabilities; it does not provide continuous browser CPU execution. A Service Worker may be stopped while idle, and closing a browser stops its JavaScript/WebRTC session. The desktop Windows service and Capacitor native runner are scaffolds for separate experiments, not production compute agents.

## Not included in this delivery

- Hardware-backed worker identity, enrollment, key rotation/revocation automation, and Sybil resistance.
- Cryptographic execution proofs, trusted hardware attestation, or independent security audit.
- PostgreSQL or other transactional multi-coordinator persistence.
- MicroVM isolation and production multi-tenant policy.
- Production P2P task transport, automatic discovery, and resilient NAT traversal.
- Production resource metering, billing, rewards, stars, wallets, or settlement.

Do not use this prototype for confidential, regulated, safety-critical, or high-value workloads.
