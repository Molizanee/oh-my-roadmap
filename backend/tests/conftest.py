"""Os testes rodam contra um Postgres de TESTE (nunca o real nem o do 3334).

DATABASE_URL precisa apontar para um banco descartável: a fixture apaga todas as tabelas do
schema do role no início da sessão de testes. No CI ele vem do service container; local, veja
docs/DEVELOPMENT.md (seção Testes).
"""
import os
import tempfile
from pathlib import Path

import pytest

_TMP = Path(tempfile.mkdtemp(prefix="omr-test-"))
os.environ.setdefault("STATIC_DIR", str(_TMP / "static"))
# Nunca olhar o /data/roadmap.db de quem roda os testes (ex.: dentro do container do app).
# Os testes da trava de start apontam para um arquivo próprio com monkeypatch.
os.environ["LEGACY_SQLITE_PATH"] = str(_TMP / "sem-sqlite-antigo.db")
os.environ.pop("OMR_IGNORE_LEGACY_SQLITE", None)

if not os.environ.get("DATABASE_URL"):
    pytest.exit("Defina DATABASE_URL com um Postgres de teste descartável (ver docs/DEVELOPMENT.md).", returncode=2)


def drop_all_tables() -> None:
    """Apaga tabelas e funções do schema do role (as funções vêm das migrações, ex.: create_plan)."""
    from app.db import connect_direct

    with connect_direct() as conn:
        rows = conn.execute(
            "SELECT tablename FROM pg_tables WHERE schemaname = current_schema()"
        ).fetchall()
        for r in rows:
            conn.execute(f'DROP TABLE IF EXISTS "{r["tablename"]}" CASCADE')
        funcs = conn.execute(
            """SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args FROM pg_proc p
               WHERE p.pronamespace = current_schema()::regnamespace"""
        ).fetchall()
        for f in funcs:
            conn.execute(f'DROP FUNCTION IF EXISTS "{f["proname"]}"({f["args"]}) CASCADE')


@pytest.fixture(scope="session", autouse=True)
def clean_database():
    drop_all_tables()
