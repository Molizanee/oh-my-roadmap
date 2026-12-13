"""Streak e streak shield (MOL-80): função pura, recalculada a cada leitura (nada de contador salvo).

Regras (plano técnico 3.2):
- Dia de estudo conta só com a meta batida (minutos do dia >= meta do dia).
- A cada 3 metas batidas, seguidas ou não, ganha 1 shield, sem limite. Vale já no dia seguinte.
- Dia de estudo sem a meta gasta 1 shield sozinho e fica "protected": mantém o streak, mas não soma.
  Sem shield, o streak zera ("missed"). Os shields guardados e o progresso não somem na quebra.
- Off e dias fora do plano são neutros: não somam e não quebram.
- Hoje só conta como perdido depois que acaba: sem a meta, fica "pending".
- A meta de cada dia vem do histórico (engine.day_info), então trocar a meta não muda dias passados.
"""
from bisect import bisect_right
from dataclasses import dataclass, field
from datetime import date, timedelta

from . import engine

MET = "met"
MISSED = "missed"
PROTECTED = "protected"
OFF = "off"
OUTSIDE = "outside"
PENDING = "pending"
FUTURE = "future"
SHIELD_EVERY = 3  # metas batidas por shield


@dataclass
class Streak:
    current: int = 0  # dias seguidos mostrados
    shields: int = 0  # shields guardados
    progress: int = 0  # metas batidas desde o último shield ganho (0..2)
    met_total: int = 0
    statuses: dict[date, str] = field(default_factory=dict)

    def status(self, d: date, today: date) -> str:
        """Status de qualquer data: fora do laço é "outside" (antes de hoje) ou "future"."""
        if d in self.statuses:
            return self.statuses[d]
        return FUTURE if d > today else OUTSIDE


def _step(s: Streak, info: dict, studied_min: int, is_today: bool) -> str:
    goal = info["goal_min"]
    if info["kind"] == "off" or not goal:  # tipo sem meta cadastrada: neutro como o Off
        return OFF
    if studied_min >= goal:
        s.current += 1
        s.met_total += 1
        s.progress += 1
        if s.progress == SHIELD_EVERY:
            s.shields += 1
            s.progress = 0
        return MET
    if is_today:
        return PENDING
    if s.shields > 0:
        s.shields -= 1
        return PROTECTED
    s.current = 0
    return MISSED


@dataclass(frozen=True)
class Timeline:
    """Qual plano valia em cada dia (MOL-92): o do roadmap ativo naquele dia.

    `changes`: (a partir de, plano) em ordem de data, um por linha de roadmap_activations. Antes
    da primeira troca vale o primeiro plano. Trocar o ativo hoje não muda os dias anteriores.
    """
    changes: tuple[tuple[date, engine.Plan], ...]

    def plan_for(self, d: date) -> engine.Plan:
        i = bisect_right([since for since, _ in self.changes], d)
        return self.changes[max(i - 1, 0)][1]

    def day_info(self, d: date) -> dict:
        return engine.day_info(self.plan_for(d), d)


def single(plan: engine.Plan) -> Timeline:
    return Timeline(((plan.start, plan),))


def compute_timeline(timeline: Timeline, studied: dict[str, int], today: date) -> Streak:
    """Streak da pessoa: percorre os dias até hoje e usa, em cada um, o plano do roadmap que estava
    ativo. Dia fora desse plano é neutro ("outside"), como antes do início ou depois do fim.

    `studied`: minutos por dia ("AAAA-MM-DD" -> soma das sessões de qualquer roadmap). `today`:
    data de hoje no fuso do roadmap ativo.
    """
    s = Streak()
    d = min(plan.start for _, plan in timeline.changes)
    while d <= today:
        plan = timeline.plan_for(d)
        if plan.start <= d <= plan.end:
            info = engine.day_info(plan, d)
            s.statuses[d] = _step(s, info, studied.get(d.isoformat(), 0), d == today)
        d += timedelta(days=1)
    return s


def compute(plan: engine.Plan, studied: dict[str, int], today: date) -> Streak:
    """Streak com um plano só: do início do plano até hoje (ou até o fim do plano). Depois do fim
    do plano o streak fica congelado."""
    return compute_timeline(single(plan), studied, today)
