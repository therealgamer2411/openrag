'use strict';
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const IMAGES = Object.freeze({ javascript: 'node:22-alpine', python: 'python:3.12-alpine' });
const MAX_OUTPUT_BYTES = 32 * 1024;

function buildDockerArgs(runtime, timeoutMs, cidfile) {
  if (!Object.hasOwn(IMAGES, runtime)) throw new Error('Unsupported runtime');
  const command = runtime === 'javascript' ? ['node', '-'] : ['python', '-'];
  const args = [
    'run', '--rm', '-i', '--network=none',
    '--memory=256m', '--memory-swap=256m', '--cpus=0.50',
    '--pids-limit=32', '--read-only',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m',
    '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--user=65534:65534',
    '--ulimit', 'nofile=64:64', '--ulimit', 'fsize=1048576:1048576'
  ];
  if (cidfile) args.push('--cidfile', cidfile);
  return [...args, IMAGES[runtime], ...command];
}

function executeInDocker({ runtime, code, timeoutMs = 10_000, dockerBinary = 'docker' }) {
  return new Promise((resolve, reject) => {
    const cidfile = path.join(os.tmpdir(), 'openrag-' + crypto.randomUUID() + '.cid');
    let args;
    try { args = buildDockerArgs(runtime, timeoutMs, cidfile); } catch (error) { reject(error); return; }
    const child = spawn(dockerBinary, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = Buffer.alloc(0), stderr = Buffer.alloc(0), settled = false, timedOut = false;
    let timer, forceTimer;
    const append = (prior, chunk) => Buffer.concat([prior, chunk]).subarray(0, MAX_OUTPUT_BYTES);
    const cleanupCidfile = () => { try { fs.unlinkSync(cidfile); } catch {} };
    const killContainer = () => new Promise(resolveKill => {
      let id = '';
      try { id = fs.readFileSync(cidfile, 'utf8').trim(); } catch {}
      if (!id) { cleanupCidfile(); return resolveKill(); }
      execFile(dockerBinary, ['kill', id], { timeout: 5000, windowsHide: true }, () => {
        cleanupCidfile();
        resolveKill();
      });
    });
    const done = (error, value) => {
      if (settled) return;
      settled = true; clearTimeout(timer); clearTimeout(forceTimer); cleanupCidfile();
      if (error) reject(error); else resolve(value);
    };
    child.stdout.on('data', chunk => { stdout = append(stdout, chunk); });
    child.stderr.on('data', chunk => { stderr = append(stderr, chunk); });
    child.on('error', error => done(new Error('Docker could not start: ' + error.message)));
    child.on('close', async codeValue => {
      if (timedOut) {
        await killContainer();
        return done(null, { ok: false, exitCode: null, stdout: stdout.toString('utf8'), stderr: 'Execution timed out and the container was terminated.' });
      }
      cleanupCidfile();
      done(null, { ok: codeValue === 0, exitCode: codeValue, stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8') });
    });
    timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      forceTimer = setTimeout(() => child.kill('SIGKILL'), 1000);
    }, Math.max(1000, Math.min(Number(timeoutMs) || 10_000, 15_000)));
    child.stdin.on('error', () => {});
    child.stdin.end(code);
  });
}
module.exports = { IMAGES, buildDockerArgs, executeInDocker };
