'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { signTaskManifest } = require('../lib/task-manifest');
const { createTaskRelayEnvelope, verifyTaskRelayEnvelope, forwardTaskRelayEnvelope } = require('../lib/task-relay');

function fixture() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const now = Date.now();
  const task = {
    id: 'task-123', workerId: 'worker-c', runtime: 'javascript',
    code: 'console.log("openrag")', timeoutMs: 5000, phase: 'execute',
    createdAt: new Date(now).toISOString(), leaseUntil: new Date(now + 60_000).toISOString()
  };
  const manifest = signTaskManifest(task, privateKey);
  const envelope = createTaskRelayEnvelope({
    task, manifest, coordinatorId: 'coordinator-a', privateKey, now, lifetimeMs: 30_000
  });
  return { publicKey, privateKey, task, manifest, envelope, now };
}

test('coordinator-signed ticket and task manifest verify for intended worker', () => {
  const f = fixture();
  assert.deepEqual(verifyTaskRelayEnvelope(f.envelope, f.publicKey, {
    now: f.now + 100, expectedWorkerId: 'worker-c'
  }), { ok: true, reason: null, targetWorkerId: 'worker-c' });
});

test('tampered source code is rejected by the existing signed manifest', () => {
  const f = fixture();
  const changed = { ...f.envelope, task: { ...f.task, code: 'console.log("tampered")' } };
  assert.equal(verifyTaskRelayEnvelope(changed, f.publicKey, { now: f.now }).reason, 'invalid-task-manifest');
});

test('ticket cannot be replayed to a different worker', () => {
  const f = fixture();
  assert.equal(verifyTaskRelayEnvelope(f.envelope, f.publicKey, {
    now: f.now, expectedWorkerId: 'worker-b'
  }).reason, 'wrong-target-worker');
});

test('expired tickets are rejected', () => {
  const f = fixture();
  assert.equal(verifyTaskRelayEnvelope(f.envelope, f.publicKey, {
    now: f.now + 31_000
  }).reason, 'ticket-expired-or-invalid-time');
});

test('relay path advances one hop and preserves the signed ticket', () => {
  const f = fixture();
  const relayed = forwardTaskRelayEnvelope(f.envelope, {
    publicKey: f.publicKey, fromPeerId: 'coordinator-a',
    relayNodeId: 'relay-b', now: f.now + 100
  });
  assert.ok(relayed);
  assert.deepEqual(relayed.route, { ttl: 7, hops: 1, path: ['coordinator-a', 'relay-b'] });
  assert.deepEqual(relayed.ticket, f.envelope.ticket);
  assert.equal(verifyTaskRelayEnvelope(relayed, f.publicKey, {
    now: f.now + 100, previousHopId: 'relay-b'
  }).ok, true);
});

test('relay rejects a mismatched previous hop and route loops', () => {
  const f = fixture();
  assert.equal(forwardTaskRelayEnvelope(f.envelope, {
    publicKey: f.publicKey, fromPeerId: 'forged-peer',
    relayNodeId: 'relay-b', now: f.now
  }), null);
  const relayed = forwardTaskRelayEnvelope(f.envelope, {
    publicKey: f.publicKey, fromPeerId: 'coordinator-a',
    relayNodeId: 'relay-b', now: f.now
  });
  assert.equal(forwardTaskRelayEnvelope(relayed, {
    publicKey: f.publicKey, fromPeerId: 'relay-b',
    relayNodeId: 'coordinator-a', now: f.now
  }), null);
});

test('altering signed target invalidates ticket signature', () => {
  const f = fixture();
  const altered = structuredClone(f.envelope);
  altered.ticket.payload.targetWorkerId = 'worker-b';
  assert.equal(verifyTaskRelayEnvelope(altered, f.publicKey, { now: f.now }).reason, 'invalid-ticket-signature');
});

test('manifest from a different coordinator key cannot be wrapped', () => {
  const f = fixture();
  const other = crypto.generateKeyPairSync('ed25519');
  assert.throws(() => createTaskRelayEnvelope({
    task: f.task, manifest: f.manifest, coordinatorId: 'coordinator-a',
    privateKey: other.privateKey, now: f.now
  }), /validly signed/);
});

test('relay ticket cannot outlive the active coordinator lease', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const now = Date.now();
  const task = {
    id: 'task-lease', workerId: 'worker-z', runtime: 'javascript',
    code: '1 + 1', timeoutMs: 1000, phase: 'execute',
    createdAt: new Date(now).toISOString(), leaseUntil: now + 5000
  };
  const manifest = signTaskManifest(task, privateKey);
  assert.throws(() => createTaskRelayEnvelope({
    task, manifest, coordinatorId: 'coordinator-a', privateKey,
    now, lifetimeMs: 6000
  }), /active task lease/);
  const envelope = createTaskRelayEnvelope({
    task, manifest, coordinatorId: 'coordinator-a', privateKey,
    now, lifetimeMs: 4000
  });
  assert.equal(verifyTaskRelayEnvelope(envelope, publicKey, { now: now + 100 }).ok, true);
});

test('relay helper requires an authenticated direct previous-hop identifier', () => {
  const f = fixture();
  assert.equal(forwardTaskRelayEnvelope(f.envelope, {
    publicKey: f.publicKey, relayNodeId: 'relay-b', now: f.now
  }), null);
});
