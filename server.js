'use strict';

require('dotenv').config();
const express = require('express');
const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const cors = require('cors');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_PAYLOAD_BYTES = 16 * 1024;
const MAX_NODES = Number(process.env.MAX_NODES || 500);
const MAX_JOBS_PER_MINUTE = Number(process.env.MAX_JOBS_PER_MINUTE || 10);
const MAX_CONNECTIONS_PER_IP = Number(process.env.MAX_CONNECTIONS_PER_IP || 8);
const HEARTBEAT_TIMEOUT_MS = 60_000;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean);
const ROLE_TOKENS = {
  guest: process.env.OPENRAG_GUEST_TOKEN,
  worker: process.env.OPENRAG_WORKER_TOKEN,
  developer: process.env.OPENRAG_DEVELOPER_TOKEN
};

function validateConfiguration() {
  const missing = Object.entries(ROLE_TOKENS).filter(([, value]) => !value || value.length < 32).map(([key]) => key);
  if (missing.length) {
    throw new Error('Missing role tokens (minimum 32 characters): ' + missing.join(', ') +
      '. Configure OPENRAG_GUEST_TOKEN, OPENRAG_WORKER_TOKEN and OPENRAG_DEVELOPER_TOKEN.');
  }
  if (new Set(Object.values(ROLE_TOKENS)).size !== Object.keys(ROLE_TOKENS).length) {
    throw new Error('Each role must use a different token.');
  }
  if (!ALLOWED_ORIGINS.length || ALLOWED_ORIGINS.includes('*')) throw new Error('ALLOWED_ORIGINS must contain exact HTTP(S) origins; wildcard and empty values are not allowed');
  for (const origin of ALLOWED_ORIGINS) {
    let parsed;
    try { parsed = new URL(origin); } catch { throw new Error('Invalid ALLOWED_ORIGINS entry: ' + origin); }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin || parsed.username || parsed.password) {
      throw new Error('ALLOWED_ORIGINS entries must be exact HTTP(S) origins without paths or credentials');
    }
  }
  if (!Number.isInteger(MAX_NODES) || MAX_NODES < 1 || MAX_NODES > 10000) throw new Error('MAX_NODES must be 1..10000');
  if (!Number.isInteger(MAX_JOBS_PER_MINUTE) || MAX_JOBS_PER_MINUTE < 1 || MAX_JOBS_PER_MINUTE > 600) throw new Error('MAX_JOBS_PER_MINUTE must be 1..600');
  if (!Number.isInteger(MAX_CONNECTIONS_PER_IP) || MAX_CONNECTIONS_PER_IP < 1 || MAX_CONNECTIONS_PER_IP > 100) throw new Error('MAX_CONNECTIONS_PER_IP must be 1..100');
}
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function validObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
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
    activeNodes: list.length,
    realQueue: queueLength,
    avgTrust: list.length ? Math.round(list.reduce((s, n) => s + n.trust, 0) / list.length) : 0,
    stats: {
      countries: new Set(list.map(n => n.country)).size,
      todayJobs: assigned,
      availableCapacity: list.filter(n => !n.busy).length,
      onlineWorkers: list.length,
      offlineWorkers: 0,
      rewardPool: 0
    },
    mapData: list.map(n => ({ id: n.id, country: n.country, cpu: n.cpuUsage, trust: n.trust, online: true }))
  };
}

function createApplication() {
  validateConfiguration();
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    maxHttpBufferSize: MAX_PAYLOAD_BYTES,
    pingTimeout: 20000,
    pingInterval: 25000,
    cors: {
      origin(origin, callback) {
        if (!origin || ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
        return callback(new Error('Origin not allowed'));
      },
      methods: ['GET', 'POST']
    },
    allowRequest(req, callback) {
      const origin = req.headers.origin;
      callback(null, !origin || ALLOWED_ORIGINS.includes(origin));
    }
  });

  app.disable('x-powered-by');
  app.use(cors({
    origin(origin, callback) {
      if (!origin || ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
      return callback(new Error('Origin not allowed'));
    },
    methods: ['GET', 'POST'],
    optionsSuccessStatus: 204
  }));
  app.use(express.json({ limit: '16kb', strict: true }));
  app.get('/health', (_req, res) => res.status(200).json({ status: 'ok', execution: 'disabled' }));
  app.use(express.static(path.join(__dirname, 'public'), { dotfiles: 'deny', index: 'index.html' }));

  const nodes = new Map();
  const connectionCounts = new Map();
  const eventLog = [];
  const rateWindows = new Map();
  let assignedJobs = 0;

  function emitEvent(type, severity, payload = {}) {
    const event = { id: crypto.randomBytes(6).toString('hex'), type, severity, timestamp: new Date().toISOString(), ...payload };
    eventLog.unshift(event);
    if (eventLog.length > 200) eventLog.length = 200;
    io.emit('GRID_EVENT', event);
  }
  function rateAllowed(socketId) {
    const now = Date.now();
    const prior = rateWindows.get(socketId) || [];
    const fresh = prior.filter(t => now - t < 60_000);
    if (fresh.length >= MAX_JOBS_PER_MINUTE) {
      rateWindows.set(socketId, fresh);
      return false;
    }
    fresh.push(now);
    rateWindows.set(socketId, fresh);
    return true;
  }
  function sendMetrics(target) {
    target.emit('DASHBOARD_METRICS', makePublicMetrics(nodes, 0, assignedJobs));
  }

  io.use((socket, next) => {
    const auth = socket.handshake.auth || {};
    const role = auth.role;
    if (!Object.hasOwn(ROLE_TOKENS, role) || !safeEqual(auth.token, ROLE_TOKENS[role])) {
      return next(new Error('Unauthorized: valid role token required'));
    }
    const remoteAddress = socket.handshake.address || 'unknown';
    const currentConnections = connectionCounts.get(remoteAddress) || 0;
    if (currentConnections >= MAX_CONNECTIONS_PER_IP) return next(new Error('Connection limit reached'));
    connectionCounts.set(remoteAddress, currentConnections + 1);
    socket.data.remoteAddress = remoteAddress;
    socket.data.role = role;
    next();
  });

  io.on('connection', socket => {
    socket.on('DASHBOARD_INIT', () => {
      if (socket.data.role !== 'guest') return socket.emit('ACTION_REJECTED', { reason: 'Guest role required' });
      sendMetrics(socket);
      socket.emit('GRID_HISTORY', eventLog.slice(0, 50));
    });

    socket.on('NODE_REGISTER', payload => {
      if (socket.data.role !== 'worker') return socket.emit('ACTION_REJECTED', { reason: 'Worker role required' });
      if (!validObject(payload) || nodes.size >= MAX_NODES) return socket.emit('ACTION_REJECTED', { reason: 'Invalid registration or node capacity reached' });
      const caps = validObject(payload.capabilities) ? payload.capabilities : {};
      const node = {
        id: 'node-' + crypto.randomBytes(8).toString('hex'),
        country: cleanText(payload.geo && (payload.geo.country || payload.geo.physicalCountry), 48) || 'Unknown',
        cpu: clampNumber(caps.cpu, 1, 256, 1),
        runtimes: Array.isArray(payload.runtimes) ? payload.runtimes.filter(r => validObject(r) && ['python', 'javascript'].includes(r.type)).slice(0, 4).map(r => ({ type: r.type, version: cleanText(r.version, 20) })) : [],
        cpuUsage: 0,
        memoryUsage: 0,
        trust: 0,
        busy: false,
        lastSeen: Date.now(),
        socketId: socket.id
      };
      nodes.set(socket.id, node);
      socket.data.nodeId = node.id;
      socket.emit('NODE_REGISTERED', { federationId: node.id });
      socket.emit('BALANCE_UPDATE', { balance: 0 });
      emitEvent('NODE_REGISTERED', 'SUCCESS', { nodeId: node.id, country: node.country });
      sendMetrics(io);
    });

    socket.on('NODE_HEARTBEAT', telemetry => {
      if (socket.data.role !== 'worker') return;
      const node = nodes.get(socket.id);
      if (!node || !validObject(telemetry)) return;
      node.cpuUsage = clampNumber(telemetry.cpuUsage, 0, 100, node.cpuUsage);
      node.memoryUsage = clampNumber(telemetry.memoryUsage, 0, 100, node.memoryUsage);
      node.lastSeen = Date.now();
    });

    socket.on('JOB_CREATE', payload => {
      if (socket.data.role !== 'developer') return socket.emit('ACTION_REJECTED', { reason: 'Developer role required' });
      if (!rateAllowed(socket.id)) return socket.emit('ACTION_REJECTED', { reason: 'Rate limit exceeded' });
      if (!validObject(payload) || typeof payload.data !== 'string' || payload.data.length > 8000) {
        return socket.emit('ACTION_REJECTED', { reason: 'Invalid job payload (maximum 8 KB)' });
      }
      // Execution is intentionally disabled until a separately isolated, authenticated runner exists.
      const jobId = 'job-' + crypto.randomBytes(12).toString('hex');
      socket.emit('JOB_REJECTED', {
        jobId,
        reason: 'Workload execution is disabled. Browser-side eval/Pyodide execution is not a security boundary. Configure a separately isolated runner before enabling jobs.'
      });
      emitEvent('JOB_REJECTED', 'WARNING', { jobId, reason: 'No isolated execution runner configured' });
    });

    socket.on('JOB_COMPLETE', () => {
      socket.emit('ACTION_REJECTED', { reason: 'No active runner is configured; client-submitted results are not accepted' });
    });
    socket.on('JOB_HEARTBEAT', () => {
      socket.emit('ACTION_REJECTED', { reason: 'No active runner is configured' });
    });

    socket.on('disconnect', () => {
      const node = nodes.get(socket.id);
      if (node) {
        nodes.delete(socket.id);
        emitEvent('NODE_DISCONNECTED', 'INFO', { nodeId: node.id });
        sendMetrics(io);
      }
      rateWindows.delete(socket.id);
      const remoteAddress = socket.data.remoteAddress;
      if (remoteAddress) {
        const remaining = Math.max(0, (connectionCounts.get(remoteAddress) || 1) - 1);
        if (remaining) connectionCounts.set(remoteAddress, remaining);
        else connectionCounts.delete(remoteAddress);
      }
    });
  });

  const metricsTimer = setInterval(() => {
    const now = Date.now();
    for (const [socketId, node] of nodes) {
      if (now - node.lastSeen > HEARTBEAT_TIMEOUT_MS) {
        nodes.delete(socketId);
        io.to(socketId).emit('NODE_EXPIRED');
        emitEvent('NODE_EXPIRED', 'WARNING', { nodeId: node.id });
      }
    }
    sendMetrics(io);
  }, 5000);
  metricsTimer.unref();

  return { app, server, io, nodes, close: () => new Promise(resolve => {
    clearInterval(metricsTimer);
    io.close(() => resolve());
  }) };
}

if (require.main === module) {
  const runtime = createApplication();
  runtime.server.listen(PORT, HOST, () => {
    console.log('OpenRAG hardened coordinator listening on ' + HOST + ':' + PORT);
    console.log('Workload execution: DISABLED (isolated runner required)');
  });
}

module.exports = { createApplication, safeEqual, cleanText, clampNumber, makePublicMetrics };
