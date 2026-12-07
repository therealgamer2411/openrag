# Worker capability registry

The Coordinator maintains a persistent, per-worker capability record submitted
through the existing authenticated heartbeat endpoint.

## Recorded fields

- Capability schema version and Docker executor identifier.
- Supported runtime names and the exact runtime image tags already used by
  `lib/docker-executor.js`.
- Worker-reported host platform, architecture, logical CPU count, and total
  memory.
- Coordinator receipt timestamp, deterministic SHA-256 digest, and the request
  authentication level observed at registration.

The worker agent derives runtime declarations from the executor's exported
`IMAGES` map, so it does not independently invent a runtime image name.

## API

- `POST /api/worker/heartbeat`: accepts an optional `capabilities` object.
  Existing workers that omit it continue to heartbeat normally.
- `GET /api/workers/capabilities`: developer-role endpoint returning the
  persisted capability registry.

The registry file defaults to `data/worker-capabilities.json` and can be
relocated with `OPENRAG_WORKER_CAPABILITIES_FILE`. It is written atomically
with restrictive file permissions.

## Trust and security boundary

Capability declarations are self-reported. A registered Ed25519 worker
identity causes the heartbeat to require the existing signed-request proof;
otherwise the existing bearer-token authentication remains in force. The
record labels these cases separately as `signed-worker-identity` and
`bearer-token-only`.

A valid signature proves possession of the enrolled key for the request, not
that the reported CPU, memory, operating system, Docker installation, or
runtime is physically present. The registry explicitly sets
`valuesAreSelfReported: true` and `hardwareAttested: false`.

The registry does not execute probes, change Docker limits, authorize task
execution, alter task claims, or feed scheduling decisions yet. Existing
Coordinator authority, leases, signed task manifests, and independent result
verification remain unchanged.
