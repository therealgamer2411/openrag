# Security Policy

## Security posture

OpenRAG is an experimental distributed-compute prototype. The coordinator authenticates guest, worker, and developer roles; restricts browser origins; bounds payloads; rate-limits job submissions; persists task leases; and delegates execution to an opt-in Docker worker agent.

The worker runs source code inside disposable Docker containers with network disabled and resource restrictions. The worker agent itself has access to the Docker daemon socket, which is effectively host-root access. Workers must run on dedicated disposable VMs or isolated machines without personal data, secrets, or production workloads. Containers share the host kernel and are not sufficient as the only boundary for hostile public multi-tenant execution; use microVMs for that threat model.

This is not production-ready infrastructure. Shared worker credentials, lack of independent result verification, single-instance JSON persistence, and absence of tenant isolation remain limitations. See [SECURITY_DEPLOYMENT.md](SECURITY_DEPLOYMENT.md) and [docs/WORKER_SECURITY.md](docs/WORKER_SECURITY.md).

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
