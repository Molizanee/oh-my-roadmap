"""MOL-91: tela "Editar roadmap" (básico, metas, horário, períodos e prévia "Como vai ficar").

Mesmo banco de partida do test_plan_api (plano de 13/12/2026 a 28/02/2027, metas desde 13/12).
"""
from datetime import date, datetime

import psycopg
import pytest

from app import engine
from app.db import connect_direct
from test_plan_api import client, set_now  # noqa: F401 (fixture)

ON_START = datetime.fromisoformat("2026-12-13T15:00:00+00:00")  # 13/12, dia em que as metas começam
LATER = datetime.fromisoformat("2026-12-20T15:00:00+00:00")
WORK_ONLY = "ai-engineer-work-only"
OFF = "ai-engineer-off"
VACATION = "ai-engineer-work-vacation"
D = date.fromisoformat


def snapshot():
    with connect_direct() as conn:
        return {t: conn.execute(f"SELECT * FROM {t} ORDER BY 1").fetchall()  # noqa: S608 (nomes fixos)
                for t in ("roadmaps", "day_types", "day_type_goals", "plan_periods", "sessions", "progress")}


def draft(client, **over):
    """Rascunho igual ao que está salvo (a tela abre assim)."""
    plan = client.get("/api/plan").json()
    body = {
        "start_date": plan["start_date"],
        "end_date": plan["end_date"],
        "goals": {},
        "periods": [{k: p[k] for k in ("id", "day_type_id", "start_date", "end_date", "label")} for p in plan["periods"]],
    }
    return {**body, **over}


# ---------------------------------------------------------------- motor (funções puras)

def test_apply_goal_keeps_past_and_drops_future_rows():
    rows = [(D("2026-12-13"), 180), (D("2027-01-10"), 240)]
    assert engine.apply_goal(rows, D("2026-12-13"), D("2026-12-20"), 60) == [
        (D("2026-12-13"), 180), (D("2026-12-20"), 60)]
    # plano antes das metas e troca no dia em que elas começam (M1): o passado fica com a meta antiga
    assert engine.apply_goal([(D("2026-12-13"), 180)], D("2026-12-05"), D("2026-12-13"), 60) == [
        (D("2026-12-05"), 180), (D("2026-12-13"), 60)]
    # metas que começam depois de hoje
    assert engine.apply_goal([(D("2026-12-20"), 180)], D("2026-12-05"), D("2026-12-13"), 60) == [
        (D("2026-12-05"), 180), (D("2026-12-13"), 60)]
    # plano ainda não começou: vale desde o início, sem linha extra
    assert engine.apply_goal([(D("2027-01-01"), 180)], D("2027-01-01"), D("2027-01-01"), 60) == [(D("2027-01-01"), 60)]
    assert engine.apply_goal([], D("2027-01-01"), D("2027-01-05"), 60) == [(D("2027-01-05"), 60)]


def test_overlapping_period_only_same_type():
    periods = [
        {"id": "a", "day_type_id": OFF, "start_date": D("2031-01-10"), "end_date": D("2031-01-15"), "label": "Viagem"},
        {"id": "b", "day_type_id": VACATION, "start_date": D("2031-01-01"), "end_date": D("2031-01-31"), "label": ""},
    ]
    assert engine.overlapping_period(periods, OFF, D("2031-01-15"), D("2031-01-20"))["id"] == "a"
    assert engine.overlapping_period(periods, OFF, D("2031-01-16"), D("2031-01-20")) is None
    assert engine.overlapping_period(periods, OFF, D("2031-01-10"), D("2031-01-12"), exclude_id="a") is None
    assert engine.overlapping_period(periods, WORK_ONLY, D("2031-01-10"), D("2031-01-12")) is None


def test_segments_group_days_with_same_type_and_label():
    plan = engine.Plan(
        start=D("2030-03-04"), end=D("2030-03-13"), default_day_type_id="w",
        day_types={"w": {"id": "w", "kind": "work_only", "name": "Trabalho"},
                   "o": {"id": "o", "kind": "off", "name": "Off"}},
        periods=[{"id": "p", "day_type_id": "o", "start_date": D("2030-03-06"), "end_date": D("2030-03-07"), "label": "Folga"}],
    )
    assert [(s["start_date"], s["end_date"], s["days"], s["kind"]) for s in engine.segments(plan)] == [
        ("2030-03-04", "2030-03-05", 2, "work_only"),
        ("2030-03-06", "2030-03-07", 2, "off"),
        ("2030-03-08", "2030-03-13", 6, "work_only"),
    ]


# ---------------------------------------------------------------- básico

def test_put_plan_saves_title_and_objective(client):
    r = client.put("/api/plan", json={"title": "  Roadmap de exemplo ", "objective": " Aprender o básico "})
    assert r.status_code == 200
    plan = r.json()
    assert (plan["title"], plan["objective"]) == ("Roadmap de exemplo", "Aprender o básico")
    assert client.get("/api/summary").json()["objective"] == "Aprender o básico"
    # campos ausentes não mudam
    plan = client.put("/api/plan", json={"end_date": "2027-03-31"}).json()
    assert (plan["title"], plan["end_date"]) == ("Roadmap de exemplo", "2027-03-31")
    assert client.put("/api/plan", json={"title": "   "}).status_code == 422
    assert client.put("/api/plan", json={"title": "x" * 121}).status_code == 422
    assert client.put("/api/plan", json={"start_date": "2027-04-01"}).status_code == 422  # depois do fim


def test_end_auto_uses_the_projection_once(client):
    summary = client.get("/api/summary").json()
    preview = client.post("/api/plan/preview", json=draft(client, end_date=None)).json()
    assert preview["end_auto"] is True
    assert preview["pace"] is None
    assert preview["days_late"] is None
    plan = client.put("/api/plan", json={"end_auto": True}).json()
    assert plan["end_date"] == preview["end_date"] == preview["projected_finish"] == summary["projected_finish"]
    # o fim não é recalculado depois: mudar uma meta não mexe no fim salvo
    client.put(f"/api/day-types/{WORK_ONLY}/goal", json={"weekday": 60, "saturday": 60, "sunday": 60})
    assert client.get("/api/plan").json()["end_date"] == plan["end_date"]


# ---------------------------------------------------------------- horário

def test_day_type_schedule_is_plain_text(client):
    r = client.put(f"/api/day-types/{WORK_ONLY}", json={"schedule": " 06:00 a 09:00, antes do trabalho "})
    assert r.status_code == 200
    assert r.json()["schedule"] == "06:00 a 09:00, antes do trabalho"
    types = {t["id"]: t for t in client.get("/api/plan").json()["day_types"]}
    assert types[WORK_ONLY]["schedule"] == "06:00 a 09:00, antes do trabalho"
    assert types[VACATION]["schedule"] == ""
    assert client.put(f"/api/day-types/{WORK_ONLY}", json={"schedule": "x" * 61}).status_code == 422
    assert client.put("/api/day-types/nao-existe", json={"schedule": "x"}).status_code == 404


def test_migration_0004_adds_empty_schedule_with_limit(client):
    with connect_direct() as conn:
        assert {r["schedule"] for r in conn.execute("SELECT schedule FROM day_types")} == {""}
        with pytest.raises(psycopg.errors.CheckViolation):
            conn.execute("UPDATE day_types SET schedule = %s WHERE id = %s", ("x" * 61, WORK_ONLY))


# ---------------------------------------------------------------- períodos

def test_periods_of_same_type_cannot_overlap(client):
    body = {"day_type_id": OFF, "start_date": "2027-01-15", "end_date": "2027-01-20", "label": "Folga"}
    r = client.post("/api/periods", json=body)
    assert r.status_code == 422
    assert "Off" in r.json()["detail"]
    assert "11/01/2027 a 17/01/2027" in r.json()["detail"]
    # tipo diferente pode se cruzar: vale o mais específico
    r = client.post("/api/periods", json={**body, "day_type_id": VACATION})
    assert r.status_code == 201
    vac = r.json()["id"]
    days = {d["date"]: d["kind"] for d in client.get("/api/days", params={"from": "2027-01-15", "to": "2027-01-18"}).json()}
    assert days == {"2027-01-15": "off", "2027-01-16": "off", "2027-01-17": "off", "2027-01-18": "work_vacation"}
    # editar o próprio período não conflita com ele mesmo
    assert client.put(f"/api/periods/{vac}", json={**body, "day_type_id": VACATION, "end_date": "2027-01-22"}).status_code == 200
    # mas não pode ir para cima de outro do mesmo tipo
    r = client.put(f"/api/periods/{vac}", json={**body, "day_type_id": VACATION, "start_date": "2027-01-08"})
    assert r.status_code == 422
    assert "04/01/2027 a 10/01/2027" in r.json()["detail"]
    # encostar (um termina, o outro começa no dia seguinte) pode
    assert client.post("/api/periods", json={**body, "start_date": "2027-01-18", "end_date": "2027-01-19"}).status_code == 201


# ---------------------------------------------------------------- prévia

def test_preview_writes_nothing_and_matches_the_card(client, monkeypatch):
    set_now(monkeypatch, LATER)
    before = snapshot()
    plan = client.get("/api/plan").json()
    summary = client.get("/api/summary").json()
    r = client.post("/api/plan/preview", json=draft(client))
    assert r.status_code == 200
    p = r.json()
    assert p["totals"] == plan["totals"]
    assert (p["projected_finish"], p["pace"]) == (summary["projected_finish"], summary["pace"])
    assert p["end_auto"] is False
    assert sum(s["days"] for s in p["segments"]) == plan["totals"]["days"]
    # mudar metas, períodos e datas no rascunho
    changed = draft(client, end_date="2027-03-31", goals={WORK_ONLY: {"weekday": 60, "saturday": 60, "sunday": 60}},
                    periods=[{"day_type_id": OFF, "start_date": "2027-03-01", "end_date": "2027-03-31", "label": "Pausa"}])
    p2 = client.post("/api/plan/preview", json=changed).json()
    assert p2["totals"]["days"] == plan["totals"]["days"] + 31
    assert p2["segments"][-1]["label"] == "Pausa"
    assert snapshot() == before


def test_preview_days_late(client, monkeypatch):
    set_now(monkeypatch, LATER)
    p = client.post("/api/plan/preview", json=draft(client, end_date="2026-12-31")).json()
    finish = D(p["projected_finish"])
    assert p["pace"] == "atrasado"
    assert p["days_late"] == (finish - D("2026-12-31")).days > 0


@pytest.mark.parametrize("change", [
    {"end_date": "2026-12-01"},
    {"end_date": "2030-12-31"},  # mais de 3 anos
    {"goals": {OFF: {"weekday": 60, "saturday": 60, "sunday": 60}}},
    {"goals": {WORK_ONLY: {"weekday": 90, "saturday": 60, "sunday": 60}}},  # fora das opções
    {"periods": [{"day_type_id": OFF, "start_date": "2027-01-05", "end_date": "2027-01-01", "label": ""}]},
    {"periods": [{"day_type_id": "nao-existe", "start_date": "2027-01-01", "end_date": "2027-01-02", "label": ""}]},
    {"periods": [{"day_type_id": OFF, "start_date": "2027-01-01", "end_date": "2027-01-05", "label": "A"},
                 {"day_type_id": OFF, "start_date": "2027-01-05", "end_date": "2027-01-09", "label": "B"}]},
])
def test_preview_validation(client, change):
    r = client.post("/api/plan/preview", json=draft(client, **change))
    assert r.status_code == 422


def test_preview_overlap_message_names_the_period(client):
    periods = [{"day_type_id": OFF, "start_date": "2031-01-01", "end_date": "2031-01-05", "label": "Viagem"},
               {"day_type_id": OFF, "start_date": "2031-01-04", "end_date": "2031-01-09", "label": "Outra"}]
    r = client.post("/api/plan/preview", json=draft(client, periods=periods))
    assert r.status_code == 422
    assert "Viagem" in r.json()["detail"]
    assert "01/01/2031 a 05/01/2031" in r.json()["detail"]


# ---------------------------------------------------------------- metas: plano antes das metas

def test_goal_change_with_plan_before_goals_keeps_past_days(client, monkeypatch):
    """Plano começa em 05/12, metas em 13/12 e a troca é salva em 13/12 (M1): nenhum dia antes
    de hoje muda, e a prévia bate com o que fica salvo."""
    client.put("/api/plan", json={"start_date": "2026-12-05"})
    set_now(monkeypatch, ON_START)
    past = client.get("/api/days", params={"from": "2026-12-05", "to": "2026-12-12"}).json()
    streak = client.get("/api/streak").json()
    goals = {"weekday": 60, "saturday": 60, "sunday": 60}

    preview = client.post("/api/plan/preview", json=draft(client, goals={WORK_ONLY: goals})).json()
    assert client.put(f"/api/day-types/{WORK_ONLY}/goal", json=goals).status_code == 200
    plan = client.get("/api/plan").json()

    assert client.get("/api/days", params={"from": "2026-12-05", "to": "2026-12-12"}).json() == past
    after = client.get("/api/streak").json()
    assert (after["current"], after["shields"]) == (streak["current"], streak["shields"])
    assert preview["totals"] == plan["totals"]
    assert preview["projected_finish"] == plan["projected_finish"]
    future = client.get("/api/days", params={"from": "2026-12-13", "to": "2026-12-31"}).json()
    assert all(d["goal_min"] == 60 for d in future if d["day_type_id"] == WORK_ONLY)


# ---------------------------------------------------------------- salvar numa transação só

GOALS_1H = {"weekday": 60, "saturday": 60, "sunday": 60}


def edit(client, **over):
    """Corpo do "Salvar": o rascunho da prévia mais nome, objetivo e horários."""
    plan = client.get("/api/plan").json()
    return {**draft(client), "title": plan["title"], "objective": plan["objective"], "schedules": {},
            "base_ids": [p["id"] for p in plan["periods"]], "base_version": plan["periods_version"], **over}


def by_label(plan):
    return {p["label"]: (p["start_date"], p["end_date"]) for p in plan["periods"] if p["label"]}


def with_holidays(client):
    """Dois períodos Off vizinhos (datas fictícias), já salvos."""
    body = edit(client)
    body["periods"] += [
        {"day_type_id": OFF, "start_date": "2030-12-22", "end_date": "2030-12-29", "label": "Natal"},
        {"day_type_id": OFF, "start_date": "2030-12-30", "end_date": "2031-01-05", "label": "Ano novo"},
    ]
    r = client.put("/api/plan/edit", json=body)
    assert r.status_code == 200
    return r.json()


def move(body, dates):
    """Troca as datas dos períodos do corpo pelo rótulo: {"Natal": (início, fim)}."""
    for p in body["periods"]:
        if p["label"] in dates:
            p["start_date"], p["end_date"] = dates[p["label"]]
    return body


def test_edit_moves_two_neighbor_periods_at_once(client):
    """Natal 22/12 a 29/12 e Ano novo 30/12 a 05/01 viram 22/12 a 31/12 e 01/01 a 05/01. Período
    a período, o Natal novo cruzaria o Ano novo ainda gravado; o estado final é válido."""
    with_holidays(client)
    new = {"Natal": ("2030-12-22", "2030-12-31"), "Ano novo": ("2031-01-01", "2031-01-05")}
    r = client.put("/api/plan/edit", json=move(edit(client), new))
    assert r.status_code == 200
    assert by_label(r.json()) == {**by_label(client.get("/api/plan").json()), **new}
    assert len(r.json()["periods"]) == 7


def test_edit_swaps_the_dates_of_two_periods(client):
    plan = with_holidays(client)
    ids = {p["label"]: p["id"] for p in plan["periods"] if p["label"] in ("Natal", "Ano novo")}
    swapped = {"Natal": ("2030-12-30", "2031-01-05"), "Ano novo": ("2030-12-22", "2030-12-29")}
    r = client.put("/api/plan/edit", json=move(edit(client), swapped))
    assert r.status_code == 200
    after = {p["label"]: p for p in r.json()["periods"] if p["label"] in ("Natal", "Ano novo")}
    assert {k: (p["start_date"], p["end_date"]) for k, p in after.items()} == swapped
    assert {k: p["id"] for k, p in after.items()} == ids  # os mesmos períodos, não cópias


def test_edit_invalid_final_state_saves_nothing(client, monkeypatch):
    """Nome, metas e horário mudam junto com um período que cruza outro: 422 e nada gravado."""
    set_now(monkeypatch, LATER)
    with_holidays(client)
    before = snapshot()
    body = move(edit(client, title="Outro nome", goals={WORK_ONLY: GOALS_1H}, schedules={WORK_ONLY: "06:00"}),
                {"Natal": ("2030-12-22", "2030-12-30")})
    r = client.put("/api/plan/edit", json=body)
    assert r.status_code == 422
    assert "se cruzam" in r.json()["detail"]
    assert snapshot() == before


@pytest.mark.parametrize("change", [
    {"title": "   "},
    {"end_date": "2026-12-01"},
    {"goals": {OFF: GOALS_1H}},
    {"schedules": {"nao-existe": "06:00"}},
    {"schedules": {WORK_ONLY: "x" * 61}},
    {"periods": [{"id": "nao-existe", "day_type_id": OFF, "start_date": "2031-01-01", "end_date": "2031-01-02"}]},
])
def test_edit_validation_saves_nothing(client, change):
    before = snapshot()
    assert client.put("/api/plan/edit", json=edit(client, **change)).status_code == 422
    assert snapshot() == before


def test_edit_rejects_the_same_period_twice(client):
    before = snapshot()
    body = edit(client)
    body["periods"].append({**body["periods"][0], "start_date": "2031-02-01", "end_date": "2031-02-02"})
    assert client.put("/api/plan/edit", json=body).status_code == 422
    assert snapshot() == before


def test_edit_saves_everything_and_matches_the_preview(client, monkeypatch):
    set_now(monkeypatch, LATER)
    plan = client.get("/api/plan").json()
    kept = plan["periods"][:-1]  # o último sai
    body = edit(client, title="Roadmap de exemplo", objective="Aprender o básico", end_date=None,
                goals={WORK_ONLY: GOALS_1H}, schedules={WORK_ONLY: " 06:00 a 09:00 "},
                periods=[*draft(client)["periods"][:-1],
                         {"day_type_id": OFF, "start_date": "2027-02-01", "end_date": "2027-02-03", "label": "Pausa"}])
    past = client.get("/api/days", params={"from": "2026-12-13", "to": "2026-12-19"}).json()
    preview = client.post("/api/plan/preview", json=body).json()
    r = client.put("/api/plan/edit", json=body)
    assert r.status_code == 200
    saved = r.json()
    assert (saved["title"], saved["objective"]) == ("Roadmap de exemplo", "Aprender o básico")
    assert saved["end_date"] == preview["end_date"]
    assert saved["totals"] == preview["totals"]
    assert saved["projected_finish"] == preview["projected_finish"]
    types = {t["id"]: t for t in saved["day_types"]}
    assert types[WORK_ONLY]["schedule"] == "06:00 a 09:00"
    assert [p["id"] for p in saved["periods"] if p["label"] != "Pausa"] == [p["id"] for p in kept]
    assert plan["periods"][-1]["id"] not in {p["id"] for p in saved["periods"]}
    # meta nova vale de hoje (20/12) em diante; os dias que passaram não mudam
    assert client.get("/api/days", params={"from": "2026-12-13", "to": "2026-12-19"}).json() == past
    future = client.get("/api/days", params={"from": "2026-12-20", "to": "2026-12-31"}).json()
    assert {d["goal_min"] for d in future if d["day_type_id"] == WORK_ONLY} == {60}


# ---------------------------------------------------------------- datas de 2000 a 2100

@pytest.mark.parametrize("call", [
    ("put", "/api/plan", {"end_date": "9999-12-31"}),
    ("put", "/api/plan", {"start_date": "1999-12-31"}),
    ("post", "/api/periods", {"day_type_id": OFF, "start_date": "2101-01-01", "end_date": "2101-01-02"}),
    ("post", "/api/periods", {"day_type_id": OFF, "start_date": "0001-01-01", "end_date": "2031-01-02"}),
])
def test_dates_outside_2000_to_2100_are_rejected(client, call):
    method, url, body = call
    before = snapshot()
    assert getattr(client, method)(url, json=body).status_code == 422
    assert snapshot() == before
    assert client.get("/api/plan").status_code == 200


@pytest.mark.parametrize("change", [{"end_date": "2101-01-01"}, {"start_date": "1999-12-31"}])
def test_preview_and_edit_reject_dates_outside_2000_to_2100(client, change):
    assert client.post("/api/plan/preview", json=draft(client, **change)).status_code == 422
    assert client.put("/api/plan/edit", json=edit(client, **change)).status_code == 422


def test_dates_on_the_limits_are_accepted(client):
    body = {"day_type_id": OFF, "start_date": "2100-12-30", "end_date": "2100-12-31", "label": ""}
    assert client.post("/api/periods", json=body).status_code == 201
    assert client.post("/api/periods", json={**body, "start_date": "2000-01-01", "end_date": "2000-01-02"}).status_code == 201


# ---------------------------------------------------------------- início depois do fim gravado

@pytest.mark.parametrize("dates", [
    ("2027-04-01", "2027-06-30"),
    ("2027-04-01", None),  # "Termina em" vazio: o fim vira a previsão
    ("2027-03-01", "2027-03-31"),
    ("2027-03-01", None),
])
def test_edit_start_after_the_saved_end(client, dates):
    """O plano salvo vai de 13/12/2026 a 28/02/2027. O início novo fica depois desse fim: a prévia
    e o "Salvar" aceitam, e o salvo bate com a prévia."""
    start, end = dates
    body = edit(client, start_date=start, end_date=end)
    preview = client.post("/api/plan/preview", json=body).json()
    r = client.put("/api/plan/edit", json=body)
    assert r.status_code == 200
    saved = r.json()
    assert (saved["start_date"], saved["end_date"]) == (start, end or preview["end_date"])
    assert preview["end_date"] == saved["end_date"]
    assert saved["end_date"] >= start


# ---------------------------------------------------------------- duas abas

def test_edit_does_not_undo_a_period_created_in_another_tab(client):
    """A aba A abre "Editar roadmap"; a aba B cria o "Carnaval" e salva; a aba A só troca o nome e
    salva: 409 com mensagem clara, e o "Carnaval" fica."""
    tab_a = edit(client)
    tab_b = edit(client)
    tab_b["periods"].append({"day_type_id": OFF, "start_date": "2031-02-24", "end_date": "2031-02-26",
                             "label": "Carnaval"})
    assert client.put("/api/plan/edit", json=tab_b).status_code == 200
    before = snapshot()
    r = client.put("/api/plan/edit", json={**tab_a, "title": "Outro nome"})
    assert r.status_code == 409
    assert "outra aba" in r.json()["detail"]
    assert snapshot() == before
    assert "Carnaval" in by_label(client.get("/api/plan").json())


def test_edit_after_another_tab_deleted_a_period(client):
    """A aba B apaga um período que a aba A ainda mostra: a aba A recebe 409 e nada muda."""
    tab_a = edit(client)
    tab_b = edit(client)
    tab_b["periods"] = tab_b["periods"][:-1]
    assert client.put("/api/plan/edit", json=tab_b).status_code == 200
    before = snapshot()
    assert client.put("/api/plan/edit", json=tab_a).status_code == 409
    assert snapshot() == before


def change_natal_in_save(client, ids):
    assert client.put("/api/plan/edit", json=move(edit(client), {"Natal": ("2030-12-20", "2030-12-28")})).status_code == 200


def change_natal_in_period_put(client, ids):
    body = {"day_type_id": OFF, "start_date": "2030-12-20", "end_date": "2030-12-28", "label": "Natal"}
    assert client.put(f"/api/periods/{ids['Natal']}", json=body).status_code == 200


@pytest.mark.parametrize("other_tab", [change_natal_in_save, change_natal_in_period_put])
def test_edit_does_not_undo_dates_changed_in_another_tab(client, other_tab):
    """A aba A abre "Editar roadmap"; a aba B muda as datas do "Natal" (pelo "Salvar" ou pelo PUT do
    período); a aba A só troca o nome e salva: 409, nada gravado, e as datas da aba B ficam."""
    plan = with_holidays(client)
    ids = {p["label"]: p["id"] for p in plan["periods"]}
    tab_a = edit(client)
    other_tab(client, ids)
    before = snapshot()
    r = client.put("/api/plan/edit", json={**tab_a, "title": "Outro nome"})
    assert r.status_code == 409
    assert "outra aba" in r.json()["detail"]
    assert snapshot() == before
    assert by_label(client.get("/api/plan").json())["Natal"] == ("2030-12-20", "2030-12-28")
    # A tela aberta de novo traz a versão atual, e o mesmo "Salvar" passa.
    assert client.put("/api/plan/edit", json=edit(client, title="Outro nome")).status_code == 200


def test_edit_reloaded_screen_saves_after_another_tab(client):
    """Depois de abrir a tela de novo (base_ids atuais), o mesmo "Salvar" passa."""
    tab_b = edit(client)
    tab_b["periods"].append({"day_type_id": OFF, "start_date": "2031-02-24", "end_date": "2031-02-26",
                             "label": "Carnaval"})
    assert client.put("/api/plan/edit", json=tab_b).status_code == 200
    r = client.put("/api/plan/edit", json=edit(client, title="Outro nome"))
    assert r.status_code == 200
    assert r.json()["title"] == "Outro nome"
    assert "Carnaval" in by_label(r.json())
