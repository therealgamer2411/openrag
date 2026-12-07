# Security Policy

## Security posture

OpenRAG Grid is an experimental distributed-compute research prototype. The current development line includes an authenticated Coordinator/Worker API, Docker-based job execution, Ed25519-signed task manifests, and cross-worker result reproducibility checks. A separate browser WebRTC mesh relay lab is experimental and is not connected to production task leasing.

These controls improve integrity and operational safety, but **they do not make OpenRAG a trustless or production-ready compute network**.

### Current controls

- Role-based coordinator authentication, exact browser-origin allowlisting, bounded request payloads, connection limits, and job-submission rate limiting.
- Optional per-worker static bearer credentials with individual revocation by removing the worker entry and restarting the coordinator.
- Coordinator-signed Ed25519 task manifests; workers verify the signature and source-code hash before execution.
- Disposable Docker execution containers with network disabled, read-only root filesystem, non-root UID, dropped capabilities, no-new-privileges, resource limits, bounded output, and hard timeouts.
- Cross-worker result comparison: two distinct worker IDs must agree; a third worker may establish a 2-of-3 majority after disagreement.
- Atomic JSON task-state persistence and lease recovery for a single coordinator instance.

### Important limitations

- Worker credentials are static; there is no hardware-backed device identity, automated enrollment, or robust Sybil resistance.
- A quorum of worker IDs is not proof of independent operators. Colluding workers can agree on a false result.
- Ed25519 signatures authenticate coordinator-issued task fields; they do not prove source-code safety or honest execution.
- Docker socket access is effectively host-root access. Containers share the host kernel and are not a sufficient isolation boundary for hostile public multi-tenant workloads.
- JSON persistence supports a single coordinator process only; there is no transactional multi-coordinator database or distributed lease locking.
- No production P2P task transport, automatic peer discovery, guaranteed NAT traversal, or production mesh routing is implemented. The browser mesh is a separate research lab.
- No independent penetration test, production SLA, tenant isolation, cryptographic execution attestation, or safety certification has been completed.
- No rewards, stars, wallet, billing, or settlement ledger is part of the current delivery scope.

Do not use this prototype for confidential, regulated, safety-critical, emergency, or high-value workloads. Run worker agents only on dedicated disposable VMs with no personal files, credentials, or production data. For hostile workloads, use a hardened microVM execution boundary rather than ordinary containers alone.

## Reporting a vulnerability

Please do not publish exploitable vulnerability details in a public issue.

If GitHub private vulnerability reporting is enabled, use the repository's **Security** tab to submit a private report. Otherwise, contact the maintainers through a private GitHub communication channel and include:

- A concise description and potential impact.
- The affected commit, file, component, or version.
- Reproduction steps or a proof of concept that does not expose real user data.
- Suggested mitigation, if known.

Never include live credentials, private user data, or secrets in a report.

## Scope

Prioritize authentication bypass, remote code execution, worker isolation, Docker daemon exposure, task/result integrity, credential exposure, denial of service, cross-origin access, persistence corruption, and privacy. No response or remediation timeline is guaranteed.
