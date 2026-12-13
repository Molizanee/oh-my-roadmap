"""Sessão do timer gravada uma vez só (MOL-87): `started_at` é a chave de idempotência do POST.

Com duas abas abertas num endereço http, o navegador não tem Web Locks e as duas abas gravam a
mesma sessão. O banco tem um índice único em sessions.started_at, e o POST repetido devolve a
sessão que já existe, sem erro.
"""

from concurrent.futures import ThreadPoolExecutor

import psycopg
import pytest

from app import migrate as mig
from app.db import connect_direct
from test_migration_0002 import legacy_db
from test_plan_api import client  # noqa: F401  (fixture)

STARTED = "2026-12-12T14:15:00.123Z"


def count_sessions():
    with connect_direct() as conn:
        return conn.execute("SELECT count(*) AS n, coalesce(sum(minutes), 0) AS m FROM sessions").fetchone()


def item_id():
    with connect_direct() as conn:
        return conn.execute("SELECT id FROM items ORDER BY id LIMIT 1").fetchone()["id"]


def test_same_started_at_is_saved_once(client):  # noqa: F811
    before = count_sessions()
    body = {"minutes": 45, "item_id": item_id(), "started_at": STARTED}
    first = client.post("/api/sessions", json=body)
    second = client.post("/api/sessions", json=body)
    assert first.status_code == 201
    assert second.status_code == 200
    assert second.json()["id"] == first.json()["id"]
    assert second.json()["minutes"] == 45
    after = count_sessions()
    assert after["n"] == before["n"] + 1
    assert after["m"] == before["m"] + 45


def test_repeated_post_keeps_the_first_values(client):  # noqa: F811
    first = client.post("/api/sessions", json={"minutes": 45, "started_at": STARTED}).json()
    again = client.post("/api/sessions", json={"minutes": 44, "started_at": STARTED})
    assert again.status_code == 200
    assert again.json()["minutes"] == 45
    assert again.json()["id"] == first["id"]


def test_same_instant_in_another_offset_is_the_same_session(client):  # noqa: F811
    first = client.post("/api/sessions", json={"minutes": 45, "started_at": STARTED}).json()
    again = client.post("/api/sessions", json={"minutes": 45, "started_at": "2026-12-12T11:15:00.123-03:00"})
    assert again.status_code == 200
    assert again.json()["id"] == first["id"]


def test_different_starts_are_different_sessions(client):  # noqa: F811
    before = count_sessions()
    assert client.post("/api/sessions", json={"minutes": 45, "started_at": STARTED}).status_code == 201
    other = "2026-12-12T14:15:00.124Z"
    assert client.post("/api/sessions", json={"minutes": 45, "started_at": other}).status_code == 201
    assert count_sessions()["n"] == before["n"] + 2


def test_manual_sessions_without_start_never_collide(client):  # noqa: F811
    before = count_sessions()
    for _ in range(2):
        r = client.post("/api/sessions", json={"minutes": 30})
        assert r.status_code == 201
        assert r.json()["started_at"] is None
    assert count_sessions()["n"] == before["n"] + 2


@pytest.mark.parametrize("value", ["2026-12-12T14:15:00", "ontem", ""])
def test_start_must_be_a_date_with_time_zone(client, value):  # noqa: F811
    r = client.post("/api/sessions", json={"minutes": 45, "started_at": value})
    assert r.status_code == 422


def test_concurrent_posts_save_once(client):  # noqa: F811
    before = count_sessions()
    body = {"minutes": 45, "started_at": STARTED}
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: client.post("/api/sessions", json=body), range(4)))
    codes = sorted(r.status_code for r in results)
    assert codes == [200, 200, 200, 201]
    assert len({r.json()["id"] for r in results}) == 1
    assert count_sessions()["n"] == before["n"] + 1


def test_migration_0003_keeps_every_session():
    legacy_db()
    with connect_direct() as conn:
        assert mig.migrate(conn, target=2) == [2]
        # Como no banco real: uma sessão sem item, além das duas do legado.
        conn.execute("INSERT INTO sessions (day, minutes, item_id, note) VALUES ('2026-12-12', 90, NULL, '')")
        conn.commit()
        before = conn.execute("SELECT * FROM sessions ORDER BY id").fetchall()
        assert mig.migrate(conn, target=3) == [3]
        after = conn.execute("SELECT * FROM sessions ORDER BY id").fetchall()
        assert [{k: v for k, v in r.items() if k != "started_at"} for r in after] == before
        assert all(r["started_at"] is None for r in after)

        # Nulos não colidem; o mesmo início, sim.
        conn.execute("INSERT INTO sessions (day, minutes) VALUES ('2026-12-12', 10)")
        conn.execute("INSERT INTO sessions (day, minutes) VALUES ('2026-12-12', 10)")
        conn.execute("INSERT INTO sessions (day, minutes, started_at) VALUES ('2026-12-12', 10, %s)", (STARTED,))
        with pytest.raises(psycopg.errors.UniqueViolation):
            conn.execute("INSERT INTO sessions (day, minutes, started_at) VALUES ('2026-12-12', 10, %s)", (STARTED,))
        conn.rollback()
