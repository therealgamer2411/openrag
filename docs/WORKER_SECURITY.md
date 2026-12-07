# OpenRAG worker security

The worker agent is opt-in and runs jobs only after a worker process explicitly joins the coordinator. Every leased task includes an Ed25519-signed manifest binding the task ID, worker ID, runtime, source-code SHA-256, timeout, phase, creation time, and lease expiry. The agent verifies this manifest before executing source code. Each job is executed in a disposable Docker container with no network, a read-only root filesystem, a non-root UID, dropped Linux capabilities, no-new-privileges, PID/memory/CPU/file-size limits, bounded output, and a hard timeout.

## Host trust boundary

**Docker daemon access is effectively host-root access.** The worker host must be a dedicated machine or VM that contains no personal files, credentials, browser sessions, or production services. Never mount the Docker socket into an untrusted multi-tenant application. The Compose file mounts the socket only because the agent needs to start disposable sandbox containers; this does not make the agent itself harmless if compromised.

Use a current Docker Engine with default seccomp/AppArmor or an equivalent mandatory access-control profile. Do not run the worker as a privileged container. Keep the host patched and monitor it. The execution containers have no network, but they still share the host kernel; for hostile workloads, use a dedicated VM/microVM boundary rather than relying on containers alone.

## Supported workloads

- JavaScript: Node.js 22 Alpine image.
- Python: Python 3.12 Alpine image.
- No outbound network access.
- No external packages, persistent files, or host mounts are provided to jobs.
- Results are stdout/stderr and exit status only. A successful result is held in a verification queue until a second distinct worker ID produces the same stdout and exit code. If the first two workers disagree, a third distinct worker can establish a 2-of-3 majority. Never submit secrets as job input.

Pre-pull the images on the worker host before enabling it: `docker pull node:22-alpine` and `docker pull python:3.12-alpine`.

## Worker setup

1. Assign the device a stable `OPENRAG_WORKER_ID` (for example `worker-01`) and generate a unique token of at least 32 random characters.
2. Add the exact ID-to-token pair to `OPENRAG_WORKER_TOKENS` on the coordinator as a JSON object. Do not reuse a token for another worker. Keep the separate `OPENRAG_WORKER_TOKEN` role secret configured for browser-only telemetry sessions; it is not accepted by worker HTTP endpoints while the map is enabled.
3. Copy only `manifest-public.pem` from the coordinator's `keys/` directory into the worker host's local `keys/` directory. Never copy the private key.
4. Copy `.env.worker.example` to `.env.worker`, set the coordinator HTTPS URL, the same `OPENRAG_WORKER_ID`, that device's unique `OPENRAG_WORKER_TOKEN`, and `OPENRAG_MANIFEST_PUBLIC_KEY_FILE=/run/openrag-keys/manifest-public.pem`.
5. Run `docker compose -f docker-compose.worker.yml up --build -d`.
6. If a worker host is lost or compromised, remove its entry from `OPENRAG_WORKER_TOKENS` and restart the coordinator; other workers keep their separate credentials.

For local development only, leaving `OPENRAG_WORKER_TOKENS` unset makes the shared `OPENRAG_WORKER_TOKEN` usable by worker HTTP endpoints as well. Per-worker static credentials improve isolation and revocation, but they are not hardware-backed identity or automated enrollment. The result-verification quorum reduces reliance on one worker, but distinct worker IDs do not prove distinct physical operators or devices; two colluding IDs can agree on a false result. The manifest signature proves that the coordinator signed the task fields and source hash; it does not prove that the source is safe or that a worker executed it honestly. Stronger identity/enrollment and a formal trust model remain required before production use. See [RESULT_VERIFICATION.md](RESULT_VERIFICATION.md) and [TASK_MANIFESTS.md](TASK_MANIFESTS.md).
