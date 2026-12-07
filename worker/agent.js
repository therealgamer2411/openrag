'use strict';
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { executeInDocker, IMAGES } = require('../lib/docker-executor');
const { verifyTaskManifest } = require('../lib/task-manifest');
const {
  createWorkerIdentityProof, publicKeyFingerprint
} = require('../lib/worker-identity');
const { createWorkerRequestAuth } = require('../lib/worker-request-auth');

const COORDINATOR_URL = process.env.OPENRAG_COORDINATOR_URL;
const WORKER_TOKEN = process.env.OPENRAG_WORKER_TOKEN;
const WORKER_ID = process.env.OPENRAG_WORKER_ID || os.hostname() + '-' + crypto.randomBytes(4).toString('hex');
const MANIFEST_PUBLIC_KEY_FILE = process.env.OPENRAG_MANIFEST_PUBLIC_KEY_FILE;
if (!MANIFEST_PUBLIC_KEY_FILE) throw new Error('Set OPENRAG_MANIFEST_PUBLIC_KEY_FILE to the coordinator Ed25519 public key.');
let MANIFEST_PUBLIC_KEY;
try { MANIFEST_PUBLIC_KEY = crypto.createPublicKey(fs.readFileSync(MANIFEST_PUBLIC_KEY_FILE, 'utf8')); }
catch (error) { throw new Error('Cannot load task-manifest public key: ' + error.message); }
if (MANIFEST_PUBLIC_KEY.asymmetricKeyType !== 'ed25519') throw new Error('Task-manifest verification key must be Ed25519.');
const POLL_MS = Math.max(500, Math.min(Number(process.env.OPENRAG_POLL_MS || 1500), 15000));
if (!COORDINATOR_URL || !WORKER_TOKEN || WORKER_TOKEN.length < 32) {
  throw new Error("Set OPENRAG_COORDINATOR_URL and the coordinator OPENRAG_WORKER_TOKEN (32+ characters).");
}
const base = new URL(COORDINATOR_URL);
if (base.protocol !== 'https:' && base.hostname !== 'localhost' && base.hostname !== '127.0.0.1') {
  throw new Error('Worker coordinator URL must use HTTPS except for localhost testing.');
}
let stopping = false;
let heartbeatTimer = null;
let workerIdentityPrivateKey = null;
async function api(path, body) {
  const requestBody = body || {};
  const headers = { authorization: 'Bearer ' + WORKER_TOKEN, 'content-type': 'application/json' };
  if (workerIdentityPrivateKey) Object.assign(headers, createWorkerRequestAuth({
    privateKey: workerIdentityPrivateKey, workerId: WORKER_ID,
    method: 'POST', path, body: requestBody
  }));
  const response = await fetch(new URL(path, base), {
    method: 'POST',
    headers,
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(20_000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Coordinator request failed: ' + response.status);
  return data;
}
function loadOrCreateIdentityPrivateKey() {
  const filePath = process.env.OPENRAG_WORKER_IDENTITY_KEY_FILE;
  if (!filePath) return null;
  try {
    const key = crypto.createPrivateKey(fs.readFileSync(filePath, 'utf8'));
    if (key.asymmetricKeyType !== 'ed25519' || key.type !== 'private') {
      throw new Error('Worker identity key must be an Ed25519 private key.');
    }
    try { fs.chmodSync(filePath, 0o600); } catch {}
    return key;
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Cannot load worker identity key: ' + error.message);
  }
  const pair = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(require('node:path').dirname(filePath), { recursive: true });
  const pem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' });
  try {
    fs.writeFileSync(filePath, pem, { mode: 0o600, flag: 'wx' });
    return pair.privateKey;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return crypto.createPrivateKey(fs.readFileSync(filePath, 'utf8'));
  }
}

async function enrollWorkerIdentity() {
  const privateKey = loadOrCreateIdentityPrivateKey();
  if (!privateKey) return;
  workerIdentityPrivateKey = privateKey;
  const publicKey = crypto.createPublicKey(privateKey);
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
  const challenge = await api('/api/worker/identity/challenge', {
    workerId: WORKER_ID, publicKey: publicKeyPem
  });
  const proof = createWorkerIdentityProof({
    workerId: WORKER_ID, challenge: challenge.challenge,
    privateKey, peerId: null
  });
  const result = await api('/api/worker/identity/verify', {
    workerId: WORKER_ID, challengeId: challenge.challengeId, proof
  });
  if (!result.ok || result.fingerprint !== publicKeyFingerprint(publicKey)) {
    throw new Error('Coordinator did not confirm the pinned worker identity.');
  }
  console.log('[OpenRAG worker] identity verified fingerprint=' + result.fingerprint);
}

async function main() {
  console.log('[OpenRAG worker] id=' + WORKER_ID + ' coordinator=' + base.origin);
  await enrollWorkerIdentity();
  const sendHeartbeat = () => api('/api/worker/heartbeat', {
    workerId: WORKER_ID,
    cpuUsage: Math.min(100, Math.round((os.loadavg()[0] / Math.max(os.cpus().length, 1)) * 100)),
    memoryUsage: Math.round(((os.totalmem() - os.freemem()) / os.totalmem()) * 100),
    capabilities: {
      schemaVersion: 1,
      executor: 'docker',
      runtimes: Object.entries(IMAGES).map(([name, image]) => ({ name, image })),
      host: {
        platform: os.platform(),
        arch: os.arch(),
        logicalCpus: os.cpus().length,
        memoryBytes: os.totalmem()
      }
    }
  }).then(result => {
    if (result.capabilityDigest) {
      console.log('[OpenRAG worker] capabilities registered digest=' + result.capabilityDigest);
    }
  }).catch(error => console.warn('[OpenRAG worker] heartbeat: ' + error.message));
  await sendHeartbeat();
  heartbeatTimer = setInterval(sendHeartbeat, 10000);
  while (!stopping) {
    try {
      const claim = await api('/api/worker/claim', { workerId: WORKER_ID });
      if (!claim.task) { await new Promise(r => setTimeout(r, POLL_MS)); continue; }
      const task = claim.task;
      if (!verifyTaskManifest(task, claim.manifest, MANIFEST_PUBLIC_KEY)) {
        await api('/api/worker/fail', { workerId: WORKER_ID, taskId: task.id, error: 'Task manifest signature or payload verification failed' });
        console.error('[OpenRAG worker] rejected invalid task manifest for ' + task.id);
        continue;
      }
      console.log('[OpenRAG worker] claimed ' + task.id + ' (' + task.runtime + ', ' + task.phase + ')');
      let result;
      try {
        result = await executeInDocker({ runtime: task.runtime, code: task.code, timeoutMs: task.timeoutMs });
      } catch (error) {
        await api('/api/worker/fail', { workerId: WORKER_ID, taskId: task.id, error: error.message });
        console.warn('[OpenRAG worker] sandbox launch failed for ' + task.id + ': ' + error.message);
        continue;
      }
      if (result.ok) {
        const completion = await api('/api/worker/complete', { workerId: WORKER_ID, taskId: task.id, result });
        if (completion.task.status === 'completed') {
          console.log('[OpenRAG worker] result independently verified for ' + task.id);
        } else {
          console.log('[OpenRAG worker] result submitted; awaiting an independent worker for ' + task.id);
        }
      } else {
        await api('/api/worker/fail', { workerId: WORKER_ID, taskId: task.id, error: result.stderr || 'Execution failed', retryable: result.exitCode !== null });
        console.warn('[OpenRAG worker] failed ' + task.id);
      }
    } catch (error) {
      console.error('[OpenRAG worker] ' + error.message);
      await new Promise(r => setTimeout(r, Math.min(POLL_MS * 3, 10000)));
    }
  }
}
process.on('SIGINT', () => { stopping = true; clearInterval(heartbeatTimer); });
process.on('SIGTERM', () => { stopping = true; clearInterval(heartbeatTimer); });
main().catch(error => { clearInterval(heartbeatTimer); console.error(error); process.exitCode = 1; });
