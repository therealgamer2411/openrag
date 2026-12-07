'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Mesh = require('../persistence-lab/mesh-protocol');

const NOW = Date.parse('2026-12-07T10:00:00.000Z');

test('creates a bounded broadcast envelope with an origin route', () => {
  const envelope = Mesh.createEnvelope({
    origin: 'node-a', kind: 'text', payload: { text: 'hello mesh' }, now: NOW, id: 'message-1'
  });
  assert.equal(Mesh.validateEnvelope(envelope, NOW).ok, true);
  assert.equal(envelope.ttl, Mesh.MAX_TTL);
  assert.equal(envelope.hops, 0);
  assert.deepEqual(envelope.path, ['node-a']);
  assert.equal(Mesh.shouldDeliver(envelope, 'node-z'), true);
});

test('forwards an envelope with a decreasing TTL and a growing loop-safe route', () => {
  const first = Mesh.createEnvelope({ origin: 'node-a', payload: { text: 'hop test' }, now: NOW, id: 'message-2' });
  const second = Mesh.forwardEnvelope(first, 'node-b', NOW);
  assert.equal(second.ttl, first.ttl - 1);
  assert.equal(second.hops, first.hops + 1);
  assert.deepEqual(second.path, ['node-a', 'node-b']);
  assert.equal(Mesh.matchesPreviousHop(second, 'node-b'), true);
  assert.equal(Mesh.matchesPreviousHop(second, 'node-a'), false);
  assert.equal(Mesh.validateEnvelope(second, NOW).ok, true);
});

test('does not forward back to a node already present in the route', () => {
  const first = Mesh.createEnvelope({ origin: 'node-a', payload: { text: 'loop' }, now: NOW, id: 'message-3' });
  const second = Mesh.forwardEnvelope(first, 'node-b', NOW);
  assert.equal(Mesh.forwardEnvelope(second, 'node-a', NOW), null);
  assert.equal(Mesh.forwardEnvelope(second, 'node-b', NOW), null);
});

test('stops forwarding at the hop limit while still allowing final-hop delivery', () => {
  let envelope = Mesh.createEnvelope({ origin: 'node-a', payload: { text: 'ttl' }, now: NOW, id: 'message-4', ttl: 2 });
  envelope = Mesh.forwardEnvelope(envelope, 'node-b', NOW);
  assert.equal(envelope.ttl, 1);
  assert.equal(Mesh.forwardEnvelope(envelope, 'node-c', NOW), null);
  const addressed = { ...envelope, destination: 'node-c' };
  assert.equal(Mesh.shouldDeliver(addressed, 'node-c'), true);
});

test('rejects oversized payloads, invalid IDs, malformed routes, and expired envelopes', () => {
  assert.throws(() => Mesh.createEnvelope({ origin: 'bad id', payload: { text: 'x' }, now: NOW }), /origin/);
  assert.throws(() => Mesh.createEnvelope({ origin: 'node-a', payload: { text: 'x'.repeat(17000) }, now: NOW }), /Payload exceeds/);
  const valid = Mesh.createEnvelope({ origin: 'node-a', payload: { text: 'safe' }, now: NOW, id: 'message-5' });
  assert.equal(Mesh.validateEnvelope({ ...valid, ttl: 7, path: ['node-a', 'node-a'], hops: 1 }, NOW).reason, 'invalid-path');
  assert.equal(Mesh.validateEnvelope({ ...valid, ttl: 8, hops: 1 }, NOW).reason, 'hop-budget-exceeded');
  assert.equal(Mesh.validateEnvelope(valid, NOW + Mesh.MAX_AGE_MS + 1).reason, 'expired-or-invalid-time');
});
