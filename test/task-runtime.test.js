'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { verifyTaskManifest } = require('../lib/task-manifest');
const { TaskStore } = require('../lib/task-store');
const { buildDockerArgs } = require('../lib/docker-executor');
const { createApplication } = require('../server');

function tempState(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openrag-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'state.json');
}

function configureSigningKey(stateFile) {
  const pair = crypto.generateKeyPairSync('ed25519');
  const keyPath = path.join(path.dirname(stateFile), 'manifest-private.pem');
  fs.writeFileSync(keyPath, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  process.env.OPENRAG_MANIFEST_PRIVATE_KEY_FILE = keyPath;
  return pair.publicKey;
}

test('task results require matching output from a second worker before completion', async t => {
  const store = new TaskStore(tempState(t), { leaseMs: 5000 });
  const created = await store.create({ runtime: 'javascript', code: 'console.log(1)' });
  assert.equal(created.status, 'queued');
  const firstClaim = await store.claim('worker-a');
  assert.equal(firstClaim.id, created.id);
  assert.equal(firstClaim.phase, 'execute');
  assert.equal(firstClaim.code, 'console.log(1)');
  const pending = await store.finish(created.id, 'worker-a', { stdout: '1\\n', stderr: '', exitCode: 0 });
  assert.equal(pending.status, 'verifying');
  assert.equal(pending.result, null);
  assert.equal(pending.verification.status, 'awaiting-independent-result');
  assert.equal(await store.claim('worker-a'), null);
  const verifierClaim = await store.claim('worker-b');
  assert.equal(verifierClaim.id, created.id);
  assert.equal(verifierClaim.phase, 'verify');
  const completed = await store.finish(created.id, 'worker-b', { stdout: '1\\n', stderr: '', exitCode: 0 });
  assert.equal(completed.status, 'completed');
  assert.equal(completed.verification.status, 'verified');
  assert.deepEqual(completed.verifiedBy, ['worker-a', 'worker-b']);
  assert.equal(completed.result.digest.length, 64);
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

test('HTTP API requires two distinct worker credentials to verify a result', async t => {
  const stateFile = tempState(t);
  const manifestPublicKey = configureSigningKey(stateFile);
  process.env.OPENRAG_STATE_FILE = stateFile;
  process.env.OPENRAG_GUEST_TOKEN = 'g'.repeat(48);
  process.env.OPENRAG_WORKER_TOKEN = 's'.repeat(48);
  const deviceTokenA = 'w'.repeat(48), deviceTokenB = 'v'.repeat(48);
  process.env.OPENRAG_WORKER_TOKENS = JSON.stringify({
    'test-worker-a': deviceTokenA,
    'test-worker-b': deviceTokenB
  });
  process.env.OPENRAG_DEVELOPER_TOKEN = 'd'.repeat(48);
  process.env.ALLOWED_ORIGINS = 'http://localhost';
  const runtime = createApplication();
  await new Promise(resolve => runtime.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await runtime.close(); });
  const base = 'http://127.0.0.1:' + runtime.server.address().port;
  const denied = await fetch(base + '/api/jobs', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ runtime: 'javascript', code: '1+1' })
  });
  assert.equal(denied.status, 401);
  const createdResponse = await fetch(base + '/api/jobs', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.OPENRAG_DEVELOPER_TOKEN },
    body: JSON.stringify({ runtime: 'javascript', code: 'console.log(2+2)' })
  });
  assert.equal(createdResponse.status, 202);
  const created = (await createdResponse.json()).task;
  assert.equal(created.verification.required, 2);
  const heartbeat = (workerId, token) => fetch(base + '/api/worker/heartbeat', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({ workerId, cpuUsage: 5, memoryUsage: 20 })
  });
  assert.equal((await heartbeat('test-worker-a', deviceTokenA)).status, 200);
  assert.equal((await heartbeat('test-worker-b', deviceTokenB)).status, 200);
  const sharedTokenAttempt = await fetch(base + '/api/worker/claim', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.OPENRAG_WORKER_TOKEN },
    body: JSON.stringify({ workerId: 'test-worker-a' })
  });
  assert.equal(sharedTokenAttempt.status, 401);
  const unregisteredHeartbeat = await heartbeat('unregistered-worker', deviceTokenA);
  assert.equal(unregisteredHeartbeat.status, 401);
  const claim = (workerId, token) => fetch(base + '/api/worker/claim', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({ workerId })
  });
  const firstClaimResponse = await claim('test-worker-a', deviceTokenA);
  const firstClaimPayload = await firstClaimResponse.json();
  const firstClaim = firstClaimPayload.task;
  assert.equal(verifyTaskManifest(firstClaim, firstClaimPayload.manifest, manifestPublicKey), true);
  assert.equal(firstClaim.id, created.id);
  assert.equal(firstClaim.phase, 'execute');
  const firstCompletion = await fetch(base + '/api/worker/complete', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + deviceTokenA },
    body: JSON.stringify({ workerId: 'test-worker-a', taskId: created.id, result: { stdout: '4', stderr: '', exitCode: 0 } })
  });
  const pending = (await firstCompletion.json()).task;
  assert.equal(pending.status, 'verifying');
  assert.equal(pending.result, null);
  const sameWorkerClaim = await claim('test-worker-a', deviceTokenA);
  assert.equal((await sameWorkerClaim.json()).task, null);
  const secondClaimResponse = await claim('test-worker-b', deviceTokenB);
  const secondClaimPayload = await secondClaimResponse.json();
  const secondClaim = secondClaimPayload.task;
  assert.equal(verifyTaskManifest(secondClaim, secondClaimPayload.manifest, manifestPublicKey), true);
  assert.equal(secondClaim.id, created.id);
  assert.equal(secondClaim.phase, 'verify');
  const secondCompletion = await fetch(base + '/api/worker/complete', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + deviceTokenB },
    body: JSON.stringify({ workerId: 'test-worker-b', taskId: created.id, result: { stdout: '4', stderr: '', exitCode: 0 } })
  });
  const verified = (await secondCompletion.json()).task;
  assert.equal(verified.status, 'completed');
  assert.deepEqual(verified.verifiedBy, ['test-worker-a', 'test-worker-b']);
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


test('mismatched worker results require a third independent vote and fail without a majority', async t => {
  const store = new TaskStore(tempState(t), { leaseMs: 5000 });
  const task = await store.create({ runtime: 'javascript', code: 'console.log("stable")' });
  await store.claim('worker-a');
  assert.equal((await store.finish(task.id, 'worker-a', { stdout: 'A', exitCode: 0 })).status, 'verifying');
  const second = await store.claim('worker-b');
  assert.equal(second.phase, 'verify');
  assert.equal((await store.finish(task.id, 'worker-b', { stdout: 'B', exitCode: 0 })).status, 'verifying');
  const third = await store.claim('worker-c');
  assert.equal(third.phase, 'verify');
  const majority = await store.finish(task.id, 'worker-c', { stdout: 'A', exitCode: 0 });
  assert.equal(majority.status, 'completed');
  assert.deepEqual(majority.verifiedBy, ['worker-a', 'worker-c']);
});

test('three inconsistent results end in verification_failed without publishing output', async t => {
  const store = new TaskStore(tempState(t), { leaseMs: 5000 });
  const task = await store.create({ runtime: 'python', code: 'print("stable")' });
  await store.claim('worker-a');
  await store.finish(task.id, 'worker-a', { stdout: 'A', exitCode: 0 });
  await store.claim('worker-b');
  await store.finish(task.id, 'worker-b', { stdout: 'B', exitCode: 0 });
  await store.claim('worker-c');
  const failed = await store.finish(task.id, 'worker-c', { stdout: 'C', exitCode: 0 });
  assert.equal(failed.status, 'verification_failed');
  assert.equal(failed.result, null);
  assert.equal(failed.verification.status, 'mismatch');
});

test('verification worker failures return a task to verification without reusing that worker', async t => {
  const store = new TaskStore(tempState(t), { leaseMs: 5000 });
  const task = await store.create({ runtime: 'javascript', code: 'console.log(1)' });
  await store.claim('worker-a');
  await store.finish(task.id, 'worker-a', { stdout: '1', exitCode: 0 });
  const verifier = await store.claim('worker-b');
  assert.equal(verifier.phase, 'verify');
  assert.equal((await store.fail(task.id, 'worker-b', 'temporary runtime error')).status, 'verifying');
  assert.equal(await store.claim('worker-b'), null);
  assert.equal((await store.claim('worker-c')).phase, 'verify');
});