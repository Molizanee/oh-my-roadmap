"""Agenda do dia (MOL-85): quais itens caem em cada dia do plano. Função pura, sem banco nem relógio.

Regras (aprovadas pelo Molizane em 12/12):
- Trilha = seção (SWE, DE, AI). Tópico = nó. Item = tarefa de ITEM_MIN minutos (um timer).
- Cada dia de estudo recebe meta // ITEM_MIN itens (1h = 1 item, 6h = 8 itens), com os próximos
  itens não concluídos na ordem do roadmap. O que não coube vai para o próximo dia de estudo.
- Off e dia fora do plano não recebem itens.
- Dias passados mostram os itens concluídos naquele dia (o histórico não muda com a agenda).
- Hoje: os itens concluídos hoje ocupam as vagas do dia primeiro; o resto vai para os pendentes.
- Daí em diante, até o fim do plano, a agenda é recalculada a cada chamada. Item pulado (skipped)
  não entra. Um item concluído antes do previsto sai dos dias seguintes e todos andam uma vaga.
- "Dia x/y" de um tópico: a posição do dia entre os dias da agenda em que o tópico aparece.

Custo: um passe pelos dias do plano (no máximo PROJECTION_DAYS + 1, ver PUT /api/plan) e um pelos
itens. Memória proporcional ao número de itens.
"""
from dataclasses import dataclass, field
from datetime import date, timedelta

from . import engine

ITEM_MIN = 45

PAST, TODAY, FUTURE = "past", "today", "future"


@dataclass(frozen=True)
class Item:
    id: str
    title: str
    node_id: str
    status: str  # pending, in_progress, done, skipped
    completed_on: date | None = None  # data de conclusão no fuso do roadmap


@dataclass(frozen=True)
class Node:
    id: str
    title: str
    section_id: str
    items: list[Item] = field(default_factory=list)


@dataclass
class Agenda:
    today: date
    by_day: dict[date, list[Item]]
    topic_days: dict[str, list[date]]  # tópico -> dias da agenda em que aparece, em ordem
    unscheduled: int  # itens pendentes que não cabem até o fim do plano


def slots(goal_min: int | None) -> int:
    """Vagas de item num dia com essa meta (pelo menos 1 se há meta)."""
    if not goal_min:
        return 0
    return max(1, goal_min // ITEM_MIN)


def node_status(node: Node) -> str:
    """Status do tópico: done se todos os itens contados estão feitos, in_progress se algum
    começou, pending se nenhum. Sem itens contados: pending."""
    counted = [it.status for it in node.items if it.status != "skipped"]
    if counted and all(s == "done" for s in counted):
        return "done"
    if any(s in ("done", "in_progress") for s in counted):
        return "in_progress"
    return "pending"


def _plan_days(plan: engine.Plan, first: date):
    """Datas de `first` até o fim do plano, sem passar de date.max."""
    for i in range(max((plan.end - first).days + 1, 0)):
        yield first + timedelta(days=i)


def build(plan: engine.Plan, nodes: list[Node], today: date) -> Agenda:
    ordered = [it for n in nodes for it in n.items if it.status != "skipped"]
    by_day: dict[date, list[Item]] = {}

    # Histórico: itens concluídos em dias do plano até hoje.
    last_done_day = min(today, plan.end)
    for it in ordered:
        d = it.completed_on
        if it.status == "done" and d is not None and plan.start <= d <= last_done_day:
            by_day.setdefault(d, []).append(it)

    # Pendentes, a partir de hoje (ou do início do plano).
    queue = [it for it in ordered if it.status != "done"]
    q = 0
    for d in _plan_days(plan, max(today, plan.start)):
        if q >= len(queue):
            break
        free = slots(engine.day_info(plan, d)["goal_min"])
        if d == today:
            free -= len(by_day.get(d, []))
        if free > 0:
            by_day.setdefault(d, []).extend(queue[q:q + free])
            q += free
    q = min(q, len(queue))

    # Dentro do dia, a ordem do roadmap (um item feito hoje fica no seu lugar).
    rank = {it.id: i for i, it in enumerate(ordered)}
    for items in by_day.values():
        items.sort(key=lambda it: rank[it.id])

    topic_days: dict[str, list[date]] = {}
    for d in sorted(by_day):
        for node_id in dict.fromkeys(it.node_id for it in by_day[d]):
            topic_days.setdefault(node_id, []).append(d)
    return Agenda(today=today, by_day=by_day, topic_days=topic_days, unscheduled=len(queue) - q)


def _when(d: date, today: date) -> str:
    if d < today:
        return PAST
    if d == today:
        return TODAY
    return FUTURE


def day_out(plan: engine.Plan, agenda: Agenda, nodes_by_id: dict[str, Node], d: date, studied_min: int) -> dict:
    """Um dia da agenda no formato da rota /api/agenda."""
    info = engine.day_info(plan, d)
    items = agenda.by_day.get(d, [])
    when = _when(d, agenda.today)
    topics = []
    for node_id in dict.fromkeys(it.node_id for it in items):
        node = nodes_by_id[node_id]
        span = agenda.topic_days[node_id]
        mine = [it for it in items if it.node_id == node_id]
        topics.append({
            "node_id": node_id,
            "title": node.title,
            "section_id": node.section_id,
            "status": node_status(node),
            "day_index": span.index(d) + 1,
            "day_count": len(span),
            "items": len(mine),
            "items_done": sum(1 for it in mine if it.status == "done"),
            "minutes": len(mine) * ITEM_MIN,
        })
    done = sum(1 for it in items if it.status == "done")
    return {
        "date": d.isoformat(),
        "when": when,
        "in_plan": info["in_plan"],
        "kind": info["kind"] or "outside",
        "label": info["label"],
        "goal_min": info["goal_min"],
        "slots": slots(info["goal_min"]),
        "studied_min": studied_min,
        "planned_min": len(items) * ITEM_MIN,
        "done_min": done * ITEM_MIN,
        "items_count": len(items),
        "items_done": done,
        "topics_count": len(topics),
        "items": [
            {
                "id": it.id,
                "title": it.title,
                "node_id": it.node_id,
                "node_title": nodes_by_id[it.node_id].title,
                "section_id": nodes_by_id[it.node_id].section_id,
                "minutes": ITEM_MIN,
                "status": it.status,
            }
            for it in items
        ],
        "topics": topics,
    }
