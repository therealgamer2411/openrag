'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  SUPPORTED_RUNTIMES, normalizeWorkerCapabilities, WorkerCapabilityStore
} = require('../lib/worker-capability-store');

function sample() {
  return {
    schemaVersion: 1,
    executor: 'docker',
    runtimes: [
      { name: 'python', image: SUPPORTED_RUNTIMES.python },
      { name: 'javascript', image: SUPPORTED_RUNTIMES.javascript }
    ],
    host: { platform: 'linux', arch: 'x64', logicalCpus: 8, memoryBytes: 16 * 1024 ** 3 }
  };
}

test('normalizes and deterministically fingerprints valid capability declarations', () => {
  const first = normalizeWorkerCapabilities(sample(), { now: 1000, identityVerified: true });
  const second = normalizeWorkerCapabilities(sample(), { now: 2000, identityVerified: true });
  assert.deepEqual(first.runtimes.map(item => item.name), ['javascript', 'python']);
  assert.equal(first.digest, second.digest);
  assert.equal(first.reportingTrust, 'signed-worker-identity');
  assert.equal(first.valuesAreSelfReported, true);
  assert.equal(first.hardwareAttested, false);
});

test('marks bearer-token-only declarations without overstating trust', () => {
  const result = normalizeWorkerCapabilities(sample(), { now: 1000 });
  assert.equal(result.reportingTrust, 'bearer-token-only');
  assert.equal(result.hardwareAttested, false);
});

test('rejects unsupported runtime, mismatched image, and duplicate runtime', () => {
  const unsupported = sample();
  unsupported.runtimes[0].name = 'ruby';
  assert.throws(() => normalizeWorkerCapabilities(unsupported), /Unsupported runtime/);

  const mismatch = sample();
  mismatch.runtimes[0].image = 'attacker-image:latest';
  assert.throws(() => normalizeWorkerCapabilities(mismatch), /image mismatch/);

  const duplicate = sample();
  duplicate.runtimes[1].name = 'python';
  duplicate.runtimes[1].image = SUPPORTED_RUNTIMES.python;
  assert.throws(() => normalizeWorkerCapabilities(duplicate), /duplicate runtime/);
});

test('rejects malformed or out-of-range host metadata', () => {
  for (const patch of [
    { logicalCpus: 0 }, { logicalCpus: 1025 },
    { memoryBytes: 1 }, { memoryBytes: Number.MAX_SAFE_INTEGER },
    { platform: 'unknown-os' }, { arch: 'x'.repeat(33) }
  ]) {
    const input = sample();
    Object.assign(input.host, patch);
    assert.throws(() => normalizeWorkerCapabilities(input));
  }
});

test('persists worker records and returns defensive copies', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openrag-capabilities-'));
  const file = path.join(dir, 'capabilities.json');
  try {
    const store = new WorkerCapabilityStore(file);
    const capabilities = normalizeWorkerCapabilities(sample(), { now: 1000 });
    await store.register('worker-1', capabilities);
    const copy = store.get('worker-1');
    copy.capabilities.runtimes.length = 0;
    assert.equal(store.get('worker-1').capabilities.runtimes.length, 2);

    const reloaded = new WorkerCapabilityStore(file);
    assert.equal(reloaded.get('worker-1').capabilities.digest, capabilities.digest);
    assert.equal(reloaded.list().length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects unsafe worker identifiers', async () => {
  const store = new WorkerCapabilityStore(path.join(os.tmpdir(), 'openrag-capabilities-invalid.json'));
  await assert.rejects(() => store.register('../worker', normalizeWorkerCapabilities(sample())));
});
