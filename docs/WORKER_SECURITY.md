# OpenRAG worker security

The worker agent is opt-in and runs jobs only after a worker process explicitly joins the coordinator. Each job is executed in a disposable Docker container with no network, a read-only root filesystem, a non-root UID, dropped Linux capabilities, no-new-privileges, PID/memory/CPU/file-size limits, bounded output, and a hard timeout.

## Host trust boundary

**Docker daemon access is effectively host-root access.** The worker host must be a dedicated machine or VM that contains no personal files, credentials, browser sessions, or production services. Never mount the Docker socket into an untrusted multi-tenant application. The Compose file mounts the socket only because the agent needs to start disposable sandbox containers; this does not make the agent itself harmless if compromised.

Use a current Docker Engine with default seccomp/AppArmor or an equivalent mandatory access-control profile. Do not run the worker as a privileged container. Keep the host patched and monitor it. The execution containers have no network, but they still share the host kernel; for hostile workloads, use a dedicated VM/microVM boundary rather than relying on containers alone.

## Supported workloads

- JavaScript: Node.js 22 Alpine image.
- Python: Python 3.12 Alpine image.
- No outbound network access.
- No external packages, persistent files, or host mounts are provided to jobs.
- Results are stdout/stderr and exit status only. Never submit secrets as job input.

Pre-pull the images on the worker host before enabling it: `docker pull node:22-alpine` and `docker pull python:3.12-alpine`.

## Worker setup

1. Create a dedicated worker token (at least 32 random characters) and configure it as `OPENRAG_WORKER_TOKEN` on the coordinator.
2. Copy `.env.worker.example` to `.env.worker` and set the coordinator HTTPS URL and the same worker token.
3. Run `docker compose -f docker-compose.worker.yml up --build -d`.
4. Revoke the token immediately if the host is lost or compromised.

The current worker token is shared across worker agents. Per-device enrollment, token rotation/revocation, signed job manifests, and independent result verification remain required before production use.
