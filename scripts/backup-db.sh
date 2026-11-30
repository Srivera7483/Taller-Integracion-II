#!/usr/bin/env bash
# TAL-211: respaldo automatizado, cifrado y con retención de las 3 bases de datos PostgreSQL
# del proyecto InfraManager (activos_db, incidencias_db, auth_db).
set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$PROJECT_DIR/.env"

load_env_file() {
  local file="$1" line key val
  [[ -f "$file" ]] || return 0
  # Parseo seguro clave=valor (tolera CRLF y valores sin comillas en otras variables de .env).
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
    if [[ "$line" =~ ^[[:space:]]*(ENCRYPT_PASS|BACKUP_DIR|RETENTION_DAYS|DB_USER)[[:space:]]*=(.*)$ ]]; then
      key="${BASH_REMATCH[1]}"
      val="${BASH_REMATCH[2]}"
      val="${val#\"}"; val="${val%\"}"
      val="${val#\'}"; val="${val%\'}"
      if [[ -z "${!key:-}" && -n "$val" ]]; then
        export "$key=$val"
      fi
    fi
  done < "$file"
}

load_env_file "$ENV_FILE"

# Para producción (Kubero), montar BACKUP_DIR en almacenamiento persistente aislado.
BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
DB_USER="${DB_USER:-postgres}"
TIMESTAMP="$(date +'%Y-%m-%d_%H-%M-%S')"
TEMP_FILE=''

log() { printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S%z')" "$*"; }
cleanup() { if [[ -n "$TEMP_FILE" && -e "$TEMP_FILE" ]]; then rm -f -- "$TEMP_FILE"; fi; }
on_error() {
  local status=$?
  log "ERROR: respaldo interrumpido (código $status). Revisar Docker, PostgreSQL, permisos y espacio disponible."
  if command -v df >/dev/null 2>&1 && [[ -d "$BACKUP_DIR" ]]; then df -h -- "$BACKUP_DIR" >&2 || true; fi
  exit "$status"
}
trap cleanup EXIT
trap on_error ERR

for command_name in docker gzip openssl find mktemp; do
  command -v "$command_name" >/dev/null 2>&1 || { log "ERROR: falta $command_name"; exit 1; }
done

[[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || { log 'ERROR: RETENTION_DAYS debe ser entero no negativo'; exit 1; }
[[ "$BACKUP_DIR" = /* ]] || { log 'ERROR: BACKUP_DIR debe ser una ruta absoluta'; exit 1; }
[[ -n "${ENCRYPT_PASS:-}" ]] || { log 'ERROR: definir ENCRYPT_PASS para cifrar auth_db'; exit 1; }

mkdir -p -- "$BACKUP_DIR"
[[ -w "$BACKUP_DIR" ]] || { log "ERROR: directorio no escribible: $BACKUP_DIR"; exit 1; }

compute_sha256() {
  local file_path="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -- "$file_path" | awk '{print $1}'
  else
    openssl dgst -sha256 "$file_path" | awk '{print $NF}'
  fi
}

verify_container_running() {
  local container="$1"
  local running
  running="$(docker inspect -f '{{.State.Running}}' "$container" 2>/dev/null || true)"
  if [[ "$running" != "true" ]]; then
    log "ERROR: el contenedor PostgreSQL '$container' no está en ejecución."
    return 1
  fi
}

log "Comenzando respaldo de las 3 bases de datos en $BACKUP_DIR"

backup_one() {
  local db="$1" container="$2" output="$3" kind="$4"
  local path="$BACKUP_DIR/$output"
  local checksum_path="${path}.sha256"

  verify_container_running "$container"

  TEMP_FILE="$(mktemp "$BACKUP_DIR/.${db}_${TIMESTAMP}.XXXXXX.tmp")"
  log "Respaldando $db (contenedor: $container)..."

  if [[ "$kind" == 'encrypted' ]]; then
    # No exponer la clave en los argumentos del proceso.
    export ENCRYPT_PASS
    docker exec "$container" pg_dump -U "$DB_USER" "$db" \
      | gzip -c \
      | openssl enc -aes-256-cbc -salt -pbkdf2 -pass env:ENCRYPT_PASS -out "$TEMP_FILE"
  else
    docker exec "$container" pg_dump -U "$DB_USER" "$db" | gzip -c > "$TEMP_FILE"
  fi

  [[ -s "$TEMP_FILE" ]] || { log "ERROR: respaldo vacío para $db"; return 1; }
  mv -- "$TEMP_FILE" "$path"
  TEMP_FILE=''

  local hash
  hash="$(compute_sha256 "$path")"
  printf '%s  %s\n' "$hash" "$output" > "$checksum_path"

  log "OK: $path ($(du -h -- "$path" | cut -f1), sha256:${hash:0:12}...)"
}

backup_one 'activos_db' 'activos_db' "activos_db_${TIMESTAMP}.sql.gz" 'plain'
backup_one 'incidencias_db' 'incidencias_db' "incidencias_db_${TIMESTAMP}.sql.gz" 'plain'
backup_one 'auth_db' 'auth_db' "auth_db_${TIMESTAMP}.sql.gz.enc" 'encrypted'

# Solo después de completar los tres respaldos se purgan archivos antiguos.
if (( RETENTION_DAYS > 0 )); then
  log "Aplicando política de retención: eliminando respaldos con más de $RETENTION_DAYS días..."
  find "$BACKUP_DIR" -maxdepth 1 -type f \
    \( -name 'activos_db_*.sql.gz' -o -name 'activos_db_*.sql.gz.sha256' \
       -o -name 'incidencias_db_*.sql.gz' -o -name 'incidencias_db_*.sql.gz.sha256' \
       -o -name 'auth_db_*.sql.gz.enc' -o -name 'auth_db_*.sql.gz.enc.sha256' \) \
    -mtime "+$((RETENTION_DAYS - 1))" -print -delete
fi

log 'OK: los tres respaldos finalizaron correctamente y la retención fue aplicada.'
