'use strict';

const fs = require('node:fs');
const path = require('node:path');

class WorkerIdentityStore {
  constructor(filePath) {
    this.filePath = filePath || path.join(process.cwd(), 'data', 'worker-identities.json');
    this.identities = new Map();
    this.sequence = Promise.resolve();
    this.load();
  }
  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.identities)) {
        throw new Error('Unsupported worker identity store format');
      }
      for (const entry of parsed.identities) {
        if (!entry || typeof entry.workerId !== 'string' ||
            typeof entry.publicKey !== 'string' ||
            typeof entry.fingerprint !== 'string' ||
            !/^[a-f0-9]{64}$/.test(entry.fingerprint)) {
          throw new Error('Invalid worker identity record');
        }
        if (!Array.isArray(entry.recentNonces)) entry.recentNonces = [];
        this.identities.set(entry.workerId, entry);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Cannot load worker identity store: ' + error.message);
    }
  }
  persist() {
    const run = () => {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = this.filePath + '.' + process.pid + '.' + require('node:crypto').randomBytes(6).toString('hex') + '.tmp';
      try {
        fs.writeFileSync(tmp, JSON.stringify({ version: 1, identities: [...this.identities.values()] }), {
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
    const entry = this.identities.get(workerId);
    return entry ? { ...entry } : null;
  }
  async register(input) {
    const prior = this.identities.get(input.workerId);
    if (prior && prior.fingerprint !== input.fingerprint) {
      const error = new Error('Worker identity key is already pinned; explicit key rotation is required');
      error.code = 'IDENTITY_KEY_CONFLICT';
      throw error;
    }
    const record = {
      workerId: input.workerId,
      publicKey: input.publicKey,
      fingerprint: input.fingerprint,
      registeredAt: prior ? prior.registeredAt : input.now,
      lastVerifiedAt: input.now,
      status: 'active',
      recentNonces: prior && Array.isArray(prior.recentNonces) ? prior.recentNonces : []
    };
    this.identities.set(input.workerId, record);
    try { await this.persist(); }
    catch (error) {
      if (prior) this.identities.set(input.workerId, prior);
      else this.identities.delete(input.workerId);
      throw error;
    }
    return { ...record };
  }
  async consumeNonce(workerId, nonce, now = Date.now()) {
    const prior = this.identities.get(workerId);
    if (!prior) return false;
    const cutoff = now - 60_000;
    const recent = (prior.recentNonces || []).filter(item =>
      item && typeof item.nonce === 'string' && Number.isFinite(item.at) && item.at > cutoff
    );
    if (recent.some(item => item.nonce === nonce)) return false;
    recent.push({ nonce, at: now });
    if (recent.length > 512) recent.splice(0, recent.length - 512);
    const updated = { ...prior, recentNonces: recent };
    this.identities.set(workerId, updated);
    try { await this.persist(); }
    catch (error) {
      if (this.identities.get(workerId) === updated) this.identities.set(workerId, prior);
      throw error;
    }
    return true;
  }
  list() {
    return [...this.identities.values()].map(({ workerId, fingerprint, registeredAt, lastVerifiedAt, status }) =>
      ({ workerId, fingerprint, registeredAt, lastVerifiedAt, status }));
  }
}
module.exports = { WorkerIdentityStore };
