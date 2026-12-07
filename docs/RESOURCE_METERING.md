# Coordinator-measured resource usage

## Status

This change adds persisted task-attempt timing records to the existing single
Coordinator task store. It does not replace task scheduling, worker polling,
Docker execution, or result verification.

## What is measured

For every task lease attempt, the Coordinator records:

- worker ID, execution/verification phase, and runtime;
- Coordinator-observed attempt start and finish timestamps;
- elapsed wall-clock milliseconds when both timestamps are available;
- outcome: completed, failed, lease expired, or interrupted by Coordinator restart;
- measurement provenance and an explicit non-billable marker.

The public task response includes attempt records and an aggregate summary.
Existing persisted task records are upgraded in memory with an empty usage
history when first loaded; no destructive migration is required.

## Trust and accounting boundaries

The Coordinator measures elapsed wall-clock time between lease assignment and
result/failure/lease-expiry handling. This includes worker-side startup,
container scheduling, execution, and response transit. It is not CPU time,
GPU time, RAM consumption, energy use, or proof that a worker performed useful
computation.

If the Coordinator restarts while a lease is active, the attempt is recorded as
interrupted with an unknown duration. The system deliberately does not count
Coordinator downtime as worker execution time.

Worker heartbeat CPU and memory percentages remain self-reported telemetry and
must not be used as trusted billing inputs. All usage records currently carry
billable=false; the aggregate billableUnits remains zero.

## Future work before any credits or payouts

- independently measured CPU and peak-memory metrics from a trusted execution
  boundary or host agent;
- monotonic timing and explicit clock/restart semantics;
- tamper-evident append-only accounting storage and reconciliation;
- tenant quotas, abuse controls, disputes, and operator audit trails;
- resource price policy and explicit user consent.

Do not describe this instrumentation as a billing ledger or verified resource
metering. It is a first Coordinator-observed wall-time baseline.
