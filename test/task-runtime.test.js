'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TaskStore } = require('../lib/task-store');
const { buildDockerArgs } = require('../lib/docker-executor');

function tempState(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openrag-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'state.json');
}

test('task lifecycle persists, leases to one worker, and records result digest payload', async t => {
  const store = new TaskStore(tempState(t), { leaseMs: 5000 });
  const created = await store.create({ runtime: 'javascript', code: 'console.log(1)' });
  assert.equal(created.status, 'queued');
  const claimed = await store.claim('worker-a');
  assert.equal(claimed.id, created.id);
  assert.equal(claimed.code, 'console.log(1)');
  assert.equal(await store.claim('worker-b'), null);
  const completed = await store.finish(created.id, 'worker-a', { stdout: '1\\n' });
  assert.equal(completed.status, 'completed');
  assert.equal(completed.completedBy, 'worker-a');
  assert.equal(store.get(created.id).code, undefined);
});

test('unfinished tasks recover to queue after coordinator restart', async t => {
  const file = tempState(t);
  const first = new TaskStore(file, { leaseMs: 60000 });
  const created = await first.create({ runtime: 'python', code: 'print(2)' });
  await first.claim('worker-crashed');
  const recovered = new TaskStore(file, { leaseMs: 60000 });
  assert.equal(recovered.get(created.id).status, 'queued');
  assert.equal((await recovered.claim('worker-replacement')).workerId, 'worker-replacement');
});

test('Docker command denies network and constrains container resources', () => {
  const args = buildDockerArgs('javascript', 10000);
  assert.ok(args.includes('--network=none'));
  assert.ok(args.includes('--read-only'));
  assert.ok(args.includes('--cap-drop=ALL'));
  assert.ok(args.includes('--memory=256m'));
  assert.ok(args.includes('--pids-limit=32'));
  assert.throws(() => buildDockerArgs('shell', 10000), /Unsupported runtime/);
});
