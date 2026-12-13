"""Motor do plano (MOL-77): tipo e meta de cada dia, totais e distribuição dos tópicos.

Funções puras: recebem um `Plan` já lido do banco e datas, e não acessam banco nem relógio.

Regras:
- Dia fora de [início, fim] do plano: `in_plan` false, sem tipo e sem meta.
- Tipo do dia: o período que cobre a data com a maior prioridade
  (off > work_vacation > work_only > work_college). Empate: o período mais curto, depois o
  menor id. Sem período: o tipo padrão do roadmap. Sábado e domingo seguem a mesma regra.
- Meta do dia: Off não tem meta. Os outros usam a classe do dia (seg a sex, sábado, domingo)
  e a última meta com `valid_from` <= data; antes da primeira, vale a primeira.
"""
from dataclasses import dataclass, field
from datetime import date, timedelta

PRIORITY = {"off": 3, "work_vacation": 2, "work_only": 1, "work_college": 0}
GOAL_OPTIONS = (60, 120, 180, 240, 360, 480)
DAY_CLASSES = ("weekday", "saturday", "sunday")
PROJECTION_DAYS = 3 * 365  # mesmo limite do project() antigo


@dataclass(frozen=True)
class Plan:
    start: date
    end: date
    default_day_type_id: str
    day_types: dict[str, dict]  # id -> {"id", "kind", "name", ...}
    periods: list[dict] = field(default_factory=list)  # {"id", "day_type_id", "start_date", "end_date", "label"}
    # (day_type_id, day_class) -> [(valid_from, minutes)] em ordem de valid_from
    goals: dict[tuple[str, str], list[tuple[date, int]]] = field(default_factory=dict)


def build_goals(rows) -> dict[tuple[str, str], list[tuple[date, int]]]:
    """Agrupa linhas de day_type_goals ({day_type_id, day_class, valid_from, minutes})."""
    out: dict[tuple[str, str], list[tuple[date, int]]] = {}
    for r in sorted(rows, key=lambda r: r["valid_from"]):
        out.setdefault((r["day_type_id"], r["day_class"]), []).append((r["valid_from"], r["minutes"]))
    return out


def day_class(d: date) -> str:
    wd = d.isoweekday()
    if wd == 6:
        return "saturday"
    if wd == 7:
        return "sunday"
    return "weekday"


def goal_on(plan: Plan, day_type_id: str, d: date, cls: str | None = None) -> int | None:
    """Meta do tipo na data (sem olhar se é Off nem se está no plano). `cls` troca a classe do
    dia (ex.: a meta de sábado que vale numa segunda), para mostrar as 3 metas de uma data."""
    rows = plan.goals.get((day_type_id, cls or day_class(d)))
    if not rows:
        return None
    chosen = rows[0][1]
    for valid_from, minutes in rows:
        if valid_from > d:
            break
        chosen = minutes
    return chosen


def _period_key(plan: Plan, p: dict):
    kind = plan.day_types[p["day_type_id"]]["kind"]
    return (-PRIORITY[kind], (p["end_date"] - p["start_date"]).days, p["id"])


def resolve(plan: Plan, d: date) -> tuple[dict, dict | None]:
    """Tipo do dia e o período que o definiu (None = tipo padrão). Não olha os limites do plano."""
    covering = [p for p in plan.periods if p["start_date"] <= d <= p["end_date"]]
    if covering:
        p = min(covering, key=lambda p: _period_key(plan, p))
        return plan.day_types[p["day_type_id"]], p
    return plan.day_types[plan.default_day_type_id], None


def _goal_of(plan: Plan, day_type: dict, d: date) -> int | None:
    return None if day_type["kind"] == "off" else goal_on(plan, day_type["id"], d)


def day_info(plan: Plan, d: date) -> dict:
    base = {"date": d.isoformat(), "weekday": d.isoweekday()}
    if d < plan.start or d > plan.end:
        return {**base, "in_plan": False, "day_type_id": None, "kind": None, "name": None,
                "label": "Fora do plano", "goal_min": None}
    t, period = resolve(plan, d)
    label = period["label"] if period and period["label"] else t["name"]
    return {**base, "in_plan": True, "day_type_id": t["id"], "kind": t["kind"], "name": t["name"],
            "label": label, "goal_min": _goal_of(plan, t, d)}


def days(plan: Plan, start: date, end: date) -> list[dict]:
    out, d = [], start
    while d <= end:
        out.append(day_info(plan, d))
        d += timedelta(days=1)
    return out


def totals(plan: Plan) -> dict:
    """Soma das metas de cada dia do plano, no total e por tipo de dia."""
    by_type: dict[str, dict] = {
        tid: {"day_type_id": tid, "days": 0, "minutes": 0} for tid in plan.day_types
    }
    count = off = total = 0
    for info in days(plan, plan.start, plan.end):
        count += 1
        goal = info["goal_min"] or 0
        if info["kind"] == "off":
            off += 1
        by_type[info["day_type_id"]]["days"] += 1
        by_type[info["day_type_id"]]["minutes"] += goal
        total += goal
    return {"days": count, "study_days": count - off, "off_days": off, "total_min": total,
            "by_day_type": list(by_type.values())}


def apply_goal(
    rows: list[tuple[date, int]], plan_start: date, valid_from: date, minutes: int,
) -> list[tuple[date, int]]:
    """A troca de meta de uma classe, em memória, com as mesmas regras do PUT da meta
    (main.put_goal): a meta nova vale de `valid_from` em diante e nenhum dia antes dele muda.
    Se as metas só começam em `valid_from` ou depois e o plano começou antes, a meta que o
    passado usa fica fixada no início do plano. Linhas depois de `valid_from` saem."""
    out = dict(rows)
    if rows and rows[0][0] >= valid_from and plan_start < valid_from:
        out.setdefault(plan_start, rows[0][1])
    out = {vf: m for vf, m in out.items() if vf <= valid_from}
    out[valid_from] = minutes
    return sorted(out.items())


def overlapping_period(
    periods: list[dict], day_type_id: str, start: date, end: date, exclude_id: str | None = None,
) -> dict | None:
    """Primeiro período do mesmo tipo de dia que se cruza com [start, end]. Tipos diferentes
    podem se cruzar: vale o mais específico (ver resolve)."""
    for p in periods:
        if p.get("id") is not None and p.get("id") == exclude_id:
            continue
        if p["day_type_id"] == day_type_id and p["start_date"] <= end and start <= p["end_date"]:
            return p
    return None


def segments(plan: Plan) -> list[dict]:
    """Dias seguidos do plano com o mesmo tipo e o mesmo rótulo (faixa da prévia)."""
    out: list[dict] = []
    for info in days(plan, plan.start, plan.end):
        last = out[-1] if out else None
        if last and last["day_type_id"] == info["day_type_id"] and last["label"] == info["label"]:
            last["end_date"] = info["date"]
            last["days"] += 1
        else:
            out.append({"start_date": info["date"], "end_date": info["date"], "days": 1,
                        "day_type_id": info["day_type_id"], "kind": info["kind"], "label": info["label"]})
    return out


def capacity_on(plan: Plan, d: date) -> int:
    """Minutos de estudo previstos na data, para a projeção.

    Antes do início: 0. Depois do fim, o plano continua com as mesmas regras (períodos e tipo
    padrão), para a previsão de término poder passar do fim e mostrar o atraso."""
    if d < plan.start:
        return 0
    t, _ = resolve(plan, d)
    return _goal_of(plan, t, d) or 0


def estimate_min(hours: float) -> int:
    """Estimativa de um item em minutos (o seed guarda horas, ex.: 1.5)."""
    return round(hours * 60)


def item_left_min(estimate: int, status: str, logged_min: int) -> int:
    """O que falta num item: a estimativa menos os minutos já registrados nele, nunca abaixo
    de 0. Concluído ou pulado não falta nada. A agenda e a previsão usam esta mesma conta."""
    if status in ("done", "skipped"):
        return 0
    return max(estimate - logged_min, 0)


def remaining_min(items: list[dict], logged: dict[str, int] | None = None) -> int:
    """Minutos que faltam nos itens; `logged` = minutos registrados por item (sessions.item_id)."""
    logged = logged or {}
    return sum(
        item_left_min(estimate_min(it["hours"]), it["status"], logged.get(it.get("id"), 0)) for it in items
    )


def remaining_hours(items: list[dict], logged: dict[str, int] | None = None) -> float:
    return remaining_min(items, logged) / 60


def project(
    nodes, plan: Plan, studied: dict[str, int], today: date, logged: dict[str, int] | None = None,
) -> tuple[dict[str, str | None], str | None]:
    """Distribui o que falta nos tópicos (remaining_min), em ordem, pela meta de cada dia a partir
    de hoje. Hoje entra com a meta menos o que já foi estudado hoje.

    Dia Off e dia antes do início têm capacidade 0: não recebem tópico. Devolve a data prevista
    de cada tópico e a de término (None se não termina em PROJECTION_DAYS)."""
    queue = [(n["id"], remaining_min(n["items"], logged)) for n in nodes]
    result: dict[str, str | None] = {n["id"]: None for n in nodes}
    d = today
    capacity = max(capacity_on(plan, d) - studied.get(d.isoformat(), 0), 0)
    idx = 0
    for _ in range(PROJECTION_DAYS):
        while idx < len(queue) and queue[idx][1] <= capacity:
            capacity -= queue[idx][1]
            result[queue[idx][0]] = d.isoformat()
            idx += 1
        if idx >= len(queue):
            return result, d.isoformat()
        queue[idx] = (queue[idx][0], queue[idx][1] - capacity)
        d += timedelta(days=1)
        capacity = capacity_on(plan, d)
    return result, None


def pace(projected_finish: str | None, end: date) -> str:
    if projected_finish is None:
        return "sem_previsao"
    return "no_ritmo" if date.fromisoformat(projected_finish) <= end else "atrasado"
