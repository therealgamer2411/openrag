'use strict';

const crypto = require('node:crypto');
const { verifyTaskManifest } = require('./task-manifest');

const VERSION = 1;
const MAX_TTL = 8;
const MAX_LIFETIME_MS = 15 * 60 * 1000;
const MAX_CODE_BYTES = 64 * 1024;
const NODE_ID = /^[A-Za-z0-9._-]{1,100}$/;
const WORKER_ID = /^[A-Za-z0-9._-]{1,80}$/;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function canonicalize(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  if (isObject(value)) {
    return '{' + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ':' + canonicalize(value[key])
    ).join(',') + '}';
  }
  return JSON.stringify(value);
}

function validId(value, pattern = NODE_ID) {
  return typeof value === 'string' && pattern.test(value);
}

function asPrivateKey(value) {
  return value && value.type === 'private' && value.asymmetricKeyType
    ? value : crypto.createPrivateKey(value);
}

function asPublicKey(value) {
  return value && value.type === 'public' && value.asymmetricKeyType
    ? value : crypto.createPublicKey(value);
}

function copyTask(task) {
  if (!isObject(task) || typeof task.id !== 'string' || typeof task.code !== 'string') {
    throw new TypeError('A task with an ID and source code is required');
  }
  if (Buffer.byteLength(task.code, 'utf8') > MAX_CODE_BYTES) {
    throw new RangeError('Task source exceeds 64 KiB');
  }
  return {
    id: task.id, workerId: task.workerId, runtime: task.runtime,
    code: task.code, timeoutMs: task.timeoutMs, phase: task.phase,
    createdAt: task.createdAt, leaseUntil: task.leaseUntil
  };
}

function createTaskRelayEnvelope(options) {
  const input = options || {};
  const task = copyTask(input.task);
  const privateKey = asPrivateKey(input.privateKey);
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new TypeError('Coordinator relay signing key must be Ed25519');
  }
  const publicKey = crypto.createPublicKey(privateKey);
  if (!verifyTaskManifest(task, input.manifest, publicKey)) {
    throw new Error('Task manifest must be validly signed by this coordinator key');
  }
  const coordinatorId = input.coordinatorId;
  if (!validId(coordinatorId) || !validId(task.workerId, WORKER_ID)) {
    throw new TypeError('Valid coordinator and target worker IDs are required');
  }
  const now = Number.isFinite(input.now) ? input.now : Date.now();
  const requestedLifetimeMs = input.lifetimeMs === undefined ? 60_000 : input.lifetimeMs;
  const leaseUntilMs = typeof task.leaseUntil === 'number' ? task.leaseUntil : Date.parse(task.leaseUntil);
  const ttl = input.ttl === undefined ? MAX_TTL : input.ttl;
  if (!Number.isInteger(requestedLifetimeMs) || requestedLifetimeMs < 1000 || requestedLifetimeMs > MAX_LIFETIME_MS) {
    throw new RangeError('Relay ticket lifetime must be between 1 second and 15 minutes');
  }
  if (!Number.isFinite(leaseUntilMs) || leaseUntilMs <= now || requestedLifetimeMs > leaseUntilMs - now) {
    throw new RangeError('Relay ticket must expire no later than the active task lease');
  }
  const lifetimeMs = requestedLifetimeMs;
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > MAX_TTL) {
    throw new RangeError('Relay TTL must be between 1 and ' + MAX_TTL);
  }
  const ticketPayload = {
    version: VERSION, ticketId: crypto.randomUUID(), coordinatorId,
    targetWorkerId: task.workerId, taskId: task.id, manifest: input.manifest,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + lifetimeMs).toISOString()
  };
  const signature = crypto.sign(null, Buffer.from(canonicalize(ticketPayload), 'utf8'), privateKey).toString('base64');
  return {
    version: VERSION, task,
    ticket: { payload: ticketPayload, signature, algorithm: 'Ed25519' },
    route: { ttl, hops: 0, path: [coordinatorId] }
  };
}

function verifyTaskRelayEnvelope(envelope, publicKeyInput, options = {}) {
  try {
    if (!isObject(envelope) || envelope.version !== VERSION ||
        !isObject(envelope.task) || typeof envelope.task.code !== 'string' ||
        Buffer.byteLength(envelope.task.code, 'utf8') > MAX_CODE_BYTES || !isObject(envelope.ticket) ||
        !isObject(envelope.ticket.payload) || !isObject(envelope.route)) {
      return { ok: false, reason: 'malformed-envelope' };
    }
    const publicKey = asPublicKey(publicKeyInput);
    if (publicKey.asymmetricKeyType !== 'ed25519') return { ok: false, reason: 'invalid-coordinator-key' };
    const payload = envelope.ticket.payload;
    if (payload.version !== VERSION || !validId(payload.coordinatorId) ||
        !validId(payload.targetWorkerId, WORKER_ID) || typeof payload.taskId !== 'string' ||
        typeof payload.ticketId !== 'string' || envelope.ticket.algorithm !== 'Ed25519' ||
        typeof envelope.ticket.signature !== 'string') {
      return { ok: false, reason: 'invalid-ticket' };
    }
    const signature = Buffer.from(envelope.ticket.signature, 'base64');
    if (signature.length !== 64 || !crypto.verify(null, Buffer.from(canonicalize(payload), 'utf8'), publicKey, signature)) {
      return { ok: false, reason: 'invalid-ticket-signature' };
    }
    const now = Number.isFinite(options.now) ? options.now : Date.now();
    const issuedAt = Date.parse(payload.issuedAt), expiresAt = Date.parse(payload.expiresAt);
    if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) ||
        issuedAt > now + 60_000 || expiresAt <= now ||
        expiresAt <= issuedAt || expiresAt - issuedAt > MAX_LIFETIME_MS) {
      return { ok: false, reason: 'ticket-expired-or-invalid-time' };
    }
    if (payload.taskId !== envelope.task.id || payload.targetWorkerId !== envelope.task.workerId) {
      return { ok: false, reason: 'ticket-task-binding-mismatch' };
    }
    if (options.expectedWorkerId !== undefined && options.expectedWorkerId !== payload.targetWorkerId) {
      return { ok: false, reason: 'wrong-target-worker' };
    }
    if (!verifyTaskManifest(envelope.task, payload.manifest, publicKey)) {
      return { ok: false, reason: 'invalid-task-manifest' };
    }
    const route = envelope.route;
    if (!Number.isInteger(route.ttl) || route.ttl < 0 || route.ttl > MAX_TTL ||
        !Number.isInteger(route.hops) || route.hops < 0 || route.hops > MAX_TTL ||
        route.ttl + route.hops > MAX_TTL || !Array.isArray(route.path) ||
        route.path.length !== route.hops + 1 || route.path.length > MAX_TTL + 1 ||
        route.path[0] !== payload.coordinatorId ||
        route.path.some(id => !validId(id)) || new Set(route.path).size !== route.path.length) {
      return { ok: false, reason: 'invalid-relay-route' };
    }
    if (options.previousHopId !== undefined && route.path[route.path.length - 1] !== options.previousHopId) {
      return { ok: false, reason: 'previous-hop-mismatch' };
    }
    return { ok: true, reason: null, targetWorkerId: payload.targetWorkerId };
  } catch {
    return { ok: false, reason: 'malformed-envelope' };
  }
}

function forwardTaskRelayEnvelope(envelope, options) {
  const input = options || {};
  if (!validId(input.fromPeerId)) return null;
  const check = verifyTaskRelayEnvelope(envelope, input.publicKey, {
    now: input.now, previousHopId: input.fromPeerId
  });
  if (!check.ok || !validId(input.relayNodeId) ||
      envelope.route.path.includes(input.relayNodeId) ||
      input.relayNodeId === check.targetWorkerId ||
      envelope.route.ttl <= 1 || envelope.route.hops >= MAX_TTL) return null;
  return {
    ...envelope,
    route: {
      ttl: envelope.route.ttl - 1,
      hops: envelope.route.hops + 1,
      path: [...envelope.route.path, input.relayNodeId]
    }
  };
}

module.exports = {
  VERSION, MAX_TTL, MAX_LIFETIME_MS, canonicalize,
  createTaskRelayEnvelope, verifyTaskRelayEnvelope, forwardTaskRelayEnvelope
};
