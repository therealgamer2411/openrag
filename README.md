# OpenRAG Grid

**OpenRAG Grid** is an experimental open-source research project exploring distributed computing: coordinating workloads across participating devices and making shared compute resources more accessible.

Maintained by **Mohamed Abdallah and Stack Core Systems / Media First**.

> **Status: experimental prototype.** The current release is a coordinator and dashboard prototype, not a production-ready decentralized compute network, trustless marketplace, or P2P mesh.

## Current implementation

- Node.js coordinator using Express and Socket.IO.
- Role-token authentication for guest, worker, and developer connections.
- Exact-origin allowlisting for browser connections.
- Worker registration and bounded resource telemetry.
- In-memory node/event state; state is lost when the process restarts.
- Dashboard and prototype Cowries display. Cowries are not currency, payment, redeemable value, or a trusted accounting ledger.
- A safe-mode UI that can connect workers and view coordinator telemetry.

**Remote workload execution is disabled.** The previous browser-side JavaScript and Pyodide execution path was removed because browser dynamic-code execution and Pyodide are not sufficient isolation boundaries for arbitrary third-party workloads. The coordinator currently rejects job submissions and client-submitted results. Do not interpret the UI or roadmap as proof that workloads can currently be executed.

A future runner must be a separately deployed and authenticated execution service with strong isolation and hard resource limits. A Web Worker or Node.js vm module alone is not sufficient.

## Persistence Lab

[persistence-lab/](persistence-lab/README.md) is a separate research area investigating browser/device lifecycle constraints, Service Worker and Background Sync behavior, Dedicated Worker probes, WebRTC witness experiments, and desktop/native adapter scaffolds. These experiments do not constitute a persistent P2P compute network.

## Architecture

```text
Browser dashboard / worker client
        |
        | role-authenticated Socket.IO
        v
Node.js coordinator
        +--> role token validation
        +--> origin allowlist
        +--> in-memory node registry
        +--> bounded telemetry and event feed
        +--> workload requests rejected in safe mode

Persistence Lab (separate experiments)
        +--> browser lifecycle probes
        +--> service worker / background sync
        +--> WebRTC witness experiment
        +--> desktop / native adapter scaffolds
```

## Run locally

Requirements: Node.js 20+ and npm.

```bash
git clone https://github.com/therealgamer2411/openrag.git
cd openrag
npm ci
cp .env.example .env
```

Generate three different tokens, each at least 32 characters:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Set the generated values as OPENRAG_GUEST_TOKEN, OPENRAG_WORKER_TOKEN, and OPENRAG_DEVELOPER_TOKEN in .env. Set ALLOWED_ORIGINS to the exact origin(s) that serve the browser UI, for example http://localhost:3000. Do not use *.

Then run:

```bash
npm test
npm start
```

Open http://localhost:3000. The browser prompts for the token associated with the selected role. For a deployed instance, use HTTPS and set the exact deployed UI origin in ALLOWED_ORIGINS.

## Security

See [SECURITY.md](SECURITY.md) and [SECURITY_DEPLOYMENT.md](SECURITY_DEPLOYMENT.md).

Important limitations remain:

- Shared role tokens are a basic access gate, not full user identity, individual accounts, or fine-grained tenant authorization.
- In-memory state is volatile and not suitable for durable accounting.
- There is no isolated workload runner, result verification, or production reward ledger.
- Historical secrets must be rotated at their issuing providers; removing a secret file from the latest commit does not revoke it or remove it from Git history.
- The security changes have not yet received an independent penetration test or production deployment validation.

Do not deploy with placeholder tokens. Keep real .env files out of Git and rotate any credential that has ever been committed.

## Tests and CI

Run npm test for the Node.js built-in test suite. GitHub Actions runs the same test command on pushes and pull requests. These tests are a baseline, not a substitute for integration tests, threat modeling, or an independent security review.

## Roadmap

These are future goals, not completed features:

- Per-device identity, enrollment, token revocation, and finer-grained authorization.
- Durable coordinator state, recovery, and observability.
- Authenticated isolated runner service with CPU, memory, time, filesystem, network, and syscall limits.
- Independent result verification and auditable accounting.
- Peer-to-peer transport and resilient coordination.
- Desktop and mobile agents with explicit consent, resource limits, privacy controls, and reliable stop/uninstall behavior.

## Contributing

Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Security issues should be reported privately as described in [SECURITY.md](SECURITY.md).

## Licensing

Original project code and documentation are released under the MIT License; see [LICENSE](LICENSE). Third-party dependencies, CDN-hosted libraries, icons, and other externally maintained components retain their own licenses and notices.
