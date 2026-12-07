'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { io: clientIo } = require('socket.io-client');
const { createApplication, safeEqual, cleanText, clampNumber, makePublicMetrics } = require('../server');

test('safeEqual compares equal strings and rejects different values', () => {
  assert.equal(safeEqual('a'.repeat(32), 'a'.repeat(32)), true);
  assert.equal(safeEqual('a'.repeat(32), 'b'.repeat(32)), false);
  assert.equal(safeEqual('short', 'short'), true);
  assert.equal(safeEqual(null, 'x'), false);
});

test('cleanText strips markup delimiters and control characters and limits length', () => {
  assert.equal(cleanText('<node>\u0000safe</node>'), 'nodesafe/node');
  assert.equal(cleanText('abcdef', 3), 'abc');
  assert.equal(cleanText(123), '');
});

test('clampNumber bounds numeric input and falls back for invalid input', () => {
  assert.equal(clampNumber(120, 0, 100), 100);
  assert.equal(clampNumber(-5, 0, 100), 0);
  assert.equal(clampNumber('not-a-number', 0, 100, 7), 7);
});

test('public metrics expose aggregate node data without socket ids or runtime payloads', () => {
  const metrics = makePublicMetrics(new Map([['private-socket-id', {
    id: 'node-1', country: 'Egypt', cpuUsage: 20, trust: 0, busy: false,
    socketId: 'private-socket-id', runtimes: [{ type: 'javascript' }]
  }]]), 0, 0);
  assert.equal(metrics.activeNodes, 1);
  assert.equal(metrics.mapData[0].id, 'node-1');
  assert.equal(Object.hasOwn(metrics.mapData[0], 'socketId'), false);
  assert.equal(Object.hasOwn(metrics.mapData[0], 'runtimes'), false);
});

test('Socket.IO rejects invalid role tokens and rejects workload execution in safe mode', async t => {
  process.env.OPENRAG_GUEST_TOKEN = 'g'.repeat(48);
  process.env.OPENRAG_WORKER_TOKEN = 'w'.repeat(48);
  process.env.OPENRAG_DEVELOPER_TOKEN = 'd'.repeat(48);
  process.env.ALLOWED_ORIGINS = 'http://localhost';
  const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openrag-security-'));
  const pair = crypto.generateKeyPairSync('ed25519');
  process.env.OPENRAG_MANIFEST_PRIVATE_KEY_FILE = path.join(keyDir, 'manifest-private.pem');
  fs.writeFileSync(process.env.OPENRAG_MANIFEST_PRIVATE_KEY_FILE, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const runtime = createApplication();
  await new Promise(resolve => runtime.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await runtime.close();
    fs.rmSync(keyDir, { recursive: true, force: true });
  });
  const address = runtime.server.address();
  const url = 'http://127.0.0.1:' + address.port;

  const invalid = clientIo(url, { auth: { role: 'developer', token: 'invalid' }, reconnection: false, timeout: 2000 });
  const [authError] = await once(invalid, 'connect_error');
  assert.match(authError.message, /Unauthorized/);
  invalid.close();

  const developer = clientIo(url, {
    auth: { role: 'developer', token: process.env.OPENRAG_DEVELOPER_TOKEN },
    reconnection: false,
    timeout: 2000
  });
  await once(developer, 'connect');
  const rejected = once(developer, 'JOB_REJECTED');
  developer.emit('JOB_CREATE', { data: 'return process.env', runtime: 'javascript' });
  const [response] = await rejected;
  assert.match(response.reason, /POST \/api\/jobs/);
  developer.close();
});


test('worker identity enrollment pins a key and consumes coordinator challenges once', async t => {
  const prior = {
    guest: process.env.OPENRAG_GUEST_TOKEN,
    worker: process.env.OPENRAG_WORKER_TOKEN,
    developer: process.env.OPENRAG_DEVELOPER_TOKEN,
    workerMap: process.env.OPENRAG_WORKER_TOKENS,
    origins: process.env.ALLOWED_ORIGINS,
    manifest: process.env.OPENRAG_MANIFEST_PRIVATE_KEY_FILE,
    state: process.env.OPENRAG_STATE_FILE,
    identities: process.env.OPENRAG_WORKER_IDENTITIES_FILE
  };
  const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openrag-identity-enrollment-'));
  const coordinatorKeys = crypto.generateKeyPairSync('ed25519');
  const workerKeys = crypto.generateKeyPairSync('ed25519');
  const workerToken = 'worker-token-' + crypto.randomBytes(32).toString('hex');
  process.env.OPENRAG_GUEST_TOKEN = 'g'.repeat(48);
  process.env.OPENRAG_WORKER_TOKEN = 'w'.repeat(48);
  process.env.OPENRAG_DEVELOPER_TOKEN = 'd'.repeat(48);
  process.env.OPENRAG_WORKER_TOKENS = JSON.stringify({ 'worker-enroll-1': workerToken });
  process.env.ALLOWED_ORIGINS = 'http://localhost';
  process.env.OPENRAG_MANIFEST_PRIVATE_KEY_FILE = path.join(keyDir, 'manifest-private.pem');
  process.env.OPENRAG_STATE_FILE = path.join(keyDir, 'tasks.json');
  process.env.OPENRAG_WORKER_IDENTITIES_FILE = path.join(keyDir, 'identities.json');
  fs.writeFileSync(process.env.OPENRAG_MANIFEST_PRIVATE_KEY_FILE,
    coordinatorKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const runtime = createApplication();
  await new Promise(resolve => runtime.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await runtime.close();
    fs.rmSync(keyDir, { recursive: true, force: true });
    for (const [key, value] of Object.entries({
      OPENRAG_GUEST_TOKEN: prior.guest,
      OPENRAG_WORKER_TOKEN: prior.worker,
      OPENRAG_DEVELOPER_TOKEN: prior.developer,
      OPENRAG_WORKER_TOKENS: prior.workerMap,
      ALLOWED_ORIGINS: prior.origins,
      OPENRAG_MANIFEST_PRIVATE_KEY_FILE: prior.manifest,
      OPENRAG_STATE_FILE: prior.state,
      OPENRAG_WORKER_IDENTITIES_FILE: prior.identities
    })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  const url = 'http://127.0.0.1:' + runtime.server.address().port;
  const headers = { authorization: 'Bearer ' + workerToken, 'content-type': 'application/json' };
  const publicKey = workerKeys.publicKey.export({ type: 'spki', format: 'pem' });
  const challengeResponse = await fetch(url + '/api/worker/identity/challenge', {
    method: 'POST', headers, body: JSON.stringify({ workerId: 'worker-enroll-1', publicKey })
  });
  assert.equal(challengeResponse.status, 201);
  const challenge = await challengeResponse.json();
  const { createWorkerIdentityProof } = require('../lib/worker-identity');
  const proof = createWorkerIdentityProof({
    workerId: 'worker-enroll-1', challenge: challenge.challenge,
    privateKey: workerKeys.privateKey, peerId: null
  });
  const verifyResponse = await fetch(url + '/api/worker/identity/verify', {
    method: 'POST', headers,
    body: JSON.stringify({ workerId: 'worker-enroll-1', challengeId: challenge.challengeId, proof })
  });
  assert.equal(verifyResponse.status, 200);
  const verified = await verifyResponse.json();
  assert.equal(verified.ok, true);
  assert.equal(runtime.identityStore.get('worker-enroll-1').fingerprint, verified.fingerprint);

  const heartbeatBody = { workerId: 'worker-enroll-1', cpuUsage: 12, memoryUsage: 30 };
  const unsignedHeartbeat = await fetch(url + '/api/worker/heartbeat', {
    method: 'POST', headers, body: JSON.stringify(heartbeatBody)
  });
  assert.equal(unsignedHeartbeat.status, 401);

  const { createWorkerRequestAuth } = require('../lib/worker-request-auth');
  const signedHeaders = {
    ...headers,
    ...createWorkerRequestAuth({
      privateKey: workerKeys.privateKey, workerId: 'worker-enroll-1',
      method: 'POST', path: '/api/worker/heartbeat', body: heartbeatBody
    })
  };
  const signedHeartbeat = await fetch(url + '/api/worker/heartbeat', {
    method: 'POST', headers: signedHeaders, body: JSON.stringify(heartbeatBody)
  });
  assert.equal(signedHeartbeat.status, 200);
  const replayedHeartbeat = await fetch(url + '/api/worker/heartbeat', {
    method: 'POST', headers: signedHeaders, body: JSON.stringify(heartbeatBody)
  });
  assert.equal(replayedHeartbeat.status, 409);

  const { WorkerIdentityStore } = require('../lib/worker-identity-store');
  const reloadedIdentityStore = new WorkerIdentityStore(process.env.OPENRAG_WORKER_IDENTITIES_FILE);
  assert.equal(await reloadedIdentityStore.consumeNonce('worker-enroll-1',
    signedHeaders['x-openrag-worker-nonce']), false);

  const replayBody = { workerId: 'worker-enroll-1', challengeId: challenge.challengeId, proof };
  const replayHeaders = {
    ...headers,
    ...createWorkerRequestAuth({
      privateKey: workerKeys.privateKey, workerId: 'worker-enroll-1',
      method: 'POST', path: '/api/worker/identity/verify', body: replayBody
    })
  };
  const replay = await fetch(url + '/api/worker/identity/verify', {
    method: 'POST', headers: replayHeaders, body: JSON.stringify(replayBody)
  });
  assert.equal(replay.status, 409);

  const replacement = crypto.generateKeyPairSync('ed25519');
  const replacementBody = {
    workerId: 'worker-enroll-1',
    publicKey: replacement.publicKey.export({ type: 'spki', format: 'pem' })
  };
  const replacementHeaders = {
    ...headers,
    ...createWorkerRequestAuth({
      privateKey: workerKeys.privateKey, workerId: 'worker-enroll-1',
      method: 'POST', path: '/api/worker/identity/challenge', body: replacementBody
    })
  };
  const conflict = await fetch(url + '/api/worker/identity/challenge', {
    method: 'POST', headers: replacementHeaders, body: JSON.stringify(replacementBody)
  });
  assert.equal(conflict.status, 409);
  assert.equal(runtime.identityStore.list().length, 1);
});
