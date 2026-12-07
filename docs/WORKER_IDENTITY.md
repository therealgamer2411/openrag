# Worker Identity Proof — protocol stage 1

## Status

This is an isolated Ed25519 proof-of-possession primitive. It is not yet
connected to the Coordinator, Worker Agent, or Mesh transport. Existing
bearer-token authentication and worker polling remain unchanged.

## Purpose

A worker identity proof lets a worker demonstrate possession of a persistent
Ed25519 private key while answering a fresh Coordinator-generated challenge.
The signed payload binds the proof to:

- the registered worker ID;
- the one-time 32-byte challenge;
- an optional transport peer ID;
- the proof timestamp;
- the fingerprint of the corresponding public key.

This is the building block needed to bind a future P2P transport peer to an
authenticated OpenRAG worker identity. A peer ID by itself is not trusted.

## API

lib/worker-identity.js exports:

- generateWorkerIdentityKeyPair() — create an Ed25519 key pair in PEM format.
- createWorkerIdentityChallenge() — create a cryptographically random 32-byte nonce.
- createWorkerIdentityProof(...) — sign a challenge and worker/peer identity.
- verifyWorkerIdentityProof(...) — validate the signature, challenge, worker ID,
  optional peer ID, key fingerprint, and proof age.
- publicKeyFingerprint(...) — derive a stable SHA-256 fingerprint from the SPKI
  public key.

## Coordinator integration requirements

A production enrollment endpoint must:

1. Authenticate the initial enrollment with the existing worker credential.
2. Issue a unique challenge with a short expiry and bind it to the authenticated
   worker ID and submitted public key.
3. Atomically consume the challenge on successful verification; reject reuse.
4. Persist the public key and fingerprint, and reject silent key replacement.
5. Require an explicit administrative rotation/revocation path.
6. When a peer transport is introduced, issue a fresh challenge that includes
   the peer ID and verify the proof before trusting that peer-to-worker mapping.

The challenge store must be bounded, rate-limited, expiry-cleaned, and safe
against concurrent replay. The current library does not implement those server
responsibilities.

## Security boundaries

Proof of possession establishes that the claimant controls the private key.
It does not prove that the machine is uncompromised, that a peer ID is globally
unique, or that the worker is honest. Hardware-backed keys, attestation,
Sybil resistance, key rotation/revocation, and real transport challenge-response
remain future work.
