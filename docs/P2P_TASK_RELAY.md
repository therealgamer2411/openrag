# P2P Task Relay — protocol stage 1

## Status

This is an isolated protocol primitive. It does not connect the production
Coordinator, Worker Agent, Socket.IO service, or browser Mesh Lab. The existing
Coordinator → Worker polling and Docker execution path remains unchanged and is
still the only production task path.

## Security model

The Coordinator remains the authority that creates a task lease and signs its
existing Ed25519 task manifest. The relay layer adds a second coordinator-signed
ticket that binds the coordinator ID, task ID, intended worker ID, exact signed
task manifest, and issue/expiry times.

The task source is checked against the embedded signed manifest before a
receiver accepts the envelope. A relay may forward an envelope but cannot
change the task, target worker, manifest, ticket lifetime, or coordinator
authorization without invalidating the signature.

The mutable route contains a bounded TTL, hop count, and path. A relay checks
that the transport peer matches the previous path hop, rejects loops, and
decrements the hop budget. Route metadata is deliberately not treated as a
cryptographic identity proof.

## API

lib/task-relay.js exports:

- createTaskRelayEnvelope(...) — create an envelope from a task, its already
  valid task manifest, the Coordinator ID, and the Coordinator Ed25519 private
  key.
- verifyTaskRelayEnvelope(...) — validate ticket signature, expiry, target
  worker, task/manifest binding, and route constraints.
- forwardTaskRelayEnvelope(...) — verify an incoming envelope and append one
  relay hop without changing the signed ticket.

The ticket lifetime is capped at 15 minutes, task source at 64 KiB, and route
length at eight hops.

## Required integration gates

Before this protocol is connected to Worker Agent or Mesh transport, a later
change must implement and test all of the following:

1. Authenticated mapping between a registered worker identity and its transport
   peer identity. A PeerJS peer ID or route string alone is not a worker identity.
2. Coordinator lease issuance and revocation semantics for relayed tickets.
3. Worker-side final-recipient verification against its locally configured
   worker ID before Docker execution.
4. Replay protection and idempotent task acceptance across reconnects.
5. Result submission to the Coordinator using the existing authenticated
   completion endpoint and verification quorum.
6. Bounded relay queues, backpressure, message-size limits, and expiry cleanup.
7. A real three-device A → B → C test, plus disconnect/reconnect and malicious
   envelope tests.

Until those gates pass, do not advertise this as production P2P execution,
decentralized scheduling, guaranteed delivery, or trustless compute. The
protocol currently proves only that a relay envelope can be authenticated and
forwarded in unit tests.

## Compatibility

This protocol is additive and opt-in. It does not replace Coordinator scheduling,
worker bearer-token authentication, Docker isolation, task manifests, or result
verification. No existing runtime configuration changes are required.
