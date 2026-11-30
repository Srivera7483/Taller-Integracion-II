#!/usr/bin/env bash
# TAL-141 / TAL-211: respaldo automatizado, verificado y con retención de las 3 bases PostgreSQL
# (activos_db, incidencias_db y auth_db cifrada con AES-256-CBC PBKDF2).
# Soporta ejecución local (Docker Compose) y producción/Kubero vía *_DATABASE_URL.
set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="${ENV_FILE:-$PROJECT_DIR/.env}"

# Carga segura y tolerante a CRLF únicamente de las variables requeridas por el respaldo,
# sin sobrescribir variables ya definidas en el entorno de ejecución.
load_env_var_if_unset() {
  local key="$1"
  [[ -z "${!key:-}" ]] || return 0
  [[ -f "$ENV_FILE" ]] || return 0

  local raw_line value
  raw_line="$(grep -E "^[[:space:]]*${key}=" "$ENV_FILE" | tail -n 1 | tr -d '\r' || true)"
  [[ -n "$raw_line" ]] || return 0

  value="${raw_line#*=}"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  if [[ "$value" == \"*\" && "$value" == *\" ]]; then
    value="${value:1:${#value}-2}"
  elif [[ "$value" == \'*\' && "$value" == *\' ]]; then
    value="${value:1:${#value}-2}"
  fi

  export "$key=$value"
}

for env_key in \
  BACKUP_DIR \
  RETENTION_DAYS \
  DB_USER \
  ENCRYPT_PASS \
  BACKUP_MODE \
  ACTIVOS_DATABASE_URL \
  INCIDENCIAS_DATABASE_URL \
  AUTH_DATABASE_URL; do
  load_env_var_if_unset "$env_key"
done

# Para producción/Kubero, montar BACKUP_DIR en almacenamiento persistente aislado.
BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
DB_USER="${DB_USER:-postgres}"
BACKUP_MODE="${BACKUP_MODE:-auto}"
TIMESTAMP="$(date +'%Y-%m-%d_%H-%M-%S')"
TEMP_FILE=''

log() { printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S%z')" "$*"; }
cleanup() { if [[ -n "$TEMP_FILE" && -e "$TEMP_FILE" ]]; then rm -f -- "$TEMP_FILE"; fi; }
on_error() {
  local status=$?
  log "ERROR: respaldo interrumpido (código $status). Revisar conexión PostgreSQL, permisos y espacio disponible."
  if command -v df >/dev/null 2>&1 && [[ -d "$BACKUP_DIR" ]]; then df -h -- "$BACKUP_DIR" >&2 || true; fi
  exit "$status"
}
trap cleanup EXIT
trap on_error ERR

require_cmd() {
  local cmd="$1"
  command -v "$cmd" >/dev/null 2>&1 || { log "ERROR: falta comando requerido '$cmd'"; exit 1; }
}

compute_sha256() {
  local file_path="$1"
  local file_name
  file_name="$(basename -- "$file_path")"
  if command -v sha256sum >/dev/null 2>&1; then
    (cd -- "$(dirname -- "$file_path")" && sha256sum -- "$file_name")
  elif command -v shasum >/dev/null 2>&1; then
    (cd -- "$(dirname -- "$file_path")" && shasum -a 256 -- "$file_name")
  else
    log 'ERROR: se requiere sha256sum o shasum para generar checksums de integridad'
    return 1
  fi
}

for command_name in gzip openssl find mktemp; do
  require_cmd "$command_name"
done

case "$BACKUP_MODE" in
  auto|docker|url) ;;
  *) log "ERROR: BACKUP_MODE inválido ('$BACKUP_MODE'). Usar: auto, docker o url"; exit 1 ;;
esac

[[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || { log 'ERROR: RETENTION_DAYS debe ser entero no negativo'; exit 1; }
[[ "$BACKUP_DIR" = /* ]] || { log 'ERROR: BACKUP_DIR debe ser una ruta absoluta'; exit 1; }
[[ -n "${ENCRYPT_PASS:-}" ]] || { log 'ERROR: definir ENCRYPT_PASS para cifrar auth_db'; exit 1; }

resolve_db_mode() {
  local db_url="$1"
  if [[ "$BACKUP_MODE" == 'url' ]]; then
    [[ -n "$db_url" ]] || { log 'ERROR: BACKUP_MODE=url requiere definir ACTIVOS_DATABASE_URL, INCIDENCIAS_DATABASE_URL y AUTH_DATABASE_URL'; return 1; }
    printf 'url\n'
  elif [[ "$BACKUP_MODE" == 'docker' ]]; then
    printf 'docker\n'
  else
    if [[ -n "$db_url" ]]; then
      printf 'url\n'
    else
      printf 'docker\n'
    fi
  fi
}

mkdir -p -- "$BACKUP_DIR"
[[ -w "$BACKUP_DIR" ]] || { log "ERROR: directorio no escribible: $BACKUP_DIR"; exit 1; }
log "Comenzando respaldo de 3 bases PostgreSQL en $BACKUP_DIR (modo: $BACKUP_MODE)"

dump_database() {
  local db="$1" container="$2" db_url="$3"
  local mode
  mode="$(resolve_db_mode "$db_url")"

  if [[ "$mode" == 'url' ]]; then
    require_cmd pg_dump
    pg_dump --no-owner --no-privileges "$db_url"
  else
    require_cmd docker
    docker exec "$container" pg_dump --no-owner --no-privileges -U "$DB_USER" "$db"
  fi
}

backup_one() {
  local db="$1" container="$2" output="$3" kind="$4" db_url="$5"
  local path="$BACKUP_DIR/$output"
  local sha_path="${path}.sha256"

  TEMP_FILE="$(mktemp "$BACKUP_DIR/.${db}_${TIMESTAMP}.XXXXXX.tmp")"
  log "Respaldando $db..."

  if [[ "$kind" == 'encrypted' ]]; then
    # No exponer la clave en los argumentos del proceso.
    export ENCRYPT_PASS
    dump_database "$db" "$container" "$db_url" \
      | gzip -c \
      | openssl enc -aes-256-cbc -salt -pbkdf2 -pass env:ENCRYPT_PASS -out "$TEMP_FILE"
  else
    dump_database "$db" "$container" "$db_url" | gzip -c > "$TEMP_FILE"
  fi

  [[ -s "$TEMP_FILE" ]] || { log "ERROR: respaldo vacío para $db"; return 1; }

  # Verificación de integridad inmediata (compresión y descifrado) antes de promover el archivo.
  if [[ "$kind" == 'encrypted' ]]; then
    openssl enc -d -aes-256-cbc -pbkdf2 -pass env:ENCRYPT_PASS -in "$TEMP_FILE" | gzip -t
  else
    gzip -t -- "$TEMP_FILE"
  fi

  mv -- "$TEMP_FILE" "$path"
  TEMP_FILE=''
  compute_sha256 "$path" > "$sha_path"
  log "OK: $path ($(du -h -- "$path" | cut -f1)) | SHA-256 verificado"
}

backup_one 'activos_db' 'activos_db' "activos_db_${TIMESTAMP}.sql.gz" 'plain' "${ACTIVOS_DATABASE_URL:-}"
backup_one 'incidencias_db' 'incidencias_db' "incidencias_db_${TIMESTAMP}.sql.gz" 'plain' "${INCIDENCIAS_DATABASE_URL:-}"
backup_one 'auth_db' 'auth_db' "auth_db_${TIMESTAMP}.sql.gz.enc" 'encrypted' "${AUTH_DATABASE_URL:-}"

# Solo después de completar y verificar los tres respaldos se purgan archivos antiguos.
if (( RETENTION_DAYS > 0 )); then
  log "Eliminando respaldos con más de $RETENTION_DAYS días..."
  find "$BACKUP_DIR" -maxdepth 1 -type f \
    \( -name 'activos_db_*.sql.gz' -o -name 'activos_db_*.sql.gz.sha256' \
       -o -name 'incidencias_db_*.sql.gz' -o -name 'incidencias_db_*.sql.gz.sha256' \
       -o -name 'auth_db_*.sql.gz.enc' -o -name 'auth_db_*.sql.gz.enc.sha256' \) \
    -mtime "+$((RETENTION_DAYS - 1))" -print -delete
else
  log 'Retención omitida (RETENTION_DAYS=0).'
fi

log 'OK: los tres respaldos (activos_db, incidencias_db, auth_db) fueron verificados y la retención aplicada.'
