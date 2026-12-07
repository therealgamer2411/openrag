# Worker reliability observations

This module derives a conservative, read-only reliability summary from
Coordinator-recorded task attempt outcomes.

## Included signals

- completed, failed, and lease-expired attempts;
- Coordinator-restart interruptions, reported separately and excluded from
  worker-attributable success-rate denominators;
- mean observed wall time where timing is available;
- point success rate and a Wilson lower confidence bound to avoid overstating
  reliability from tiny samples.

## Deliberate limits

The summary is observational only. It does not grant privileges, authorize
scheduling, establish worker identity, prove honest execution, or prevent
Sybil attacks. A small sample is explicitly marked insufficient. The summary
must not be used as a sole basis for payments, slashing, bans, or security
decisions.

The source records are only as trustworthy as the Coordinator's task store.
This is not a cryptographic audit log. Coordinator restart interruptions are
not counted as worker failures because the system cannot reliably attribute
them to a worker.

This module is intentionally a pure helper in this change. It is not wired
into worker registration or task scheduling.
