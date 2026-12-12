import os
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import seed
from .db import close_pool, get_conn, init_db, open_pool

TZ = ZoneInfo(os.environ.get("APP_TZ", "America/Sao_Paulo"))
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

def today() -> date:
    return datetime.now(TZ).date()


def load_settings(conn) -> dict:
    return {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings")}


def load_periods(conn) -> list[dict]:
    # O motor compara datas ISO em texto (igual à versão SQLite); o banco guarda `date`.
    rows = conn.execute('SELECT id, start, "end", kind, label FROM periods ORDER BY start').fetchall()
    return [{**r, "start": r["start"].isoformat(), "end": r["end"].isoformat()} for r in rows]


def day_info(d: date, periods: list[dict], settings: dict) -> dict:
    iso = d.isoformat()
    for p in periods:
        if p["start"] <= iso <= p["end"]:
            goal = int(settings["goal_study_min"]) if p["kind"] == "study" else 0
            return {"kind": p["kind"], "label": p["label"], "goal_min": goal}
    return {"kind": "work", "label": "Dia de trabalho", "goal_min": int(settings["goal_work_min"])}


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


def remaining_hours(items: list[dict]) -> float:
    left = 0.0
    for it in items:
        if it["status"] == "pending":
            left += it["hours"]
        elif it["status"] == "in_progress":
            left += it["hours"] / 2
    return left


def project(nodes, periods, settings, studied) -> tuple[dict[str, str | None], str | None]:
    """Distribui as horas restantes, em ordem, pela meta diária a partir de hoje."""
    queue = [(n["id"], remaining_hours(n["items"]) * 60) for n in nodes]
    result: dict[str, str | None] = {n["id"]: None for n in nodes}
    d = today()
    capacity = max(day_info(d, periods, settings)["goal_min"] - studied.get(d.isoformat(), 0), 0)
    idx = 0
    for _ in range(3 * 365):
        while idx < len(queue) and queue[idx][1] <= capacity:
            capacity -= queue[idx][1]
            result[queue[idx][0]] = d.isoformat()
            idx += 1
        if idx >= len(queue):
            return result, d.isoformat()
        queue[idx] = (queue[idx][0], queue[idx][1] - capacity)
        d += timedelta(days=1)
        capacity = day_info(d, periods, settings)["goal_min"]
    return result, None


# ---------------------------------------------------------------- schemas

class StatusIn(BaseModel):
    status: Status


class SessionIn(BaseModel):
    day: date
    minutes: int = Field(gt=0, le=24 * 60)
    node_id: str | None = None
    note: str = Field(default="", max_length=500)


class SettingsIn(BaseModel):
    goal_study_min: int = Field(ge=0, le=24 * 60)
    goal_work_min: int = Field(ge=0, le=24 * 60)


# ---------------------------------------------------------------- routes

@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/roadmap")
def get_roadmap():
    with get_conn() as conn:
        nodes = roadmap_rows(conn)
        periods, settings = load_periods(conn), load_settings(conn)
        projection, _ = project(nodes, periods, settings, studied_by_day(conn))
        sections = [dict(r) for r in conn.execute("SELECT * FROM sections ORDER BY position")]
    for n in nodes:
        n["projected_end"] = projection[n["id"]]
    return {"objective": seed.OBJECTIVE, "sections": sections, "nodes": nodes}


@app.put("/api/items/{item_id}/status")
def set_status(item_id: str, body: StatusIn):
    with get_conn() as conn:
        if not conn.execute("SELECT 1 FROM items WHERE id = %s", (item_id,)).fetchone():
            raise HTTPException(404, "Item não encontrado")
        completed = datetime.now(TZ).replace(microsecond=0) if body.status == "done" else None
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
        periods, settings, studied = load_periods(conn), load_settings(conn), studied_by_day(conn)
    start = date.fromisoformat(seed.PLAN_START)
    end = max(date.fromisoformat(seed.PLAN_END), today())
    days = []
    d = start
    while d <= end:
        info = day_info(d, periods, settings)
        days.append({"day": d.isoformat(), **info, "studied_min": studied.get(d.isoformat(), 0)})
        d += timedelta(days=1)
    return {"start": seed.PLAN_START, "end": seed.PLAN_END, "today": today().isoformat(), "days": days}


@app.get("/api/summary")
def get_summary():
    with get_conn() as conn:
        nodes = roadmap_rows(conn)
        periods, settings, studied = load_periods(conn), load_settings(conn), studied_by_day(conn)
    t = today()
    info = day_info(t, periods, settings)
    items = [it for n in nodes for it in n["items"]]
    counted = [it for it in items if it["status"] != "skipped"]
    hours_total = sum(it["hours"] for it in counted)
    hours_left = sum(remaining_hours(n["items"]) for n in nodes)

    # Sequência: dias seguidos batendo a meta (dias sem meta não quebram nem somam).
    streak = 0
    d = t if studied.get(t.isoformat(), 0) >= info["goal_min"] > 0 else t - timedelta(days=1)
    start = date.fromisoformat(seed.PLAN_START)
    while d >= start:
        goal = day_info(d, periods, settings)["goal_min"]
        if goal > 0:
            if studied.get(d.isoformat(), 0) >= goal:
                streak += 1
            else:
                break
        d -= timedelta(days=1)

    plan_end = date.fromisoformat(seed.PLAN_END)
    capacity_min = 0
    d = t
    while d <= plan_end:
        g = day_info(d, periods, settings)["goal_min"]
        capacity_min += max(g - studied.get(d.isoformat(), 0), 0) if d == t else g
        d += timedelta(days=1)

    _, finish = project(nodes, periods, settings, studied)
    return {
        "objective": seed.OBJECTIVE,
        "today": t.isoformat(),
        "today_kind": info["kind"],
        "today_label": info["label"],
        "today_goal_min": info["goal_min"],
        "today_studied_min": studied.get(t.isoformat(), 0),
        "items_total": len(counted),
        "items_done": sum(1 for it in counted if it["status"] == "done"),
        "hours_total": round(hours_total, 1),
        "hours_left": round(hours_left, 1),
        "total_studied_min": sum(studied.values()),
        "streak_days": streak,
        "plan_end": seed.PLAN_END,
        "plan_capacity_hours": round(capacity_min / 60, 1),
        "projected_finish": finish,
        "settings": {k: int(v) for k, v in settings.items()},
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


@app.put("/api/settings")
def put_settings(body: SettingsIn):
    with get_conn() as conn:
        for k, v in body.model_dump().items():
            conn.execute("UPDATE settings SET value = %s WHERE key = %s", (str(v), k))
        return {k: int(v) for k, v in load_settings(conn).items()}


# Front-end (build do Vite) servido pelo próprio FastAPI: um monólito, uma porta.
if STATIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
