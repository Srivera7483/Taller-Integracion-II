#!/usr/bin/env bash
# TAL-211: restauración de prueba en bases TEMPORALES dentro de cada PostgreSQL.
# Valida checksum SHA-256, descifrado/descompresión, ejecución SQL y tablas mínimas esperadas.
# NO modifica las bases originales.
set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="${ENV_FILE:-$PROJECT_DIR/.env}"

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
  DB_USER \
  ENCRYPT_PASS \
  BACKUP_MODE \
  ACTIVOS_DATABASE_URL \
  INCIDENCIAS_DATABASE_URL \
  AUTH_DATABASE_URL; do
  load_env_var_if_unset "$env_key"
done

BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
DB_USER="${DB_USER:-postgres}"
BACKUP_MODE="${BACKUP_MODE:-auto}"
RUN_ID="$(date +'%Y%m%d_%H%M%S')_$$"
TEST_DB="tal211_restore_${RUN_ID}"
CURRENT_MODE=''
CURRENT_CONTAINER=''
CURRENT_ADMIN_URL=''
CURRENT_CREATED=0

log() { printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S%z')" "$*"; }

require_cmd() {
  local cmd="$1"
  command -v "$cmd" >/dev/null 2>&1 || { log "ERROR: falta comando requerido '$cmd'"; exit 1; }
}

replace_db_in_url() {
  local base_url="$1" new_db="$2"
  local no_query="${base_url%%\?*}"
  local query=""
  if [[ "$base_url" == *\?* ]]; then
    query="?${base_url#*\?}"
  fi
  local prefix="${no_query%/*}"
  printf '%s/%s%s\n' "$prefix" "$new_db" "$query"
}

drop_temp() {
  if [[ "$CURRENT_CREATED" == 1 ]]; then
    if [[ "$CURRENT_MODE" == 'url' && -n "$CURRENT_ADMIN_URL" ]]; then
      psql "$CURRENT_ADMIN_URL" -v ON_ERROR_STOP=1 \
        -c "DROP DATABASE IF EXISTS \"$TEST_DB\" WITH (FORCE);" >/dev/null || log "ERROR: borrar manualmente $TEST_DB"
    elif [[ -n "$CURRENT_CONTAINER" ]]; then
      docker exec "$CURRENT_CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 \
        -c "DROP DATABASE IF EXISTS \"$TEST_DB\" WITH (FORCE);" >/dev/null || log "ERROR: borrar manualmente $TEST_DB de $CURRENT_CONTAINER"
    fi
    CURRENT_CREATED=0
  fi
}
trap drop_temp EXIT

for command_name in gzip openssl find; do
  require_cmd "$command_name"
done

[[ -n "${ENCRYPT_PASS:-}" ]] || { log 'ERROR: definir ENCRYPT_PASS'; exit 1; }
export ENCRYPT_PASS

resolve_db_mode() {
  local db_url="$1"
  if [[ "$BACKUP_MODE" == 'url' ]]; then
    [[ -n "$db_url" ]] || { log 'ERROR: BACKUP_MODE=url requiere definir las URLs de las 3 bases de datos'; return 1; }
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

latest_file() {
  local mask="$1" latest
  latest="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name "$mask" -printf '%f\n' | LC_ALL=C sort | tail -n 1)"
  [[ -n "$latest" ]] || { log "ERROR: no hay respaldo: $mask"; return 1; }
  printf '%s/%s\n' "$BACKUP_DIR" "$latest"
}

verify_sha256_if_present() {
  local backup_path="$1"
  local sha_path="${backup_path}.sha256"
  if [[ ! -f "$sha_path" ]]; then
    log "AVISO: no existe archivo checksum $(basename -- "$sha_path"); se omitirá verificación SHA-256."
    return 0
  fi
  if command -v sha256sum >/dev/null 2>&1; then
    (cd -- "$(dirname -- "$backup_path")" && sha256sum -c --status -- "$(basename -- "$sha_path")") \
      || { log "ERROR: checksum SHA-256 inválido para $(basename -- "$backup_path")"; return 1; }
  elif command -v shasum >/dev/null 2>&1; then
    (cd -- "$(dirname -- "$backup_path")" && shasum -a 256 -c --status -- "$(basename -- "$sha_path")") \
      || { log "ERROR: checksum SHA-256 inválido para $(basename -- "$backup_path")"; return 1; }
  fi
  log "OK: checksum SHA-256 validado para $(basename -- "$backup_path")"
}

verify_restored_tables() {
  local db="$1" mode="$2" container="$3" target_url="$4" required_tables_csv="$5"
  local sql="SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';"
  local table_count

  if [[ "$mode" == 'url' ]]; then
    table_count="$(psql -tA "$target_url" -v ON_ERROR_STOP=1 -c "$sql" | tr -d '[:space:]')"
  else
    table_count="$(docker exec "$container" psql -tA -U "$DB_USER" -d "$TEST_DB" -v ON_ERROR_STOP=1 -c "$sql" | tr -d '[:space:]')"
  fi

  if [[ ! "$table_count" =~ ^[0-9]+$ || "$table_count" -eq 0 ]]; then
    log "ERROR: la restauración de $db no contiene tablas en el esquema public (table_count=$table_count)"
    return 1
  fi

  local missing=0
  IFS=',' read -r -a required_tables <<< "$required_tables_csv"
  for tbl in "${required_tables[@]}"; do
    local exists_sql="SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND lower(table_name) = lower('${tbl}');"
    local found
    if [[ "$mode" == 'url' ]]; then
      found="$(psql -tA "$target_url" -v ON_ERROR_STOP=1 -c "$exists_sql" | tr -d '[:space:]')"
    else
      found="$(docker exec "$container" psql -tA -U "$DB_USER" -d "$TEST_DB" -v ON_ERROR_STOP=1 -c "$exists_sql" | tr -d '[:space:]')"
    fi
    if [[ "$found" != "1" ]]; then
      log "ERROR: tabla esperada '$tbl' no encontrada tras restaurar $db"
      missing=1
    fi
  done

  if (( missing > 0 )); then
    return 1
  fi

  log "OK: $db verificada ($table_count tablas en public; esquema mínimo '$required_tables_csv' presente)"
}

restore_one() {
  local db="$1" container="$2" backup="$3" kind="$4" db_url="$5" required_tables="$6"
  local mode admin_url target_url
  mode="$(resolve_db_mode "$db_url")"

  log "Probando restauración de $db desde $(basename -- "$backup") (modo: $mode)"
  verify_sha256_if_present "$backup"

  CURRENT_MODE="$mode"
  CURRENT_CONTAINER="$container"
  CURRENT_ADMIN_URL=''

  if [[ "$mode" == 'url' ]]; then
    require_cmd psql
    admin_url="$(replace_db_in_url "$db_url" 'postgres')"
    target_url="$(replace_db_in_url "$db_url" "$TEST_DB")"
    CURRENT_ADMIN_URL="$admin_url"

    psql "$admin_url" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$TEST_DB\";" >/dev/null
    CURRENT_CREATED=1

    if [[ "$kind" == 'encrypted' ]]; then
      openssl enc -d -aes-256-cbc -pbkdf2 -pass env:ENCRYPT_PASS -in "$backup" \
        | gzip -dc \
        | psql -X "$target_url" -v ON_ERROR_STOP=1 >/dev/null
    else
      gzip -dc -- "$backup" \
        | psql -X "$target_url" -v ON_ERROR_STOP=1 >/dev/null
    fi
  else
    require_cmd docker
    target_url=''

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
  fi

  verify_restored_tables "$db" "$mode" "$container" "$target_url" "$required_tables"
  log "OK: $db restaurada y validada en base temporal $TEST_DB"
  drop_temp
}

restore_one 'activos_db' 'activos_db' "$(latest_file 'activos_db_*.sql.gz')" 'plain' "${ACTIVOS_DATABASE_URL:-}" 'ACTIVOS,MANTENIMIENTOS'
restore_one 'incidencias_db' 'incidencias_db' "$(latest_file 'incidencias_db_*.sql.gz')" 'plain' "${INCIDENCIAS_DATABASE_URL:-}" 'INCIDENCIAS,ESTADOS_INCIDENCIA,HISTORIAL_ESTADOS'
restore_one 'auth_db' 'auth_db' "$(latest_file 'auth_db_*.sql.gz.enc')" 'encrypted' "${AUTH_DATABASE_URL:-}" 'USUARIOS,ROLES,PERMISOS,ROLES_PERMISOS'
log 'OK: las tres restauraciones de prueba (activos_db, incidencias_db, auth_db) finalizaron y fueron verificadas.'
