#!/usr/bin/env bash
# TAL-141 / TAL-211: Punto de entrada compatible para respaldo de las 3 bases de datos PostgreSQL.
# Delega la ejecución a scripts/backup-db.sh para aplicar cifrado seguro, archivos atómicos,
# checksums SHA-256, registro de errores y política de retención de 30 días.
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$SCRIPT_DIR/scripts/backup-db.sh" "$@"
