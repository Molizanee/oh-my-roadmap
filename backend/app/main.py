import hashlib
import json
import os
import secrets
from collections.abc import Callable
from contextlib import asynccontextmanager
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated, Literal, get_args
from zoneinfo import ZoneInfo, available_timezones

from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.staticfiles import StaticFiles
from pydantic import AwareDatetime, BaseModel, Field

from . import agenda, engine, streak
from .db import EXAMPLE_TZ, close_pool, get_conn, init_db, open_pool

STATIC_DIR = Path(os.environ.get("STATIC_DIR", Path(__file__).resolve().parent.parent / "static"))
TITLE_REQUIRED = "O roadmap precisa de um nome"

Status = Literal["pending", "in_progress", "done", "skipped"]
GoalMin = Literal[60, 120, 180, 240, 360, 480]  # as 6 opções (engine.GOAL_OPTIONS)
MAX_DAYS = 400  # limite do /api/days por chamada
MAX_PERIODS = 500  # períodos por roadmap: mais que isso deixa o motor lento sem uso real
# Datas do plano e dos períodos: fora disso o 422 sai na hora. Um fim em 9999 quebrava o cálculo
# do plano (500 em /api/plan, /api/summary e /api/days).
PlanDate = Annotated[date, Field(ge=date(2000, 1, 1), le=date(2100, 12, 31))]
NO_DAY_TYPE = "Tipo de dia não existe neste plano"
NO_PERIOD = "Período não encontrado"
_ERRORS = {
    404: "Não encontrado",
    409: "O plano mudou em outra aba desde que a tela abriu",
    422: "Dado inválido (datas, tipo de dia, meta ou período)",
    503: "Plano ainda não criado no banco",
}


def errors(*codes: int) -> dict:
    """Erros possíveis da rota, para o OpenAPI (/docs)."""
    return {c: {"description": _ERRORS[c]} for c in codes}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    open_pool()
    try:
        init_db()
        yield
    finally:
        close_pool()


app = FastAPI(title="Oh My Roadmap", lifespan=lifespan)


# ---------------------------------------------------------------- helpers

def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


# Relógio do app. Os testes trocam por um relógio fixo.
clock: Callable[[], datetime] = _utcnow


def today(tz: str) -> date:
    """Data de hoje no fuso do roadmap (ex.: 02:30 UTC ainda é o dia anterior em São Paulo)."""
    return clock().astimezone(ZoneInfo(tz)).date()


ROADMAP_COLS = "id, title, objective, start_date, end_date, timezone, default_day_type_id, created_at, active"
# Colunas de cada tabela nas respostas da API, sem o roadmap_id (MOL-92): o formato não muda.
SECTION_COLS = "id, title, subtitle, position"
NODE_COLS = "id, section_id, title, description, materials, position"
SESSION_COLS = "id, day, minutes, node_id, note, created_at, item_id, started_at"


def load_roadmap(conn) -> dict:
    """O roadmap ativo (MOL-92). Todas as rotas que existiam operam nele."""
    row = conn.execute(f"SELECT {ROADMAP_COLS} FROM roadmaps WHERE active").fetchone()
    if row is None:
        raise HTTPException(503, "Plano ainda não criado")
    return row


def load_timeline(conn, active: dict, active_plan: engine.Plan) -> streak.Timeline:
    """Plano de cada dia para o streak da pessoa: o do roadmap ativo naquele dia
    (roadmap_activations). Sem histórico, vale só o plano ativo."""
    rows = conn.execute("SELECT active_from, roadmap_id FROM roadmap_activations ORDER BY active_from").fetchall()
    plans = {active["id"]: active_plan}
    changes = []
    for r in rows:
        rid = r["roadmap_id"]
        if rid not in plans:
            other = conn.execute(f"SELECT {ROADMAP_COLS} FROM roadmaps WHERE id = %s", (rid,)).fetchone()
            plans[rid] = load_plan(conn, other)
        changes.append((r["active_from"], plans[rid]))
    return streak.Timeline(tuple(changes)) if changes else streak.single(active_plan)


def load_plan(conn, roadmap: dict) -> engine.Plan:
    rid = roadmap["id"]
    types = conn.execute(
        "SELECT id, kind, name, topics_per_day, schedule FROM day_types WHERE roadmap_id = %s ORDER BY id", (rid,)
    ).fetchall()
    periods = conn.execute(
        """SELECT id, day_type_id, start_date, end_date, label FROM plan_periods
           WHERE roadmap_id = %s ORDER BY start_date, id""",
        (rid,),
    ).fetchall()
    goals = conn.execute(
        """SELECT g.day_type_id, g.day_class, g.valid_from, g.minutes FROM day_type_goals g
           JOIN day_types t ON t.id = g.day_type_id WHERE t.roadmap_id = %s""",
        (rid,),
    ).fetchall()
    return engine.Plan(
        start=roadmap["start_date"],
        end=roadmap["end_date"],
        default_day_type_id=roadmap["default_day_type_id"],
        day_types={t["id"]: dict(t) for t in types},
        periods=[dict(p) for p in periods],
        goals=engine.build_goals(goals),
    )


def studied_by_day(conn) -> dict[str, int]:
    """Minutos estudados por dia, da pessoa: soma das sessões de qualquer roadmap."""
    rows = conn.execute("SELECT day, SUM(minutes) AS m FROM sessions GROUP BY day").fetchall()
    return {r["day"].isoformat(): int(r["m"]) for r in rows}


def item_minutes_by_day(conn, roadmap_id: str) -> dict[date, dict[str, int]]:
    """Minutos registrados em cada item do roadmap, por dia (só sessões com item_id)."""
    rows = conn.execute(
        """SELECT day, item_id, SUM(minutes) AS m FROM sessions
           WHERE item_id IS NOT NULL AND roadmap_id = %s GROUP BY day, item_id""",
        (roadmap_id,),
    ).fetchall()
    out: dict[date, dict[str, int]] = {}
    for r in rows:
        out.setdefault(r["day"], {})[r["item_id"]] = int(r["m"])
    return out


def logged_by_item(per_day: dict[date, dict[str, int]]) -> dict[str, int]:
    """Total de minutos registrados por item, em todos os dias."""
    total: dict[str, int] = {}
    for per_item in per_day.values():
        for item_id, minutes in per_item.items():
            total[item_id] = total.get(item_id, 0) + minutes
    return total


def roadmap_rows(conn, roadmap_id: str):
    nodes = [
        dict(r)
        for r in conn.execute(
            f"SELECT {NODE_COLS} FROM nodes WHERE roadmap_id = %s ORDER BY position", (roadmap_id,)
        )
    ]
    items = [
        dict(r)
        for r in conn.execute(
            """SELECT i.id, i.node_id, i.title, i.hours, i.position, COALESCE(p.status, 'pending') AS status,
                      p.completed_at
               FROM items i LEFT JOIN progress p ON p.item_id = i.id
               WHERE i.roadmap_id = %s ORDER BY i.node_id, i.position""",
            (roadmap_id,),
        )
    ]
    by_node: dict[str, list] = {}
    for it in items:
        by_node.setdefault(it["node_id"], []).append(it)
    for n in nodes:
        n["items"] = by_node.get(n["id"], [])
    return nodes


def agenda_nodes(nodes: list[dict], tz: str) -> list[agenda.Node]:
    """Tópicos e itens no formato do motor da agenda; conclusão na data do fuso do roadmap."""
    zone = ZoneInfo(tz)
    return [
        agenda.Node(
            id=n["id"],
            title=n["title"],
            section_id=n["section_id"],
            items=[
                agenda.Item(
                    id=it["id"],
                    title=it["title"],
                    node_id=n["id"],
                    status=it["status"],
                    estimate_min=engine.estimate_min(it["hours"]),
                    completed_on=it["completed_at"].astimezone(zone).date() if it["completed_at"] else None,
                )
                for it in n["items"]
            ],
        )
        for n in nodes
    ]


def calendar_day(plan: engine.Plan, d: date, studied: dict[str, int]) -> dict:
    """Dia no formato do /api/calendar: fora do plano vira kind "outside"; sem meta, 0."""
    info = engine.day_info(plan, d)
    return {
        "day": info["date"],
        "kind": info["kind"] or "outside",
        "label": info["label"],
        "goal_min": info["goal_min"] or 0,
        "studied_min": studied.get(info["date"], 0),
    }


def day_type_out(plan: engine.Plan, t: dict, d: date) -> dict:
    """Tipo de dia no formato do /api/plan: metas que valem em `d` e o histórico de metas."""
    off = t["kind"] == "off"
    history = sorted({vf for (tid, _), rows in plan.goals.items() if tid == t["id"] for vf, _ in rows})
    return {
        "id": t["id"],
        "kind": t["kind"],
        "name": t["name"],
        "topics_per_day": t.get("topics_per_day"),
        "schedule": t.get("schedule", ""),
        "goal_min": None if off else engine.goal_on(plan, t["id"], d),
        "goals": None if off else {c: engine.goal_on(plan, t["id"], d, c) for c in engine.DAY_CLASSES},
        "goal_history": [
            {"valid_from": vf.isoformat(), **{c: engine.goal_on(plan, t["id"], vf, c) for c in engine.DAY_CLASSES}}
            for vf in history
        ],
    }


def periods_version(periods: list[dict]) -> str:
    """Versão dos períodos gravados: muda quando um período é criado, apagado ou alterado (tipo,
    datas ou rótulo). A tela "Editar roadmap" manda de volta a versão que carregou."""
    rows = sorted([p["id"], p["day_type_id"], p["start_date"].isoformat(), p["end_date"].isoformat(), p["label"]]
                  for p in periods)
    return hashlib.sha256(json.dumps(rows).encode()).hexdigest()


def period_out(p: dict) -> dict:
    return {
        "id": p["id"],
        "day_type_id": p["day_type_id"],
        "start_date": p["start_date"].isoformat(),
        "end_date": p["end_date"].isoformat(),
        "label": p["label"],
    }


def check_day_type(conn, roadmap: dict, day_type_id: str) -> dict:
    row = conn.execute(
        "SELECT * FROM day_types WHERE id = %s AND roadmap_id = %s", (day_type_id, roadmap["id"])
    ).fetchone()
    if row is None:
        raise HTTPException(422, NO_DAY_TYPE)
    return row


# ---------------------------------------------------------------- schemas

class StatusIn(BaseModel):
    status: Status


class SessionIn(BaseModel):
    day: date | None = None  # padrão: hoje no fuso do roadmap
    minutes: int = Field(gt=0, le=24 * 60)
    node_id: str | None = None
    item_id: str | None = None
    note: str = Field(default="", max_length=500)
    # Início da sessão do timer: chave de idempotência. Duas abas que gravam a mesma sessão mandam o
    # mesmo valor, e só a primeira entra. O registro manual não manda.
    started_at: AwareDatetime | None = None


class PlanIn(BaseModel):
    title: str | None = Field(default=None, max_length=120)
    objective: str | None = Field(default=None, max_length=500)
    start_date: PlanDate | None = None
    end_date: PlanDate | None = None
    # "Termina em" vazio: o fim vira a previsão de término de agora (no máximo 3 anos) e não é
    # recalculado depois.
    end_auto: bool = False
    timezone: str | None = Field(default=None, max_length=64)


class GoalsIn(BaseModel):
    weekday: GoalMin
    saturday: GoalMin
    sunday: GoalMin


class PeriodIn(BaseModel):
    day_type_id: str = Field(max_length=100)
    start_date: PlanDate
    end_date: PlanDate
    label: str = Field(default="", max_length=200)


class DayTypeIn(BaseModel):
    schedule: str = Field(max_length=60)  # horário de estudo: só texto, sem lembrete


class DraftPeriodIn(PeriodIn):
    id: str | None = Field(default=None, max_length=100)  # período já salvo; None = novo


PREVIEW_MAX_PERIODS = 500


class PreviewIn(BaseModel):
    """Rascunho da tela "Editar roadmap". `goals` só traz os tipos com meta alterada, como no salvar."""
    start_date: PlanDate
    end_date: PlanDate | None = None
    goals: dict[str, GoalsIn] = Field(default_factory=dict, max_length=10)
    periods: list[DraftPeriodIn] = Field(default_factory=list, max_length=PREVIEW_MAX_PERIODS)


class PlanEditIn(PreviewIn):
    """O "Salvar" da tela "Editar roadmap": o rascunho inteiro. `periods` é a lista final (os já
    salvos levam o id; os que faltam são apagados). `goals` e `schedules` só trazem os tipos
    alterados. `base_ids` são os ids dos períodos que a tela carregou e `base_version` a versão
    deles (`periods_version` do GET /api/plan): se os gravados mudaram desde então (outra aba criou,
    apagou ou alterou um), o "Salvar" dá 409 em vez de desfazer a outra aba."""
    title: str = Field(max_length=120)
    objective: str = Field(default="", max_length=500)
    schedules: dict[str, Annotated[str, Field(max_length=60)]] = Field(default_factory=dict, max_length=10)
    base_ids: list[Annotated[str, Field(max_length=100)]] = Field(max_length=PREVIEW_MAX_PERIODS)
    base_version: str = Field(max_length=64)


# ---------------------------------------------------------------- routes

@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/roadmap", responses=errors(503))
def get_roadmap():
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        plan = load_plan(conn, roadmap)
        nodes = roadmap_rows(conn, roadmap["id"])
        studied = studied_by_day(conn)
        logged = logged_by_item(item_minutes_by_day(conn, roadmap["id"]))
        sections = [
            dict(r)
            for r in conn.execute(
                f"SELECT {SECTION_COLS} FROM sections WHERE roadmap_id = %s ORDER BY position", (roadmap["id"],)
            )
        ]
    projection, _ = engine.project(nodes, plan, studied, today(roadmap["timezone"]), logged)
    for n in nodes:
        n["projected_end"] = projection[n["id"]]
    return {"objective": roadmap["objective"], "sections": sections, "nodes": nodes}


@app.put("/api/items/{item_id}/status", responses=errors(404, 503))
def set_status(item_id: str, body: StatusIn):
    """Só itens do roadmap ativo: o pausado é só leitura."""
    with get_conn() as conn:
        rid = load_roadmap(conn)["id"]
        if not conn.execute("SELECT 1 FROM items WHERE id = %s AND roadmap_id = %s", (item_id, rid)).fetchone():
            raise HTTPException(404, "Item não encontrado")
        completed = clock().replace(microsecond=0) if body.status == "done" else None
        conn.execute(
            """INSERT INTO progress (item_id, status, updated_at, completed_at, roadmap_id)
               VALUES (%s, %s, now(), %s, %s)
               ON CONFLICT(item_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at,
               completed_at = excluded.completed_at""",
            (item_id, body.status, completed, rid),
        )
    return {"id": item_id, "status": body.status}


@app.get("/api/calendar", responses=errors(503))
def get_calendar():
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        plan = load_plan(conn, roadmap)
        studied = studied_by_day(conn)
    t = today(roadmap["timezone"])
    d, last = min(plan.start, t), max(plan.end, t)
    days = []
    while d <= last:
        days.append(calendar_day(plan, d, studied))
        d += timedelta(days=1)
    return {"start": plan.start.isoformat(), "end": plan.end.isoformat(), "today": t.isoformat(), "days": days}


@app.get("/api/summary", responses=errors(503))
def get_summary():
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        plan = load_plan(conn, roadmap)
        timeline = load_timeline(conn, roadmap, plan)
        nodes = roadmap_rows(conn, roadmap["id"])
        studied = studied_by_day(conn)
        logged = logged_by_item(item_minutes_by_day(conn, roadmap["id"]))
        roadmap_min = conn.execute(
            "SELECT COALESCE(SUM(minutes), 0) AS m FROM sessions WHERE roadmap_id = %s", (roadmap["id"],)
        ).fetchone()["m"]
    t = today(roadmap["timezone"])
    info = calendar_day(plan, t, studied)
    items = [it for n in nodes for it in n["items"]]
    counted = [it for it in items if it["status"] != "skipped"]
    hours_total = sum(it["hours"] for it in counted)
    hours_left = sum(engine.remaining_hours(n["items"], logged) for n in nodes)

    capacity_min = 0
    d = max(t, plan.start)
    while d <= plan.end:
        g = engine.day_info(plan, d)["goal_min"] or 0
        capacity_min += max(g - studied.get(d.isoformat(), 0), 0) if d == t else g
        d += timedelta(days=1)

    _, finish = engine.project(nodes, plan, studied, t, logged)
    s = streak.compute_timeline(timeline, studied, t)
    return {
        "objective": roadmap["objective"],
        "today": t.isoformat(),
        "today_kind": info["kind"],
        "today_label": info["label"],
        "today_goal_min": info["goal_min"],
        "today_studied_min": info["studied_min"],
        "items_total": len(counted),
        "items_done": sum(1 for it in counted if it["status"] == "done"),
        "hours_total": round(hours_total, 1),
        "hours_left": round(hours_left, 1),
        "total_studied_min": int(roadmap_min),  # só o roadmap ativo; o streak usa os minutos da pessoa
        "streak_days": s.current,
        "shields": s.shields,
        "progress_to_next": s.progress,
        "plan_start": plan.start.isoformat(),
        "plan_end": plan.end.isoformat(),
        "plan_capacity_hours": round(capacity_min / 60, 1),
        "projected_finish": finish,
        "pace": engine.pace(finish, plan.end),
    }


@app.get("/api/streak", responses=errors(422, 503))
def get_streak(days: Annotated[int, Query(ge=1, le=MAX_DAYS)] = 14):
    """Streak com shield e os últimos `days` dias até hoje (pontos da semana do card)."""
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        timeline = load_timeline(conn, roadmap, load_plan(conn, roadmap))
        studied = studied_by_day(conn)
    t = today(roadmap["timezone"])
    s = streak.compute_timeline(timeline, studied, t)

    def day_out(d: date) -> dict:
        return {
            "date": d.isoformat(),
            "status": s.status(d, t),
            "goal_min": timeline.day_info(d)["goal_min"],
            "studied_min": studied.get(d.isoformat(), 0),
        }

    today_day = day_out(t)
    goal = today_day["goal_min"]
    return {
        "today": t.isoformat(),
        "current": s.current,
        "shields": s.shields,
        "progress_to_next": s.progress,
        "shield_every": streak.SHIELD_EVERY,
        "met_total": s.met_total,
        "today_status": today_day["status"],
        "today_goal_min": goal,
        "today_studied_min": today_day["studied_min"],
        "today_remaining_min": None if goal is None else max(goal - today_day["studied_min"], 0),
        "days": [day_out(t - timedelta(days=i)) for i in range(days - 1, -1, -1)],
    }


@app.get("/api/plan", responses=errors(503))
def get_plan():
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        plan = load_plan(conn, roadmap)
        nodes = roadmap_rows(conn, roadmap["id"])
        studied = studied_by_day(conn)
        logged = logged_by_item(item_minutes_by_day(conn, roadmap["id"]))
    t = today(roadmap["timezone"])
    _, finish = engine.project(nodes, plan, studied, t, logged)
    return {
        "id": roadmap["id"],
        "title": roadmap["title"],
        "objective": roadmap["objective"],
        "start_date": plan.start.isoformat(),
        "end_date": plan.end.isoformat(),
        "timezone": roadmap["timezone"],
        "today": t.isoformat(),
        "goal_options": list(engine.GOAL_OPTIONS),
        "default_day_type_id": plan.default_day_type_id,
        "day_types": [day_type_out(plan, dt, t) for dt in plan.day_types.values()],
        "periods": [period_out(p) for p in plan.periods],
        "periods_version": periods_version(plan.periods),
        "totals": engine.totals(plan),
        "projected_finish": finish,
        "pace": engine.pace(finish, plan.end),
    }


@app.put("/api/plan", responses=errors(422, 503))
def put_plan(body: PlanIn):
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        title = roadmap["title"] if body.title is None else body.title.strip()
        objective = roadmap["objective"] if body.objective is None else body.objective.strip()
        start = body.start_date or roadmap["start_date"]
        tz = body.timezone or roadmap["timezone"]
        if not title:
            raise HTTPException(422, TITLE_REQUIRED)
        if tz not in available_timezones():
            raise HTTPException(422, "Fuso horário desconhecido")
        if body.end_auto:
            plan = replace(load_plan(conn, roadmap), start=start)
            end = auto_end(plan, roadmap_rows(conn, roadmap["id"]), studied_by_day(conn),
                           logged_by_item(item_minutes_by_day(conn, roadmap["id"])), today(tz))
        else:
            end = body.end_date or roadmap["end_date"]
        check_plan_dates(start, end)
        conn.execute(
            """UPDATE roadmaps SET title = %s, objective = %s, start_date = %s, end_date = %s, timezone = %s
               WHERE id = %s""",
            (title, objective, start, end, tz, roadmap["id"]),
        )
    return get_plan()


def check_plan_dates(start: date, end: date) -> None:
    if end < start:
        raise HTTPException(422, "O fim do plano não pode ser antes do início")
    if (end - start).days > engine.PROJECTION_DAYS:
        raise HTTPException(422, "O plano pode ter no máximo 3 anos")


def auto_end(plan: engine.Plan, nodes, studied: dict[str, int], logged: dict[str, int], t: date) -> date:
    """Fim do plano quando "Termina em" fica vazio: a previsão de término (o mesmo cálculo do card
    e do Progresso), entre o início e o início mais 3 anos."""
    cap = plan.start + timedelta(days=engine.PROJECTION_DAYS)
    _, finish = engine.project(nodes, replace(plan, end=cap), studied, t, logged)
    end = date.fromisoformat(finish) if finish else cap
    return min(max(end, plan.start), cap)


@app.put("/api/day-types/{day_type_id}/goal", responses=errors(404, 422, 503))
def put_goal(day_type_id: str, body: GoalsIn):
    """Grava as 3 metas do tipo a partir de hoje (ou do início do plano, se ele ainda não
    começou). Os dias anteriores continuam com a meta antiga. Duas trocas no mesmo dia: vale a
    última (upsert)."""
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        t = conn.execute(
            "SELECT * FROM day_types WHERE id = %s AND roadmap_id = %s", (day_type_id, roadmap["id"])
        ).fetchone()
        if t is None:
            raise HTTPException(404, "Tipo de dia não encontrado")
        if t["kind"] == "off":
            raise HTTPException(422, "Off não tem meta")
        valid_from = max(today(roadmap["timezone"]), roadmap["start_date"])
        write_goals(conn, day_type_id, roadmap["start_date"], valid_from, body)
        plan = load_plan(conn, roadmap)
    return day_type_out(plan, plan.day_types[day_type_id], today(roadmap["timezone"]))


def write_goals(conn, day_type_id: str, plan_start: date, valid_from: date, body: GoalsIn) -> None:
    """As 3 metas do tipo valem de `valid_from` em diante; os dias anteriores não mudam."""
    for cls, minutes in body.model_dump().items():
        # B1: com metas que só começam depois de valid_from (plano começou antes delas), a
        # linha nova viraria a "primeira" e valeria para o passado, e a linha futura
        # continuaria valendo por cima dela. Fixa a meta que o passado já usa no início do
        # plano e tira as linhas futuras, que a troca de hoje substitui. M1: vale também
        # quando a primeira meta começa em valid_from, senão o upsert troca a meta do passado.
        first = conn.execute(
            """SELECT minutes, valid_from FROM day_type_goals WHERE day_type_id = %s AND day_class = %s
               ORDER BY valid_from LIMIT 1""",
            (day_type_id, cls),
        ).fetchone()
        if first and first["valid_from"] >= valid_from and plan_start < valid_from:
            conn.execute(
                """INSERT INTO day_type_goals (day_type_id, day_class, valid_from, minutes)
                   VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING""",
                (day_type_id, cls, plan_start, first["minutes"]),
            )
        conn.execute(
            "DELETE FROM day_type_goals WHERE day_type_id = %s AND day_class = %s AND valid_from > %s",
            (day_type_id, cls, valid_from),
        )
        conn.execute(
            """INSERT INTO day_type_goals (day_type_id, day_class, valid_from, minutes)
               VALUES (%s, %s, %s, %s)
               ON CONFLICT (day_type_id, day_class, valid_from) DO UPDATE SET minutes = excluded.minutes""",
            (day_type_id, cls, valid_from, minutes),
        )


@app.get("/api/periods", responses=errors(503))
def list_periods():
    with get_conn() as conn:
        plan = load_plan(conn, load_roadmap(conn))
    return [period_out(p) for p in plan.periods]


def _check_period(conn, roadmap: dict, body: PeriodIn, period_id: str | None = None) -> None:
    if body.end_date < body.start_date:
        raise HTTPException(422, "O fim do período não pode ser antes do início")
    t = check_day_type(conn, roadmap, body.day_type_id)
    others = conn.execute(
        "SELECT id, day_type_id, start_date, end_date, label FROM plan_periods WHERE roadmap_id = %s",
        (roadmap["id"],),
    ).fetchall()
    check_overlap(others, t["name"], body, period_id)


def check_overlap(periods: list[dict], type_name: str, body: PeriodIn, period_id: str | None) -> None:
    """Períodos do mesmo tipo de dia não podem se cruzar. A mensagem diz com qual."""
    hit = engine.overlapping_period(periods, body.day_type_id, body.start_date, body.end_date, period_id)
    if hit:
        name = hit["label"] or type_name
        raise HTTPException(
            422,
            f"As datas se cruzam com o período \"{name}\" ({hit['start_date']:%d/%m/%Y} a "
            f"{hit['end_date']:%d/%m/%Y}), do mesmo tipo de dia",
        )


@app.post("/api/periods", status_code=201, responses=errors(422, 503))
def add_period(body: PeriodIn):
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        _check_period(conn, roadmap, body)
        count = conn.execute(
            "SELECT count(*) AS n FROM plan_periods WHERE roadmap_id = %s", (roadmap["id"],)
        ).fetchone()["n"]
        if count >= MAX_PERIODS:
            raise HTTPException(422, f"O roadmap pode ter no máximo {MAX_PERIODS} períodos")
        row = conn.execute(
            """INSERT INTO plan_periods (id, roadmap_id, day_type_id, start_date, end_date, label)
               VALUES (%s, %s, %s, %s, %s, %s) RETURNING *""",
            (f"p-{secrets.token_hex(6)}", roadmap["id"], body.day_type_id, body.start_date, body.end_date,
             body.label.strip()),
        ).fetchone()
    return period_out(row)


@app.put("/api/periods/{period_id}", responses=errors(404, 422, 503))
def update_period(period_id: str, body: PeriodIn):
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        _check_period(conn, roadmap, body, period_id)
        row = conn.execute(
            """UPDATE plan_periods SET day_type_id = %s, start_date = %s, end_date = %s, label = %s
               WHERE id = %s AND roadmap_id = %s RETURNING *""",
            (body.day_type_id, body.start_date, body.end_date, body.label.strip(), period_id, roadmap["id"]),
        ).fetchone()
        if row is None:
            raise HTTPException(404, NO_PERIOD)
    return period_out(row)


@app.delete("/api/periods/{period_id}", status_code=204, responses=errors(404, 503))
def delete_period(period_id: str):
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        deleted = conn.execute(
            "DELETE FROM plan_periods WHERE id = %s AND roadmap_id = %s RETURNING id", (period_id, roadmap["id"])
        ).fetchone()
        if deleted is None:
            raise HTTPException(404, NO_PERIOD)


@app.put("/api/day-types/{day_type_id}", responses=errors(404, 422, 503))
def put_day_type(day_type_id: str, body: DayTypeIn):
    """Horário de estudo do tipo de dia ("06:00 a 09:00"). Só texto informativo."""
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        row = conn.execute(
            "UPDATE day_types SET schedule = %s WHERE id = %s AND roadmap_id = %s RETURNING id",
            (body.schedule.strip(), day_type_id, roadmap["id"]),
        ).fetchone()
        if row is None:
            raise HTTPException(404, "Tipo de dia não encontrado")
        plan = load_plan(conn, roadmap)
    return day_type_out(plan, plan.day_types[day_type_id], today(roadmap["timezone"]))


def draft_goals(current: engine.Plan, changed: dict, start: date, valid_from: date) -> dict:
    """Metas do rascunho: as alteradas valem de `valid_from` em diante, como no PUT da meta."""
    goals = dict(current.goals)
    for tid, g in changed.items():
        dt = current.day_types.get(tid)
        if dt is None or dt["kind"] == "off":
            raise HTTPException(422, "Tipo de dia sem meta ou inexistente")
        for cls, minutes in g.model_dump().items():
            goals[(tid, cls)] = engine.apply_goal(goals.get((tid, cls), []), start, valid_from, minutes)
    return goals


def check_period_ids(current: engine.Plan, items: list) -> None:
    """Um período já salvo aparece no máximo uma vez no rascunho, e só com id deste plano."""
    saved = {p["id"] for p in current.periods}
    ids = [p.id for p in items if p.id is not None]
    if any(i not in saved for i in ids):
        raise HTTPException(422, NO_PERIOD)
    if len(ids) != len(set(ids)):
        raise HTTPException(422, "O mesmo período aparece duas vezes")


def draft_periods(current: engine.Plan, items: list) -> list[dict]:
    """Lista final de períodos do rascunho, com as mesmas validações do POST e do PUT de período,
    feitas contra o estado final e não contra o que está gravado."""
    check_period_ids(current, items)
    periods: list[dict] = []
    for i, p in enumerate(items):
        if p.end_date < p.start_date:
            raise HTTPException(422, "O fim do período não pode ser antes do início")
        dt = current.day_types.get(p.day_type_id)
        if dt is None:
            raise HTTPException(422, NO_DAY_TYPE)
        check_overlap(periods, dt["name"], p, None)
        periods.append({"id": p.id or f"novo-{i}", "day_type_id": p.day_type_id, "start_date": p.start_date,
                        "end_date": p.end_date, "label": p.label.strip()})
    return periods


@app.post("/api/plan/preview", responses=errors(422, 503))
def preview_plan(body: PreviewIn):
    """Prévia "Como vai ficar" do rascunho, sem gravar nada: as metas alteradas valem de hoje
    em diante (mesma regra do PUT da meta) e a previsão usa o mesmo cálculo do card."""
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        current = load_plan(conn, roadmap)
        nodes = roadmap_rows(conn, roadmap["id"])
        studied = studied_by_day(conn)
        logged = logged_by_item(item_minutes_by_day(conn, roadmap["id"]))
    t = today(roadmap["timezone"])
    start = body.start_date
    if body.end_date:
        check_plan_dates(start, body.end_date)
    goals = draft_goals(current, body.goals, start, max(t, start))
    periods = draft_periods(current, body.periods)
    draft = replace(current, start=start, end=body.end_date or start, periods=periods, goals=goals)
    end = body.end_date or auto_end(draft, nodes, studied, logged, t)
    draft = replace(draft, end=end)
    _, finish = engine.project(nodes, draft, studied, t, logged)
    late = max((date.fromisoformat(finish) - end).days, 0) if finish and body.end_date else None
    return {
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "end_auto": body.end_date is None,
        "today": t.isoformat(),
        "totals": engine.totals(draft),
        "segments": engine.segments(draft),
        "projected_finish": finish,
        "pace": None if body.end_date is None else engine.pace(finish, end),
        "days_late": late,
    }


PERIODS_CHANGED = ("Os períodos mudaram em outra aba desde que você abriu esta tela. "
                   "Feche e abra \"Editar roadmap\" de novo para ver a versão atual.")


@app.put("/api/plan/edit", responses=errors(409, 422, 503))
def save_plan_edit(body: PlanEditIn):
    """O "Salvar" da tela "Editar roadmap": nome, datas, metas, horários e a lista final de períodos
    numa transação só. Valida o estado final como a prévia; com qualquer erro, nada é gravado."""
    title = body.title.strip()
    if not title:
        raise HTTPException(422, TITLE_REQUIRED)
    if body.end_date:
        check_plan_dates(body.start_date, body.end_date)
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        # Dois "Salvar" ao mesmo tempo: o segundo espera o primeiro e valida sobre o resultado dele.
        # Se outra aba trocou o roadmap ativo nesse meio tempo, a tela está velha: 409.
        locked = conn.execute(
            "SELECT id FROM roadmaps WHERE id = %s AND active FOR UPDATE", (roadmap["id"],)
        ).fetchone()
        if locked is None:
            raise HTTPException(409, PERIODS_CHANGED)
        current = load_plan(conn, roadmap)
        if (set(body.base_ids) != {p["id"] for p in current.periods}
                or body.base_version != periods_version(current.periods)):
            raise HTTPException(409, PERIODS_CHANGED)
        check_draft_types(current, body)
        periods = draft_periods(current, body.periods)
        t = today(roadmap["timezone"])
        # Início e fim no mesmo UPDATE: o CHECK end_date >= start_date vale a cada comando. Com
        # "Termina em" vazio, o fim fica provisório (nunca antes do início) até o auto_end abaixo.
        conn.execute(
            """UPDATE roadmaps SET title = %s, objective = %s, start_date = %s,
                   end_date = COALESCE(%s, GREATEST(end_date, %s)) WHERE id = %s""",
            (title, body.objective.strip(), body.start_date, body.end_date, body.start_date, roadmap["id"]),
        )
        valid_from = max(t, body.start_date)
        for tid, goals in body.goals.items():
            write_goals(conn, tid, body.start_date, valid_from, goals)
        for tid, schedule in body.schedules.items():
            conn.execute("UPDATE day_types SET schedule = %s WHERE id = %s AND roadmap_id = %s",
                         (schedule.strip(), tid, roadmap["id"]))
        write_periods(conn, roadmap["id"], current.periods, periods)
        if body.end_date is None:
            plan = replace(load_plan(conn, roadmap), start=body.start_date)
            end = auto_end(plan, roadmap_rows(conn, roadmap["id"]), studied_by_day(conn),
                           logged_by_item(item_minutes_by_day(conn, roadmap["id"])), t)
            conn.execute("UPDATE roadmaps SET end_date = %s WHERE id = %s", (end, roadmap["id"]))
    return get_plan()


def check_draft_types(current: engine.Plan, body: PlanEditIn) -> None:
    for tid in body.goals:
        dt = current.day_types.get(tid)
        if dt is None or dt["kind"] == "off":
            raise HTTPException(422, "Tipo de dia sem meta ou inexistente")
    if any(tid not in current.day_types for tid in body.schedules):
        raise HTTPException(422, NO_DAY_TYPE)


PERIOD_FIELDS = ("day_type_id", "start_date", "end_date", "label")


def write_periods(conn, roadmap_id: str, saved: list[dict], final: list[dict]) -> None:
    """Troca os períodos gravados pela lista final já validada: apaga os que saíram, atualiza os
    que mudaram e cria os novos. Dentro da transação do "Salvar", a ordem não importa."""
    before = {p["id"]: p for p in saved}
    kept = {p["id"] for p in final if p["id"] in before}
    gone = [i for i in before if i not in kept]
    if gone:
        conn.execute("DELETE FROM plan_periods WHERE roadmap_id = %s AND id = ANY(%s)", (roadmap_id, gone))
    for p in final:
        old = before.get(p["id"])
        if old is None:
            conn.execute(
                """INSERT INTO plan_periods (id, roadmap_id, day_type_id, start_date, end_date, label)
                   VALUES (%s, %s, %s, %s, %s, %s)""",
                (f"p-{secrets.token_hex(6)}", roadmap_id, p["day_type_id"], p["start_date"], p["end_date"],
                 p["label"]),
            )
        elif any(old[f] != p[f] for f in PERIOD_FIELDS):
            conn.execute(
                """UPDATE plan_periods SET day_type_id = %s, start_date = %s, end_date = %s, label = %s
                   WHERE id = %s AND roadmap_id = %s""",
                (p["day_type_id"], p["start_date"], p["end_date"], p["label"], p["id"], roadmap_id),
            )


@app.get("/api/days", responses=errors(422, 503))
def get_days(
    start: Annotated[date | None, Query(alias="from")] = None,
    end: Annotated[date | None, Query(alias="to")] = None,
):
    with get_conn() as conn:
        plan = load_plan(conn, load_roadmap(conn))
        studied = studied_by_day(conn)
    start, end = start or plan.start, end or plan.end
    if end < start:
        raise HTTPException(422, "'to' não pode ser antes de 'from'")
    if (end - start).days + 1 > MAX_DAYS:
        raise HTTPException(422, f"No máximo {MAX_DAYS} dias por chamada")
    return [{**info, "studied_min": studied.get(info["date"], 0)} for info in engine.days(plan, start, end)]


@app.get("/api/agenda", responses=errors(422, 503))
def get_agenda(
    on: Annotated[date | None, Query(alias="date")] = None,
    start: Annotated[date | None, Query(alias="from")] = None,
    end: Annotated[date | None, Query(alias="to")] = None,
):
    """Agenda de um dia (`date`, padrão hoje) ou de um intervalo (`from` e `to`, no máximo
    MAX_DAYS dias). `to` sem `from` começa hoje; `from` sem `to` é um dia só."""
    if on and (start or end):
        raise HTTPException(422, "Use 'date' ou 'from' e 'to', não os dois")
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        plan = load_plan(conn, roadmap)
        nodes = agenda_nodes(roadmap_rows(conn, roadmap["id"]), roadmap["timezone"])
        studied = studied_by_day(conn)
        per_item = item_minutes_by_day(conn, roadmap["id"])
    t = today(roadmap["timezone"])
    start = on or start or t
    end = on or end or start
    if end < start:
        raise HTTPException(422, "'to' não pode ser antes de 'from'")
    count = (end - start).days + 1
    if count > MAX_DAYS:
        raise HTTPException(422, f"No máximo {MAX_DAYS} dias por chamada")
    ag = agenda.build(plan, nodes, t, per_item, studied.get(t.isoformat(), 0))
    by_id = {n.id: n for n in nodes}
    dates = [start + timedelta(days=i) for i in range(count)]
    return {
        "today": t.isoformat(),
        "from": start.isoformat(),
        "to": end.isoformat(),
        "session_min": agenda.SESSION_MIN,
        "left_min": sum(ag.left.values()),
        "finish_date": ag.finish.isoformat() if ag.finish else None,
        "unscheduled_items": ag.unscheduled_items,
        "unscheduled_min": ag.unscheduled_min,
        "topics_total": len(nodes),
        "topics_done": sum(1 for n in nodes if agenda.node_status(n) == "done"),
        "days": [agenda.day_out(plan, ag, by_id, d, studied.get(d.isoformat(), 0)) for d in dates],
    }


@app.get("/api/sessions", responses=errors(503))
def list_sessions(day: date | None = None, include_all: Annotated[bool, Query(alias="all")] = False):
    """Sessões do roadmap ativo (padrão) ou de todos os roadmaps (`?all=1`)."""
    with get_conn() as conn:
        rid = load_roadmap(conn)["id"]
        scope, params = ("TRUE", ()) if include_all else ("roadmap_id = %s", (rid,))
        if day:
            rows = conn.execute(
                f"SELECT {SESSION_COLS} FROM sessions WHERE {scope} AND day = %s ORDER BY id DESC", (*params, day)
            )
        else:
            rows = conn.execute(
                f"SELECT {SESSION_COLS} FROM sessions WHERE {scope} ORDER BY day DESC, id DESC LIMIT 100", params
            )
        return [dict(r) for r in rows]


@app.post("/api/sessions", status_code=201, responses=errors(404, 409, 422, 503))
def add_session(body: SessionIn, response: Response):
    """Grava a sessão no roadmap ativo; item ou tópico de outro roadmap dá 404."""
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        rid = roadmap["id"]
        t = today(roadmap["timezone"])
        day = body.day or t
        if day > t:
            raise HTTPException(422, "A sessão não pode ser num dia depois de hoje")
        node_id = body.node_id
        if body.item_id:
            item = conn.execute(
                "SELECT node_id FROM items WHERE id = %s AND roadmap_id = %s", (body.item_id, rid)
            ).fetchone()
            if item is None:
                raise HTTPException(404, "Item não encontrado")
            node_id = node_id or item["node_id"]
        if node_id and not conn.execute(
            "SELECT 1 FROM nodes WHERE id = %s AND roadmap_id = %s", (node_id, rid)
        ).fetchone():
            raise HTTPException(404, "Tópico não encontrado")
        row = conn.execute(
            "INSERT INTO sessions (day, minutes, node_id, item_id, note, started_at, roadmap_id) "
            f"VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (started_at) DO NOTHING RETURNING {SESSION_COLS}",
            (day, body.minutes, node_id, body.item_id, body.note.strip(), body.started_at, rid),
        ).fetchone()
        if row is None:
            # A mesma sessão já foi gravada (outra aba ou um novo envio): devolve a que existe, sem erro.
            response.status_code = 200
            row = conn.execute(
                f"SELECT {SESSION_COLS} FROM sessions WHERE started_at = %s AND roadmap_id = %s",
                (body.started_at, rid),
            ).fetchone()
            if row is None:
                # Gravada antes de outra aba trocar o roadmap ativo: fica no roadmap em que entrou.
                raise HTTPException(409, "Esta sessão já foi gravada em outro roadmap")
        return row


@app.delete("/api/sessions/{session_id}", status_code=204, responses=errors(503))
def delete_session(session_id: int):
    """Só apaga sessão do roadmap ativo; a de outro roadmap fica (resposta igual, 204)."""
    with get_conn() as conn:
        rid = load_roadmap(conn)["id"]
        conn.execute("DELETE FROM sessions WHERE id = %s AND roadmap_id = %s", (session_id, rid))


class ActiveIn(BaseModel):
    roadmap_id: str = Field(max_length=100)


def roadmap_out(conn, roadmap: dict, studied: dict[str, int]) -> dict:
    """Um roadmap na lista: datas, itens e previsão, com o mesmo cálculo do resumo."""
    rid = roadmap["id"]
    plan = load_plan(conn, roadmap)
    nodes = roadmap_rows(conn, rid)
    logged = logged_by_item(item_minutes_by_day(conn, rid))
    counted = [it for n in nodes for it in n["items"] if it["status"] != "skipped"]
    _, finish = engine.project(nodes, plan, studied, today(roadmap["timezone"]), logged)
    if not counted:
        finish = None  # roadmap sem itens (recém-criado): "Sem previsão de fim", não "termina hoje"
    return {
        "id": rid,
        "title": roadmap["title"],
        "status": "active" if roadmap["active"] else "paused",
        "start_date": plan.start.isoformat(),
        "end_date": plan.end.isoformat(),
        "items_total": len(counted),
        "items_done": sum(1 for it in counted if it["status"] == "done"),
        "hours_left": round(sum(engine.remaining_hours(n["items"], logged) for n in nodes), 1),
        "projected_finish": finish,
        "pace": engine.pace(finish, plan.end),
    }


@app.get("/api/roadmaps")
def list_roadmaps():
    """Todos os roadmaps, o ativo primeiro e depois pela ordem de criação."""
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT {ROADMAP_COLS} FROM roadmaps ORDER BY active DESC, created_at, id"
        ).fetchall()
        studied = studied_by_day(conn)
        return [roadmap_out(conn, r, studied) for r in rows]


@app.put("/api/roadmaps/active", responses=errors(404))
def set_active_roadmap(body: ActiveIn):
    """Troca o roadmap ativo. Nada é apagado: o anterior fica pausado com progresso, sessões, metas e
    períodos. O streak usa o novo de hoje em diante (roadmap_activations); os dias que já passaram
    continuam com o plano de antes. Duas trocas no mesmo dia: vale a última."""
    with get_conn() as conn:
        # Trava todos os roadmaps: duas trocas ao mesmo tempo terminam com um ativo só.
        rows = conn.execute("SELECT id, active, timezone FROM roadmaps ORDER BY id FOR UPDATE").fetchall()
        target = next((r for r in rows if r["id"] == body.roadmap_id), None)
        if target is None:
            raise HTTPException(404, "Roadmap não encontrado")
        if not target["active"]:
            current = next((r for r in rows if r["active"]), target)
            t = today(current["timezone"])  # o dia acaba no fuso que a pessoa usava até agora
            # Dois UPDATEs: o índice único de "um ativo" é conferido a cada linha.
            conn.execute("UPDATE roadmaps SET active = false WHERE active")
            conn.execute("UPDATE roadmaps SET active = true WHERE id = %s", (target["id"],))
            record_activation(conn, t, target["id"], current["id"])
    return list_roadmaps()


def record_activation(conn, t: date, roadmap_id: str, previous_id: str) -> None:
    """Grava que `roadmap_id` vale de `t` em diante, sem mudar o plano de nenhum dia antes de `t`."""
    # Sem ativação antes de hoje, os dias passados usavam a primeira ativação (Timeline.plan_for).
    # Fixa esse roadmap em ontem, para os dias passados continuarem com ele.
    if not conn.execute("SELECT 1 FROM roadmap_activations WHERE active_from < %s", (t,)).fetchone():
        first = conn.execute("SELECT roadmap_id FROM roadmap_activations ORDER BY active_from LIMIT 1").fetchone()
        conn.execute(
            "INSERT INTO roadmap_activations (active_from, roadmap_id) VALUES (%s, %s)",
            (t - timedelta(days=1), first["roadmap_id"] if first else previous_id),
        )
    # Ativação marcada para depois de hoje (plano que ainda não tinha começado) daria a volta para
    # o roadmap antigo no futuro: sai. As de hoje para trás ficam.
    conn.execute("DELETE FROM roadmap_activations WHERE active_from > %s", (t,))
    conn.execute(
        """INSERT INTO roadmap_activations (active_from, roadmap_id) VALUES (%s, %s)
           ON CONFLICT (active_from) DO UPDATE SET roadmap_id = excluded.roadmap_id, created_at = now()""",
        (t, roadmap_id),
    )


# ---------------------------------------------------------------- novo roadmap (MOL-92 PR B)

MAX_ROADMAPS = 50  # só "ativo" e "pausado", sem excluir: um teto contra lista sem fim
GoalKind = Literal["work_college", "work_only", "work_vacation"]
Kind = Literal["work_college", "work_only", "work_vacation", "off"]
# Os 4 tipos de dia de todo roadmap, como no create_plan (0005): sufixo do id e nome.
NEW_DAY_TYPES = {
    "work_college": ("work-college", "Trabalho e faculdade"),
    "work_only": ("work-only", "Trabalho sem faculdade"),
    "work_vacation": ("work-vacation", "Férias do trabalho"),
    "off": ("off", "Off"),
}


class NewPeriodIn(BaseModel):
    kind: Kind  # o roadmap ainda não existe: o período diz o tipo de dia pelo tipo, não pelo id
    start_date: PlanDate
    end_date: PlanDate
    label: str = Field(default="", max_length=200)


class NewDraftIn(BaseModel):
    """Rascunho da tela "Novo roadmap": as 3 metas de cada tipo e os períodos, por tipo de dia."""
    start_date: PlanDate
    end_date: PlanDate  # sem itens ainda, não há previsão para calcular o fim
    goals: dict[GoalKind, GoalsIn]
    schedules: dict[Kind, Annotated[str, Field(max_length=60)]] = Field(default_factory=dict)
    periods: list[NewPeriodIn] = Field(default_factory=list, max_length=PREVIEW_MAX_PERIODS)


class NewRoadmapIn(NewDraftIn):
    title: str = Field(max_length=120)
    objective: str = Field(default="", max_length=500)


def new_plan(rid: str, body: NewDraftIn) -> engine.Plan:
    """O plano do roadmap novo, com as mesmas validações da tela "Editar roadmap"."""
    check_plan_dates(body.start_date, body.end_date)
    if set(body.goals) != set(get_args(GoalKind)):
        raise HTTPException(422, "Informe as metas dos 3 tipos de dia com meta")
    ids = {k: f"{rid}-{suffix}" for k, (suffix, _) in NEW_DAY_TYPES.items()}
    types = {
        ids[k]: {"id": ids[k], "kind": k, "name": name, "topics_per_day": None,
                 "schedule": body.schedules.get(k, "").strip()}
        for k, (_, name) in NEW_DAY_TYPES.items()
    }
    goals = engine.build_goals(
        {"day_type_id": ids[k], "day_class": cls, "valid_from": body.start_date, "minutes": minutes}
        for k, g in body.goals.items() for cls, minutes in g.model_dump().items()
    )
    plan = engine.Plan(start=body.start_date, end=body.end_date, default_day_type_id=ids["work_college"],
                       day_types=types, goals=goals)
    drafts = [DraftPeriodIn(day_type_id=ids[p.kind], start_date=p.start_date, end_date=p.end_date, label=p.label)
              for p in body.periods]
    return replace(plan, periods=draft_periods(plan, drafts))


@app.post("/api/roadmaps/preview", responses=errors(422, 503))
def preview_new_roadmap(body: NewDraftIn):
    """Prévia "Como vai ficar" da tela "Novo roadmap", sem gravar nada. Sem itens, sem previsão."""
    with get_conn() as conn:
        t = today(load_roadmap(conn)["timezone"])
    plan = new_plan("novo", body)
    return {
        "start_date": plan.start.isoformat(),
        "end_date": plan.end.isoformat(),
        "end_auto": False,
        "today": t.isoformat(),
        "totals": engine.totals(plan),
        "segments": engine.segments(plan),
        "projected_finish": None,
        "pace": None,
        "days_late": None,
    }


@app.post("/api/roadmaps", status_code=201, responses=errors(422))
def create_roadmap(body: NewRoadmapIn):
    """Cria um roadmap pausado, sem trilhas nem itens: o ativo não muda ("Tornar ativo" é o PUT
    /api/roadmaps/active). O fuso vem do roadmap ativo."""
    title = body.title.strip()
    if not title:
        raise HTTPException(422, TITLE_REQUIRED)
    rid = f"r-{secrets.token_hex(6)}"
    plan = new_plan(rid, body)
    with get_conn() as conn:
        # Trava os roadmaps, como a troca do ativo: dois "Gerar timeline" juntos não passam do teto.
        rows = conn.execute("SELECT id, active, timezone FROM roadmaps ORDER BY id FOR UPDATE").fetchall()
        if len(rows) >= MAX_ROADMAPS:
            raise HTTPException(422, f"No máximo {MAX_ROADMAPS} roadmaps")
        tz = next((r["timezone"] for r in rows if r["active"]), EXAMPLE_TZ)
        conn.execute(
            """INSERT INTO roadmaps (id, title, objective, start_date, end_date, timezone, default_day_type_id)
               VALUES (%s, %s, %s, %s, %s, %s, %s)""",
            (rid, title, body.objective.strip(), plan.start, plan.end, tz, plan.default_day_type_id),
        )
        for dt in plan.day_types.values():
            conn.execute(
                "INSERT INTO day_types (id, roadmap_id, kind, name, schedule) VALUES (%s, %s, %s, %s, %s)",
                (dt["id"], rid, dt["kind"], dt["name"], dt["schedule"]),
            )
        for (tid, cls), history in plan.goals.items():
            for valid_from, minutes in history:
                conn.execute(
                    "INSERT INTO day_type_goals (day_type_id, day_class, valid_from, minutes) VALUES (%s, %s, %s, %s)",
                    (tid, cls, valid_from, minutes),
                )
        write_periods(conn, rid, [], plan.periods)
        row = conn.execute(f"SELECT {ROADMAP_COLS} FROM roadmaps WHERE id = %s", (rid,)).fetchone()
        return roadmap_out(conn, row, studied_by_day(conn))


# Front-end (build do Vite) servido pelo próprio FastAPI: um monólito, uma porta.
if STATIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
