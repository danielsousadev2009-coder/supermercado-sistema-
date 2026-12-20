#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "Defina DATABASE_URL para uma conexão PostgreSQL autorizada." >&2
  exit 2
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "psql não está disponível neste ambiente." >&2
  exit 3
fi

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repo_root"

for sql_file in \
  diagnostics/supabase-final/audit_supabase.sql \
  diagnostics/supabase-final/verify_migrations.sql \
  diagnostics/supabase-final/verify_a1_rpc.sql \
  diagnostics/supabase-final/audit_vault.sql
do
  echo "=== Executando $sql_file ==="
  psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f "$sql_file"
done
