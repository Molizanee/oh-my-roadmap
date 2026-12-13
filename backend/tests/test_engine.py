"""Motor do plano (MOL-77): testes E1 a E8, E11 a E14, E16 e E17 do plano técnico.

Datas sintéticas (a partir de 03/03/2031, uma segunda), exceto os limites do plano real
(13/12/2026, 14 e 15/02/2027, 28/02/2027), que não são dados pessoais.
"""
from datetime import date, timedelta

from app import engine
from app.engine import Plan

MON = date(2031, 3, 3)
R10 = {
    "work_only": {"weekday": 180, "saturday": 360, "sunday": 180},
    "work_college": {"weekday": 60, "saturday": 60, "sunday": 60},
    "work_vacation": {"weekday": 360, "saturday": 360, "sunday": 180},
}
TYPES = {
    f"t-{kind}": {"id": f"t-{kind}", "kind": kind, "name": kind}
    for kind in ("work_college", "work_only", "work_vacation", "off")
}


def period(pid, kind, start, end, label=""):
    return {"id": pid, "day_type_id": f"t-{kind}", "start_date": start, "end_date": end, "label": label}


def make_plan(start, end, periods=(), goal_rows=None):
    if goal_rows is None:
        goal_rows = [
            {"day_type_id": f"t-{kind}", "day_class": c, "valid_from": start, "minutes": m}
            for kind, by_class in R10.items()
            for c, m in by_class.items()
        ]
    return Plan(
        start=start,
        end=end,
        default_day_type_id="t-work_college",
        day_types=TYPES,
        periods=list(periods),
        goals=engine.build_goals(goal_rows),
    )


def week(start):
    return [start + timedelta(days=i) for i in range(7)]


def kinds_and_goals(plan, dates):
    return [(engine.day_info(plan, d)["kind"], engine.day_info(plan, d)["goal_min"]) for d in dates]


def college_break_plan(*extra):
    """Plano de 8 semanas com férias da faculdade (work_only) nas 6 primeiras."""
    end = MON + timedelta(weeks=8, days=-1)
    brk = period("ferias-faculdade", "work_only", MON, MON + timedelta(weeks=6, days=-1))
    return make_plan(MON, end, [brk, *extra])


def test_day_class():
    assert [engine.day_class(d) for d in week(MON)] == ["weekday"] * 5 + ["saturday", "sunday"]


def test_e1_weekend_without_period_keeps_college_break_type():
    plan = college_break_plan()
    sat, sun = MON + timedelta(days=5), MON + timedelta(days=6)
    assert kinds_and_goals(plan, [sat, sun]) == [("work_only", 360), ("work_only", 180)]


def test_e2_weekend_inside_work_vacation():
    plan = college_break_plan(period("ferias", "work_vacation", MON, MON + timedelta(days=6)))
    sat, sun = MON + timedelta(days=5), MON + timedelta(days=6)
    assert kinds_and_goals(plan, [sat, sun]) == [("work_vacation", 360), ("work_vacation", 180)]


def test_e3_off_wins_over_work_vacation():
    plan = college_break_plan(
        period("ferias", "work_vacation", MON, MON + timedelta(days=13)),
        period("off", "off", MON + timedelta(days=2), MON + timedelta(days=3)),
    )
    assert kinds_and_goals(plan, [MON + timedelta(days=2)]) == [("off", None)]
    assert kinds_and_goals(plan, [MON + timedelta(days=4)]) == [("work_vacation", 360)]


def test_e4_most_specific_wins():
    plan = college_break_plan(period("ferias", "work_vacation", MON + timedelta(weeks=1), MON + timedelta(weeks=2)))
    assert engine.day_info(plan, MON + timedelta(weeks=1))["kind"] == "work_vacation"
    assert engine.day_info(plan, MON)["kind"] == "work_only"


def test_same_priority_shortest_period_then_lowest_id():
    a = {**period("b-longo", "off", MON, MON + timedelta(days=9)), "label": "longo"}
    b = {**period("z-curto", "off", MON, MON + timedelta(days=1)), "label": "curto"}
    c = {**period("a-curto", "off", MON, MON + timedelta(days=1)), "label": "outro curto"}
    plan = college_break_plan(a, b, c)
    assert engine.day_info(plan, MON)["label"] == "outro curto"
    assert engine.day_info(plan, MON + timedelta(days=2))["label"] == "longo"


def real_plan():
    start, end = date(2026, 12, 13), date(2027, 2, 28)
    return make_plan(start, end, [period("ferias-faculdade", "work_only", start, date(2027, 2, 14), "Férias da faculdade")])


def test_e5_college_starts_again_on_monday():
    plan = real_plan()
    assert kinds_and_goals(plan, [date(2027, 2, 14), date(2027, 2, 15)]) == [
        ("work_only", 180), ("work_college", 60)]


def test_e6_last_weekend_is_in_plan_and_next_day_is_outside():
    plan = real_plan()
    assert kinds_and_goals(plan, [date(2027, 2, 27), date(2027, 2, 28)]) == [
        ("work_college", 60), ("work_college", 60)]
    after = engine.day_info(plan, date(2027, 3, 1))
    assert after["in_plan"] is False
    assert (after["kind"], after["goal_min"], after["day_type_id"]) == (None, None, None)


def test_e7_goal_change_only_from_valid_from_on():
    d1, d3 = MON, MON + timedelta(days=2)
    rows = [
        {"day_type_id": "t-work_college", "day_class": "weekday", "valid_from": d1, "minutes": 60},
        {"day_type_id": "t-work_college", "day_class": "weekday", "valid_from": d3, "minutes": 120},
        {"day_type_id": "t-work_college", "day_class": "saturday", "valid_from": d1, "minutes": 240},
        {"day_type_id": "t-work_college", "day_class": "sunday", "valid_from": d1, "minutes": 60},
    ]
    plan = make_plan(MON, MON + timedelta(days=13), goal_rows=rows)
    goals = [engine.day_info(plan, d)["goal_min"] for d in week(MON)]
    assert goals == [60, 60, 120, 120, 120, 240, 60]


def test_e8_date_before_first_goal_uses_first_goal():
    rows = [{"day_type_id": "t-work_college", "day_class": "weekday", "valid_from": MON + timedelta(days=7), "minutes": 120}]
    plan = make_plan(MON, MON + timedelta(days=13), goal_rows=rows)
    assert engine.day_info(plan, MON)["goal_min"] == 120


def test_e11_totals_with_r10():
    w = [MON + timedelta(weeks=i) for i in range(4)]
    plan = make_plan(MON, MON + timedelta(weeks=4, days=-1), [
        period("so", "work_only", w[0], w[0] + timedelta(days=6)),
        period("ferias", "work_vacation", w[1], w[1] + timedelta(days=6)),
        period("off", "off", w[2], w[2] + timedelta(days=6)),
    ])
    t = engine.totals(plan)
    assert (t["days"], t["study_days"], t["off_days"]) == (28, 21, 7)
    assert t["total_min"] == 70 * 60
    by_type = {r["day_type_id"]: (r["days"], r["minutes"]) for r in t["by_day_type"]}
    assert by_type == {
        "t-work_only": (7, 24 * 60),
        "t-work_vacation": (7, 39 * 60),
        "t-off": (7, 0),
        "t-work_college": (7, 7 * 60),
    }


def test_e12_projection_skips_off_days():
    # Seg e ter de faculdade (60), qua a sex Off, sáb e dom de faculdade (60).
    plan = make_plan(MON, MON + timedelta(days=13), [period("off", "off", MON + timedelta(days=2), MON + timedelta(days=4))])
    nodes = [
        {"id": "a", "items": [{"status": "pending", "hours": 1}]},
        {"id": "b", "items": [{"status": "pending", "hours": 1.5}, {"status": "done", "hours": 9}]},
    ]
    result, finish = engine.project(nodes, plan, {}, MON)
    assert result == {"a": MON.isoformat(), "b": (MON + timedelta(days=5)).isoformat()}
    assert finish == (MON + timedelta(days=5)).isoformat()
    off_days = {(MON + timedelta(days=i)).isoformat() for i in (2, 3, 4)}
    assert not off_days & set(result.values())


def test_projection_subtracts_what_was_studied_today():
    plan = make_plan(MON, MON + timedelta(days=13))
    nodes = [{"id": "a", "items": [{"id": "a-1", "status": "in_progress", "hours": 2}]}]
    logged = {"a-1": 60}  # faltam 60 min
    assert engine.project(nodes, plan, {MON.isoformat(): 30}, MON, logged)[1] == (MON + timedelta(days=1)).isoformat()
    assert engine.project(nodes, plan, {}, MON, logged)[1] == MON.isoformat()
    # Sem minutos registrados, o item em andamento conta inteiro (2h = 2 dias de 60 min).
    assert engine.project(nodes, plan, {}, MON)[1] == (MON + timedelta(days=1)).isoformat()


def test_item_left_is_estimate_minus_logged_minutes():
    assert engine.estimate_min(1.5) == 90
    assert engine.item_left_min(180, "pending", 0) == 180
    assert engine.item_left_min(180, "in_progress", 45) == 135
    assert engine.item_left_min(180, "in_progress", 500) == 0  # nunca abaixo de 0
    assert engine.item_left_min(180, "done", 0) == 0
    assert engine.item_left_min(180, "skipped", 0) == 0
    items = [
        {"id": "x", "status": "pending", "hours": 1.5},
        {"id": "y", "status": "in_progress", "hours": 3},
        {"id": "z", "status": "done", "hours": 10},
    ]
    assert engine.remaining_min(items, {"y": 60, "z": 30}) == 90 + 120
    assert engine.remaining_hours(items) == 4.5


def test_projection_goes_past_the_end_and_pace():
    plan = make_plan(MON, MON + timedelta(days=6))
    nodes = [{"id": "a", "items": [{"status": "pending", "hours": 10}]}]  # 10 dias de 60 min
    _, finish = engine.project(nodes, plan, {}, MON)
    assert finish == (MON + timedelta(days=9)).isoformat()
    assert engine.pace(finish, plan.end) == "atrasado"
    assert engine.pace(MON.isoformat(), plan.end) == "no_ritmo"
    assert engine.pace(None, plan.end) == "sem_previsao"


def test_projection_without_capacity_has_no_finish():
    plan = make_plan(MON, MON + timedelta(days=6), [period("off", "off", MON, MON + timedelta(days=5000))])
    nodes = [{"id": "a", "items": [{"status": "pending", "hours": 1}]}]
    assert engine.project(nodes, plan, {}, MON) == ({"a": None}, None)


def test_e13_weekend_after_off_block_is_not_off():
    plan = college_break_plan(period("off", "off", MON + timedelta(weeks=2), MON + timedelta(weeks=2, days=4)))
    sat, sun = MON + timedelta(weeks=2, days=5), MON + timedelta(weeks=2, days=6)
    assert kinds_and_goals(plan, [sat, sun]) == [("work_only", 360), ("work_only", 180)]


def test_e14_days_before_start_are_outside():
    start = date(2026, 12, 13)
    plan = make_plan(start, date(2027, 2, 28), [period("antes", "work_vacation", date(2026, 12, 10), date(2026, 12, 14))])
    for d in (date(2026, 12, 11), date(2026, 12, 12)):
        info = engine.day_info(plan, d)
        assert (info["in_plan"], info["kind"], info["goal_min"]) == (False, None, None)
        assert engine.capacity_on(plan, d) == 0
    assert kinds_and_goals(plan, [start]) == [("work_vacation", 180)]
    nodes = [{"id": "a", "items": [{"status": "pending", "hours": 1}]}]
    assert engine.project(nodes, plan, {}, date(2026, 12, 11))[0] == {"a": start.isoformat()}


def test_e16_work_only_week_by_day_class():
    plan = college_break_plan()
    assert [g for _, g in kinds_and_goals(plan, week(MON))] == [180] * 5 + [360, 180]


def test_e17_work_vacation_friday_to_sunday():
    plan = college_break_plan(period("ferias", "work_vacation", MON, MON + timedelta(days=6)))
    fri_to_sun = [MON + timedelta(days=i) for i in (4, 5, 6)]
    assert [g for _, g in kinds_and_goals(plan, fri_to_sun)] == [360, 360, 180]


def test_label_is_period_label_or_type_name():
    plan = college_break_plan(period("off", "off", MON, MON, "Viagem"))
    assert engine.day_info(plan, MON)["label"] == "Viagem"
    assert engine.day_info(plan, MON + timedelta(days=1))["label"] == "work_only"
