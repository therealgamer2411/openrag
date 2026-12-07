'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SUPPORTED_RUNTIMES = Object.freeze({
  javascript: 'node:22-alpine',
  python: 'python:3.12-alpine'
});
const MAX_MEMORY_BYTES = 16 * 1024 ** 4;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeWorkerCapabilities(input, options = {}) {
  if (!isObject(input)) throw new TypeError('capabilities must be an object');
  if (input.schemaVersion !== 1) throw new TypeError('Unsupported capability schemaVersion');
  if (input.executor !== 'docker') throw new TypeError('Only the Docker executor is supported');

  if (!Array.isArray(input.runtimes) || input.runtimes.length < 1 || input.runtimes.length > 2) {
    throw new TypeError('runtimes must contain one or more supported runtime declarations');
  }
  const seen = new Set();
  const runtimes = [];
  for (const item of input.runtimes) {
    if (!isObject(item) || !Object.hasOwn(SUPPORTED_RUNTIMES, item.name)) {
      throw new TypeError('Unsupported runtime declaration');
    }
    const expectedImage = SUPPORTED_RUNTIMES[item.name];
    if (item.image !== expectedImage || seen.has(item.name)) {
      throw new TypeError('Runtime image mismatch or duplicate runtime');
    }
    seen.add(item.name);
    runtimes.push({ name: item.name, image: expectedImage });
  }
  runtimes.sort((a, b) => a.name.localeCompare(b.name));

  const host = input.host;
  if (!isObject(host) ||
      !['linux', 'darwin', 'win32', 'freebsd'].includes(host.platform) ||
      typeof host.arch !== 'string' || !/^[A-Za-z0-9._-]{1,32}$/.test(host.arch) ||
      !Number.isInteger(host.logicalCpus) || host.logicalCpus < 1 || host.logicalCpus > 1024 ||
      !Number.isSafeInteger(host.memoryBytes) || host.memoryBytes < 256 * 1024 ** 2 ||
      host.memoryBytes > MAX_MEMORY_BYTES) {
    throw new TypeError('Invalid host capability fields');
  }

  const canonical = {
    schemaVersion: 1,
    executor: 'docker',
    runtimes,
    host: {
      platform: host.platform,
      arch: host.arch,
      logicalCpus: host.logicalCpus,
      memoryBytes: host.memoryBytes
    }
  };
  const digest = crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  const identityVerified = options.identityVerified === true;
  return {
    ...canonical,
    digest,
    reportedAt: new Date(Number.isFinite(options.now) ? options.now : Date.now()).toISOString(),
    reportingTrust: identityVerified ? 'signed-worker-identity' : 'bearer-token-only',
    valuesAreSelfReported: true,
    hardwareAttested: false
  };
}

class WorkerCapabilityStore {
  constructor(filePath) {
    this.filePath = filePath || path.join(process.cwd(), 'data', 'worker-capabilities.json');
    this.records = new Map();
    this.sequence = Promise.resolve();
    this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.workers)) {
        throw new Error('Unsupported worker capability store format');
      }
      for (const entry of parsed.workers) {
        if (!entry || typeof entry.workerId !== 'string' ||
            !entry.capabilities || !/^[a-f0-9]{64}$/.test(entry.capabilities.digest || '')) {
          throw new Error('Invalid worker capability record');
        }
        this.records.set(entry.workerId, entry);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Cannot load worker capability store: ' + error.message);
    }
  }

  persist() {
    const run = () => {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = this.filePath + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
      try {
        fs.writeFileSync(tmp, JSON.stringify({ version: 1, workers: [...this.records.values()] }), {
          mode: 0o600, flag: 'wx'
        });
        fs.renameSync(tmp, this.filePath);
        try { fs.chmodSync(this.filePath, 0o600); } catch {}
      } finally {
        try { fs.unlinkSync(tmp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    };
    const next = this.sequence.catch(() => {}).then(run);
    this.sequence = next;
    return next;
  }

  get(workerId) {
    const entry = this.records.get(workerId);
    return entry ? JSON.parse(JSON.stringify(entry)) : null;
  }

  async register(workerId, capabilities) {
    if (typeof workerId !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(workerId)) {
      throw new TypeError('Invalid worker ID');
    }
    const prior = this.records.get(workerId);
    const record = { workerId, capabilities };
    this.records.set(workerId, record);
    try { await this.persist(); }
    catch (error) {
      if (prior) this.records.set(workerId, prior);
      else this.records.delete(workerId);
      throw error;
    }
    return this.get(workerId);
  }

  list() {
    return [...this.records.values()].map(entry => JSON.parse(JSON.stringify(entry)));
  }
}

module.exports = { SUPPORTED_RUNTIMES, normalizeWorkerCapabilities, WorkerCapabilityStore };
