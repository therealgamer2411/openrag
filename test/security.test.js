'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { safeEqual, cleanText, clampNumber, makePublicMetrics } = require('../server');

test('safeEqual compares equal strings and rejects different values', () => {
  assert.equal(safeEqual('a'.repeat(32), 'a'.repeat(32)), true);
  assert.equal(safeEqual('a'.repeat(32), 'b'.repeat(32)), false);
  assert.equal(safeEqual('short', 'short'), true);
  assert.equal(safeEqual(null, 'x'), false);
});

test('cleanText strips markup delimiters and control characters and limits length', () => {
  assert.equal(cleanText('<node>\u0000safe</node>'), 'nodesafe');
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
