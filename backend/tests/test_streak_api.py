"""MOL-80: GET /api/streak e os campos do streak no /api/summary (S7, S7b, S7c, S11 e a rota).

Mesmo banco de partida do test_plan_api (plano de 13/12/2026 a 28/02/2027, sessões em 11 e 12/12,
antes do início). De 13 a 16/12 são dias de estudo, sem Off. O relógio é trocado por teste.
"""
from datetime import datetime

from test_plan_api import client, set_now  # noqa: F401  (fixture usada pelos testes)


def at(iso_utc: str) -> datetime:
    return datetime.fromisoformat(iso_utc + "+00:00")


def meet(c, day: str) -> None:
    """Grava uma sessão com a meta inteira do dia."""
    goal = c.get("/api/days", params={"from": day, "to": day}).json()[0]["goal_min"]
    assert c.post("/api/sessions", json={"day": day, "minutes": goal}).status_code == 201


def test_streak_before_plan_start(client):
    s = client.get("/api/streak").json()
    assert s["today"] == "2026-12-12"
    assert (s["current"], s["shields"], s["progress_to_next"], s["met_total"]) == (0, 0, 0, 0)
    assert (s["today_status"], s["today_goal_min"], s["today_remaining_min"]) == ("outside", None, None)
    assert s["shield_every"] == 3
    assert len(s["days"]) == 14
    assert s["days"][-1]["date"] == "2026-12-12"
    by_date = {d["date"]: d for d in s["days"]}
    # S13 pela rota: sessões antes do início aparecem, mas ficam fora do plano.
    assert (by_date["2026-12-11"]["status"], by_date["2026-12-11"]["studied_min"]) == ("outside", 120)


def test_s7_today_is_pending_until_midnight(client, monkeypatch):
    set_now(monkeypatch, at("2026-12-16T02:59:00"))  # 15/12, 23:59 em São Paulo
    meet(client, "2026-12-13")
    meet(client, "2026-12-14")
    s = client.get("/api/streak", params={"days": 3}).json()
    assert s["today"] == "2026-12-15"
    assert (s["current"], s["progress_to_next"], s["today_status"]) == (2, 2, "pending")
    assert s["today_remaining_min"] == s["today_goal_min"] > 0
    assert [d["status"] for d in s["days"]] == ["met", "met", "pending"]


def test_s7b_day_is_lost_after_midnight(client, monkeypatch):
    set_now(monkeypatch, at("2026-12-16T02:59:00"))
    meet(client, "2026-12-13")
    meet(client, "2026-12-14")
    set_now(monkeypatch, at("2026-12-16T03:00:00"))  # 16/12, 00:00 em São Paulo
    s = client.get("/api/streak", params={"days": 2}).json()
    assert s["today"] == "2026-12-16"
    assert [(d["date"], d["status"]) for d in s["days"]] == [("2026-12-15", "missed"), ("2026-12-16", "pending")]
    assert (s["current"], s["shields"], s["progress_to_next"]) == (0, 0, 2)


def test_s7c_server_in_utc(client, monkeypatch):
    set_now(monkeypatch, at("2026-12-15T02:30:00"))  # ainda 14/12 em São Paulo (UTC-3)
    assert client.get("/api/streak").json()["today"] == "2026-12-14"


def test_s11_session_past_midnight_counts_on_start_day(client, monkeypatch):
    # O timer começou 23:40 de 15/12 e terminou 00:25 de 16/12: grava no dia em que começou (P2).
    set_now(monkeypatch, at("2026-12-16T03:25:00"))
    assert client.post("/api/sessions", json={"day": "2026-12-15", "minutes": 45}).status_code == 201
    days = client.get("/api/streak", params={"days": 2}).json()["days"]
    assert [(d["date"], d["studied_min"]) for d in days] == [("2026-12-15", 45), ("2026-12-16", 0)]


def test_shield_and_summary_use_the_same_numbers(client, monkeypatch):
    set_now(monkeypatch, at("2026-12-17T15:00:00"))  # 17/12
    for day in ("2026-12-13", "2026-12-14", "2026-12-15"):
        meet(client, day)
    s = client.get("/api/streak").json()
    assert (s["current"], s["shields"], s["progress_to_next"], s["met_total"]) == (3, 0, 0, 3)
    by_date = {d["date"]: d["status"] for d in s["days"]}
    assert (by_date["2026-12-16"], by_date["2026-12-17"]) == ("protected", "pending")
    summary = client.get("/api/summary").json()
    assert (summary["streak_days"], summary["shields"], summary["progress_to_next"]) == (3, 0, 0)


def test_streak_days_param_is_limited(client):
    assert client.get("/api/streak", params={"days": 0}).status_code == 422
    assert client.get("/api/streak", params={"days": 401}).status_code == 422
    assert len(client.get("/api/streak", params={"days": 400}).json()["days"]) == 400
