import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRIPT_PATH = path.join(ROOT, 'scripts', 'check-queue-health.sh');

const resolveBashPath = () => {
  const candidates = [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    'bash',
  ];
  for (const candidate of candidates) {
    if (candidate === 'bash' || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'bash';
};

const BASH = resolveBashPath();

const toPosixPath = (winPath) =>
  winPath.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);

const startMockRabbitApi = async (queuesJson) => {
  const server = http.createServer((req, res) => {
    if (req.url && req.url.startsWith('/api/queues')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(queuesJson));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    apiUrl: `http://127.0.0.1:${port}/api`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

const createShimEnv = (apiUrl, dockerStateJson = '{"Status":"running","Health":{"Status":"healthy"}}') => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tal208-health-'));
  const binDir = path.join(tmpDir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });

  const dockerShim = `#!/usr/bin/env bash
printf '%s\n' '${dockerStateJson}'
`;
  const jqScript = path.join(tmpDir, 'jq-shim.cjs');
  fs.writeFileSync(
    jqScript,
    `const fs = require('node:fs');
const args = process.argv.slice(2);
const input = fs.readFileSync(0, 'utf8').trim();
const data = input ? JSON.parse(input) : null;
const expr = args[args.length - 1] || '';
if (expr === 'type == "object"') process.exit(data && typeof data === 'object' && !Array.isArray(data) ? 0 : 1);
if (expr === 'type == "array"') process.exit(Array.isArray(data) ? 0 : 1);
if (expr.includes('.Health.Status //')) { console.log(data?.Health?.Status ?? 'not-configured'); process.exit(0); }
if (expr.includes('.Status //')) { console.log(data?.Status ?? 'unknown'); process.exit(0); }
if (expr.includes('select(.name == $name')) {
  const name = args[args.indexOf('name') + 1];
  const vhost = args[args.indexOf('vhost') + 1];
  const match = Array.isArray(data) ? data.find((q) => q.name === name && q.vhost === vhost) : null;
  if (match) console.log(JSON.stringify(match));
  process.exit(0);
}
if (expr.includes('.consumers // 0')) { console.log(data?.consumers ?? 0); process.exit(0); }
if (expr.includes('.messages // 0')) { console.log(data?.messages ?? 0); process.exit(0); }
if (expr.includes('publish_details.rate')) { console.log(data?.message_stats?.publish_details?.rate ?? 0); process.exit(0); }
if (expr.includes('deliver_details.rate')) { console.log(data?.message_stats?.deliver_details?.rate ?? 0); process.exit(0); }
process.exit(1);
`,
    'utf8',
  );

  const jqShim = `#!/usr/bin/env bash
node "${jqScript.replace(/\\/g, '/')}" "$@"
`;

  fs.writeFileSync(path.join(binDir, 'docker'), dockerShim, { mode: 0o755 });
  fs.writeFileSync(path.join(binDir, 'jq'), jqShim, { mode: 0o755 });

  return {
    tmpDir,
    env: {
      ...process.env,
      NO_COLOR: '1',
      MSYS_NO_PATHCONV: '1',
      RABBITMQ_API_URL: apiUrl,
      PATH: `${binDir}${path.delimiter}${process.env.PATH || ''}`,
    },
  };
};

test('TAL-208: check-queue-health.sh tiene LF y sintaxis bash válida', () => {
  const raw = fs.readFileSync(SCRIPT_PATH, 'utf8');
  assert.equal(raw.includes('\r\n'), false, 'check-queue-health.sh debe usar LF');
  execFileSync(BASH, ['-n', toPosixPath(SCRIPT_PATH)], { encoding: 'utf8' });
});

test('TAL-208: reporta SALUDABLE con las 5 colas reales de la topología (incluyendo notificaciones.queue, auditoria.queue y dead-letter.queue)', async (t) => {
  const healthyQueues = [
    { name: 'incidencias_criticas', vhost: '/', consumers: 1, messages: 0, message_stats: {} },
    { name: 'notificaciones.queue', vhost: '/', consumers: 1, messages: 2, message_stats: {} },
    { name: 'auditoria.queue', vhost: '/', consumers: 1, messages: 0, message_stats: {} },
    { name: 'incidencias_criticas.dlq', vhost: '/', consumers: 0, messages: 0 },
    { name: 'dead-letter.queue', vhost: '/', consumers: 0, messages: 0 },
  ];
  const api = await startMockRabbitApi(healthyQueues);
  const { tmpDir, env } = createShimEnv(api.apiUrl);
  t.after(async () => {
    await api.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const { stdout: out } = await execFileAsync(BASH, [toPosixPath(SCRIPT_PATH)], { env, encoding: 'utf8' });
  assert.match(out, /Cola incidencias_criticas/);
  assert.match(out, /Cola notificaciones\.queue/);
  assert.match(out, /Cola auditoria\.queue/);
  assert.match(out, /DLQ incidencias_criticas\.dlq: sin mensajes pendientes/);
  assert.match(out, /DLQ dead-letter\.queue: sin mensajes pendientes/);
  assert.match(out, /Estado general: SALUDABLE/);
});

test('TAL-208: emite CRITICAL (exit 1) si hay mensajes en dead-letter.queue o falta consumidor en notificaciones.queue', async (t) => {
  const degradedQueues = [
    { name: 'incidencias_criticas', vhost: '/', consumers: 1, messages: 0 },
    { name: 'notificaciones.queue', vhost: '/', consumers: 0, messages: 4 },
    { name: 'auditoria.queue', vhost: '/', consumers: 1, messages: 0 },
    { name: 'incidencias_criticas.dlq', vhost: '/', consumers: 0, messages: 0 },
    { name: 'dead-letter.queue', vhost: '/', consumers: 0, messages: 3 },
  ];
  const api = await startMockRabbitApi(degradedQueues);
  const { tmpDir, env } = createShimEnv(api.apiUrl);
  t.after(async () => {
    await api.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  let stdout = '';
  let exitCode = 0;
  try {
    await execFileAsync(BASH, [toPosixPath(SCRIPT_PATH)], {
      env: { ...env, RABBITMQ_SKIP_DOCKER_CHECK: 'true' },
      encoding: 'utf8',
    });
  } catch (err) {
    exitCode = err.code;
    stdout = String(err.stdout || '');
  }

  assert.equal(exitCode, 1);
  assert.match(stdout, /\[CRITICAL\] Consumidores notificaciones\.queue/);
  assert.match(stdout, /\[CRITICAL\] DLQ dead-letter\.queue: 3 mensaje\(s\) pendientes/);
  assert.match(stdout, /Estado general: ALERTA/);
});
