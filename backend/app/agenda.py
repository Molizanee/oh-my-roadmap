"""Agenda do dia (MOL-85): quanto de cada item cai em cada dia do plano. Função pura, sem banco nem relógio.

Regras (aprovadas pelo Molizane em 12/12, com a correção das horas por item):
- Trilha = seção (SWE, DE, AI). Tópico = nó. Item = tarefa do nó, com a sua estimativa do seed (1h a 10h).
- O que falta num item: a estimativa menos os minutos já registrados nele (sessions.item_id), nunca
  abaixo de 0. Concluído ou pulado não entra. É a mesma conta da previsão (engine.item_left_min).
- De hoje até o fim do plano, cada dia recebe a sua meta em minutos, preenchida com o que falta nos
  próximos itens, na ordem do roadmap. Um item que não cabe continua no próximo dia de estudo (3h com
  meta de 1h ocupa 3 dias). Hoje recebe a meta menos o que já foi estudado hoje, com ou sem item.
- Off e dia fora do plano não recebem itens. O que não cabe até o fim do plano fica em `unscheduled`.
- Histórico (dias passados e a parte já feita de hoje): os itens com minutos registrados no dia e os
  concluídos no dia. Ele não muda quando a agenda é recalculada.
- "Dia x/y" de um tópico: a posição do dia entre os dias da agenda em que o tópico aparece.
- 45 min (SESSION_MIN) é a duração de uma sessão do timer (MOL-87), não do item.

Custo: um passe pelos dias de hoje até o fim do plano (no máximo PROJECTION_DAYS + 1, ver PUT
/api/plan), um pelos itens e um pelos dias com sessão. Memória proporcional a itens + dias de agenda.
"""
from dataclasses import dataclass, field
from datetime import date, timedelta

from . import engine

SESSION_MIN = 45

PAST, TODAY, FUTURE = "past", "today", "future"


@dataclass(frozen=True)
class Item:
    id: str
    title: str
    node_id: str
    status: str  # pending, in_progress, done, skipped
    estimate_min: int
    completed_on: date | None = None  # data de conclusão no fuso do roadmap


@dataclass(frozen=True)
class Node:
    id: str
    title: str
    section_id: str
    items: list[Item] = field(default_factory=list)


@dataclass(frozen=True)
class Slot:
    """A parte de um item num dia."""
    item: Item
    minutes: int  # minutos do item neste dia: os registrados mais os previstos
    studied_min: int  # minutos registrados no item neste dia
    continued: bool  # o item já teve minutos antes deste dia (registrados ou previstos)
    finishes: bool  # o item termina neste dia (previsto, ou concluído neste dia)


@dataclass
class Agenda:
    today: date
    by_day: dict[date, list[Slot]]
    left: dict[str, int]  # item -> minutos que faltam agora
    topic_days: dict[str, list[date]]  # tópico -> dias da agenda em que aparece, em ordem
    unscheduled_items: int  # itens com minutos que não cabem até o fim do plano
    unscheduled_min: int
    finish: date | None  # dia do último minuto previsto; None se nada falta ou se não cabe


def node_status(node: Node) -> str:
    """Status do tópico: done se todos os itens contados estão feitos, in_progress se algum
    começou, pending se nenhum. Sem itens contados: pending."""
    counted = [it.status for it in node.items if it.status != "skipped"]
    if counted and all(s == "done" for s in counted):
        return "done"
    if any(s in ("done", "in_progress") for s in counted):
        return "in_progress"
    return "pending"


def session_min(left_min: int) -> int:
    """Duração da próxima sessão do timer: 45 min, ou menos se falta menos no item."""
    return min(SESSION_MIN, left_min)


def _plan_days(plan: engine.Plan, first: date):
    """Datas de `first` até o fim do plano, sem passar de date.max."""
    for i in range(max((plan.end - first).days + 1, 0)):
        yield first + timedelta(days=i)


def _history(ordered: list[Item], item_minutes: dict[date, dict[str, int]], today: date):
    """Slots dos dias até hoje e o total registrado por item (todos os dias)."""
    known = {it.id: it for it in ordered}
    done_on: dict[date, list[str]] = {}
    for it in ordered:
        if it.status == "done" and it.completed_on is not None and it.completed_on <= today:
            done_on.setdefault(it.completed_on, []).append(it.id)
    by_day: dict[date, dict[str, Slot]] = {}
    total: dict[str, int] = {}
    for d in sorted(set(item_minutes) | set(done_on)):
        per_item = {k: m for k, m in item_minutes.get(d, {}).items() if k in known and m > 0}
        if d <= today:
            for item_id in dict.fromkeys([*per_item, *done_on.get(d, [])]):
                it = known[item_id]
                m = per_item.get(item_id, 0)
                by_day.setdefault(d, {})[item_id] = Slot(
                    it, m, m, total.get(item_id, 0) > 0, it.status == "done" and it.completed_on == d)
        for item_id, m in per_item.items():
            total[item_id] = total.get(item_id, 0) + m
    return by_day, total


def build(
    plan: engine.Plan,
    nodes: list[Node],
    today: date,
    item_minutes: dict[date, dict[str, int]] | None = None,
    studied_today: int = 0,
) -> Agenda:
    """`item_minutes`: minutos registrados por dia e item. `studied_today`: tudo o que foi
    estudado hoje, com ou sem item (tira da meta de hoje, como na previsão)."""
    ordered = [it for n in nodes for it in n.items if it.status != "skipped"]
    by_day, total = _history(ordered, item_minutes or {}, today)
    left = {it.id: engine.item_left_min(it.estimate_min, it.status, total.get(it.id, 0)) for it in ordered}

    queue = [it for it in ordered if left[it.id] > 0]
    q, rest = 0, (left[queue[0].id] if queue else 0)
    planned: set[str] = set()  # itens com minutos previstos num dia anterior
    finish = None
    for d in _plan_days(plan, max(today, plan.start)):
        if q >= len(queue):
            break
        cap = engine.day_info(plan, d)["goal_min"] or 0
        if d == today:
            cap = max(cap - studied_today, 0)
        day = by_day.setdefault(d, {})
        while cap > 0 and q < len(queue):
            it = queue[q]
            take = min(cap, rest)
            cap -= take
            rest -= take
            prev = day.get(it.id)  # só hoje tem histórico e previsão no mesmo dia
            day[it.id] = Slot(
                it,
                take + (prev.minutes if prev else 0),
                prev.studied_min if prev else 0,
                prev.continued if prev else total.get(it.id, 0) > 0 or it.id in planned,
                rest == 0,
            )
            planned.add(it.id)
            if rest == 0:
                finish = d
                q += 1
                rest = left[queue[q].id] if q < len(queue) else 0
        if not day:
            del by_day[d]

    unscheduled = queue[q:]
    unscheduled_min = rest + sum(left[it.id] for it in unscheduled[1:]) if unscheduled else 0

    # Dentro do dia, a ordem do roadmap.
    rank = {it.id: i for i, it in enumerate(ordered)}
    days = {d: sorted(slots.values(), key=lambda s: rank[s.item.id]) for d, slots in sorted(by_day.items())}
    topic_days: dict[str, list[date]] = {}
    for d, slots in days.items():
        for node_id in dict.fromkeys(s.item.node_id for s in slots):
            topic_days.setdefault(node_id, []).append(d)
    return Agenda(
        today=today,
        by_day=days,
        left=left,
        topic_days=topic_days,
        unscheduled_items=len(unscheduled),
        unscheduled_min=unscheduled_min,
        finish=None if unscheduled else finish,
    )


def _when(d: date, today: date) -> str:
    if d < today:
        return PAST
    if d == today:
        return TODAY
    return FUTURE


def _item_out(agenda: Agenda, nodes_by_id: dict[str, Node], s: Slot) -> dict:
    it = s.item
    left = agenda.left[it.id]
    return {
        "id": it.id,
        "title": it.title,
        "node_id": it.node_id,
        "node_title": nodes_by_id[it.node_id].title,
        "section_id": nodes_by_id[it.node_id].section_id,
        "status": it.status,
        "estimate_min": it.estimate_min,
        "minutes": s.minutes,
        "studied_min": s.studied_min,
        "left_min": left,
        "session_min": session_min(left),
        "continued": s.continued,
        "finishes": s.finishes,
    }


def day_out(plan: engine.Plan, agenda: Agenda, nodes_by_id: dict[str, Node], d: date, studied_min: int) -> dict:
    """Um dia da agenda no formato da rota /api/agenda."""
    info = engine.day_info(plan, d)
    slots = agenda.by_day.get(d, [])
    topics = []
    for node_id in dict.fromkeys(s.item.node_id for s in slots):
        node = nodes_by_id[node_id]
        span = agenda.topic_days[node_id]
        mine = [s for s in slots if s.item.node_id == node_id]
        topics.append({
            "node_id": node_id,
            "title": node.title,
            "section_id": node.section_id,
            "status": node_status(node),
            "day_index": span.index(d) + 1,
            "day_count": len(span),
            "items": len(mine),
            "minutes": sum(s.minutes for s in mine),
            "studied_min": sum(s.studied_min for s in mine),
        })
    return {
        "date": d.isoformat(),
        "when": _when(d, agenda.today),
        "in_plan": info["in_plan"],
        "kind": info["kind"] or "outside",
        "label": info["label"],
        "goal_min": info["goal_min"],
        "studied_min": studied_min,
        "planned_min": sum(s.minutes for s in slots),
        "items_count": len(slots),
        "items_finishing": sum(1 for s in slots if s.finishes),
        "topics_count": len(topics),
        "items": [_item_out(agenda, nodes_by_id, s) for s in slots],
        "topics": topics,
    }
