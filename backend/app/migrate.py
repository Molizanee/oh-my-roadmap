"""Migrações versionadas do schema (SQL numerado em app/migrations).

Regras:
- Cada arquivo `NNNN_nome.sql` roda numa transação própria e fica registrado em
  `schema_migrations`. Se falhar, nada dele fica aplicado (DDL é transacional no Postgres).
- `pg_advisory_xact_lock` impede duas instâncias migrando ao mesmo tempo. É um lock de
  transação, então funciona também atrás de pooler em modo transação (Supabase 6543, Neon).
- Rodar de novo não tem efeito: a versão já registrada é pulada.
- Arquivo já aplicado nunca é editado; mudança nova = arquivo novo.
- Antes de tudo confere a conexão: schema atual `omr` e role sem superuser/BYPASSRLS.

Uso manual: `python -m app.migrate` (lê DATABASE_URL do ambiente).
"""
import re
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

MIGRATIONS_DIR = Path(__file__).resolve().parent / "migrations"
LOCK_KEY = 7_082_001  # constante do app para o advisory lock (MOL-82)
EXPECTED_SCHEMA = "omr"
_NAME = re.compile(r"^(\d{4})_([a-z0-9_]+)\.sql$")


def available() -> list[tuple[int, str, Path]]:
    found = []
    for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
        m = _NAME.match(path.name)
        if not m:
            raise RuntimeError(f"Nome de migração inválido: {path.name}")
        found.append((int(m.group(1)), m.group(2), path))
    versions = [v for v, _, _ in found]
    if len(versions) != len(set(versions)):
        raise RuntimeError("Duas migrações com o mesmo número")
    return found


def check_role(conn: psycopg.Connection) -> None:
    """Para antes de criar qualquer coisa se a conexão não for a do app.

    - Schema atual precisa ser `omr` (search_path do role omr_app). Senão as tabelas iriam
      parar em `public`, que no Supabase fica exposto pela Data API.
    - Role sem superuser e sem BYPASSRLS. Com qualquer um dos dois, o RLS não protege nada.
    """
    row = conn.cursor(row_factory=dict_row).execute(
        """SELECT current_schema() AS schema, r.rolsuper AS superuser, r.rolbypassrls AS bypassrls
           FROM pg_roles r WHERE r.rolname = current_user"""
    ).fetchone()
    if row is None:
        raise RuntimeError("Não consegui ler o role da conexão em pg_roles.")
    if row["superuser"] or row["bypassrls"]:
        raise RuntimeError(
            "A conexão usa um role com superuser ou BYPASSRLS. Use o role do app (omr_app), "
            "criado pelo bootstrap em deploy/postgres/initdb/01-omr-bootstrap.sh."
        )
    if row["schema"] != EXPECTED_SCHEMA:
        raise RuntimeError(
            f"Schema atual é {row['schema']!r}, esperado {EXPECTED_SCHEMA!r}. Conecte com o role do app "
            "(omr_app), que tem search_path = omr pelo bootstrap em deploy/postgres/initdb/01-omr-bootstrap.sh."
        )


def _ensure_table(conn: psycopg.Connection) -> None:
    with conn.transaction():
        conn.execute("SELECT pg_advisory_xact_lock(%s)", (LOCK_KEY,))
        conn.execute(
            """CREATE TABLE IF NOT EXISTS schema_migrations (
                   version integer PRIMARY KEY,
                   name text NOT NULL,
                   applied_at timestamptz NOT NULL DEFAULT now()
               )"""
        )
        conn.execute("ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY")


def applied(conn: psycopg.Connection) -> set[int]:
    rows = conn.execute("SELECT version FROM schema_migrations").fetchall()
    return {r["version"] if isinstance(r, dict) else r[0] for r in rows}


def migrate(conn: psycopg.Connection, target: int | None = None) -> list[int]:
    """Aplica as migrações pendentes, em ordem, até `target` (inclusive; None = todas).
    Devolve as versões aplicadas agora."""
    # Em autocommit, cada `conn.transaction()` é um BEGIN/COMMIT de verdade (e não um savepoint).
    previous = conn.autocommit
    if not previous:
        conn.commit()
        conn.autocommit = True
    try:
        check_role(conn)
        _ensure_table(conn)
        done_now = []
        for version, name, path in available():
            if target is not None and version > target:
                break
            with conn.transaction():
                conn.execute("SELECT pg_advisory_xact_lock(%s)", (LOCK_KEY,))
                # Confere de novo depois do lock: outra instância pode ter aplicado enquanto esperávamos.
                if conn.execute("SELECT 1 FROM schema_migrations WHERE version = %s", (version,)).fetchone():
                    continue
                conn.execute(path.read_text(encoding="utf-8"))  # sem parâmetros: aceita vários comandos
                conn.execute("INSERT INTO schema_migrations (version, name) VALUES (%s, %s)", (version, name))
                done_now.append(version)
        return done_now
    finally:
        if not previous:
            conn.autocommit = False


def main() -> None:
    from .db import connect_direct

    with connect_direct() as conn:
        done = migrate(conn)
    print(f"migrações aplicadas agora: {done or 'nenhuma (schema em dia)'}")


if __name__ == "__main__":
    main()
