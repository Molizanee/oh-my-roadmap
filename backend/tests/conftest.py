"""Os testes rodam contra um Postgres de TESTE (nunca o real nem o do 3334).

DATABASE_URL precisa apontar para um banco descartável: a fixture apaga todas as tabelas do
schema do role no início da sessão de testes. No CI ele vem do service container; local, veja
o README (seção Testes).
"""
import os
import tempfile
from pathlib import Path

import pytest

os.environ.setdefault("STATIC_DIR", str(Path(tempfile.mkdtemp(prefix="omr-test-")) / "static"))

if not os.environ.get("DATABASE_URL"):
    pytest.exit("Defina DATABASE_URL com um Postgres de teste descartável (ver README).", returncode=2)


def drop_all_tables() -> None:
    from app.db import connect_direct

    with connect_direct() as conn:
        rows = conn.execute(
            "SELECT tablename FROM pg_tables WHERE schemaname = current_schema()"
        ).fetchall()
        for r in rows:
            conn.execute(f'DROP TABLE IF EXISTS "{r["tablename"]}" CASCADE')


@pytest.fixture(scope="session", autouse=True)
def clean_database():
    drop_all_tables()
    yield
