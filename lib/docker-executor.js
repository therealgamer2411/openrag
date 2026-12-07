'use strict';
const { spawn } = require('node:child_process');

const IMAGES = Object.freeze({ javascript: 'node:22-alpine', python: 'python:3.12-alpine' });
const MAX_OUTPUT_BYTES = 32 * 1024;

function buildDockerArgs(runtime, timeoutMs) {
  if (!Object.hasOwn(IMAGES, runtime)) throw new Error('Unsupported runtime');
  const command = runtime === 'javascript' ? ['node', '-'] : ['python', '-'];
  return [
    'run', '--rm', '-i', '--network=none',
    '--memory=256m', '--memory-swap=256m', '--cpus=0.50',
    '--pids-limit=32', '--read-only',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m',
    '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--user=65534:65534', '--ipc=none',
    '--ulimit', 'nofile=64:64', '--ulimit', 'fsize=1048576:1048576',
    IMAGES[runtime], ...command
  ];
}

function executeInDocker({ runtime, code, timeoutMs = 10_000, dockerBinary = 'docker' }) {
  return new Promise((resolve, reject) => {
    let args;
    try { args = buildDockerArgs(runtime, timeoutMs); } catch (error) { reject(error); return; }
    const child = spawn(dockerBinary, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = Buffer.alloc(0), stderr = Buffer.alloc(0), settled = false, timedOut = false;
    const append = (prior, chunk) => Buffer.concat([prior, chunk]).subarray(0, MAX_OUTPUT_BYTES);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, Math.max(1000, Math.min(Number(timeoutMs) || 10_000, 15_000)));
    const done = (error, value) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    child.stdout.on('data', chunk => { stdout = append(stdout, chunk); });
    child.stderr.on('data', chunk => { stderr = append(stderr, chunk); });
    child.on('error', error => done(new Error('Docker could not start: ' + error.message)));
    child.on('close', codeValue => {
      if (timedOut) return done(null, { ok: false, exitCode: null, stdout: stdout.toString('utf8'), stderr: 'Execution timed out and was terminated.' });
      done(null, { ok: codeValue === 0, exitCode: codeValue, stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8') });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(code);
  });
}
module.exports = { IMAGES, buildDockerArgs, executeInDocker };
