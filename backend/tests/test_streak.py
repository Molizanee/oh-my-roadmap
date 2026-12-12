"""Streak e shield (MOL-80): testes S1 a S14 do plano técnico (3.3), sobre a função pura.

S7, S7b, S7c e S11 dependem do relógio e da rota; ficam em test_streak_api.py.
Datas sintéticas (2031), exceto os limites do plano real (13/12/2026 e 28/02/2027).
Sequências do mais antigo ao mais novo: B = meta batida, X = dia de estudo sem a meta, O = Off.
A meta é 60 min (tipo padrão work_college, R10) salvo quando indicado.
"""
from datetime import date, timedelta

from app import streak
from app.streak import MET, MISSED, OFF, OUTSIDE, PENDING, PROTECTED
from test_engine import MON, make_plan, period


def run(seq: str, start: date = MON, today: date | None = None, minutes: dict | None = None, **plan_kw):
    """Monta o plano a partir de `start`, um dia por letra. Hoje, por padrão, é o dia seguinte à
    sequência (sem estudo, então "pending"), para todas as letras serem dias que já acabaram."""
    dates = [start + timedelta(days=i) for i in range(len(seq))]
    offs = [period(f"off-{i}", "off", d, d) for i, (d, c) in enumerate(zip(dates, seq)) if c == "O"]
    studied = {d.isoformat(): 60 for d, c in zip(dates, seq) if c == "B"}
    studied.update(minutes or {})
    today = today or start + timedelta(days=len(seq))
    plan = make_plan(start, plan_kw.pop("end", start + timedelta(days=60)), offs, **plan_kw)
    s = streak.compute(plan, studied, today)
    return s, [s.status(d, today) for d in dates]


def totals(s):
    return s.current, s.shields, s.progress


def test_s1_off_in_the_middle():
    s, st = run("BBOB")
    assert totals(s) == (3, 1, 0)
    assert st == [MET, MET, OFF, MET]


def test_s2_weekend_is_not_a_day_off():
    sunday = MON - timedelta(days=1)
    s, st = run("BBBBBBX", start=sunday)  # domingo a sexta batidos, sábado sem estudo e sem período
    assert (sunday + timedelta(days=6)).isoweekday() == 6
    assert st[-1] == PROTECTED
    assert totals(s) == (6, 1, 0)


def test_s3_one_minute_below_the_goal():
    rows = [{"day_type_id": "t-work_college", "day_class": c, "valid_from": MON, "minutes": 120}
            for c in ("weekday", "saturday", "sunday")]
    s, st = run("XX", minutes={MON.isoformat(): 119, (MON + timedelta(days=1)).isoformat(): 120}, goal_rows=rows)
    assert st == [MISSED, MET]
    assert totals(s) == (1, 0, 1)


def test_s4_two_shields_in_a_row():
    s, st = run("BBBBBBXX")
    assert st[-2:] == [PROTECTED, PROTECTED]
    assert totals(s) == (6, 0, 0)


def test_s4b_two_shields_and_three_misses():
    s, st = run("BBBBBBXXX")
    assert st[-3:] == [PROTECTED, PROTECTED, MISSED]
    assert totals(s) == (0, 0, 0)


def test_s5_no_shield():
    s, st = run("BBX")
    assert st[-1] == MISSED
    assert totals(s) == (0, 0, 2)


def test_s5b_progress_survives_the_break():
    s, _ = run("BBXB")
    assert totals(s) == (1, 1, 0)
    assert s.met_total == 3


def test_s6_goal_change_keeps_past_days():
    d3 = MON + timedelta(days=2)
    rows = [{"day_type_id": "t-work_college", "day_class": c, "valid_from": vf, "minutes": m}
            for c in ("weekday", "saturday", "sunday") for vf, m in ((MON, 60), (d3, 120))]
    s, st = run("BBB", goal_rows=rows)
    assert st == [MET, MET, MISSED]
    assert totals(s) == (0, 0, 2)


def test_s6b_raising_today_goal_after_meeting_it():
    rows = [{"day_type_id": "t-work_college", "day_class": c, "valid_from": vf, "minutes": m}
            for c in ("weekday", "saturday", "sunday") for vf, m in ((MON, 60), (MON + timedelta(days=1), 120))]
    s, st = run("BB", today=MON + timedelta(days=1), goal_rows=rows)  # hoje: 60 de 120
    assert st == [MET, PENDING]
    assert totals(s) == (1, 0, 1)


def test_s8_streak_freezes_after_plan_end():
    start, end = date(2027, 2, 27), date(2027, 2, 28)
    s, st = run("BB", start=start, today=date(2027, 3, 5), end=end)
    assert st == [MET, MET]
    assert [s.status(date(2027, 3, d), date(2027, 3, 5)) for d in range(1, 6)] == [OUTSIDE] * 5
    assert totals(s) == (2, 0, 2)


def test_s9_study_on_off_day():
    s, st = run("O", minutes={MON.isoformat(): 120})
    assert st == [OFF]
    assert totals(s) == (0, 0, 0)
    assert s.met_total == 0


def test_s10_today_met_counts():
    today = MON + timedelta(days=2)
    s, st = run("BBB", today=today)
    assert st[-1] == MET
    assert totals(s) == (3, 1, 0)


def test_s12_no_history():
    s, st = run("", today=MON)
    assert totals(s) == (0, 0, 0)
    assert s.status(MON, MON) == PENDING
    assert st == []


def test_s12b_plan_not_started():
    s, _ = run("", today=MON - timedelta(days=1))
    assert totals(s) == (0, 0, 0)
    assert s.statuses == {}
    assert s.status(MON - timedelta(days=1), MON - timedelta(days=1)) == OUTSIDE


def test_s13_sessions_before_start_are_outside():
    start = date(2026, 12, 13)
    early = {"2026-12-11": 120, "2026-12-12": 120}
    s, st = run("B", start=start, today=start, minutes=early)
    assert [s.status(date(2026, 12, d), start) for d in (11, 12)] == [OUTSIDE, OUTSIDE]
    assert st == [MET]
    assert totals(s) == (1, 0, 1)


def test_s14_weekend_after_off_week_without_shield():
    saturday = MON - timedelta(days=2)
    s, st = run("BBOOOOOX", start=saturday)  # sáb e dom batidos, seg a sex Off, sábado sem estudo
    assert st[-1] == MISSED
    assert totals(s) == (0, 0, 2)


def test_s14b_weekend_after_off_week_with_shield():
    friday = MON - timedelta(days=3)
    s, st = run("BBBOOOOOX", start=friday)
    assert st[-1] == PROTECTED
    assert totals(s) == (3, 0, 0)


def test_day_type_without_goal_is_neutral():
    s, st = run("XB", goal_rows=[])  # nenhuma meta cadastrada: nada soma e nada quebra
    assert st == [OFF, OFF]
    assert totals(s) == (0, 0, 0)
