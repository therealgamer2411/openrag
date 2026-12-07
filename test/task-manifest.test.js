'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { manifestPayload, signTaskManifest, verifyTaskManifest } = require('../lib/task-manifest');

function fixture() {
  const pair = crypto.generateKeyPairSync('ed25519');
  const task = {
    id: 'job-test-001',
    workerId: 'worker-a',
    runtime: 'javascript',
    code: 'console.log(42)',
    timeoutMs: 10000,
    phase: 'execute',
    createdAt: '2026-12-07T00:00:00.000Z',
    leaseUntil: 1796601600000
  };
  return { pair, task };
}

test('signed task manifest verifies for the exact leased task', () => {
  const { pair, task } = fixture();
  const manifest = signTaskManifest(task, pair.privateKey);
  assert.equal(manifest.algorithm, 'Ed25519');
  assert.equal(verifyTaskManifest(task, manifest, pair.publicKey), true);
  assert.equal(manifest.payload.codeSha256.length, 64);
});

test('signed task manifest rejects modified source code or lease identity', () => {
  const { pair, task } = fixture();
  const manifest = signTaskManifest(task, pair.privateKey);
  assert.equal(verifyTaskManifest({ ...task, code: 'console.log(99)' }, manifest, pair.publicKey), false);
  assert.equal(verifyTaskManifest({ ...task, workerId: 'worker-b' }, manifest, pair.publicKey), false);
  assert.equal(verifyTaskManifest({ ...task, phase: 'verify' }, manifest, pair.publicKey), false);
});

test('signed task manifest rejects a changed signature and malformed payload', () => {
  const { pair, task } = fixture();
  const manifest = signTaskManifest(task, pair.privateKey);
  const altered = { ...manifest, signature: Buffer.alloc(64, 7).toString('base64') };
  assert.equal(verifyTaskManifest(task, altered, pair.publicKey), false);
  assert.equal(verifyTaskManifest(task, { ...manifest, payload: { ...manifest.payload, timeoutMs: 1 } }, pair.publicKey), false);
  assert.equal(verifyTaskManifest(task, null, pair.publicKey), false);
});
