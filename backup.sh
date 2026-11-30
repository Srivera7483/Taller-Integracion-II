#!/usr/bin/env bash
# TAL-141 / TAL-211: punto de entrada unificado para respaldo de las 3 bases PostgreSQL
# (activos_db, incidencias_db y auth_db cifrada). Delega en scripts/backup-db.sh.
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$SCRIPT_DIR/scripts/backup-db.sh" "$@"
