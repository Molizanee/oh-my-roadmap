import os
from collections.abc import Callable
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import engine
from .db import close_pool, get_conn, init_db, open_pool

STATIC_DIR = Path(os.environ.get("STATIC_DIR", Path(__file__).resolve().parent.parent / "static"))

Status = Literal["pending", "in_progress", "done", "skipped"]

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


def load_roadmap(conn) -> dict:
    row = conn.execute("SELECT * FROM roadmaps ORDER BY created_at, id LIMIT 1").fetchone()
    if row is None:
        raise HTTPException(503, "Plano ainda não criado")
    return row


def load_plan(conn, roadmap: dict) -> engine.Plan:
    rid = roadmap["id"]
    types = conn.execute(
        "SELECT id, kind, name, topics_per_day FROM day_types WHERE roadmap_id = %s ORDER BY id", (rid,)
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
    rows = conn.execute("SELECT day, SUM(minutes) AS m FROM sessions GROUP BY day").fetchall()
    return {r["day"].isoformat(): int(r["m"]) for r in rows}


def roadmap_rows(conn):
    nodes = [dict(r) for r in conn.execute("SELECT * FROM nodes ORDER BY position")]
    items = [
        dict(r)
        for r in conn.execute(
            """SELECT i.*, COALESCE(p.status, 'pending') AS status, p.completed_at
               FROM items i LEFT JOIN progress p ON p.item_id = i.id ORDER BY i.node_id, i.position"""
        )
    ]
    by_node: dict[str, list] = {}
    for it in items:
        by_node.setdefault(it["node_id"], []).append(it)
    for n in nodes:
        n["items"] = by_node.get(n["id"], [])
    return nodes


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


def streak_days(plan: engine.Plan, studied: dict[str, int], t: date) -> int:
    """Dias seguidos batendo a meta (dias sem meta não quebram nem somam). Regra sem shield
    até a MOL-80."""
    goal_today = engine.day_info(plan, t)["goal_min"] or 0
    d = t if studied.get(t.isoformat(), 0) >= goal_today > 0 else t - timedelta(days=1)
    streak = 0
    while d >= plan.start:
        goal = engine.day_info(plan, d)["goal_min"] or 0
        if goal > 0:
            if studied.get(d.isoformat(), 0) < goal:
                break
            streak += 1
        d -= timedelta(days=1)
    return streak


# ---------------------------------------------------------------- schemas

class StatusIn(BaseModel):
    status: Status


class SessionIn(BaseModel):
    day: date
    minutes: int = Field(gt=0, le=24 * 60)
    node_id: str | None = None
    note: str = Field(default="", max_length=500)


# ---------------------------------------------------------------- routes

@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/roadmap")
def get_roadmap():
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        plan = load_plan(conn, roadmap)
        nodes = roadmap_rows(conn)
        studied = studied_by_day(conn)
        sections = [dict(r) for r in conn.execute("SELECT * FROM sections ORDER BY position")]
    projection, _ = engine.project(nodes, plan, studied, today(roadmap["timezone"]))
    for n in nodes:
        n["projected_end"] = projection[n["id"]]
    return {"objective": roadmap["objective"], "sections": sections, "nodes": nodes}


@app.put("/api/items/{item_id}/status")
def set_status(item_id: str, body: StatusIn):
    with get_conn() as conn:
        if not conn.execute("SELECT 1 FROM items WHERE id = %s", (item_id,)).fetchone():
            raise HTTPException(404, "Item não encontrado")
        completed = clock().replace(microsecond=0) if body.status == "done" else None
        conn.execute(
            """INSERT INTO progress (item_id, status, updated_at, completed_at) VALUES (%s, %s, now(), %s)
               ON CONFLICT(item_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at,
               completed_at = excluded.completed_at""",
            (item_id, body.status, completed),
        )
    return {"id": item_id, "status": body.status}


@app.get("/api/calendar")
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


@app.get("/api/summary")
def get_summary():
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        plan = load_plan(conn, roadmap)
        nodes = roadmap_rows(conn)
        studied = studied_by_day(conn)
    t = today(roadmap["timezone"])
    info = calendar_day(plan, t, studied)
    items = [it for n in nodes for it in n["items"]]
    counted = [it for it in items if it["status"] != "skipped"]
    hours_total = sum(it["hours"] for it in counted)
    hours_left = sum(engine.remaining_hours(n["items"]) for n in nodes)

    capacity_min = 0
    d = max(t, plan.start)
    while d <= plan.end:
        g = engine.day_info(plan, d)["goal_min"] or 0
        capacity_min += max(g - studied.get(d.isoformat(), 0), 0) if d == t else g
        d += timedelta(days=1)

    _, finish = engine.project(nodes, plan, studied, t)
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
        "total_studied_min": sum(studied.values()),
        "streak_days": streak_days(plan, studied, t),
        "plan_start": plan.start.isoformat(),
        "plan_end": plan.end.isoformat(),
        "plan_capacity_hours": round(capacity_min / 60, 1),
        "projected_finish": finish,
        "pace": engine.pace(finish, plan.end),
    }


@app.get("/api/sessions")
def list_sessions(day: date | None = None):
    with get_conn() as conn:
        if day:
            rows = conn.execute("SELECT * FROM sessions WHERE day = %s ORDER BY id DESC", (day,))
        else:
            rows = conn.execute("SELECT * FROM sessions ORDER BY day DESC, id DESC LIMIT 100")
        return [dict(r) for r in rows]


@app.post("/api/sessions", status_code=201)
def add_session(body: SessionIn):
    with get_conn() as conn:
        if body.node_id and not conn.execute("SELECT 1 FROM nodes WHERE id = %s", (body.node_id,)).fetchone():
            raise HTTPException(404, "Tópico não encontrado")
        return conn.execute(
            "INSERT INTO sessions (day, minutes, node_id, note) VALUES (%s,%s,%s,%s) RETURNING *",
            (body.day, body.minutes, body.node_id, body.note.strip()),
        ).fetchone()


@app.delete("/api/sessions/{session_id}", status_code=204)
def delete_session(session_id: int):
    with get_conn() as conn:
        conn.execute("DELETE FROM sessions WHERE id = %s", (session_id,))


# Front-end (build do Vite) servido pelo próprio FastAPI: um monólito, uma porta.
if STATIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
