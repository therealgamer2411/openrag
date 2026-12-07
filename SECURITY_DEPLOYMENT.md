# Worker and deployment security guide

## Coordinator secrets

Configure three independent random secrets of at least 32 characters:

- `OPENRAG_GUEST_TOKEN`
- `OPENRAG_WORKER_TOKEN`
- `OPENRAG_DEVELOPER_TOKEN`

Set exact browser origins in `ALLOWED_ORIGINS`; wildcard origins are rejected. Use TLS for all non-local deployments. Keep `.env`, `data/openrag-state.json`, and worker environment files private. Rotate any credential that has ever been committed to Git history.

## Execution model

The coordinator does not execute submitted source code. It persists a task, grants a short-lived lease to an authenticated worker agent, and accepts a result only from the worker that currently owns that lease. The worker invokes a fixed Docker image for the selected runtime; users cannot select arbitrary images or Docker arguments.

Execution containers use no network, a read-only root filesystem, a non-root UID, dropped capabilities, no-new-privileges, resource limits, bounded output, and a hard timeout. Docker's default seccomp profile remains enabled.

## Critical Docker host warning

The worker agent requires access to the Docker daemon socket to launch sibling containers. **A process with Docker socket access can generally gain root-equivalent control of the host.** Do not deploy the worker on a personal computer, a shared application host, or a machine containing secrets or production data. Use a dedicated disposable VM, restrict who can access it, patch the host, and monitor it.

Containers share the host kernel. They reduce risk but are not a complete isolation boundary against kernel vulnerabilities or sophisticated hostile code. For public multi-tenant execution, use a dedicated microVM runner (such as Firecracker/Kata or an equivalent hardened provider), not only ordinary Docker containers.

## Remaining limitations

- Worker credentials are shared by role, not individually enrolled and revocable per device.
- The worker is trusted to report honestly. The coordinator stores a SHA-256 digest of stdout but does not independently verify the computation.
- No signed job manifest, deterministic replay, sandbox attestation, tenant isolation, or production billing/reward ledger exists.
- The coordinator's JSON file store is single-instance and not a transactional distributed database.
- No independent penetration test or real-host Docker execution validation has been completed.

Do not use this prototype for confidential, regulated, safety-critical, or high-value workloads.
