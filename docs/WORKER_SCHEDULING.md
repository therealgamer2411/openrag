# Advisory worker candidate planning

This module provides a deterministic, read-only candidate ranking helper for a
future Coordinator scheduling integration. It does not claim leases, dispatch
tasks, change worker state, or authorize execution.

## Eligibility

A candidate must have:
- a non-empty worker ID;
- a recent Coordinator-observed heartbeat;
- an idle state;
- an explicit supported-runtime declaration matching the task runtime.

Duplicate worker IDs are ignored after the first occurrence. Workers with
missing, stale, or future-dated heartbeat timestamps are excluded.

## Ranking

1. Fairness comes first: workers with no recorded assignment, then workers
   with the oldest recorded assignment, are considered first.
2. Only when assignment recency is equal, and both workers have at least five
   attributable Coordinator-recorded attempts, the Wilson lower confidence
   bound from worker reputation may break the tie.
3. Insufficient samples are neutral; worker ID provides deterministic ordering.

Self-reported CPU and memory telemetry are deliberately not used as trusted
eligibility or ranking signals. A later integration must continue to enforce
the existing heartbeat, busy lease, signed request, task-manifest, and
cross-worker result-verification checks.

## Current boundary

This is an advisory pure helper only. The production claim path is unchanged
and does not call this planner. The current heartbeat payload does not yet
persist an explicit runtime-capability declaration or last-assignment history,
so integration requires a separately reviewed data-contract change. The
planner is not a scheduler, does not dispatch tasks, and does not guarantee
fairness across Coordinator restarts or multiple Coordinator instances.
