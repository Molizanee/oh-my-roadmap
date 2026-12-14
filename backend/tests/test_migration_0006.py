"""Migração 0006 (MOL-92 PR C): FKs compostas, fim do trigger da 0005 e materiais por trilha.

Parte do mesmo banco "como o real" do test_migration_0005 (conteúdo do seed e dados fictícios).
"""
import psycopg
import pytest

from app import migrate as mig
from app.db import connect_direct
from test_migration_0005 import leave_clean_database, old_rows, real_like_db  # noqa: F401
from test_multi_roadmap_api import add_other_roadmap

TRIGGERS = """SELECT tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
              WHERE c.relnamespace = current_schema()::regnamespace AND NOT t.tgisinternal ORDER BY 1"""

CROSS = {
    "nodes": "UPDATE nodes SET section_id = 'outro-s' WHERE id = (SELECT min(id) FROM nodes WHERE roadmap_id = %s)",
    "items": "UPDATE items SET roadmap_id = 'outro' WHERE id = (SELECT min(id) FROM items WHERE roadmap_id = %s)",
}


def active(conn) -> str:
    return conn.execute("SELECT id FROM roadmaps WHERE active").fetchone()["id"]


def test_0006_keeps_rows_and_drops_the_trigger():
    real_like_db()
    with connect_direct() as conn:
        mig.migrate(conn, target=5)
        conn.commit()
        rows = old_rows(conn)
        assert len(conn.execute(TRIGGERS).fetchall()) == 5
        assert mig.migrate(conn, target=6) == [6]
        assert old_rows(conn) == rows
        assert conn.execute(TRIGGERS).fetchall() == []
        assert conn.execute("SELECT to_regprocedure('fill_roadmap_id()') AS f").fetchone()["f"] is None
        assert {r["materials"] for r in conn.execute("SELECT materials::text FROM sections")} == {"[]"}
        assert mig.migrate(conn, target=6) == []  # M4: de novo, nada muda
        assert old_rows(conn) == rows


@pytest.mark.parametrize("table", ["nodes", "items"])
def test_0006_refuses_content_crossing_roadmaps(table):
    real_like_db()
    with connect_direct() as conn:
        mig.migrate(conn, target=5)
        conn.commit()
    add_other_roadmap()
    with connect_direct() as conn:
        rid = active(conn)
        conn.execute(CROSS[table], (rid,))
        conn.commit()
        rows = old_rows(conn)
        with pytest.raises(psycopg.errors.RaiseException, match="0006: há"):
            mig.migrate(conn)
        conn.rollback()
        assert 6 not in mig.applied(conn)
        assert old_rows(conn) == rows
        assert len(conn.execute(TRIGGERS).fetchall()) == 5


@pytest.mark.parametrize("sql", [
    # tópico do roadmap pausado numa trilha do ativo
    "INSERT INTO nodes (id, section_id, title, description, materials, position, roadmap_id) "
    "VALUES ('cruzado', (SELECT min(id) FROM sections WHERE roadmap_id = %(r)s), 'x', '', '[]', 9, 'outro')",
    # item do ativo num tópico do pausado
    "INSERT INTO items (id, node_id, title, hours, position, roadmap_id) "
    "VALUES ('cruzado', 'outro-n', 'x', 1, 9, %(r)s)",
    # mover a trilha do pausado para o ativo deixa os tópicos dela para trás
    "UPDATE sections SET roadmap_id = %(r)s WHERE id = 'outro-s'",
])
def test_0006_fk_blocks_crossing_roadmaps_at_commit(sql):
    real_like_db()
    with connect_direct() as conn:
        mig.migrate(conn)
        conn.commit()
    add_other_roadmap()
    with connect_direct() as conn:
        conn.execute(sql, {"r": active(conn)})
        with pytest.raises(psycopg.errors.ForeignKeyViolation):
            conn.commit()


def test_0006_insert_without_roadmap_id_now_fails():
    real_like_db()
    with connect_direct() as conn:
        mig.migrate(conn)
        conn.commit()
        with pytest.raises(psycopg.errors.NotNullViolation):
            conn.execute("INSERT INTO sections (id, title, subtitle, position) VALUES ('sem-roadmap', 'x', '', 9)")


@pytest.mark.parametrize("materials", ["{}", '"texto"', "[" + ",".join(["{}"] * 51) + "]"])
def test_0006_materials_must_be_a_short_list(materials):
    real_like_db()
    with connect_direct() as conn:
        mig.migrate(conn)
        conn.commit()
        with pytest.raises(psycopg.errors.CheckViolation):
            conn.execute("UPDATE sections SET materials = %s::jsonb", (materials,))
