# OpenRAG Grid

**OpenRAG Grid** is an open-source research project exploring distributed computing: coordinating workloads across participating devices and making shared compute resources more accessible.

The project is maintained by **Mohamed Abdallah and Stack Core Systems / Media First**.

> **Project status:** experimental / prototype. OpenRAG is not currently a production-ready, trustless, decentralized compute network. The documentation distinguishes implemented behavior from research experiments and future work.

## What exists today

The repository contains two related work areas:

### 1. OpenRAG Grid application

The current Node.js application provides an experimental coordinator and browser dashboard:

- A Node.js server with Socket.IO-based real-time communication.
- Browser clients can register as nodes and send resource telemetry.
- The coordinator keeps an in-memory node registry and selects available nodes for queued jobs.
- Job lifecycle events include creation, assignment, heartbeat, completion, and failure handling.
- The dashboard includes a browser-based execution path using Pyodide for Python execution.
- Cowries are represented as prototype in-app credits; they are not a real currency, redeemable asset, or production payment system.

The current coordinator state is held in process memory. Restarting the server does not provide a durable task ledger or persistent node registry.

### 2. Persistence Lab

[`persistence-lab/`](persistence-lab/) is a separate research area investigating browser and device lifecycle constraints:

- Page visibility and lifecycle events.
- Service Worker and Background Sync behavior.
- Dedicated Worker activity and bounded workload probes.
- WebRTC peer-witness experiments.
- Desktop and native-runtime adapter scaffolds.

The lab documents platform limitations explicitly. A Service Worker or browser page is not a permanently running compute process, and mobile operating systems control when background work may execute.

## Architecture at a glance

```text
Browser dashboard / node
        |
        | Socket.IO events
        v
Node.js coordinator
        |
        +--> In-memory node registry
        |
        +--> Job queue and node selection
        |
        +--> Job lifecycle / status events

Persistence Lab
        +--> Browser lifecycle experiments
        +--> Service Worker / Background Sync probes
        +--> WebRTC witness experiment
        +--> Desktop / native adapter scaffolds
```

This diagram describes the current experimental architecture, not a claim that all components form a production P2P mesh.

## Run locally

### Requirements

- Node.js compatible with the dependencies in `package.json`.
- npm.

### Install and start

```bash
git clone https://github.com/therealgamer2411/openrag.git
cd openrag
npm install
npm start
```

Then open the local address printed by the server in your browser.

The root package currently does not provide a meaningful automated test suite. The existing `npm test` script is a placeholder and should not be treated as a passing validation suite.

### Persistence Lab

The Persistence Lab has its own instructions in [`persistence-lab/README.md`](persistence-lab/README.md). Its browser tests and native/desktop adapter scaffolds have separate prerequisites and limitations.

## Security and trust boundaries

OpenRAG is experimental and the current root application has important, known security gaps: the Socket.IO server currently accepts node/job events without an authentication and authorization layer, the server and Socket.IO configuration allow broad cross-origin access, and browser workers execute received JavaScript through `new Function()` or Python through Pyodide. The JavaScript path is not an isolated sandbox. A malicious or compromised coordinator could therefore cause code to run in a connected user's browser context. Do not expose an instance to the public internet, connect to an untrusted coordinator, submit sensitive data, or execute untrusted workloads until these issues are addressed and independently reviewed.

Before production use, the project needs, at minimum:

- Strong node identity, authentication, authorization, and credential revocation.
- Transport security and safe origin/CORS policy.
- Isolation and resource limits for all worker execution.
- Input validation, abuse prevention, and denial-of-service protections.
- Durable coordinator state and recovery procedures.
- Independent result verification and auditable accounting before any rewards are issued.
- Clear user consent, resource limits, privacy disclosures, and an uninstall/stop path for device agents.

See [SECURITY.md](SECURITY.md) for responsible vulnerability reporting.

## Roadmap

The following are development goals, not completed capabilities:

- More robust node enrollment and identity.
- Peer-to-peer transport and resilient coordination.
- Sandboxed execution (including evaluation of WebAssembly-based isolation).
- Durable task storage, recovery, and observability.
- Independent result verification.
- Desktop and mobile node adapters with transparent user controls.
- A documented, community-driven contribution and governance process.

## Contributing

Contributions, bug reports, architecture discussions, and security feedback are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## Licensing

Original project code and documentation in this repository are released under the MIT License; see [LICENSE](LICENSE).

Third-party packages, CDN-hosted libraries, icons, and other externally maintained components are **not relicensed by this statement**. They remain subject to their own licenses and notices. Contributors must preserve applicable upstream notices and identify third-party material they introduce.

## Maintainers

- Mohamed Abdallah
- Stack Core Systems / Media First
