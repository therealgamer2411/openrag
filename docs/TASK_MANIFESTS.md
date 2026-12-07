# Signed task manifests

## Purpose

The coordinator signs every worker lease so an agent can reject a task whose source code or lease fields were changed in transit or by an intermediary. This is an integrity check on the task assignment, not a proof that the program is safe or that the worker will execute it honestly.

## Cryptographic design

- Algorithm: Ed25519.
- The coordinator holds the private key and signs each claimed task.
- Every worker holds only the matching public key.
- The manifest binds:
  - protocol version;
  - task ID and assigned worker ID;
  - runtime;
  - SHA-256 hash of the exact UTF-8 source code;
  - execution timeout;
  - execution/verification phase;
  - task creation time;
  - lease expiry.
- The worker reconstructs the expected manifest payload from the received task, compares every field, and verifies the Ed25519 signature before calling the Docker executor.
- The coordinator never accepts a public key or signature supplied by a worker as proof of validity.

## Generate keys

On the coordinator or a trusted setup machine:

```bash
npm run keys:generate
```

This creates:
- `keys/manifest-private.pem` — private signing key, mode 0600; coordinator only.
- `keys/manifest-public.pem` — public verification key; copy to worker hosts.

The `keys/*.pem` paths are ignored by Git. Back up the private key securely. If it is lost, workers will reject manifests signed by a replacement key until the public key is distributed to every worker. Never copy the private key to a worker and never commit either key.

## Configure the coordinator

Set `OPENRAG_MANIFEST_PRIVATE_KEY_FILE=./keys/manifest-private.pem` in the coordinator environment. Docker Compose mounts that exact file read-only at `/app/keys/manifest-private.pem`. The coordinator refuses to start if the key is missing, unreadable, or not Ed25519.

## Configure each worker

Copy only `manifest-public.pem` to the worker host's local `keys/` directory and set:

```env
OPENRAG_MANIFEST_PUBLIC_KEY_FILE=/run/openrag-keys/manifest-public.pem
```

The worker Compose service mounts the public key read-only at that path. The worker refuses to start if the key is missing or not Ed25519.

## Failure behavior

If manifest verification fails, the worker does not execute the source. It reports a task failure to the coordinator and continues polling. The task is eligible for a retry under the existing retry policy.

## Security limits

- Ed25519 signatures establish that the holder of the coordinator private key signed the manifest; they do not make the coordinator trustworthy or remove the need to protect its host.
- The signature does not prove source safety, sandbox correctness, or result correctness.
- The source hash is a digest of task code, not a software supply-chain attestation.
- HTTPS remains required for transport confidentiality and worker authentication.
- Rotate keys deliberately: distribute the new public key to all workers before switching the coordinator to the matching private key. The current prototype supports one active signing key and does not yet implement key IDs or overlapping rotation windows.
