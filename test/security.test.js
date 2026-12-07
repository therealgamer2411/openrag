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
