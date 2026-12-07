'use strict';
const crypto = require('node:crypto');

function manifestPayload(task) {
  if (!task || typeof task.id !== 'string' || typeof task.code !== 'string') {
    throw new TypeError('A claimed task with an ID and source code is required');
  }
  return {
    version: 1,
    taskId: task.id,
    workerId: task.workerId,
    runtime: task.runtime,
    codeSha256: crypto.createHash('sha256').update(task.code, 'utf8').digest('hex'),
    timeoutMs: task.timeoutMs,
    phase: task.phase,
    createdAt: task.createdAt,
    leaseUntil: task.leaseUntil
  };
}

function signTaskManifest(task, privateKey) {
  const payload = manifestPayload(task);
  const signature = crypto.sign(null, Buffer.from(JSON.stringify(payload)), privateKey).toString('base64');
  return { payload, signature, algorithm: 'Ed25519' };
}

function verifyTaskManifest(task, manifest, publicKey) {
  try {
    if (!manifest || manifest.algorithm !== 'Ed25519' || typeof manifest.signature !== 'string') return false;
    const expected = manifestPayload(task);
    if (JSON.stringify(expected) !== JSON.stringify(manifest.payload)) return false;
    const signature = Buffer.from(manifest.signature, 'base64');
    if (!signature.length) return false;
    return crypto.verify(null, Buffer.from(JSON.stringify(expected)), publicKey, signature);
  } catch {
    return false;
  }
}

module.exports = { manifestPayload, signTaskManifest, verifyTaskManifest };
