(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OpenRAGMeshProtocol = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  const VERSION = 1;
  const MAX_TTL = 8;
  const MAX_PATH = MAX_TTL + 1;
  const MAX_PAYLOAD_BYTES = 16 * 1024;
  const MAX_AGE_MS = 30 * 60 * 1000;
  const NODE_ID_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

  function validNodeId(value) {
    return typeof value === 'string' && NODE_ID_PATTERN.test(value);
  }
  function byteLength(value) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(value).length;
    return Buffer.byteLength(value, 'utf8');
  }
  function randomId() {
    if (root.crypto && typeof root.crypto.randomUUID === 'function') return root.crypto.randomUUID();
    if (typeof require === 'function') return require('node:crypto').randomUUID();
    throw new Error('A cryptographically secure randomUUID implementation is required');
  }
  function createEnvelope(input) {
    const now = Number(input && input.now) || Date.now();
    const origin = input && input.origin;
    const destination = input && input.destination || '*';
    const kind = input && input.kind || 'message';
    const payload = input && input.payload;
    const ttl = input && input.ttl === undefined ? MAX_TTL : Number(input.ttl);
    if (!validNodeId(origin)) throw new TypeError('A valid origin node ID is required');
    if (destination !== '*' && !validNodeId(destination)) throw new TypeError('Invalid destination node ID');
    if (typeof kind !== 'string' || !/^[a-z][a-z0-9._-]{0,39}$/i.test(kind)) throw new TypeError('Invalid envelope kind');
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new TypeError('Payload must be an object');
    if (!Number.isInteger(ttl) || ttl < 1 || ttl > MAX_TTL) throw new TypeError('TTL must be between 1 and ' + MAX_TTL);
    const serialized = JSON.stringify(payload);
    if (byteLength(serialized) > MAX_PAYLOAD_BYTES) throw new RangeError('Payload exceeds ' + MAX_PAYLOAD_BYTES + ' bytes');
    const id = input.id || randomId();
    if (typeof id !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(id)) throw new TypeError('Invalid envelope ID');
    return {
      version: VERSION,
      id,
      origin,
      destination,
      kind,
      payload,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + MAX_AGE_MS).toISOString(),
      ttl,
      hops: 0,
      path: [origin]
    };
  }
  function validateEnvelope(envelope, now = Date.now()) {
    try {
      if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) return { ok: false, reason: 'not-an-object' };
      if (envelope.version !== VERSION) return { ok: false, reason: 'unsupported-version' };
      if (typeof envelope.id !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(envelope.id)) return { ok: false, reason: 'invalid-id' };
      if (!validNodeId(envelope.origin)) return { ok: false, reason: 'invalid-origin' };
      if (envelope.destination !== '*' && !validNodeId(envelope.destination)) return { ok: false, reason: 'invalid-destination' };
      if (typeof envelope.kind !== 'string' || !/^[a-z][a-z0-9._-]{0,39}$/i.test(envelope.kind)) return { ok: false, reason: 'invalid-kind' };
      if (!envelope.payload || typeof envelope.payload !== 'object' || Array.isArray(envelope.payload)) return { ok: false, reason: 'invalid-payload' };
      if (byteLength(JSON.stringify(envelope.payload)) > MAX_PAYLOAD_BYTES) return { ok: false, reason: 'payload-too-large' };
      if (!Number.isInteger(envelope.ttl) || envelope.ttl < 0 || envelope.ttl > MAX_TTL) return { ok: false, reason: 'invalid-ttl' };
      if (!Number.isInteger(envelope.hops) || envelope.hops < 0 || envelope.hops > MAX_TTL) return { ok: false, reason: 'invalid-hops' };
      if (envelope.ttl + envelope.hops > MAX_TTL) return { ok: false, reason: 'hop-budget-exceeded' };
      if (!Array.isArray(envelope.path) || envelope.path.length !== envelope.hops + 1 || envelope.path.length > MAX_PATH) return { ok: false, reason: 'invalid-path-length' };
      if (envelope.path[0] !== envelope.origin || envelope.path.some(id => !validNodeId(id)) || new Set(envelope.path).size !== envelope.path.length) return { ok: false, reason: 'invalid-path' };
      const created = Date.parse(envelope.createdAt), expires = Date.parse(envelope.expiresAt);
      if (!Number.isFinite(created) || !Number.isFinite(expires) || expires <= now || created > now + 5 * 60 * 1000 || expires <= created || expires - created > MAX_AGE_MS) return { ok: false, reason: 'expired-or-invalid-time' };
      return { ok: true, reason: null };
    } catch {
      return { ok: false, reason: 'malformed-envelope' };
    }
  }
  function shouldDeliver(envelope, nodeId) {
    return envelope.destination === '*' || envelope.destination === nodeId;
  }
  function matchesPreviousHop(envelope, peerId) {
    return Boolean(envelope && Array.isArray(envelope.path) && envelope.path[envelope.path.length - 1] === peerId);
  }
  function forwardEnvelope(envelope, nodeId, now = Date.now()) {
    const valid = validateEnvelope(envelope, now);
    if (!valid.ok || !validNodeId(nodeId) || envelope.path.includes(nodeId) || envelope.destination === nodeId || envelope.ttl <= 1 || envelope.hops >= MAX_TTL) return null;
    return {
      ...envelope,
      ttl: envelope.ttl - 1,
      hops: envelope.hops + 1,
      path: [...envelope.path, nodeId]
    };
  }
  return Object.freeze({
    VERSION, MAX_TTL, MAX_PATH, MAX_PAYLOAD_BYTES, MAX_AGE_MS,
    validNodeId, createEnvelope, validateEnvelope, shouldDeliver, matchesPreviousHop, forwardEnvelope
  });
});
