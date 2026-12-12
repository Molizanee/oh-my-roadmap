#!/bin/sh
# Referência do bootstrap (Supabase/Neon: rodar o SQL abaixo uma vez como admin).
# O compose usa uma cópia embutida em `configs: omr-bootstrap`: mantenha os dois iguais.
# Cria o role do app (sem superuser e sem BYPASSRLS) e o schema dele. A senha vem de
# OMR_DB_PASSWORD (variável do compose), nunca do repo.
# Em Supabase ou Neon, o mesmo SQL é rodado uma vez pelo admin (ver runbook/README).
set -eu
: "${OMR_DB_PASSWORD:?defina OMR_DB_PASSWORD}"
psql -v ON_ERROR_STOP=1 -v pw="$OMR_DB_PASSWORD" \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE omr_app LOGIN PASSWORD :'pw' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE SCHEMA omr AUTHORIZATION omr_app;
ALTER ROLE omr_app SET search_path = omr;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
echo "omr bootstrap: role omr_app e schema omr criados"
