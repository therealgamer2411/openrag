# Deployment

## Coordinator with Docker Compose

1. Copy `.env.example` to `.env`.
2. Generate independent 32+ character guest, worker, and developer secrets. Never use the example placeholder values.
3. Set `ALLOWED_ORIGINS` to the exact public dashboard origin (for example `https://grid.example.com`).
4. Set `OPENRAG_STATE_FILE=/app/data/openrag-state.json`.
5. Start the coordinator:

```bash
docker compose up --build -d
docker compose logs -f openrag-coordinator
```

The coordinator binds to host loopback on port 3000. Put a TLS reverse proxy in front of it and forward requests to `127.0.0.1:3000`. Do not expose the container port directly to the public internet without TLS and appropriate proxy limits.

The named `coordinator-data` volume holds task code, status, and results. Back it up securely; job source code and outputs may contain sensitive information. The container runs as the unprivileged `node` user with a read-only root filesystem, dropped Linux capabilities, a PID cap, and a memory limit.

## Worker hosts

Workers are deployed separately; see [WORKER_SECURITY.md](WORKER_SECURITY.md). Do not deploy a worker on the coordinator host. The worker needs Docker daemon access, so it belongs on a dedicated disposable VM with no valuable local data or credentials.

## Single-instance limitation

The JSON state file is intended for one coordinator process. Do not scale this Compose service to multiple replicas. For high availability or multiple coordinators, replace the JSON store with a transactional database and implement distributed atomic leasing before scaling.
