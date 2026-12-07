'use strict';

require('dotenv').config();
const express = require('express');
const fs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const cors = require('cors');
const { Server } = require('socket.io');
const { TaskStore } = require('./lib/task-store');
const { signTaskManifest } = require('./lib/task-manifest');
const { WorkerIdentityStore } = require('./lib/worker-identity-store');
const { WorkerCapabilityStore, normalizeWorkerCapabilities } = require('./lib/worker-capability-store');
const {
  createWorkerIdentityChallenge, publicKeyFingerprint, verifyWorkerIdentityProof
} = require('./lib/worker-identity');
const { verifyWorkerRequestAuth } = require('./lib/worker-request-auth');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_PAYLOAD_BYTES = 128 * 1024;
const MAX_NODES = Number(process.env.MAX_NODES || 500);
const MAX_JOBS_PER_MINUTE = Number(process.env.MAX_JOBS_PER_MINUTE || 10);
const MAX_CONNECTIONS_PER_IP = Number(process.env.MAX_CONNECTIONS_PER_IP || 8);
const MAX_TASKS = Number(process.env.MAX_TASKS || 1000);
const HEARTBEAT_TIMEOUT_MS = 60_000;
function getAllowedOrigins() { return (process.env.ALLOWED_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean); }
function getRoleTokens() {
  return {
    guest: process.env.OPENRAG_GUEST_TOKEN,
    worker: process.env.OPENRAG_WORKER_TOKEN,
    developer: process.env.OPENRAG_DEVELOPER_TOKEN
  };
}
function getWorkerTokenMap() {
  const raw = process.env.OPENRAG_WORKER_TOKENS;
  if (!raw) return null;
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error('OPENRAG_WORKER_TOKENS must be a valid JSON object'); }
  if (!validObject(parsed) || !Object.keys(parsed).length) throw new Error('OPENRAG_WORKER_TOKENS must be a non-empty JSON object');
  for (const [workerId, token] of Object.entries(parsed)) {
    if (!/^[A-Za-z0-9._-]{1,80}$/.test(workerId) || typeof token !== 'string' || token.length < 32 || token === 'SET_ME') {
      throw new Error('Each OPENRAG_WORKER_TOKENS entry needs a safe worker ID and a unique 32+ character token');
    }
  }
  return parsed;
}
const RUNTIMES = new Set(['javascript', 'python']);

function validateConfiguration() {
  const ROLE_TOKENS = getRoleTokens();
  const workerTokenMap = getWorkerTokenMap();
  const ALLOWED_ORIGINS = getAllowedOrigins();
  const requiredTokens = ROLE_TOKENS;
  const missing = Object.entries(requiredTokens).filter(([, value]) => !value || value.length < 32 || value === 'SET_ME').map(([key]) => key);
  if (missing.length) throw new Error('Missing role tokens (minimum 32 characters): ' + missing.join(', '));
  const credentialValues = [...Object.values(requiredTokens), ...(workerTokenMap ? Object.values(workerTokenMap) : [])];
  if (new Set(credentialValues).size !== credentialValues.length) throw new Error('Each role and worker must use a different token.');
  if (!ALLOWED_ORIGINS.length || ALLOWED_ORIGINS.includes('*')) throw new Error('ALLOWED_ORIGINS must contain exact HTTP(S) origins; wildcard and empty values are not allowed');
  for (const origin of ALLOWED_ORIGINS) {
    let parsed;
    try { parsed = new URL(origin); } catch { throw new Error('Invalid ALLOWED_ORIGINS entry: ' + origin); }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin || parsed.username || parsed.password) throw new Error('ALLOWED_ORIGINS entries must be exact HTTP(S) origins without paths or credentials');
  }
  if (!Number.isInteger(MAX_NODES) || MAX_NODES < 1 || MAX_NODES > 10000) throw new Error('MAX_NODES must be 1..10000');
  if (!Number.isInteger(MAX_JOBS_PER_MINUTE) || MAX_JOBS_PER_MINUTE < 1 || MAX_JOBS_PER_MINUTE > 600) throw new Error('MAX_JOBS_PER_MINUTE must be 1..600');
  if (!Number.isInteger(MAX_CONNECTIONS_PER_IP) || MAX_CONNECTIONS_PER_IP < 1 || MAX_CONNECTIONS_PER_IP > 100) throw new Error('MAX_CONNECTIONS_PER_IP must be 1..100');
  if (!Number.isInteger(MAX_TASKS) || MAX_TASKS < 10 || MAX_TASKS > 10000) throw new Error('MAX_TASKS must be 10..10000');
}
function loadManifestPrivateKey(filePath = process.env.OPENRAG_MANIFEST_PRIVATE_KEY_FILE) {
  if (!filePath) throw new Error('Set OPENRAG_MANIFEST_PRIVATE_KEY_FILE; generate the Ed25519 key pair with npm run keys:generate');
  let key;
  try { key = crypto.createPrivateKey(fs.readFileSync(filePath, 'utf8')); }
  catch (error) { throw new Error('Cannot load task-manifest private key: ' + error.message); }
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Task-manifest signing key must be Ed25519');
  return key;
}
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const aa = Buffer.from(a), bb = Buffer.from(b);
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function validObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function cleanText(value, max = 80) {
  return typeof value === 'string' ? value.replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max) : '';
}
function clampNumber(value, min, max, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
function makePublicMetrics(nodes, queueLength, assigned) {
  const list = Array.from(nodes.values());
  return {
    activeNodes: list.length, realQueue: queueLength,
    avgTrust: list.length ? Math.round(list.reduce((s, n) => s + n.trust, 0) / list.length) : 0,
    stats: { countries: new Set(list.map(n => n.country)).size, todayJobs: assigned,
      availableCapacity: list.filter(n => !n.busy).length, onlineWorkers: list.length,
      offlineWorkers: 0, rewardPool: 0 },
    mapData: list.map(n => ({ id: n.id, country: n.country, cpu: n.cpuUsage, ram: n.memoryUsage, trust: n.trust, online: true, busy: Boolean(n.busy), type: 'worker' }))
  };
}
function bearer(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : '';
}

function createApplication(options = {}) {
  validateConfiguration();
  const manifestPrivateKey = options.manifestPrivateKey || loadManifestPrivateKey();
  const ALLOWED_ORIGINS = getAllowedOrigins();
  const app = express();
  const server = http.createServer(app);
  const store = options.store || new TaskStore(process.env.OPENRAG_STATE_FILE || path.join(__dirname, 'data', 'openrag-state.json'), {
    maxTasks: MAX_TASKS,
    verificationQuorum: 2,
    verificationMaxAttempts: 3
  });
  const identityStore = options.identityStore || new WorkerIdentityStore(
    process.env.OPENRAG_WORKER_IDENTITIES_FILE || path.join(__dirname, 'data', 'worker-identities.json')
  );
  const capabilityStore = options.capabilityStore || new WorkerCapabilityStore(
    process.env.OPENRAG_WORKER_CAPABILITIES_FILE || path.join(__dirname, 'data', 'worker-capabilities.json')
  );
  const identityChallenges = new Map();
  const identityChallengeWindows = new Map();
  const IDENTITY_CHALLENGE_TTL_MS = 60_000;
  const MAX_IDENTITY_CHALLENGES = 10_000;
  const serverCors = (origin, callback) => {
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    return callback(new Error('Origin not allowed'));
  };
  const io = new Server(server, {
    maxHttpBufferSize: MAX_PAYLOAD_BYTES, pingTimeout: 20000, pingInterval: 25000,
    cors: { origin: serverCors, methods: ['GET', 'POST'] },
    allowRequest(req, callback) { const origin = req.headers.origin; callback(null, !origin || ALLOWED_ORIGINS.includes(origin)); }
  });
  app.disable('x-powered-by');
  app.use(cors({ origin: serverCors, methods: ['GET', 'POST'], optionsSuccessStatus: 204 }));
  app.use(express.json({ limit: MAX_PAYLOAD_BYTES, strict: true }));
  const nodes = new Map(), workerAgents = new Map(), connectionCounts = new Map(), eventLog = [], rateWindows = new Map(), apiRateWindows = new Map();
  let assignedJobs = 0;
  function apiJobRateLimit(req, res, next) {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    for (const [ip, times] of apiRateWindows) {
      const valid = times.filter(ts => now - ts < 60000);
      if (valid.length) apiRateWindows.set(ip, valid); else apiRateWindows.delete(ip);
    }
    const recent = (apiRateWindows.get(key) || []).filter(ts => now - ts < 60000);
    if (recent.length >= MAX_JOBS_PER_MINUTE) return res.status(429).json({ error: 'Job submission rate limit exceeded' });
    recent.push(now); apiRateWindows.set(key, recent); next();
  }
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.get('/health', (_req, res) => res.status(200).json({
    status: 'ok', execution: 'docker-worker',
    queue: store.count('queued'), verifying: store.count('verifying'),
    running: store.count('running'), verificationFailed: store.count('verification_failed')
  }));
  app.get('/api/jobs', requireRole('developer'), (_req, res) => res.json({ jobs: store.list(100) }));
  app.get('/api/workers/capabilities', requireRole('developer'), (_req, res) => {
    res.json({ workers: capabilityStore.list() });
  });
  app.post('/api/jobs', requireRole('developer'), apiJobRateLimit, async (req, res, next) => {
    try {
      const body = req.body;
      if (!validObject(body) || !RUNTIMES.has(body.runtime) || typeof body.code !== 'string' || !body.code.trim() || Buffer.byteLength(body.code, 'utf8') > 64 * 1024) {
        return res.status(400).json({ error: 'Provide runtime javascript|python and non-empty code up to 64 KiB.' });
      }
      const task = await store.create({ runtime: body.runtime, code: body.code, timeoutMs: clampNumber(body.timeoutMs, 1000, 15000, 10000) });
      res.status(202).json({ task });
    } catch (error) { next(error); }
  });
  app.get('/api/jobs/:id', requireRole('developer'), (req, res) => {
    const task = store.get(cleanText(req.params.id, 80));
    if (!task) return res.status(404).json({ error: 'Task not found' });
    res.json({ task });
  });
  app.post('/api/worker/identity/challenge', requireWorker, (req, res) => {
    const workerId = cleanText(req.body && req.body.workerId, 80);
    const workerTokens = getWorkerTokenMap();
    if (!workerTokens || !Object.hasOwn(workerTokens, workerId)) {
      return res.status(503).json({ error: 'Identity enrollment requires a unique OPENRAG_WORKER_TOKENS entry for this worker.' });
    }
    const rawPublicKey = req.body && req.body.publicKey;
    if (typeof rawPublicKey !== 'string' || rawPublicKey.length > 4096) {
      return res.status(400).json({ error: 'A PEM-encoded Ed25519 public key is required.' });
    }
    let publicKey, fingerprint;
    try {
      publicKey = crypto.createPublicKey(rawPublicKey);
      if (publicKey.asymmetricKeyType !== 'ed25519' || publicKey.type !== 'public') throw new Error('Expected Ed25519 public key');
      fingerprint = publicKeyFingerprint(publicKey);
    } catch {
      return res.status(400).json({ error: 'Invalid Ed25519 public key.' });
    }
    const pinned = identityStore.get(workerId);
    if (pinned && pinned.fingerprint !== fingerprint) {
      return res.status(409).json({ error: 'Worker identity key conflict. Explicit key rotation is required.' });
    }
    const now = Date.now();
    const recent = (identityChallengeWindows.get(workerId) || []).filter(ts => now - ts < 60_000);
    if (recent.length >= 5) return res.status(429).json({ error: 'Identity challenge rate limit exceeded.' });
    recent.push(now);
    identityChallengeWindows.set(workerId, recent);
    for (const [id, item] of identityChallenges) if (item.expiresAt <= now) identityChallenges.delete(id);
    if (identityChallenges.size >= MAX_IDENTITY_CHALLENGES) {
      return res.status(503).json({ error: 'Identity challenge capacity reached.' });
    }
    const challengeId = crypto.randomUUID();
    const challenge = createWorkerIdentityChallenge();
    identityChallenges.set(challengeId, {
      workerId, challenge, publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
      fingerprint, expiresAt: now + IDENTITY_CHALLENGE_TTL_MS
    });
    res.status(201).json({ challengeId, challenge, expiresAt: new Date(now + IDENTITY_CHALLENGE_TTL_MS).toISOString() });
  });
  app.post('/api/worker/identity/verify', requireWorker, async (req, res, next) => {
    try {
      const body = req.body || {};
      const workerId = cleanText(body.workerId, 80);
      const challengeId = cleanText(body.challengeId, 80);
      const pending = identityChallenges.get(challengeId);
      if (!pending || pending.workerId !== workerId) {
        return res.status(409).json({ error: 'Identity challenge is missing, expired, or already consumed.' });
      }
      // Consume synchronously before any asynchronous persistence to prevent replay races.
      identityChallenges.delete(challengeId);
      if (pending.expiresAt <= Date.now()) {
        return res.status(409).json({ error: 'Identity challenge expired.' });
      }
      const verification = verifyWorkerIdentityProof(body.proof, {
        publicKey: pending.publicKey,
        expectedChallenge: pending.challenge,
        expectedWorkerId: workerId,
        expectedPeerId: null
      });
      if (!verification.ok || verification.publicKeyFingerprint !== pending.fingerprint) {
        return res.status(401).json({ error: 'Worker identity proof is invalid.' });
      }
      const existing = identityStore.get(workerId);
      if (existing && existing.fingerprint !== pending.fingerprint) {
        return res.status(409).json({ error: 'Worker identity key conflict. Explicit key rotation is required.' });
      }
      const identity = await identityStore.register({
        workerId, publicKey: pending.publicKey,
        fingerprint: pending.fingerprint, now: new Date().toISOString()
      });
      res.json({
        ok: true, workerId: identity.workerId,
        fingerprint: identity.fingerprint,
        registeredAt: identity.registeredAt,
        lastVerifiedAt: identity.lastVerifiedAt
      });
    } catch (error) {
      if (error.code === 'IDENTITY_KEY_CONFLICT') return res.status(409).json({ error: error.message });
      next(error);
    }
  });
  app.post('/api/worker/heartbeat', requireWorker, async (req, res, next) => {
    try {
      const workerId = cleanText(req.body && req.body.workerId, 80);
      if (!workerId) return res.status(400).json({ error: 'workerId is required' });
      if (!workerAgents.has(workerId) && workerAgents.size >= MAX_NODES) return res.status(429).json({ error: 'Worker capacity reached' });
      const id = 'agent-' + crypto.createHash('sha256').update(workerId).digest('hex').slice(0, 16);
      const prior = workerAgents.get(workerId) || { id, country: 'Unknown', trust: 0, busy: false, busyUntil: null };
      if (prior.busy && prior.busyUntil && Date.now() >= prior.busyUntil) { prior.busy = false; prior.busyUntil = null; }
      prior.cpuUsage = clampNumber(req.body.cpuUsage, 0, 100, prior.cpuUsage || 0);
      prior.memoryUsage = clampNumber(req.body.memoryUsage, 0, 100, prior.memoryUsage || 0);
      prior.lastSeen = Date.now();
      let capabilityDigest = null;
      if (req.body.capabilities !== undefined) {
        const identity = identityStore.get(workerId);
        const capabilities = normalizeWorkerCapabilities(req.body.capabilities, {
          identityVerified: Boolean(identity), now: prior.lastSeen
        });
        const record = await capabilityStore.register(workerId, capabilities);
        capabilityDigest = record.capabilities.digest;
        prior.capabilityDigest = capabilityDigest;
      } else {
        const existing = capabilityStore.get(workerId);
        capabilityDigest = existing ? existing.capabilities.digest : null;
      }
      workerAgents.set(workerId, prior);
      res.json({ ok: true, nodeId: id, capabilityDigest });
    } catch (error) {
      if (error instanceof TypeError) return res.status(400).json({ error: error.message });
      next(error);
    }
  });
  app.post('/api/worker/claim', requireWorker, async (req, res, next) => {
    try {
      const workerId = cleanText(req.body && req.body.workerId, 80);
      if (!workerId) return res.status(400).json({ error: 'workerId is required' });
      const agent = workerAgents.get(workerId);
      if (!agent || Date.now() - agent.lastSeen > HEARTBEAT_TIMEOUT_MS) return res.status(403).json({ error: 'Worker must register with a recent heartbeat before claiming tasks' });
      if (agent.busy) return res.status(409).json({ error: 'Worker already holds an active task lease' });
      // Reserve the worker synchronously before awaiting disk persistence so
      // overlapping claim requests cannot lease multiple tasks to one agent.
      agent.busy = true;
      agent.busyUntil = Date.now() + (store.leaseMs || 60_000);
      agent.lastSeen = Date.now();
      try {
        const task = await store.claim(workerId);
        if (!task) { agent.busy = false; agent.busyUntil = null; }
        const manifest = task ? signTaskManifest(task, manifestPrivateKey) : null;
        res.json({ task, manifest });
      } catch (error) {
        agent.busy = false;
        agent.busyUntil = null;
        throw error;
      }
    } catch (error) { next(error); }
  });
  app.post('/api/worker/complete', requireWorker, async (req, res, next) => {
    try {
      const body = req.body || {};
      const workerId = cleanText(body.workerId, 80), taskId = cleanText(body.taskId, 80);
      if (!workerId || !taskId || !validObject(body.result) || Number(body.result.exitCode) !== 0) return res.status(400).json({ error: 'Invalid completion payload; successful exitCode 0 is required' });
      if (!workerAgents.has(workerId)) return res.status(403).json({ error: 'Worker is not registered' });
      const stdout = typeof body.result.stdout === 'string' ? body.result.stdout.slice(0, 32768) : '';
      const stderr = typeof body.result.stderr === 'string' ? body.result.stderr.slice(0, 32768) : '';
      const result = { stdout, stderr, exitCode: clampNumber(body.result.exitCode, 0, 255, 0) };
      const task = await store.finish(taskId, workerId, result);
      if (!task) return res.status(409).json({ error: 'Task lease is invalid, expired, already submitted by this worker, or already completed' });
      const agent = workerAgents.get(workerId); if (agent) { agent.busy = false; agent.busyUntil = null; }
      if (task.status === 'completed') assignedJobs += 1;
      res.json({ task });
    } catch (error) { next(error); }
  });
  app.post('/api/worker/fail', requireWorker, async (req, res, next) => {
    try {
      const body = req.body || {};
      const workerId = cleanText(body.workerId, 80);
      if (!workerAgents.has(workerId)) return res.status(403).json({ error: 'Worker is not registered' });
      const task = await store.fail(cleanText(body.taskId, 80), workerId, cleanText(body.error, 2000));
      if (!task) return res.status(409).json({ error: 'Task lease is invalid or expired' });
      const agent = workerAgents.get(workerId); if (agent) { agent.busy = false; agent.busyUntil = null; }
      res.json({ task });
    } catch (error) { next(error); }
  });
  app.use(express.static(path.join(__dirname, 'public'), { dotfiles: 'deny', index: 'index.html' }));
  app.use((error, _req, res, _next) => {
    const status = error.status || (error.type === 'entity.too.large' ? 413 : 500);
    res.status(status).json({ error: status >= 500 ? 'Internal server error' : error.message });
  });
  function requireRole(role) {
    return (req, res, next) => {
      if (!safeEqual(bearer(req), getRoleTokens()[role])) return res.status(401).json({ error: 'Unauthorized' });
      next();
    };
  }
  async function requireWorker(req, res, next) {
    const workerId = cleanText(req.body && req.body.workerId, 80);
    const workerTokenMap = getWorkerTokenMap();
    const expectedToken = workerTokenMap ? workerTokenMap[workerId] : getRoleTokens().worker;
    if (!safeEqual(bearer(req), expectedToken)) return res.status(401).json({ error: 'Unauthorized' });
    const identity = identityStore.get(workerId);
    if (!identity) return next();
    const proof = verifyWorkerRequestAuth({
      headers: req.headers, publicKey: identity.publicKey,
      workerId, method: req.method, path: req.path, body: req.body
    });
    if (!proof.ok) return res.status(401).json({ error: 'A valid signed worker request is required.', reason: proof.reason });
    try {
      const consumed = await identityStore.consumeNonce(workerId, proof.nonce);
      if (!consumed) return res.status(409).json({ error: 'Worker request nonce was already used.' });
      next();
    } catch (error) { next(error); }
  }

  function emitEvent(type, severity, payload = {}) {
    const event = { id: crypto.randomBytes(6).toString('hex'), type, severity, timestamp: new Date().toISOString(), ...payload };
    eventLog.unshift(event); if (eventLog.length > 200) eventLog.length = 200;
    io.emit('GRID_EVENT', event);
  }
  function rateAllowed(socketId) {
    const now = Date.now(), prior = rateWindows.get(socketId) || [], fresh = prior.filter(t => now - t < 60000);
    if (fresh.length >= MAX_JOBS_PER_MINUTE) { rateWindows.set(socketId, fresh); return false; }
    fresh.push(now); rateWindows.set(socketId, fresh); return true;
  }
  function sendMetrics(target) {
    const queued = store.count('queued');
    const allNodes = new Map([...nodes, ...[...workerAgents].map(([key, value]) => [key, value])]);
    target.emit('DASHBOARD_METRICS', makePublicMetrics(allNodes, queued, assignedJobs));
  }
  io.use((socket, next) => {
    const auth = socket.handshake.auth || {}, role = auth.role;
    const tokens = getRoleTokens();
    if (!Object.hasOwn(tokens, role) || !safeEqual(auth.token, tokens[role])) return next(new Error('Unauthorized: valid role token required'));
    const remoteAddress = socket.handshake.address || 'unknown', count = connectionCounts.get(remoteAddress) || 0;
    if (count >= MAX_CONNECTIONS_PER_IP) return next(new Error('Connection limit reached'));
    connectionCounts.set(remoteAddress, count + 1);
    socket.data.remoteAddress = remoteAddress; socket.data.role = role; next();
  });
  io.on('connection', socket => {
    socket.on('DASHBOARD_INIT', () => {
      if (socket.data.role !== 'guest') return socket.emit('ACTION_REJECTED', { reason: 'Guest role required' });
      sendMetrics(socket); socket.emit('GRID_HISTORY', eventLog.slice(0, 50));
    });
    socket.on('NODE_REGISTER', payload => {
      if (socket.data.role !== 'worker') return socket.emit('ACTION_REJECTED', { reason: 'Worker role required' });
      if (!validObject(payload) || (nodes.size >= MAX_NODES && !nodes.has(socket.id))) return socket.emit('ACTION_REJECTED', { reason: 'Invalid registration or node capacity reached' });
      const caps = validObject(payload.capabilities) ? payload.capabilities : {};
      const node = { id: 'node-' + crypto.randomBytes(8).toString('hex'),
        country: cleanText(payload.geo && (payload.geo.country || payload.geo.physicalCountry), 48) || 'Unknown',
        cpu: clampNumber(caps.cpu, 1, 256, 1), cpuUsage: 0, memoryUsage: 0, trust: 0,
        busy: false, lastSeen: Date.now(), socketId: socket.id };
      nodes.set(socket.id, node); socket.data.nodeId = node.id;
      socket.emit('NODE_REGISTERED', { federationId: node.id });
      emitEvent('NODE_REGISTERED', 'SUCCESS', { nodeId: node.id, country: node.country });
      sendMetrics(io);
    });
    socket.on('NODE_HEARTBEAT', telemetry => {
      const node = nodes.get(socket.id);
      if (socket.data.role !== 'worker' || !node || !validObject(telemetry)) return;
      node.cpuUsage = clampNumber(telemetry.cpuUsage, 0, 100, node.cpuUsage);
      node.memoryUsage = clampNumber(telemetry.memoryUsage, 0, 100, node.memoryUsage);
      node.lastSeen = Date.now();
    });
    socket.on('JOB_CREATE', payload => {
      if (socket.data.role !== 'developer') return socket.emit('ACTION_REJECTED', { reason: 'Developer role required' });
      if (!rateAllowed(socket.id)) return socket.emit('ACTION_REJECTED', { reason: 'Rate limit exceeded' });
      socket.emit('JOB_REJECTED', { reason: 'Use the authenticated POST /api/jobs endpoint to submit work.' });
    });
    socket.on('JOB_COMPLETE', () => socket.emit('ACTION_REJECTED', { reason: 'Results are accepted only through the leased worker API' }));
    socket.on('disconnect', () => {
      const node = nodes.get(socket.id);
      if (node) { nodes.delete(socket.id); emitEvent('NODE_DISCONNECTED', 'INFO', { nodeId: node.id }); sendMetrics(io); }
      rateWindows.delete(socket.id);
      const address = socket.data.remoteAddress;
      if (address) { const remaining = Math.max(0, (connectionCounts.get(address) || 1) - 1); if (remaining) connectionCounts.set(address, remaining); else connectionCounts.delete(address); }
    });
  });
  const metricsTimer = setInterval(() => {
    const now = Date.now();
    for (const [workerId, agent] of workerAgents) if (now - agent.lastSeen > HEARTBEAT_TIMEOUT_MS) workerAgents.delete(workerId);
    for (const [socketId, node] of nodes) if (now - node.lastSeen > HEARTBEAT_TIMEOUT_MS) {
      nodes.delete(socketId); io.to(socketId).emit('NODE_EXPIRED'); emitEvent('NODE_EXPIRED', 'WARNING', { nodeId: node.id });
    }
    sendMetrics(io);
  }, 5000);
  metricsTimer.unref();
  return { app, server, io, nodes, store, identityStore, close: () => new Promise(resolve => {
    clearInterval(metricsTimer); io.close(() => resolve());
  }) };
}

if (require.main === module) {
  const runtime = createApplication();
  runtime.server.listen(PORT, HOST, () => {
    console.log('OpenRAG coordinator listening on ' + HOST + ':' + PORT);
    console.log('Execution: isolated Docker worker agents; state: durable JSON store');
  });
}
module.exports = { createApplication, safeEqual, cleanText, clampNumber, makePublicMetrics, validateConfiguration };
