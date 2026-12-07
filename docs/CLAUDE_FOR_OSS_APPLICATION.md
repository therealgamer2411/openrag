# Claude for Open Source — application preparation

**Prepared:** 7 December 2026  
**Project:** OpenRAG Grid  
**Repository:** https://github.com/therealgamer2411/openrag  
**Maintainer:** Mohamed Abdallah (@therealgamer2411)  
**Project/technical team attribution:** Stack Core Systems / Media First

> This document is an application draft and evidence checklist, not a claim that the project already meets a quantitative eligibility threshold. Replace or remove every bracketed item only after verifying it.

## 1. Short project description

OpenRAG Grid is an experimental open-source distributed-compute project. Its goal is to explore how independently operated devices can contribute compute capacity to a shared workload system, with transparent task handling and explicit worker opt-in.

The current runnable research branch implements a centralized coordinator and opt-in worker federation. The coordinator authenticates guest, worker, and developer roles; accepts bounded job submissions; persists task state; leases jobs to workers; and recovers interrupted or expired work. Worker agents execute supported JavaScript and Python jobs in disposable Docker containers with network access disabled and resource limits applied.

OpenRAG is not yet a trustless peer-to-peer network, decentralized consensus system, production compute marketplace, or production multi-tenant cloud. Those are research directions, not completed capabilities.

## 2. Public reach snapshot — verified 7 December 2026

The public GitHub repository metadata currently reports:
- Created: 26 June 2026.
- Stars: 0.
- Forks: 0.
- Public releases: none found in the repository release listing at review time.
- Default branch: `main`.
- The default branch currently does not contain a root README or LICENSE. The project documentation and MIT license are present on the proposed `security/hardening-v1` branch, in open draft PR #3.
- The repository has not yet established public adoption metrics that would support a claim of broad ecosystem reach.

These are a dated snapshot, not permanent figures. Refresh them immediately before submission. Do not inflate them or substitute commits in the maintainer's own repository for external contributors' merged pull requests.

## 3. Applicant eligibility checkpoint

- **Individual / age:** The application is for an individual maintainer, not for Media First as an organization. The applicant must meet the program's age requirement.
- **Country:** Egypt is listed in Anthropic's Supported Regions Policy effective 12 November 2026: https://www.anthropic.com/legal/supported-regions
- **Recent public activity:** Verified. The maintainer's public commits to this repository occurred on 7 December 2026.
- **GitHub account age:** Not independently verified from the public GitHub user record in this audit. Before applying, confirm the account's exact `created_at` date is at least two years before the application date.
- **OSI-approved license:** MIT is present on the proposed `security/hardening-v1` branch, but not on `main` yet. The final public default branch must contain the reviewed license and code.
- **Quantitative maintainer tracks:** No current evidence supports the program's dependent-repository, dependent-package, monthly-download, 100 external merged PR, 20 external contributor, recognized-foundation, or OpenSSF criticality thresholds.
- **Discretionary route:** Anthropic's official page says applicants who do not meet the listed thresholds may still apply if they maintain something the ecosystem quietly depends on. This is discretionary; OpenRAG's current public reach is very early-stage, so approval should not be expected.

Official program criteria: https://claude.com/contact-sales/claude-for-oss

## 4. Draft answer — project reach and impact

OpenRAG Grid addresses an infrastructure gap: making distributed compute experiments accessible through a transparent, inspectable open-source implementation rather than a closed service. The project is being developed from Egypt by Mohamed Abdallah, with the technical work associated with Stack Core Systems / Media First.

The current public research branch contains a runnable coordinator/worker prototype, documented setup and security boundaries, automated tests, and CI that builds both Docker images, validates Compose manifests, runs the test suite, and checks dependency advisories. The tests cover role authentication, task lifecycle and recovery, worker leases, API authorization, Docker execution constraints, and real JavaScript/Python execution when Docker is available.

The project is early-stage and currently has no demonstrated download, dependent-package, external-contributor, or production-adoption scale. Its present impact is the availability of a reproducible engineering prototype and documented experiments that other developers can inspect, run, challenge, and extend. The next impact milestone is external review and contributions, followed by independently verifiable demonstrations of multi-worker execution.

**Additional evidence to add only if it becomes available:**
- External contributors with merged PRs: [verified count and date]
- Dependents/downloads: [verified package/dependent metrics, or state not applicable]
- External users, deployments, or research collaborators: [public evidence with permission]
- Public demo or reproducible benchmark: [URL and measured results]

## 5. Draft answer — how Claude will be used

Claude will be used as an engineering assistant for the project’s open-source development, with changes reviewed and tested by the maintainer before acceptance. The intended work is:

1. Review coordinator, worker-agent, and task-store changes for correctness, race conditions, failure handling, and security weaknesses.
2. Extend the current static per-worker credentials into hardware-backed enrollment, scoped credentials, key rotation/revocation, and Sybil-resistant device identity.
3. Strengthen cross-worker reproducibility with deterministic workload policies, reproducible execution checks, independent audits, and Sybil/abuse resistance.
4. Explore a staged transition from the current centralized coordinator to resilient peer-to-peer discovery and transport without overstating decentralization.
5. Improve automated tests, fuzz/property-based tests, threat models, contributor documentation, and issue/PR review.
6. Make the project easier for external contributors to understand and run through clearer architecture notes and reproducible examples.

Claude-generated code or recommendations will not be treated as trusted by default. The maintainer will inspect changes, run relevant tests, and document limitations. No credentials, private data, or confidential workloads will be submitted.

## 6. Current implementation — evidence-backed

Implemented across the `security/hardening-v1` hardening branch and the `security/verified-execution-v1` follow-up branch:
- Express and Socket.IO coordinator with guest, browser-telemetry worker, and developer role tokens, plus optional per-worker HTTP bearer credentials for standalone agents configured by stable worker ID.
- Exact-origin allowlisting, bounded payloads, connection caps, and job-submission rate limits.
- Atomic JSON-backed task persistence with serialized writes, recovery after failed persistence attempts, task leases, retry limits, and recovery after coordinator restart or expired leases.
- Authenticated task submission, per-worker credential checks, worker heartbeat/claim/completion/failure, and task-status API; overlapping claims from one worker are rejected.
- Cross-worker reproducibility quorum: two distinct worker IDs must match on stdout and exit status before a task is marked completed; a third distinct worker can resolve disagreement with a 2-of-3 majority.
- Opt-in Node.js worker agent with basic host telemetry.
- Ed25519-signed task manifests binding task ID, worker ID, runtime, source hash, timeout, phase, creation time, and lease expiry; worker agents verify the signature before executing source.
- JavaScript and Python execution in disposable Docker containers with no network, read-only root filesystem, non-root UID, dropped capabilities, no-new-privileges, resource limits, bounded output, and hard timeouts.
- Dashboard output rendered as text rather than injected HTML.
- Automated tests and GitHub Actions CI.

The combined cross-worker verification and Ed25519 task-manifest implementation passed CI on push run [47790536835](https://github.com/therealgamer2411/openrag/actions/runs/47790536835) and pull-request run [47790546434](https://github.com/therealgamer2411/openrag/actions/runs/47790546434), for code head `f28884aba900539c6f95bc886f76d068dd0453be`: 21 tests passed, 0 failed; both Docker images built; Compose validation and JavaScript syntax checks passed; `npm audit` reported 0 vulnerabilities. Re-run CI on subsequent code changes and the final merge commit.

## 7. Known limitations — disclose clearly

- The current architecture is a centralized coordinator with worker agents, not decentralized P2P.
- Optional per-worker static bearer credentials can be configured by worker ID, with individual revocation by removing an entry and restarting the coordinator. The shared worker-role token remains available for browser-only telemetry and is accepted by worker HTTP endpoints only when the per-worker map is unset. Automated enrollment, hardware-backed identity, and self-service rotation are not implemented.
- Cross-worker verification requires two distinct worker IDs to agree, with a third vote available for a 2-of-3 majority. This reduces reliance on a single worker but is not proof of correctness: one operator can control multiple IDs, and two colluding workers can agree on a false result. The SHA-256 digest is a comparison fingerprint, not proof of execution.
- The JSON persistence layer is single-coordinator only; it is not suitable for horizontal multi-coordinator operation.
- Docker socket access is effectively host-root access. Workers must run on dedicated disposable VMs; containers share the host kernel. Hostile public workloads need a stronger isolation boundary such as microVMs.
- No production billing/reward ledger, tenant isolation, hardware-backed worker identity, signed runtime-image attestations, or independent penetration test is included.
- No production deployment or independently verified adoption metrics are claimed.

## 8. Submission readiness checklist

- [ ] Confirm the applicant is applying as an individual maintainer/contributor and meets the program's current age, country, GitHub-account-age, recent-activity, and license requirements.
- [ ] Confirm the exact current eligibility routes and thresholds on Anthropic's official application page.
- [ ] Confirm that all code and documentation being licensed can legally be released under MIT, including any employer/client or third-party contributions.
- [ ] Review [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md); upstream MIT evidence for `xmlhttprequest-ssl@2.1.2` was found, but the lockfile still lacks its SPDX metadata.
- [ ] Ensure the MIT LICENSE and reviewed project state are visible on the repository's default branch, not only on a feature branch.
- [ ] Merge or otherwise publish the reviewed changes to the default branch only after final human review and CI success.
- [ ] Re-run CI on the final default-branch commit and preserve the run URL.
- [ ] Review the cross-worker verification protocol and its Sybil limitations in [RESULT_VERIFICATION.md](RESULT_VERIFICATION.md).
- [ ] Generate and protect the Ed25519 coordinator private key; distribute only the public key to worker hosts, following [TASK_MANIFESTS.md](TASK_MANIFESTS.md).
- [ ] Gather genuine public evidence for reach and impact; do not substitute personal commits in an owned repository for external merged contributions.
- [ ] Refresh the public reach snapshot immediately before submission.
- [ ] Review the final application text for accuracy and submit it personally.

## 9. License and provenance review

A first-pass lockfile/CDN audit is recorded in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md). One transitive package, `xmlhttprequest-ssl@2.1.2`, has no SPDX license field in the lockfile; its upstream repository license and package README indicate MIT, as recorded in the notices file. The Lucide CDN URL has been pinned to version 1.88.0; the dashboard still loads third-party assets from CDNs at runtime.

## 10. Official application

https://claude.com/contact-sales/claude-for-oss
