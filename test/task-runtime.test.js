'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TaskStore } = require('../lib/task-store');
const { buildDockerArgs } = require('../lib/docker-executor');
const { createApplication } = require('../server');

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
  assert.ok(args.includes('--network=none'));
  assert.throws(() => buildDockerArgs('shell', 10000), /Unsupported runtime/);
});

test('HTTP API authenticates developers and leases work only to workers', async t => {
  const stateFile = tempState(t);
  process.env.OPENRAG_STATE_FILE = stateFile;
  process.env.OPENRAG_GUEST_TOKEN = 'g'.repeat(48);
  process.env.OPENRAG_WORKER_TOKEN = 's'.repeat(48);
  const deviceToken = 'w'.repeat(48);
  process.env.OPENRAG_WORKER_TOKENS = JSON.stringify({ 'test-worker': deviceToken });
  process.env.OPENRAG_DEVELOPER_TOKEN = 'd'.repeat(48);
  process.env.ALLOWED_ORIGINS = 'http://localhost';
  const runtime = createApplication();
  await new Promise(resolve => runtime.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await runtime.close(); });
  const base = 'http://127.0.0.1:' + runtime.server.address().port;
  const denied = await fetch(base + '/api/jobs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runtime: 'javascript', code: '1+1' }) });
  assert.equal(denied.status, 401);
  const createdResponse = await fetch(base + '/api/jobs', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.OPENRAG_DEVELOPER_TOKEN },
    body: JSON.stringify({ runtime: 'javascript', code: 'console.log(2+2)' })
  });
  assert.equal(createdResponse.status, 202);
  const created = (await createdResponse.json()).task;
  const secondResponse = await fetch(base + '/api/jobs', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.OPENRAG_DEVELOPER_TOKEN },
    body: JSON.stringify({ runtime: 'javascript', code: 'console.log(5+5)' })
  });
  assert.equal(secondResponse.status, 202);
  const secondTask = (await secondResponse.json()).task;
  const heartbeatResponse = await fetch(base + '/api/worker/heartbeat', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + deviceToken },
    body: JSON.stringify({ workerId: 'test-worker', cpuUsage: 5, memoryUsage: 20 })
  });
  assert.equal(heartbeatResponse.status, 200);
  const sharedTokenAttempt = await fetch(base + '/api/worker/claim', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.OPENRAG_WORKER_TOKEN },
    body: JSON.stringify({ workerId: 'test-worker' })
  });
  assert.equal(sharedTokenAttempt.status, 401);
  const unregisteredHeartbeat = await fetch(base + '/api/worker/heartbeat', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + deviceToken },
    body: JSON.stringify({ workerId: 'unregistered-worker', cpuUsage: 5, memoryUsage: 20 })
  });
  assert.equal(unregisteredHeartbeat.status, 401);
  const claimRequest = () => fetch(base + '/api/worker/claim', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + deviceToken },
    body: JSON.stringify({ workerId: 'test-worker' })
  });
  const claimResponses = await Promise.all([claimRequest(), claimRequest()]);
  assert.deepEqual(claimResponses.map(response => response.status).sort(), [200, 409]);
  const acceptedClaim = claimResponses.find(response => response.status === 200);
  const claimed = (await acceptedClaim.json()).task;
  assert.equal(claimed.id, created.id);
  const completeResponse = await fetch(base + '/api/worker/complete', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + deviceToken },
    body: JSON.stringify({ workerId: 'test-worker', taskId: created.id, result: { stdout: '4', stderr: '', exitCode: 0 } })
  });
  assert.equal(completeResponse.status, 200);
  const nextClaimResponse = await claimRequest();
  assert.equal(nextClaimResponse.status, 200);
  const nextClaim = (await nextClaimResponse.json()).task;
  assert.equal(nextClaim.id, secondTask.id);
  const secondCompleteResponse = await fetch(base + '/api/worker/complete', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + deviceToken },
    body: JSON.stringify({ workerId: 'test-worker', taskId: secondTask.id, result: { stdout: '10', stderr: '', exitCode: 0 } })
  });
  assert.equal(secondCompleteResponse.status, 200);
  const finalResponse = await fetch(base + '/api/jobs/' + created.id, {
    headers: { authorization: 'Bearer ' + process.env.OPENRAG_DEVELOPER_TOKEN }
  });
  const finalTask = (await finalResponse.json()).task;
  assert.equal(finalTask.status, 'completed');
  assert.equal(finalTask.result.stdout, '4');
  assert.equal(finalTask.code, undefined);
});

test('expired worker leases are recovered and can be claimed by another worker', async t => {
  const store = new TaskStore(tempState(t), { leaseMs: 20 });
  const task = await store.create({ runtime: 'javascript', code: 'console.log("lease")' });
  const first = await store.claim('worker-expired');
  assert.equal(first.id, task.id);
  await new Promise(resolve => setTimeout(resolve, 35));
  const recovered = await store.claim('worker-replacement');
  assert.equal(recovered.id, task.id);
  assert.equal(recovered.workerId, 'worker-replacement');
  assert.equal(recovered.attempts, 2);
});

test('task retry budget terminates after three failed worker attempts', async t => {
  const store = new TaskStore(tempState(t), { leaseMs: 5000 });
  const task = await store.create({ runtime: 'python', code: 'print(1)' });
  for (let attempt = 1; attempt <= 3; attempt++) {
    const leased = await store.claim('worker-' + attempt);
    assert.equal(leased.attempts, attempt);
    const failed = await store.fail(task.id, 'worker-' + attempt, 'sandbox failed');
    if (attempt < 3) assert.equal(failed.status, 'queued');
    else assert.equal(failed.status, 'failed');
  }
  assert.equal(await store.claim('worker-final'), null);
});

test('a failed disk write does not poison later persistence attempts', async t => {
  const file = tempState(t);
  const store = new TaskStore(file);
  fs.mkdirSync(file);
  await assert.rejects(store.create({ runtime: 'javascript', code: 'console.log("first")' }));
  fs.rmSync(file, { recursive: true, force: true });
  const second = await store.create({ runtime: 'javascript', code: 'console.log("second")' });
  const persisted = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(persisted.tasks.length, 2);
  assert.ok(persisted.tasks.some(task => task.id === second.id));
});

test('parallel claims assign each queued task to only one worker', async t => {
  const store = new TaskStore(tempState(t));
  for (let index = 0; index < 5; index++) {
    await store.create({ runtime: 'javascript', code: 'console.log(' + index + ')' });
  }
  const claims = await Promise.all(Array.from({ length: 12 }, (_, index) => store.claim('worker-' + index)));
  const assigned = claims.filter(Boolean);
  assert.equal(assigned.length, 5);
  assert.equal(new Set(assigned.map(task => task.id)).size, 5);
});
