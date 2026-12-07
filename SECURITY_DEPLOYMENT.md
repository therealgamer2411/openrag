# Security deployment guide

## Required configuration

The coordinator refuses to start unless all three role tokens are present and at least 32 characters long:

- `OPENRAG_GUEST_TOKEN`
- `OPENRAG_WORKER_TOKEN`
- `OPENRAG_DEVELOPER_TOKEN`

Generate independent values with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Never reuse a token across roles. Set exact browser origins in `ALLOWED_ORIGINS`; do not use a wildcard. Copy `.env.example` to `.env` for local development. Keep `.env` out of Git.

The browser asks for the role token and keeps it in session storage for the current tab session. This is a basic shared-token gate, not a complete user identity or account-management system. Use TLS, rotate tokens regularly, and distribute each token only to the intended role.

## Workload execution status

Remote workload execution is deliberately disabled. The old browser code executed coordinator-supplied JavaScript with `new Function()` and Python with Pyodide. Neither construct provides the isolation needed for arbitrary third-party workloads. The coordinator rejects job submissions and does not accept client-submitted results.

Do not enable remote execution by reintroducing browser-side `eval`, `new Function`, or direct execution in the coordinator process. A production runner must be a separately deployed, strongly isolated service (for example, disposable containers or microVMs with strict CPU, memory, time, filesystem, network, and syscall limits), authenticated with short-lived per-job credentials, and must return verifiable results. A Web Worker or Node.js `vm` alone is not an adequate security boundary.

## Operational requirements

- Rotate every credential that ever appeared in a committed `.env` file or Git history. Removing a file from the latest commit does not revoke its values.
- If exposed credentials are still in Git history, plan a coordinated history rewrite only after all credentials have been rotated and collaborators are informed.
- Keep dependencies patched; review lockfile changes and run `npm ci`, `npm test`, and dependency/security audits in CI.
- Put the service behind a TLS-terminating reverse proxy with connection and request limits.
- Back up state before adding persistence. Current node/job state is in memory and is lost on restart.
- The current Cowries display is not a payment, wallet, or trusted accounting system.
