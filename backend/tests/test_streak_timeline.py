"""MOL-92 (PR A): streak com troca de roadmap ativo (S0 e S20 a S23 do plano), sobre a função pura.

Datas sintéticas (2031). Plano A: meta 60 min em todo dia (R10, tipo padrão work_college).
Plano B: meta 120 min em todo dia. O streak e os shields são da pessoa: os minutos estudados
contam em qualquer roadmap, e cada dia usa a meta do roadmap que estava ativo nele.
"""
from datetime import date, timedelta

from app import streak
from app.streak import MET, MISSED, OUTSIDE, PENDING, PROTECTED
from test_engine import MON, make_plan

A_END = MON + timedelta(days=60)


def days(n: int, start: date = MON) -> list[date]:
    return [start + timedelta(days=i) for i in range(n)]


def plan_a(start: date = MON):
    return make_plan(start, A_END)


def plan_b(start: date = MON, end: date = A_END):
    rows = [{"day_type_id": "t-work_college", "day_class": c, "valid_from": start, "minutes": 120}
            for c in ("weekday", "saturday", "sunday")]
    return make_plan(start, end, goal_rows=rows)


def statuses(s, dates, today):
    return [s.status(d, today) for d in dates]


def test_s0_single_timeline_equals_compute():
    studied = {d.isoformat(): m for d, m in zip(days(10), (60, 60, 0, 60, 60, 60, 0, 0, 0, 60))}
    today = MON + timedelta(days=12)
    old = streak.compute(plan_a(), studied, today)
    # Ativação registrada antes do início (sessão antiga): mesmo resultado.
    early = streak.Timeline(((MON - timedelta(days=5), plan_a()),))
    for timeline in (streak.single(plan_a()), early):
        new = streak.compute_timeline(timeline, studied, today)
        assert (new.current, new.shields, new.progress, new.met_total, new.statuses) == (
            old.current, old.shields, old.progress, old.met_total, old.statuses)


def test_s20_switch_keeps_past_days_and_their_goals():
    switch = MON + timedelta(days=3)
    studied = {d.isoformat(): 60 for d in days(3)}
    studied[switch.isoformat()] = 120
    timeline = streak.Timeline(((MON, plan_a()), (switch, plan_b())))
    today = switch + timedelta(days=1)
    s = streak.compute_timeline(timeline, studied, today)
    assert statuses(s, days(5), today) == [MET, MET, MET, MET, PENDING]
    assert timeline.day_info(MON)["goal_min"] == 60
    assert timeline.day_info(switch)["goal_min"] == 120
    # Sem a troca, os mesmos minutos seriam perdidos com a meta de B.
    only_b = streak.compute(plan_b(), studied, today)
    assert statuses(only_b, days(3), today) == [MISSED, MISSED, MISSED]


def test_s21_shields_carry_across_the_switch():
    switch = MON + timedelta(days=3)
    studied = {d.isoformat(): 60 for d in days(4)}  # o 4º dia fica abaixo da meta de B
    timeline = streak.Timeline(((MON, plan_a()), (switch, plan_b())))
    today = switch + timedelta(days=1)
    s = streak.compute_timeline(timeline, studied, today)
    assert statuses(s, days(4), today) == [MET, MET, MET, PROTECTED]
    assert (s.current, s.shields, s.progress) == (3, 0, 0)


def test_s22_day_outside_the_active_plan_is_neutral():
    switch = MON + timedelta(days=2)
    b_start = MON + timedelta(days=5)  # B ainda não começou nos dias 2 a 4
    studied = {d.isoformat(): 60 for d in days(2)}
    studied.update({d.isoformat(): 120 for d in days(2, b_start)})
    timeline = streak.Timeline(((MON, plan_a()), (switch, plan_b(start=b_start))))
    today = b_start + timedelta(days=2)
    s = streak.compute_timeline(timeline, studied, today)
    assert statuses(s, days(7), today) == [MET, MET, OUTSIDE, OUTSIDE, OUTSIDE, MET, MET]
    assert s.current == 4


def test_s23_last_activation_of_the_day_wins():
    # Duas trocas no mesmo dia viram uma linha só no banco (chave active_from); a função recebe
    # o resultado: vale o último roadmap ativado naquele dia, desde o começo do dia.
    switch = MON + timedelta(days=1)
    timeline = streak.Timeline(((MON, plan_a()), (switch, plan_a())))
    studied = {d.isoformat(): 60 for d in days(2)}
    s = streak.compute_timeline(timeline, studied, switch + timedelta(days=1))
    assert statuses(s, days(2), switch + timedelta(days=1)) == [MET, MET]
    assert timeline.plan_for(switch - timedelta(days=10)) is timeline.changes[0][1]
