"""Agenda do dia (MOL-85), função pura. Datas sintéticas a partir de 03/03/2031 (uma segunda).

Plano padrão: tipo work_college (meta de 1h todo dia = 1 item). Férias do trabalho
(work_vacation): 6h nos dias úteis = 8 itens.
"""
from datetime import date, timedelta

from app import agenda
from app.agenda import Item, Node
from test_engine import MON, make_plan, period


def day(n: int) -> date:
    return MON + timedelta(days=n)


def make_nodes(spec, **overrides):
    """spec: [(node_id, n_itens), ...]. overrides: item_id -> (status, completed_on)."""
    nodes = []
    for pos, (nid, count) in enumerate(spec):
        items = []
        for i in range(1, count + 1):
            iid = f"{nid}-{i}"
            status, done_on = overrides.get(iid, ("pending", None))
            items.append(Item(id=iid, title=f"Item {iid}", node_id=nid, status=status, completed_on=done_on))
        nodes.append(Node(id=nid, title=f"Tópico {nid}", section_id="swe" if pos % 2 == 0 else "ai", items=items))
    return nodes


def ids(ag, d):
    return [it.id for it in ag.by_day.get(d, [])]


def out(plan, ag, nodes, d, studied=0):
    return agenda.day_out(plan, ag, {n.id: n for n in nodes}, d, studied)


def test_slots_follow_the_goal():
    assert [agenda.slots(m) for m in (None, 0, 30, 60, 120, 180, 240, 360, 480)] == [0, 0, 1, 1, 2, 4, 5, 8, 10]


def test_one_hour_goal_gives_one_item_per_day():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", 3)])
    ag = agenda.build(plan, nodes, MON)
    assert [ids(ag, day(i)) for i in range(4)] == [["a-1"], ["a-2"], ["a-3"], []]
    assert ag.unscheduled == 0


def test_six_hours_gives_eight_items_and_the_rest_goes_to_the_next_day():
    plan = make_plan(MON, day(6), [period("ferias", "work_vacation", MON, day(1))])
    nodes = make_nodes([("a", 5), ("b", 6)])
    ag = agenda.build(plan, nodes, MON)
    assert ids(ag, MON) == ["a-1", "a-2", "a-3", "a-4", "a-5", "b-1", "b-2", "b-3"]
    assert ids(ag, day(1)) == ["b-4", "b-5", "b-6"]
    d0 = out(plan, ag, nodes, MON)
    assert (d0["goal_min"], d0["slots"], d0["planned_min"], d0["topics_count"]) == (360, 8, 360, 2)
    b = {t["node_id"]: t for t in d0["topics"]}["b"]
    assert (b["day_index"], b["day_count"], b["items"], b["minutes"]) == (1, 2, 3, 135)


def test_off_day_gets_no_items():
    plan = make_plan(MON, day(6), [period("off", "off", day(1), day(2))])
    nodes = make_nodes([("a", 3)])
    ag = agenda.build(plan, nodes, MON)
    assert [ids(ag, day(i)) for i in range(5)] == [["a-1"], [], [], ["a-2"], ["a-3"]]
    off = out(plan, ag, nodes, day(1))
    assert (off["kind"], off["goal_min"], off["slots"], off["items"]) == ("off", None, 0, [])
    # O tópico ocupa 3 dias da agenda; o Off não conta na posição.
    assert [t["day_index"] for t in out(plan, ag, nodes, day(4))["topics"]] == [3]


def test_days_outside_the_plan_get_no_items():
    plan = make_plan(day(2), day(3))
    nodes = make_nodes([("a", 3)])
    ag = agenda.build(plan, nodes, MON)  # hoje antes do início
    assert [ids(ag, day(i)) for i in range(5)] == [[], [], ["a-1"], ["a-2"], []]
    assert ag.unscheduled == 1
    before = out(plan, ag, nodes, MON)
    assert (before["in_plan"], before["kind"], before["goal_min"], before["when"]) == (False, "outside", None, "today")


def test_item_done_before_its_day_takes_todays_slot_and_the_rest_moves():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", 3)], **{"a-3": ("done", MON)})
    ag = agenda.build(plan, nodes, MON)
    assert [ids(ag, day(i)) for i in range(3)] == [["a-3"], ["a-1"], ["a-2"]]
    today = out(plan, ag, nodes, MON)
    assert (today["items_done"], today["done_min"], today["items"][0]["status"]) == (1, 45, "done")


def test_more_done_today_than_slots_shows_all_and_adds_no_pending():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", 3)], **{"a-1": ("done", MON), "a-2": ("done", MON)})
    ag = agenda.build(plan, nodes, MON)
    assert [ids(ag, day(i)) for i in range(3)] == [["a-1", "a-2"], ["a-3"], []]


def test_past_days_show_only_what_was_done_and_undone_items_roll_forward():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", 3)], **{"a-1": ("done", MON), "a-2": ("in_progress", None)})
    ag = agenda.build(plan, nodes, day(2))
    assert [ids(ag, day(i)) for i in range(5)] == [["a-1"], [], ["a-2"], ["a-3"], []]
    past = out(plan, ag, nodes, MON)
    assert (past["when"], past["slots"], past["items_count"]) == ("past", 1, 1)
    today = out(plan, ag, nodes, day(2))
    assert today["items"][0]["status"] == "in_progress"
    assert (today["topics"][0]["status"], today["topics"][0]["day_index"], today["topics"][0]["day_count"]) == (
        "in_progress", 2, 3)


def test_done_items_outside_the_plan_or_without_date_are_not_shown():
    plan = make_plan(day(1), day(6))
    nodes = make_nodes([("a", 3)], **{"a-1": ("done", MON), "a-2": ("done", None)})
    ag = agenda.build(plan, nodes, day(1))
    assert [ids(ag, day(i)) for i in range(3)] == [[], ["a-3"], []]


def test_skipped_items_never_enter():
    plan = make_plan(MON, day(6))
    nodes = make_nodes([("a", 3)], **{"a-2": ("skipped", None)})
    ag = agenda.build(plan, nodes, MON)
    assert [ids(ag, day(i)) for i in range(3)] == [["a-1"], ["a-3"], []]


def test_topic_status_and_day_span_over_several_topics():
    plan = make_plan(MON, day(6), [period("ferias", "work_vacation", MON, day(6))])  # 8, 8, ..., sáb 8, dom 4
    nodes = make_nodes([("a", 10), ("b", 2)], **{"a-1": ("done", MON)})
    ag = agenda.build(plan, nodes, MON)
    assert ids(ag, MON) == ["a-1", "a-2", "a-3", "a-4", "a-5", "a-6", "a-7", "a-8"]
    assert ids(ag, day(1)) == ["a-9", "a-10", "b-1", "b-2"]
    assert ag.topic_days == {"a": [MON, day(1)], "b": [day(1)]}
    topics = out(plan, ag, nodes, day(1))["topics"]
    assert [(t["node_id"], t["section_id"], t["status"], t["day_index"], t["day_count"]) for t in topics] == [
        ("a", "swe", "in_progress", 2, 2), ("b", "ai", "pending", 1, 1)]


def test_day_type_without_goal_rows_gets_no_items():
    plan = make_plan(MON, day(2), goal_rows=[])
    ag = agenda.build(plan, make_nodes([("a", 2)]), MON)
    assert ag.by_day == {}
    assert ag.unscheduled == 2


def test_plan_ending_on_the_last_possible_date_does_not_overflow():
    last = date.max
    plan = make_plan(last - timedelta(days=1), last)
    ag = agenda.build(plan, make_nodes([("a", 3)]), last - timedelta(days=1))
    assert ids(ag, last) == ["a-2"]
    assert ag.unscheduled == 1


def test_node_status():
    assert agenda.node_status(Node("x", "x", "swe", [])) == "pending"
    done = Item("x-1", "t", "x", "done")
    skipped = Item("x-2", "t", "x", "skipped")
    assert agenda.node_status(Node("x", "x", "swe", [done, skipped])) == "done"
    assert agenda.node_status(Node("x", "x", "swe", [done, Item("x-3", "t", "x", "pending")])) == "in_progress"
