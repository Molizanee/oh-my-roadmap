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


def compute(plan: engine.Plan, studied: dict[str, int], today: date) -> Streak:
    """Percorre o plano do início até hoje (ou até o fim do plano), em ordem de data.

    `studied`: minutos por dia ("AAAA-MM-DD" -> soma das sessões). `today`: data de hoje no fuso
    do roadmap. Depois do fim do plano o streak fica congelado.
    """
    s = Streak()
    d, last = plan.start, min(today, plan.end)
    while d <= last:
        info = engine.day_info(plan, d)
        s.statuses[d] = _step(s, info, studied.get(d.isoformat(), 0), d == today)
        d += timedelta(days=1)
    return s
