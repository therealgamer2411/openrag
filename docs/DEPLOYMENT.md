# Deployment

## Coordinator with Docker Compose

1. Run `npm run keys:generate` on the coordinator host or a trusted setup machine, then copy `.env.example` to `.env`. Keep `keys/manifest-private.pem` on the coordinator only.
2. Generate independent 32+ character guest, worker-role, and developer secrets. The worker-role token is used only by browser monitor sessions for telemetry when per-worker credentials are enabled. Never use the example placeholder values.
3. Generate a different 32+ character secret for each standalone worker and set `OPENRAG_WORKER_TOKENS` to a JSON object mapping each exact worker ID to its secret, for example `OPENRAG_WORKER_TOKENS='{"worker-01":"<64-hex-token>"}'`. When this map is configured, HTTP worker endpoints require the matching per-worker token; the shared `OPENRAG_WORKER_TOKEN` remains available for browser telemetry but is not accepted by those HTTP worker endpoints.
4. Set `ALLOWED_ORIGINS` to the exact public dashboard origin (for example `https://grid.example.com`).
5. Set `OPENRAG_STATE_FILE=/app/data/openrag-state.json` and `OPENRAG_MANIFEST_PRIVATE_KEY_FILE=./keys/manifest-private.pem`.
6. Start the coordinator:

```bash
docker compose up --build -d
docker compose logs -f openrag-coordinator
```

The coordinator binds to host loopback on port 3000. Put a TLS reverse proxy in front of it and forward requests to `127.0.0.1:3000`. Do not expose the container port directly to the public internet without TLS and appropriate proxy limits.

The named `coordinator-data` volume holds task code, status, and results. Back it up securely; job source code and outputs may contain sensitive information. The container runs as the unprivileged `node` user with a read-only root filesystem, dropped Linux capabilities, a PID cap, and a memory limit.

## Worker hosts

Workers are deployed separately; see [WORKER_SECURITY.md](WORKER_SECURITY.md). Copy only `keys/manifest-public.pem` to each worker host into its local `keys/` directory. Set `OPENRAG_MANIFEST_PUBLIC_KEY_FILE=/run/openrag-keys/manifest-public.pem` in `.env.worker`. Never distribute the coordinator private key. Do not deploy a worker on the coordinator host. The worker needs Docker daemon access, so it belongs on a dedicated disposable VM with no valuable local data or credentials.

## Single-instance limitation

The JSON state file is intended for one coordinator process. Do not scale this Compose service to multiple replicas. For high availability or multiple coordinators, replace the JSON store with a transactional database and implement distributed atomic leasing before scaling.
