import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

function resolveBashPath() {
  const candidates = [
    process.env.GIT_BASH_PATH,
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    '/bin/bash',
    '/usr/bin/bash',
    'bash',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (candidate === 'bash' || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error('No se encontró bash disponible para validar los scripts de respaldo.');
}

function toPosixPath(winOrPosixPath) {
  if (process.platform !== 'win32') return winOrPosixPath;
  const resolved = path.resolve(winOrPosixPath);
  const drive = resolved.slice(0, 1).toLowerCase();
  const rest = resolved.slice(2).replace(/\\/g, '/');
  return `/${drive}${rest}`;
}

const BASH_BIN = resolveBashPath();

const SCRIPTS = [
  path.join(PROJECT_ROOT, 'backup.sh'),
  path.join(PROJECT_ROOT, 'scripts', 'backup-db.sh'),
  path.join(PROJECT_ROOT, 'scripts', 'test-restore-db.sh'),
];

test('TAL-141 / TAL-211: los 3 scripts tienen finales de línea LF y sintaxis bash válida', () => {
  for (const scriptPath of SCRIPTS) {
    const raw = fs.readFileSync(scriptPath);
    assert.equal(
      raw.includes(0x0d),
      false,
      `${path.basename(scriptPath)} no debe contener CRLF (\\r) para ejecutarse en Linux/Kubero`,
    );

    const check = spawnSync(BASH_BIN, ['-n', toPosixPath(scriptPath)], {
      encoding: 'utf8',
    });
    assert.equal(
      check.status,
      0,
      `Error de sintaxis en ${path.basename(scriptPath)}: ${check.stderr}`,
    );
  }
});

test('TAL-141 / TAL-211: flujo completo de respaldo (3 BDs + cifrado auth_db + SHA-256 + retención) y restauración verificada', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tal211-backup-test-'));
  const binDir = path.join(tmpDir, 'bin');
  const backupDir = path.join(tmpDir, 'backups');
  const stateDir = path.join(tmpDir, 'state');
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });

  // Shim determinista de docker que simula pg_dump y psql sobre las 3 BDs
  const dockerShim = `#!/usr/bin/env bash
set -euo pipefail
STATE_DIR="${toPosixPath(stateDir)}"
if [[ "$1" != "exec" ]]; then exit 1; fi
shift
if [[ "$1" == "-i" ]]; then shift; fi
container="$1"; shift
cmd="$1"; shift

if [[ "$cmd" == "pg_dump" ]]; then
  db="\${@: -1}"
  case "$db" in
    activos_db)
      printf -- '-- Dump activos_db\\nCREATE TABLE "ACTIVOS" (id uuid);\\nCREATE TABLE "MANTENIMIENTOS" (id uuid);\\n'
      ;;
    incidencias_db)
      printf -- '-- Dump incidencias_db\\nCREATE TABLE "INCIDENCIAS" (id uuid);\\nCREATE TABLE "ESTADOS_INCIDENCIA" (id_estado int);\\nCREATE TABLE "HISTORIAL_ESTADOS" (id_historial uuid, comentario text);\\n'
      ;;
    auth_db)
      printf -- '-- Dump auth_db secreto\\nCREATE TABLE "USUARIOS" (id uuid);\\nCREATE TABLE "ROLES" (id int);\\nCREATE TABLE "PERMISOS" (id int);\\nCREATE TABLE "ROLES_PERMISOS" (id_rol int);\\n'
      ;;
    *) exit 2 ;;
  esac
  exit 0
fi

if [[ "$cmd" == "psql" ]]; then
  query=""
  while [[ $# -gt 0 ]]; do
    if [[ "$1" == "-c" ]]; then
      query="$2"
      shift 2
    else
      shift
    fi
  done

  if [[ -n "$query" ]]; then
    if [[ "$query" == *"CREATE DATABASE"* ]]; then
      : > "$STATE_DIR/\${container}.restored.sql"
      exit 0
    fi
    if [[ "$query" == *"DROP DATABASE"* ]]; then
      rm -f "$STATE_DIR/\${container}.restored.sql"
      exit 0
    fi
    if [[ "$query" == *"lower(table_name) = lower("* ]]; then
      tbl="$(printf '%s' "$query" | sed -E "s/.*lower\\('([^']+)'\\).*/\\1/")"
      if grep -qi "CREATE TABLE \\"\${tbl}\\"" "$STATE_DIR/\${container}.restored.sql"; then
        echo "1"
      else
        echo "0"
      fi
      exit 0
    fi
    if [[ "$query" == *"COUNT(*) FROM information_schema.tables"* ]]; then
      grep -ci "CREATE TABLE" "$STATE_DIR/\${container}.restored.sql"
      exit 0
    fi
  else
    cat > "$STATE_DIR/\${container}.restored.sql"
  fi
  exit 0
fi
exit 1
`;
  fs.writeFileSync(path.join(binDir, 'docker'), dockerShim, { mode: 0o755 });

  // Crear archivos antiguos (> 35 días) para validar la política de retención de 30 días
  const oldBackup = path.join(backupDir, 'activos_db_2020-01-01_02-00-00.sql.gz');
  const oldSha = `${oldBackup}.sha256`;
  fs.writeFileSync(oldBackup, 'old');
  fs.writeFileSync(oldSha, 'oldsha');
  const pastDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
  fs.utimesSync(oldBackup, pastDate, pastDate);
  fs.utimesSync(oldSha, pastDate, pastDate);

  const env = {
    ...process.env,
    PATH: `${toPosixPath(binDir)}:/usr/bin:/mingw64/bin:/bin`,
    BACKUP_DIR: toPosixPath(backupDir),
    BACKUP_MODE: 'docker',
    RETENTION_DAYS: '30',
    ENCRYPT_PASS: 'clave-prueba-segura-tal211-2026',
    ENV_FILE: toPosixPath(path.join(tmpDir, 'nonexistent.env')),
  };

  try {
    // 1. Ejecutar ./backup.sh (verifica delegación TAL-141 -> TAL-211)
    const backupRun = spawnSync(BASH_BIN, [toPosixPath(path.join(PROJECT_ROOT, 'backup.sh'))], {
      env,
      encoding: 'utf8',
    });
    assert.equal(backupRun.status, 0, `backup.sh falló:\n${backupRun.stdout}\n${backupRun.stderr}`);

    const files = fs.readdirSync(backupDir);
    const activosFile = files.find((f) => /^activos_db_.*\.sql\.gz$/.test(f));
    const incidenciasFile = files.find((f) => /^incidencias_db_.*\.sql\.gz$/.test(f));
    const authFile = files.find((f) => /^auth_db_.*\.sql\.gz\.enc$/.test(f));

    assert.ok(activosFile, 'Debe generar respaldo comprimido de activos_db');
    assert.ok(incidenciasFile, 'Debe generar respaldo comprimido de incidencias_db');
    assert.ok(authFile, 'Debe generar respaldo cifrado de auth_db');
    assert.ok(files.includes(`${activosFile}.sha256`), 'Debe generar SHA-256 de activos_db');
    assert.ok(files.includes(`${incidenciasFile}.sha256`), 'Debe generar SHA-256 de incidencias_db');
    assert.ok(files.includes(`${authFile}.sha256`), 'Debe generar SHA-256 de auth_db');

    // Verificar que la retención eliminó el archivo > 30 días y su .sha256
    assert.equal(fs.existsSync(oldBackup), false, 'Debe eliminar respaldo > 30 días');
    assert.equal(fs.existsSync(oldSha), false, 'Debe eliminar .sha256 > 30 días');

    // Verificar que auth_db está realmente cifrada (no contiene texto SQL en claro)
    const authBytes = fs.readFileSync(path.join(backupDir, authFile));
    assert.equal(authBytes.toString('utf8').includes('USUARIOS'), false, 'auth_db no debe quedar en texto plano');

    // 2. Ejecutar scripts/test-restore-db.sh (restauración + SHA-256 + validación de tablas)
    const restoreRun = spawnSync(
      BASH_BIN,
      [toPosixPath(path.join(PROJECT_ROOT, 'scripts', 'test-restore-db.sh'))],
      { env, encoding: 'utf8' },
    );
    assert.equal(restoreRun.status, 0, `test-restore-db.sh falló:\n${restoreRun.stdout}\n${restoreRun.stderr}`);
    assert.match(restoreRun.stdout, /activos_db verificada/);
    assert.match(restoreRun.stdout, /incidencias_db verificada/);
    assert.match(restoreRun.stdout, /auth_db verificada/);

    // 3. Verificar que test-restore-db.sh RECHAZA un respaldo con checksum corrupto
    fs.writeFileSync(
      path.join(backupDir, `${activosFile}.sha256`),
      `0000000000000000000000000000000000000000000000000000000000000000  ${activosFile}\n`,
    );
    const corruptRun = spawnSync(
      BASH_BIN,
      [toPosixPath(path.join(PROJECT_ROOT, 'scripts', 'test-restore-db.sh'))],
      { env, encoding: 'utf8' },
    );
    assert.notEqual(corruptRun.status, 0, 'Debe fallar si el checksum SHA-256 está corrupto');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TAL-211 (Kubero / modo URL): soporta respaldo por *_DATABASE_URL sin requerir docker', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tal211-url-test-'));
  const binDir = path.join(tmpDir, 'bin');
  const backupDir = path.join(tmpDir, 'backups');
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });

  const pgDumpShim = `#!/usr/bin/env bash
set -euo pipefail
url="\${@: -1}"
printf -- '-- Dump URL %s\\nCREATE TABLE "T1" (id int);\\n' "$url"
`;
  fs.writeFileSync(path.join(binDir, 'pg_dump'), pgDumpShim, { mode: 0o755 });

  const env = {
    ...process.env,
    PATH: `${toPosixPath(binDir)}:/usr/bin:/mingw64/bin:/bin`,
    BACKUP_DIR: toPosixPath(backupDir),
    BACKUP_MODE: 'url',
    RETENTION_DAYS: '0',
    ENCRYPT_PASS: 'clave-kubero-url-2026',
    ACTIVOS_DATABASE_URL: 'postgresql://user:pass@pg-activos:5432/activos_db',
    INCIDENCIAS_DATABASE_URL: 'postgresql://user:pass@pg-incidencias:5432/incidencias_db',
    AUTH_DATABASE_URL: 'postgresql://user:pass@pg-auth:5432/auth_db',
    ENV_FILE: toPosixPath(path.join(tmpDir, 'nonexistent.env')),
  };

  try {
    const run = spawnSync(
      BASH_BIN,
      [toPosixPath(path.join(PROJECT_ROOT, 'scripts', 'backup-db.sh'))],
      { env, encoding: 'utf8' },
    );
    assert.equal(run.status, 0, `Modo URL falló:\n${run.stdout}\n${run.stderr}`);
    const files = fs.readdirSync(backupDir);
    assert.equal(files.filter((f) => f.endsWith('.sha256')).length, 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
