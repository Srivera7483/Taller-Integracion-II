#!/usr/bin/env bash
# TAL-211: restauración de prueba y validación de integridad de los respaldos de
# activos_db, incidencias_db y auth_db en bases TEMPORALES dentro de cada Postgres.
# NO modifica las bases originales.
set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$PROJECT_DIR/.env"

load_env_file() {
  local file="$1" line key val
  [[ -f "$file" ]] || return 0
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

BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
DB_USER="${DB_USER:-postgres}"
RUN_ID="$(date +'%Y%m%d_%H%M%S')_$$"
TEST_DB="tal211_restore_${RUN_ID}"
CURRENT_CONTAINER=''
CURRENT_CREATED=0

log() { printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S%z')" "$*"; }

drop_temp() {
  if [[ "$CURRENT_CREATED" == 1 && -n "$CURRENT_CONTAINER" ]]; then
    docker exec "$CURRENT_CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$TEST_DB\" WITH (FORCE);" >/dev/null || log "ERROR: borrar manualmente $TEST_DB de $CURRENT_CONTAINER"
    CURRENT_CREATED=0
  fi
}
trap drop_temp EXIT

for command_name in docker gzip openssl find; do
  command -v "$command_name" >/dev/null 2>&1 || { log "ERROR: falta $command_name"; exit 1; }
done

[[ -d "$BACKUP_DIR" ]] || { log "ERROR: no existe el directorio de respaldos: $BACKUP_DIR"; exit 1; }
[[ -n "${ENCRYPT_PASS:-}" ]] || { log 'ERROR: definir ENCRYPT_PASS para descifrar auth_db'; exit 1; }
export ENCRYPT_PASS

compute_sha256() {
  local file_path="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -- "$file_path" | awk '{print $1}'
  else
    openssl dgst -sha256 "$file_path" | awk '{print $NF}'
  fi
}

verify_checksum_if_present() {
  local backup_path="$1"
  local checksum_path="${backup_path}.sha256"
  if [[ -f "$checksum_path" ]]; then
    local expected actual
    expected="$(awk '{print $1}' "$checksum_path")"
    actual="$(compute_sha256 "$backup_path")"
    if [[ "$expected" != "$actual" ]]; then
      log "ERROR: checksum SHA-256 inválido para $(basename "$backup_path") (esperado: $expected, actual: $actual)"
      return 1
    fi
    log "OK: integridad SHA-256 verificada para $(basename "$backup_path")"
  fi
}

latest_file() {
  local mask="$1" latest
  # Los timestamps en el nombre permiten ordenar lexicográficamente.
  latest="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name "$mask" -printf '%f\n' | LC_ALL=C sort | tail -n 1)"
  [[ -n "$latest" ]] || { log "ERROR: no hay respaldo: $mask"; return 1; }
  printf '%s/%s\n' "$BACKUP_DIR" "$latest"
}

get_schema_signature() {
  local container="$1" database="$2"
  docker exec "$container" psql -X -At -U "$DB_USER" -d "$database" -v ON_ERROR_STOP=1 -c "
    SELECT table_name || ':' || (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name;
  " | tr -d '\r'
}

restore_one() {
  local db="$1" container="$2" backup="$3" kind="$4"
  log "Probando restauración de $db desde $(basename "$backup")"
  verify_checksum_if_present "$backup"

  CURRENT_CONTAINER="$container"
  docker exec "$container" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 \
    -c "CREATE DATABASE \"$TEST_DB\";" >/dev/null
  CURRENT_CREATED=1

  if [[ "$kind" == 'encrypted' ]]; then
    openssl enc -d -aes-256-cbc -pbkdf2 -pass env:ENCRYPT_PASS -in "$backup" \
      | gzip -dc \
      | docker exec -i "$container" psql -X -U "$DB_USER" -d "$TEST_DB" -v ON_ERROR_STOP=1 >/dev/null
  else
    gzip -dc -- "$backup" \
      | docker exec -i "$container" psql -X -U "$DB_USER" -d "$TEST_DB" -v ON_ERROR_STOP=1 >/dev/null
  fi

  local src_sig restored_sig table_count
  src_sig="$(get_schema_signature "$container" "$db")"
  restored_sig="$(get_schema_signature "$container" "$TEST_DB")"
  table_count="$(printf '%s\n' "$restored_sig" | grep -c ':' || true)"

  if [[ "$table_count" -eq 0 ]]; then
    log "ERROR: la base restaurada $TEST_DB para $db no contiene tablas en el esquema public."
    return 1
  fi

  if [[ "$src_sig" != "$restored_sig" ]]; then
    log "ERROR: discrepancia de tablas/registros entre $db y la restauración temporal $TEST_DB"
    log "Origen: $(printf '%s' "$src_sig" | tr '\n' ' ')"
    log "Restaurada: $(printf '%s' "$restored_sig" | tr '\n' ' ')"
    return 1
  fi

  log "OK: $db restaurada y validada en base temporal $TEST_DB ($table_count tablas: $(printf '%s' "$restored_sig" | tr '\n' ' '))"
  drop_temp
}

restore_one 'activos_db' 'activos_db' "$(latest_file 'activos_db_*.sql.gz')" 'plain'
restore_one 'incidencias_db' 'incidencias_db' "$(latest_file 'incidencias_db_*.sql.gz')" 'plain'
restore_one 'auth_db' 'auth_db' "$(latest_file 'auth_db_*.sql.gz.enc')" 'encrypted'
log 'OK: las tres restauraciones de prueba y validaciones de integridad finalizaron correctamente.'
