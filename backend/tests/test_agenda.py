"""Agenda do dia (MOL-85), função pura. Datas sintéticas a partir de 03/03/2031 (uma segunda).

Plano padrão: tipo work_college, meta de 1h todo dia. Férias do trabalho (work_vacation): 6h nos
dias úteis e no sábado, 3h no domingo. Cada item tem a sua estimativa em horas, como no seed.
"""
from datetime import date, timedelta

from app import agenda, engine
from app.agenda import Item, Node
from test_engine import MON, make_plan, period


def day(n: int) -> date:
    return MON + timedelta(days=n)


def make_nodes(spec, **overrides):
    """spec: [(node_id, [horas de cada item]), ...]. overrides: item_id -> (status, completed_on)."""
    nodes = []
    for pos, (nid, hours) in enumerate(spec):
        items = []
        for i, h in enumerate(hours, start=1):
            iid = f"{nid}-{i}"
            status, done_on = overrides.get(iid, ("pending", None))
            items.append(Item(id=iid, title=f"Item {iid}", node_id=nid, status=status,
                              estimate_min=engine.estimate_min(h), completed_on=done_on))
        nodes.append(Node(id=nid, title=f"Tópico {nid}", section_id="swe" if pos % 2 == 0 else "ai", items=items))
    return nodes


def plan_of(ag, d):
    """[(item, minutos no dia)] de um dia."""
    return [(s.item.id, s.minutes) for s in ag.by_day.get(d, [])]


def out(plan, ag, nodes, d, studied=0):
    return agenda.day_out(plan, ag, {n.id: n for n in nodes}, d, studied)


def test_three_hour_item_with_one_hour_goal_takes_three_days():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", [3, 1])])
    ag = agenda.build(plan, nodes, MON)
    assert [plan_of(ag, day(i)) for i in range(5)] == [
        [("a-1", 60)], [("a-1", 60)], [("a-1", 60)], [("a-2", 60)], []]
    assert [(s.continued, s.finishes) for i in range(3) for s in ag.by_day[day(i)]] == [
        (False, False), (True, False), (True, True)]
    assert (ag.finish, ag.unscheduled_items, ag.unscheduled_min) == (day(3), 0, 0)
    item = out(plan, ag, nodes, day(1))["items"][0]
    assert {k: item[k] for k in ("estimate_min", "minutes", "studied_min", "left_min", "session_min",
                                 "continued", "finishes")} == {
        "estimate_min": 180, "minutes": 60, "studied_min": 0, "left_min": 180, "session_min": 45,
        "continued": True, "finishes": False}
    topic = out(plan, ag, nodes, day(2))["topics"][0]
    assert (topic["day_index"], topic["day_count"], topic["minutes"]) == (3, 4, 60)


def test_six_hour_goal_fills_with_hours_and_splits_the_last_item():
    plan = make_plan(MON, day(6), [period("ferias", "work_vacation", MON, day(1))])
    nodes = make_nodes([("a", [2, 3]), ("b", [1.5, 2])])
    ag = agenda.build(plan, nodes, MON)
    assert plan_of(ag, MON) == [("a-1", 120), ("a-2", 180), ("b-1", 60)]
    assert plan_of(ag, day(1)) == [("b-1", 30), ("b-2", 120)]
    d0 = out(plan, ag, nodes, MON)
    assert (d0["goal_min"], d0["planned_min"], d0["items_count"], d0["items_finishing"], d0["topics_count"]) == (
        360, 360, 3, 2, 2)
    b = {t["node_id"]: t for t in d0["topics"]}["b"]
    assert (b["day_index"], b["day_count"], b["items"], b["minutes"], b["section_id"]) == (1, 2, 1, 60, "ai")
    assert out(plan, ag, nodes, day(1))["items"][0]["continued"] is True


def test_partly_studied_item_enters_only_with_what_is_left():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", [3, 2])], **{"a-1": ("in_progress", None)})
    ag = agenda.build(plan, nodes, MON, {day(-1): {"a-1": 150}})
    assert ag.left == {"a-1": 30, "a-2": 120}
    assert plan_of(ag, MON) == [("a-1", 30), ("a-2", 30)]
    assert plan_of(ag, day(2)) == [("a-2", 30)]
    first = ag.by_day[MON][0]
    assert (first.continued, first.finishes) == (True, True)
    item = out(plan, ag, nodes, MON)["items"][0]
    assert (item["left_min"], item["session_min"]) == (30, 30)  # sessão menor que 45 se falta menos


def test_item_with_more_minutes_than_its_estimate_has_nothing_left():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", [1, 1])], **{"a-1": ("in_progress", None)})
    ag = agenda.build(plan, nodes, MON, {day(-2): {"a-1": 50}, day(-1): {"a-1": 50}})
    assert ag.left["a-1"] == 0  # nunca abaixo de 0
    assert plan_of(ag, MON) == [("a-2", 60)]
    assert plan_of(ag, day(-1)) == [("a-1", 50)]


def test_what_was_studied_today_comes_off_todays_goal_and_stays_in_the_day():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", [2])])
    # 45 min no item hoje e mais 5 min sem item: falta 10 min da meta de hoje.
    ag = agenda.build(plan, nodes, MON, {MON: {"a-1": 45}}, studied_today=50)
    assert ag.left == {"a-1": 75}
    (today,) = ag.by_day[MON]
    assert (today.minutes, today.studied_min, today.continued, today.finishes) == (55, 45, False, False)
    assert plan_of(ag, day(1)) == [("a-1", 60)]
    assert plan_of(ag, day(2)) == [("a-1", 5)]
    assert ag.by_day[day(2)][0].finishes
    assert ag.finish == day(2)


def test_goal_met_today_plans_nothing_more_today():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", [2])])
    ag = agenda.build(plan, nodes, MON, {MON: {"a-1": 70}}, studied_today=70)
    assert plan_of(ag, MON) == [("a-1", 70)]
    assert plan_of(ag, day(1)) == [("a-1", 50)]


def test_off_day_gets_no_items():
    plan = make_plan(MON, day(6), [period("off", "off", day(1), day(2))])
    nodes = make_nodes([("a", [3])])
    ag = agenda.build(plan, nodes, MON)
    assert [plan_of(ag, day(i)) for i in range(5)] == [[("a-1", 60)], [], [], [("a-1", 60)], [("a-1", 60)]]
    off = out(plan, ag, nodes, day(1))
    assert (off["kind"], off["goal_min"], off["items"], off["planned_min"]) == ("off", None, [], 0)
    # O tópico ocupa 3 dias da agenda; o Off não conta na posição.
    assert [t["day_index"] for t in out(plan, ag, nodes, day(4))["topics"]] == [3]


def test_days_outside_the_plan_get_no_items_and_the_rest_is_unscheduled():
    plan = make_plan(day(2), day(3))
    nodes = make_nodes([("a", [1, 1.5, 1])])
    ag = agenda.build(plan, nodes, MON)  # hoje antes do início
    assert [plan_of(ag, day(i)) for i in range(5)] == [[], [], [("a-1", 60)], [("a-2", 60)], []]
    assert (ag.unscheduled_items, ag.unscheduled_min, ag.finish) == (2, 30 + 60, None)
    before = out(plan, ag, nodes, MON)
    assert (before["in_plan"], before["kind"], before["goal_min"], before["when"]) == (False, "outside", None, "today")


def test_today_after_the_plan_schedules_nothing():
    plan = make_plan(MON, day(1))
    ag = agenda.build(plan, make_nodes([("a", [1])]), day(5))
    assert (ag.by_day, ag.unscheduled_items, ag.unscheduled_min, ag.finish) == ({}, 1, 60, None)


def test_item_done_early_leaves_and_the_rest_moves_forward():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", [1, 1, 1])], **{"a-3": ("done", MON)})
    ag = agenda.build(plan, nodes, MON)
    assert [plan_of(ag, day(i)) for i in range(3)] == [[("a-1", 60), ("a-3", 0)], [("a-2", 60)], []]
    today = out(plan, ag, nodes, MON)
    done = today["items"][1]
    assert (done["status"], done["finishes"], done["left_min"], done["session_min"]) == ("done", True, 0, 0)
    assert today["items_finishing"] == 2


def test_past_days_keep_their_history_and_what_is_left_rolls_forward():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", [1, 1, 1])], **{"a-1": ("done", MON), "a-2": ("in_progress", None)})
    logged = {MON: {"a-1": 60}, day(1): {"a-2": 30}}
    ag = agenda.build(plan, nodes, day(2), logged)
    assert [plan_of(ag, day(i)) for i in range(5)] == [
        [("a-1", 60)], [("a-2", 30)], [("a-2", 30), ("a-3", 30)], [("a-3", 30)], []]
    past = out(plan, ag, nodes, day(1))
    assert (past["when"], past["items"][0]["studied_min"], past["items"][0]["finishes"]) == ("past", 30, False)
    assert ag.by_day[MON][0].finishes
    today = out(plan, ag, nodes, day(2))
    assert [(i["id"], i["continued"], i["finishes"]) for i in today["items"]] == [
        ("a-2", True, True), ("a-3", False, False)]
    assert (today["topics"][0]["day_index"], today["topics"][0]["day_count"]) == (3, 4)


def test_done_items_without_date_and_unknown_items_are_not_shown():
    plan = make_plan(day(1), day(6))
    nodes = make_nodes([("a", [1, 1, 1])], **{"a-1": ("done", MON), "a-2": ("done", None)})
    ag = agenda.build(plan, nodes, day(1), {MON: {"apagado-1": 30}})
    # Concluído antes do plano fica no seu dia (histórico); sem data não aparece.
    assert [plan_of(ag, day(i)) for i in range(3)] == [[("a-1", 0)], [("a-3", 60)], []]


def test_skipped_items_never_enter():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", [1, 1, 1])], **{"a-2": ("skipped", None)})
    ag = agenda.build(plan, nodes, MON, {day(-1): {"a-2": 20}})
    assert [plan_of(ag, day(i)) for i in range(-1, 3)] == [[], [("a-1", 60)], [("a-3", 60)], []]
    assert "a-2" not in ag.left


def test_sessions_after_today_count_in_the_total_but_not_in_history():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", [2])])
    ag = agenda.build(plan, nodes, MON, {day(3): {"a-1": 30}})
    assert ag.left == {"a-1": 90}
    assert [plan_of(ag, day(i)) for i in range(4)] == [[("a-1", 60)], [("a-1", 30)], [], []]


def test_topic_status_and_day_span_over_several_topics():
    plan = make_plan(MON, day(6), [period("ferias", "work_vacation", MON, day(6))])
    nodes = make_nodes([("a", [1, 3, 3, 1]), ("b", [2])], **{"a-1": ("done", MON)})
    ag = agenda.build(plan, nodes, MON)
    assert plan_of(ag, MON) == [("a-1", 0), ("a-2", 180), ("a-3", 180)]
    assert plan_of(ag, day(1)) == [("a-4", 60), ("b-1", 120)]
    assert ag.topic_days == {"a": [MON, day(1)], "b": [day(1)]}
    topics = out(plan, ag, nodes, day(1))["topics"]
    assert [(t["node_id"], t["section_id"], t["status"], t["day_index"], t["day_count"]) for t in topics] == [
        ("a", "swe", "in_progress", 2, 2), ("b", "ai", "pending", 1, 1)]


def test_day_type_without_goal_rows_gets_no_items():
    plan = make_plan(MON, day(2), goal_rows=[])
    ag = agenda.build(plan, make_nodes([("a", [1, 2])]), MON)
    assert ag.by_day == {}
    assert (ag.unscheduled_items, ag.unscheduled_min) == (2, 180)


def test_plan_ending_on_the_last_possible_date_does_not_overflow():
    last = date.max
    plan = make_plan(last - timedelta(days=1), last)
    ag = agenda.build(plan, make_nodes([("a", [1, 1, 1])]), last - timedelta(days=1))
    assert plan_of(ag, last) == [("a-2", 60)]
    assert ag.unscheduled_items == 1


def test_nothing_left_has_no_finish():
    plan = make_plan(MON, day(6))
    ag = agenda.build(plan, make_nodes([("a", [1])], **{"a-1": ("done", day(-1))}), MON)
    assert (ag.finish, ag.unscheduled_items, plan_of(ag, MON)) == (None, 0, [])


def test_node_status_and_session_length():
    assert agenda.node_status(Node("x", "x", "swe", [])) == "pending"
    done = Item("x-1", "t", "x", "done", 60)
    skipped = Item("x-2", "t", "x", "skipped", 60)
    assert agenda.node_status(Node("x", "x", "swe", [done, skipped])) == "done"
    assert agenda.node_status(Node("x", "x", "swe", [done, Item("x-3", "t", "x", "pending", 60)])) == "in_progress"
    assert [agenda.session_min(m) for m in (0, 20, 45, 600)] == [0, 20, 45, 45]
    assert [agenda.session_min(m, 90) for m in (0, 20, 90, 600)] == [0, 20, 90, 90]


def test_roadmap_session_default_changes_only_the_session_length():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", [3, 1])], **{"a-1": ("in_progress", None)})
    minutes = {day(-1): {"a-1": 165}}
    base = agenda.build(plan, nodes, MON, minutes)
    long = agenda.build(plan, nodes, MON, minutes, session=90)
    assert (base.session, long.session) == (agenda.SESSION_MIN, 90)
    assert [plan_of(long, day(i)) for i in range(3)] == [plan_of(base, day(i)) for i in range(3)]
    items = out(plan, long, nodes, MON)["items"]
    # a-1: faltam 15 min, a sessão para no que falta; a-2: 60 min, menos que os 90 do padrão.
    assert [(it["id"], it["left_min"], it["session_min"]) for it in items] == [("a-1", 15, 15), ("a-2", 60, 60)]
    short = agenda.build(plan, nodes, MON, minutes, session=25)
    assert [it["session_min"] for it in out(plan, short, nodes, MON)["items"]] == [15, 25]


def as_engine_nodes(nodes):
    return [{"id": n.id, "items": [{"id": it.id, "status": it.status, "hours": it.estimate_min / 60}
                                   for it in n.items]} for n in nodes]


def test_agenda_and_projection_use_the_same_hours():
    """O último minuto da agenda cai no dia da previsão de término, nos mesmos cenários."""
    periods = [period("off", "off", day(3), day(5)), period("ferias", "work_vacation", day(9), day(15))]
    spec = [("a", [3, 1.5, 2, 10]), ("b", [1, 4, 7]), ("c", [2, 2, 8])]
    overrides = {"a-1": ("done", day(-1)), "a-2": ("in_progress", None), "b-3": ("skipped", None)}
    logged_by_day = {day(-1): {"a-2": 40, "a-1": 200}, MON: {"a-2": 20, "a-3": 15}}
    nodes = make_nodes(spec, **overrides)
    logged = {"a-1": 200, "a-2": 60, "a-3": 15}
    for studied_today in (0, 35, 500):
        plan = make_plan(MON, day(200), periods)
        ag = agenda.build(plan, nodes, MON, logged_by_day, studied_today)
        _, finish = engine.project(as_engine_nodes(nodes), plan, {MON.isoformat(): studied_today}, MON, logged)
        assert ag.finish is not None
        assert ag.finish.isoformat() == finish
        assert sum(ag.left.values()) == sum(engine.remaining_min(n["items"], logged) for n in as_engine_nodes(nodes))
        # Plano curto: a agenda para no fim, a previsão passa dele; o que sobra é o mesmo total.
        short = make_plan(MON, day(10), periods)
        ag = agenda.build(short, nodes, MON, logged_by_day, studied_today)
        scheduled = sum(s.minutes - s.studied_min for slots in ag.by_day.values() for s in slots)
        assert ag.finish is None
        assert scheduled + ag.unscheduled_min == sum(ag.left.values())
