# OpenRAG result verification

## Goal

A worker's successful HTTP response is not sufficient to mark a task complete. OpenRAG requires cross-worker reproducibility before publishing a successful result.

## Current protocol

1. A developer submits a JavaScript or Python task.
2. The coordinator leases it to a registered worker. The lease is marked `phase=execute`.
3. The first worker's successful result is stored privately as a verification submission. The task changes to `verifying`; its result is not exposed as completed.
4. The coordinator offers the same task to a different worker ID. The original worker ID is excluded from verification.
5. The verifier runs the same runtime and source in its own Docker sandbox and submits stdout and exit status.
6. The coordinator computes a SHA-256 digest itself over the canonical tuple `{runtime, exitCode, stdout}`. It does not trust a digest supplied by a worker.
7. Two matching submissions from distinct worker IDs mark the task `completed`. If the first two disagree, a third distinct worker may produce a 2-of-3 majority.
8. If no majority exists after three verification submissions, the task becomes `verification_failed` and no result is published as successful.

Only stdout, runtime, and exit code are included in the comparison digest. Stderr is retained for diagnostics but excluded because it can contain environment-specific warnings or paths. Output remains bounded by the existing 32 KiB per-stream limit.

## Task states

- `queued`: waiting for its first execution worker.
- `running` with `phase=execute`: leased for initial execution.
- `verifying`: waiting for a distinct worker to reproduce the result.
- `running` with `phase=verify`: leased for an independent verification attempt.
- `completed`: at least two distinct worker IDs agree on the canonical output.
- `verification_failed`: no 2-of-3 agreement was reached or verification attempts expired.
- `failed`: initial execution exhausted its existing retry budget.

A verification lease expiry returns the task to `verifying`, not to the initial execution queue. A worker ID that already submitted or attempted a verification vote cannot take another verification lease for the same task.

## What this protects against

- A single worker returning a wrong result by mistake.
- A single worker submitting fabricated output while other worker IDs independently reproduce the expected output.
- Accidental result corruption between worker and coordinator, because the coordinator computes its own digest from the received payload.
- Reusing one worker ID to execute and verify the same task.

## What this does not prove

This is a reproducibility quorum, not a trustless correctness proof.

- Two worker IDs may be controlled by the same person or machine.
- Static bearer credentials are not hardware-backed device identity.
- Two colluding workers can agree on the same false output.
- A deterministic program can still be malicious, exploit a runtime vulnerability, or consume resources within its configured limits.
- Non-deterministic workloads may disagree even when both workers are honest. Such tasks can end in `verification_failed`.
- The current SHA-256 digest is a comparison fingerprint, not a cryptographic proof of execution.

Do not use this mechanism as the sole control for safety-critical, confidential, financial settlement, or adversarial workloads.

## Operational requirement

A task needs at least two distinct registered worker IDs to complete. If the first two workers disagree, a third distinct worker ID is needed for majority resolution. Operators should avoid enrolling multiple IDs on one host and describing them as independent devices.

## Persistence and compatibility

Verification submissions and vote metadata are persisted with task state. On coordinator restart, an expired execution lease returns to `queued`; an expired verification lease returns to `verifying`. Existing tasks written before this protocol are retained as legacy records and labelled `legacy-unverified` in their verification metadata; they are not retroactively certified.

## Next hardening work

- Cryptographically signed task manifests with runtime and input hashes.
- Formal device enrollment and revocation lifecycle.
- Independent operator diversity signals and anti-Sybil controls.
- Reproducible runtime images pinned by digest.
- Property-based tests and fuzzing for task-state transitions and concurrent leases.
- A durable audit log and transactional storage before multi-coordinator operation.
