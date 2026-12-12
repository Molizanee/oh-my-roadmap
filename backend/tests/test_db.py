"""MOL-82: migrações, RLS e regra de sslmode."""
import os

import psycopg
import pytest
from psycopg.rows import dict_row

from app import migrate as mig
from app.db import check_database_url, connect_direct

TABLES = {"sections", "nodes", "items", "progress", "sessions", "periods", "settings", "schema_migrations"}


def test_migrate_twice_has_no_effect():
    with connect_direct() as conn:
        mig.migrate(conn)
        before = conn.execute("SELECT version, applied_at FROM schema_migrations ORDER BY version").fetchall()
        assert mig.migrate(conn) == []
        after = conn.execute("SELECT version, applied_at FROM schema_migrations ORDER BY version").fetchall()
    assert before == after
    assert [r["version"] for r in after] == [v for v, _, _ in mig.available()]


def test_failed_migration_rolls_back_whole_file(tmp_path, monkeypatch):
    for v, name, path in mig.available():
        (tmp_path / path.name).write_text(path.read_text())
    (tmp_path / "9999_quebrada.sql").write_text(
        "CREATE TABLE tabela_que_nao_pode_ficar (id int);\nSELECT * FROM tabela_inexistente;"
    )
    monkeypatch.setattr(mig, "MIGRATIONS_DIR", tmp_path)
    with connect_direct() as conn:
        with pytest.raises(psycopg.errors.UndefinedTable):
            mig.migrate(conn)
        conn.rollback()
        assert conn.execute("SELECT to_regclass('tabela_que_nao_pode_ficar') AS t").fetchone()["t"] is None
        assert not conn.execute("SELECT 1 FROM schema_migrations WHERE version = 9999").fetchone()


def test_migrate_stops_at_target(tmp_path, monkeypatch):
    for v, name, path in mig.available():
        (tmp_path / path.name).write_text(path.read_text())
    (tmp_path / "9998_depois_do_alvo.sql").write_text("CREATE TABLE tabela_depois_do_alvo (id int);")
    monkeypatch.setattr(mig, "MIGRATIONS_DIR", tmp_path)
    with connect_direct() as conn:
        mig.migrate(conn, target=9997)
        assert conn.execute("SELECT to_regclass('tabela_depois_do_alvo') AS t").fetchone()["t"] is None
        assert not conn.execute("SELECT 1 FROM schema_migrations WHERE version = 9998").fetchone()


def test_rls_enabled_on_every_table():
    with connect_direct() as conn:
        mig.migrate(conn)
        rows = conn.execute(
            """SELECT c.relname, c.relrowsecurity FROM pg_class c
               JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = current_schema() AND c.relkind = 'r'"""
        ).fetchall()
    found = {r["relname"]: r["relrowsecurity"] for r in rows}
    assert TABLES <= set(found)
    assert all(found[t] for t in TABLES), found


def test_app_role_is_not_superuser_nor_bypassrls():
    with connect_direct() as conn:
        r = conn.execute(
            "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user"
        ).fetchone()
    assert r == {"rolsuper": False, "rolbypassrls": False}


def test_migrate_refuses_schema_other_than_omr():
    with connect_direct() as conn:
        conn.execute("SET search_path = public")
        with pytest.raises(RuntimeError, match="esperado 'omr'"):
            mig.migrate(conn)
        conn.rollback()
        assert conn.execute("SELECT to_regclass('public.schema_migrations') AS t").fetchone()["t"] is None


@pytest.mark.skipif(not os.environ.get("OMR_TEST_ADMIN_URL"), reason="sem URL de superuser de teste (OMR_TEST_ADMIN_URL)")
def test_migrate_refuses_superuser():
    with psycopg.connect(os.environ["OMR_TEST_ADMIN_URL"], row_factory=dict_row) as admin:
        admin.execute("SET search_path = omr")  # mesmo schema do app: só o role é o problema
        before = admin.execute("SELECT count(*) AS n FROM pg_tables WHERE schemaname = 'omr'").fetchone()["n"]
        with pytest.raises(RuntimeError, match="superuser"):
            mig.migrate(admin)
        admin.rollback()
        assert admin.execute("SELECT count(*) AS n FROM pg_tables WHERE schemaname = 'omr'").fetchone()["n"] == before


@pytest.mark.skipif(not os.environ.get("OMR_TEST_PROBE_URL"), reason="sem role de prova (OMR_TEST_PROBE_URL)")
def test_other_role_sees_nothing_even_with_grants():
    """Um role sem BYPASSRLS, mesmo com SELECT concedido, não vê linha nenhuma (default-deny)."""
    probe_url = os.environ["OMR_TEST_PROBE_URL"]
    probe_user = psycopg.conninfo.conninfo_to_dict(probe_url)["user"]
    with connect_direct() as conn:
        mig.migrate(conn)
        conn.execute("INSERT INTO settings (key, value) VALUES ('rls_probe', '1') ON CONFLICT DO NOTHING")
        conn.execute(f'GRANT USAGE ON SCHEMA "{conn.execute("SELECT current_schema() AS s").fetchone()["s"]}" TO "{probe_user}"')
        conn.execute(f'GRANT SELECT ON settings TO "{probe_user}"')
        schema = conn.execute("SELECT current_schema() AS s").fetchone()["s"]
    try:
        with psycopg.connect(probe_url) as probe:
            n = probe.execute(f'SELECT count(*) FROM "{schema}".settings').fetchone()[0]
        assert n == 0
    finally:
        with connect_direct() as conn:
            conn.execute(f'REVOKE SELECT ON settings FROM "{probe_user}"')
            conn.execute(f'REVOKE USAGE ON SCHEMA "{schema}" FROM "{probe_user}"')
            conn.execute("DELETE FROM settings WHERE key = 'rls_probe'")


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://u:p@db:5432/omr?sslmode=disable",
        "postgresql://u:p@localhost/omr?sslmode=disable",
        "postgresql://u:p@aws-0-us-east-2.pooler.supabase.com:5432/postgres?sslmode=require",
        "postgresql://u:p@ep-x.us-east-2.aws.neon.tech/db?sslmode=verify-full&sslrootcert=system",
    ],
)
def test_accepted_urls(url):
    check_database_url(url)


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://u:segredo@aws-0-us-east-2.pooler.supabase.com:5432/postgres?sslmode=disable",
        "postgresql://u:segredo@ep-x.aws.neon.tech/db?sslmode=prefer",
        "postgresql://u:segredo@db:5432/omr",  # sem sslmode explícito
    ],
)
def test_rejected_urls_never_leak_the_secret(url):
    with pytest.raises(RuntimeError) as exc:
        check_database_url(url)
    assert "segredo" not in str(exc.value)


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://u:segredo@34.1.2.3:5432/postgres?sslmode=disable",  # IP público
        "postgresql://u:segredo@db.example.com/omr?sslmode=allow",
    ],
)
def test_rejected_remote_hosts(url):
    with pytest.raises(RuntimeError):
        check_database_url(url)
