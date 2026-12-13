"""Tempo esgotado da sessão (MOL-88), sobre o banco do test_plan_api (plano a partir de 13/12/2026, datas fictícias).

Em 13/12 a meta é 3h e o card Estudo de hoje tem py-beginner-02 (2h) e py-beginner-03 (1h de 3h).
A sessão de 45 min e a extensão de "+10 min" são duas sessões, cada uma com o seu `started_at`.
"""
from test_agenda_api import at
from test_plan_api import client, set_now  # noqa: F401 (fixture)
from test_session_idempotency import count_sessions

SESSION = "2026-12-13T14:00:00.000Z"
EXTENSION = "2026-12-13T14:46:30.000Z"  # "+10 min" um pouco depois do fim da sessão


def today(client):  # noqa: F811
    return client.get("/api/agenda").json()["days"][0]


def card(day: dict) -> list[dict]:
    """Itens que o card Estudo de hoje mostra: os que ainda não foram concluídos."""
    return [it for it in day["items"] if it["status"] != "done"]


def item(day: dict, item_id: str) -> dict:
    return next(it for it in day["items"] if it["id"] == item_id)


def test_session_and_extension_count_once_each_and_the_item_stays_with_what_is_left(client, monkeypatch):  # noqa: F811
    set_now(monkeypatch, at("2026-12-13T15:00:00"))
    before = count_sessions()
    first = client.post("/api/sessions", json={"minutes": 45, "item_id": "py-beginner-02", "started_at": SESSION})
    assert first.status_code == 201
    day = today(client)
    assert (day["goal_min"], day["studied_min"]) == (180, 45)  # o rodapé: 45 de 180 min, faltam 135
    assert (item(day, "py-beginner-02")["studied_min"], item(day, "py-beginner-02")["left_min"]) == (45, 75)

    # "+10 min": outra sessão no mesmo item; a extensão gravada de novo (outra aba, recarga) não conta duas vezes.
    ext = {"minutes": 10, "item_id": "py-beginner-02", "started_at": EXTENSION}
    assert client.post("/api/sessions", json=ext).status_code == 201
    again = client.post("/api/sessions", json=ext)
    assert again.status_code == 200
    # A sessão também não grava de novo.
    assert client.post("/api/sessions", json={"minutes": 45, "item_id": "py-beginner-02",
                                              "started_at": SESSION}).status_code == 200
    after = count_sessions()
    assert (after["n"] - before["n"], after["m"] - before["m"]) == (2, 55)

    day = today(client)
    assert day["studied_min"] == 55
    left = item(day, "py-beginner-02")
    # Sobraram horas no item: ele continua no card com o que falta.
    assert left["status"] != "done"
    assert (left["studied_min"], left["left_min"]) == (55, 65)
    assert card(day)[0]["id"] == "py-beginner-02"


def test_mark_done_closes_the_whole_item_and_the_card_shows_the_next(client, monkeypatch):  # noqa: F811
    set_now(monkeypatch, at("2026-12-13T15:00:00"))
    assert client.post("/api/sessions", json={"minutes": 45, "item_id": "py-beginner-02",
                                              "started_at": SESSION}).status_code == 201
    assert card(today(client))[0]["id"] == "py-beginner-02"

    # "Marcar como feito" com 1h15 sobrando no item.
    r = client.put("/api/items/py-beginner-02/status", json={"status": "done"})
    assert r.status_code == 200
    assert r.json() == {"id": "py-beginner-02", "status": "done"}

    day = today(client)
    assert day["studied_min"] == 45  # os minutos da sessão continuam contando na meta
    assert item(day, "py-beginner-02")["status"] == "done"
    nxt = card(day)[0]
    assert nxt["id"] == "py-beginner-03"
    assert nxt["left_min"] == 180
    assert "py-beginner-02" not in [it["id"] for it in card(day)]
    # O item concluído não volta em outro dia da agenda.
    later = client.get("/api/agenda?from=2026-12-14&to=2026-12-20").json()["days"]
    assert all(it["id"] != "py-beginner-02" for d in later for it in d["items"])


def test_zero_minute_extension_is_not_saved_by_the_api(client, monkeypatch):  # noqa: F811
    set_now(monkeypatch, at("2026-12-13T15:00:00"))
    before = count_sessions()
    r = client.post("/api/sessions", json={"minutes": 0, "item_id": "py-beginner-02", "started_at": EXTENSION})
    assert r.status_code == 422
    assert count_sessions()["n"] == before["n"]

