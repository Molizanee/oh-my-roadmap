"""MOL-92 (PR C): trilhas, tópicos e materiais (R5 a R7), validações e os lows do PR B.

Mesmo banco de partida do test_multi_roadmap_api (plano ai-engineer do seed, hoje 21/01/2027).
Nomes, links e datas novos são fictícios.
"""
import threading
import time

import pytest
from fastapi import HTTPException

from app import db, main, seed
from app.db import connect_direct
from test_multi_roadmap_api import add_other_roadmap, client, counts, switch  # noqa: F401
from test_new_roadmap_api import body, create, roadmap_ids
from test_roadmap_edit import edit

COURSE = {"kind": "course", "title": "Curso fictício", "url": "https://exemplo.invalid/curso"}
BOOK = {"kind": "book", "title": "Livro fictício", "url": ""}


def sections(client) -> dict:
    r = client.get("/api/sections")
    assert r.status_code == 200, r.text
    return r.json()


def study_order(client) -> list[str]:
    return [n["id"] for n in client.get("/api/roadmap").json()["nodes"]]


def seed_sync(rid: str = "ai-engineer") -> bool:
    with connect_direct() as conn:
        return conn.execute("SELECT seed_sync FROM roadmaps WHERE id = %s", (rid,)).fetchone()["seed_sync"]


def history() -> dict:
    """Progresso e sessões, linha a linha: remover ou editar conteúdo nunca muda isto."""
    with connect_direct() as conn:
        return {
            "progress": conn.execute("SELECT * FROM progress ORDER BY item_id").fetchall(),
            "sessions": conn.execute("SELECT * FROM sessions ORDER BY id").fetchall(),
        }


def first_node(client) -> dict:
    """O primeiro tópico do seed, que tem progresso (legacy_db): 1 feito e 1 em andamento. No seed v2
    ele não fica na primeira trilha, então a busca é pelo id."""
    nid = seed.NODES[0]["id"]
    return next(n for s in sections(client)["sections"] for n in s["nodes"] if n["id"] == nid)


def ok(r, status: int = 200) -> dict:
    assert r.status_code == status, r.text
    return r.json()


def move_body(src: str, dst: str, src_list: list, dst_list: list | None = None, index: int = 0,
              material: dict | None = None) -> dict:
    return {"from_section_id": src, "index": index, "to_section_id": dst, "material": material or COURSE,
            "from_expected": src_list, "to_expected": dst_list or []}


def materials_of(sid: str) -> list:
    with connect_direct() as conn:
        return conn.execute("SELECT materials FROM sections WHERE id = %s", (sid,)).fetchone()["materials"]


# ---------------------------------------------------------------- leitura


def test_sections_list_the_active_roadmap_in_order(client):
    add_other_roadmap()
    out = sections(client)
    ids = [s["id"] for s in out["sections"]]
    assert "outro-s" not in ids
    assert out["totals"]["sections"] == len(ids)
    assert out["totals"]["nodes"] == sum(len(s["nodes"]) for s in out["sections"]) > 0
    assert out["totals"]["nodes"] == len(study_order(client))
    assert first_node(client)["with_progress"] == 2
    assert all(s["materials"] == [] for s in out["sections"])


# ---------------------------------------------------------------- R5: seed_sync


def test_r5_restart_syncs_seed_only_until_the_first_edit(client):
    node = first_node(client)
    # Enquanto seed_sync = true, o restart desfaz uma mudança feita fora da API.
    with connect_direct() as conn:
        conn.execute("UPDATE nodes SET title = 'Mudado por fora' WHERE id = %s", (node["id"],))
    db.init_db()
    assert first_node(client)["title"] == node["title"]
    assert seed_sync()

    before = history()
    out = ok(client.put(f"/api/nodes/{node['id']}", json={"title": " Tópico renomeado "}))
    assert [n["title"] for s in out["sections"] for n in s["nodes"] if n["id"] == node["id"]] == ["Tópico renomeado"]
    assert not seed_sync()
    db.init_db()  # restart
    assert first_node(client)["title"] == "Tópico renomeado"
    assert history() == before


def test_r5_failed_edit_keeps_seed_sync(client):
    r = client.put("/api/nodes/nao-existe", json={"title": "Nome"})
    assert r.status_code == 404
    assert seed_sync()


def test_r5_seed_roadmap_edit_keeps_progress_and_sessions(client):
    before, order = history(), study_order(client)
    ok(client.post("/api/sections", json={"title": "Trilha fictícia"}), 201)
    db.init_db()
    assert history() == before
    assert study_order(client) == order
    assert sections(client)["sections"][-1]["title"] == "Trilha fictícia"


# ---------------------------------------------------------------- R6: remover com progresso


def test_r6_remove_topic_with_progress_keeps_history_and_streak(client):
    node = first_node(client)
    with connect_direct() as conn:
        # O segundo item está pendente: a sessão nele conta como progresso.
        item = conn.execute(
            "SELECT id FROM items WHERE node_id = %s ORDER BY position OFFSET 1 LIMIT 1", (node["id"],)
        ).fetchone()
        conn.execute(
            """INSERT INTO sessions (day, minutes, node_id, item_id, note, roadmap_id)
               VALUES ('2027-01-20', 30, %s, %s, 'sessão fictícia', 'ai-engineer')""",
            (node["id"], item["id"]),
        )
    assert first_node(client)["with_progress"] == 3
    before = history()
    streak = client.get("/api/streak?days=60").json()
    summary = client.get("/api/summary").json()

    out = ok(client.delete(f"/api/nodes/{node['id']}"))
    assert node["id"] not in [n["id"] for s in out["sections"] for n in s["nodes"]]
    assert node["id"] not in study_order(client)
    with connect_direct() as conn:
        assert conn.execute("SELECT 1 FROM items WHERE node_id = %s", (node["id"],)).fetchone() is None
    assert history() == before
    assert client.get("/api/streak?days=60").json() == streak
    after = client.get("/api/summary").json()
    assert (after["total_studied_min"], after["today_studied_min"], after["streak_days"]) == (
        summary["total_studied_min"], summary["today_studied_min"], summary["streak_days"])


def test_r6_remove_section_removes_its_topics_and_keeps_history(client):
    first = sections(client)["sections"][0]
    before = history()
    out = ok(client.delete(f"/api/sections/{first['id']}"))
    assert first["id"] not in [s["id"] for s in out["sections"]]
    gone = {n["id"] for n in first["nodes"]}
    assert not gone & set(study_order(client))
    assert history() == before


# ---------------------------------------------------------------- R7: reordenar


def section_with_nodes(client) -> dict:
    return next(s for s in sections(client)["sections"] if len(s["nodes"]) >= 2)


@pytest.mark.parametrize("change", ["missing", "extra", "repeated", "other_roadmap"])
def test_r7_section_order_with_wrong_ids_is_422(client, change):
    add_other_roadmap()
    ids = [s["id"] for s in sections(client)["sections"]]
    wrong = {"missing": ids[:-1], "extra": [*ids, "nao-existe"], "repeated": [*ids[:-1], ids[0]],
             "other_roadmap": [*ids[:-1], "outro-s"]}[change]
    before = sections(client)
    r = client.put("/api/sections/order", json={"ids": wrong})
    assert r.status_code == 422, r.text
    assert sections(client) == before
    assert seed_sync()


@pytest.mark.parametrize("change", ["missing", "extra", "repeated", "other_roadmap", "other_section"])
def test_r7_node_order_with_wrong_ids_is_422(client, change):
    add_other_roadmap()
    sec = section_with_nodes(client)
    ids = [n["id"] for n in sec["nodes"]]
    elsewhere = next(n["id"] for s in sections(client)["sections"] if s["id"] != sec["id"] for n in s["nodes"])
    wrong = {"missing": ids[:-1], "extra": [*ids, "nao-existe"], "repeated": [*ids[:-1], ids[0]],
             "other_roadmap": [*ids[:-1], "outro-n"], "other_section": [*ids[:-1], elsewhere]}[change]
    before, order = sections(client), study_order(client)
    r = client.put(f"/api/sections/{sec['id']}/nodes/order", json={"ids": wrong})
    assert r.status_code == 422, r.text
    assert (sections(client), study_order(client)) == (before, order)
    assert seed_sync()


def test_section_order_changes_only_the_screen_order(client):
    ids = [s["id"] for s in sections(client)["sections"]]
    order = study_order(client)
    out = ok(client.put("/api/sections/order", json={"ids": ids[::-1]}))
    assert [s["id"] for s in out["sections"]] == ids[::-1]
    assert study_order(client) == order


def test_node_order_swaps_inside_the_section_slots(client):
    sec = section_with_nodes(client)
    ids = [n["id"] for n in sec["nodes"]]
    order = study_order(client)
    out = ok(client.put(f"/api/sections/{sec['id']}/nodes/order", json={"ids": ids[::-1]}))
    got = next(s for s in out["sections"] if s["id"] == sec["id"])
    assert [n["id"] for n in got["nodes"]] == ids[::-1]
    slots = [i for i, nid in enumerate(order) if nid in ids]
    expected = list(order)
    for slot, nid in zip(slots, ids[::-1]):
        expected[slot] = nid
    assert study_order(client) == expected


# ---------------------------------------------------------------- criar, renomear, mover, materiais


def test_add_rename_move_and_remove_a_topic(client):
    out = ok(client.post("/api/sections", json={"title": "  Trilha fictícia  "}), 201)
    new = out["sections"][-1]
    assert (new["title"], new["nodes"], new["materials"]) == ("Trilha fictícia", [], [])

    out = ok(client.post("/api/nodes", json={"section_id": new["id"], "title": "Tópico fictício"}), 201)
    node = out["sections"][-1]["nodes"][0]
    assert (node["title"], node["items"], node["hours"], node["with_progress"]) == ("Tópico fictício", 1, 1.0, 0)
    assert study_order(client)[-1] == node["id"]  # entra no fim da ordem de estudo

    ok(client.put(f"/api/nodes/{node['id']}", json={"title": "Outro nome"}))
    with connect_direct() as conn:
        titles = [r["title"] for r in conn.execute("SELECT title FROM items WHERE node_id = %s", (node["id"],))]
    assert titles == ["Tópico fictício"]  # como no desenho: o item fica com o nome antigo

    first = sections(client)["sections"][0]["id"]
    out = ok(client.put(f"/api/nodes/{node['id']}", json={"section_id": first}))
    assert node["id"] in [n["id"] for n in out["sections"][0]["nodes"]]
    assert study_order(client)[-1] == node["id"]  # mover não muda o lugar na ordem de estudo

    out = ok(client.delete(f"/api/nodes/{node['id']}"))
    assert out["totals"]["nodes"] == len(study_order(client))
    assert client.delete(f"/api/nodes/{node['id']}").status_code == 404


def test_rename_topic_keeps_its_items(client):
    node = first_node(client)
    with connect_direct() as conn:
        before = conn.execute("SELECT id, title FROM items WHERE node_id = %s ORDER BY id", (node["id"],)).fetchall()
    ok(client.put(f"/api/nodes/{node['id']}", json={"title": "Nome novo"}))
    with connect_direct() as conn:
        after = conn.execute("SELECT id, title FROM items WHERE node_id = %s ORDER BY id", (node["id"],)).fetchall()
    assert after == before


def test_materials_are_saved_per_section(client):
    sid = sections(client)["sections"][0]["id"]
    out = ok(client.put(f"/api/sections/{sid}/materials", json={"materials": [COURSE, BOOK], "expected": []}))
    saved = out["sections"][0]["materials"]
    assert saved == [COURSE, {**BOOK, "url": None}]
    long_ok = {**COURSE, "url": "https://exemplo.invalid/" + "a" * (2000 - 24)}
    assert len(long_ok["url"]) == 2000
    # A lista que a API devolveu (com url null) volta igual em `expected`.
    ok(client.put(f"/api/sections/{sid}/materials", json={"materials": [long_ok], "expected": saved}))
    out = ok(client.put(f"/api/sections/{sid}/materials", json={"materials": [], "expected": [long_ok]}))
    assert out["sections"][0]["materials"] == []


def test_rename_section(client):
    sid = sections(client)["sections"][0]["id"]
    out = ok(client.put(f"/api/sections/{sid}", json={"title": "Base fictícia"}))
    assert out["sections"][0]["title"] == "Base fictícia"


def test_edit_node_needs_a_field(client):
    assert client.put(f"/api/nodes/{first_node(client)['id']}", json={}).status_code == 422


# ---------------------------------------------------------------- escopo por roadmap


def test_ids_of_another_roadmap_are_404_or_422_and_change_nothing(client):
    add_other_roadmap()
    before = counts()
    first = sections(client)["sections"][0]["id"]
    node = first_node(client)["id"]
    calls = [
        ("put", "/api/nodes/outro-n", {"title": "x"}, 404),
        ("delete", "/api/nodes/outro-n", None, 404),
        ("put", "/api/sections/outro-s", {"title": "x"}, 404),
        ("delete", "/api/sections/outro-s", None, 404),
        ("put", "/api/sections/outro-s/materials", {"materials": [BOOK], "expected": []}, 404),
        ("put", "/api/materials/move", move_body("outro-s", first, []), 404),
        ("put", "/api/materials/move", move_body(first, "outro-s", []), 404),
        ("put", "/api/sections/outro-s/nodes/order", {"ids": ["outro-n"]}, 404),
        ("post", "/api/nodes", {"section_id": "outro-s", "title": "x"}, 422),
        ("put", f"/api/nodes/{node}", {"section_id": "outro-s"}, 422),
        ("put", f"/api/sections/{first}/nodes/order", {"ids": ["outro-n"]}, 422),
    ]
    for method, path, payload, status in calls:
        kw = {"json": payload} if payload is not None else {}
        r = client.request(method.upper(), path, **kw)
        assert r.status_code == status, (path, r.text)
    assert counts() == before
    with connect_direct() as conn:
        row = conn.execute("SELECT title, materials FROM sections WHERE id = 'outro-s'").fetchone()
    assert (row["title"], row["materials"]) == ("Trilha", [])
    assert seed_sync()


# ---------------------------------------------------------------- validação


@pytest.mark.parametrize("title", ["", "   ", "x" * 121, "a\x00b"])
def test_invalid_names_are_422(client, title):
    before = sections(client)
    assert client.post("/api/sections", json={"title": title}).status_code == 422
    sid = before["sections"][0]["id"]
    assert client.put(f"/api/sections/{sid}", json={"title": title}).status_code == 422
    assert client.post("/api/nodes", json={"section_id": sid, "title": title}).status_code == 422
    assert client.put(f"/api/nodes/{first_node(client)['id']}", json={"title": title}).status_code == 422
    assert sections(client) == before


@pytest.mark.parametrize("material", [
    {**COURSE, "url": "http://exemplo.invalid/curso"},
    {**COURSE, "url": "javascript:alert(1)"},
    {**COURSE, "url": "https://"},
    {**COURSE, "url": "https:///sem-host"},
    {**COURSE, "url": "https://[abc"},
    {**COURSE, "url": "https://exemplo.invalid/com espaço"},
    {**COURSE, "url": "https://exemplo.invalid/" + "a" * 1977},
    {**COURSE, "kind": "video"},
    {**COURSE, "title": " "},
    {**COURSE, "title": "x" * 201},
    {**COURSE, "title": "a\x00b"},
])
def test_invalid_materials_are_422(client, material):
    sid = sections(client)["sections"][0]["id"]
    r = client.put(f"/api/sections/{sid}/materials", json={"materials": [material], "expected": []})
    assert r.status_code == 422, r.text
    assert sections(client)["sections"][0]["materials"] == []


def test_limits(client, monkeypatch):
    out = sections(client)
    sid = out["sections"][0]["id"]
    monkeypatch.setattr(main, "MAX_SECTIONS", out["totals"]["sections"])
    r = client.post("/api/sections", json={"title": "Mais uma"})
    assert (r.status_code, r.json()["detail"]) == (422, f"Limite de {out['totals']['sections']} trilhas por roadmap.")
    monkeypatch.setattr(main, "MAX_NODES", out["totals"]["nodes"])
    assert client.post("/api/nodes", json={"section_id": sid, "title": "Mais um"}).status_code == 422
    monkeypatch.setattr(main, "MAX_NODES", 300)
    monkeypatch.setattr(main, "MAX_ITEMS", out["totals"]["items"])
    assert client.post("/api/nodes", json={"section_id": sid, "title": "Mais um"}).status_code == 422
    assert sections(client) == out


# ---------------------------------------------------------------- Novo roadmap com trilhas


NEW_SECTIONS = [
    {"title": "Base", "topics": ["Tópico A", " Tópico B "], "materials": [COURSE, BOOK]},
    {"title": "Prática", "topics": ["Tópico C"]},
]


def test_create_with_sections_topics_and_materials(client):
    before = counts()
    out = create(client, sections=NEW_SECTIONS)
    assert (out["items_total"], out["hours_left"]) == (3, 3)
    assert out["projected_finish"] is not None
    assert counts()["sections"] != before["sections"]
    assert not seed_sync(out["id"])

    switch(client, out["id"])
    got = sections(client)
    assert [(s["title"], [n["title"] for n in s["nodes"]]) for s in got["sections"]] == [
        ("Base", ["Tópico A", "Tópico B"]), ("Prática", ["Tópico C"])]
    assert got["sections"][0]["materials"] == [COURSE, {**BOOK, "url": None}]
    assert got["totals"] == {"sections": 2, "nodes": 3, "items": 3, "hours": 3.0}
    titles = {n["id"]: n["title"] for s in got["sections"] for n in s["nodes"]}
    assert [titles[i] for i in study_order(client)] == ["Tópico A", "Tópico B", "Tópico C"]


@pytest.mark.parametrize("over", [
    {"sections": [{"title": "", "topics": []}]},
    {"sections": [{"title": "Base", "topics": ["x" * 121]}]},
    {"sections": [{"title": "Base", "materials": [{**COURSE, "url": "http://exemplo.invalid"}]}]},
    {"title": "Ru\x00st"},
    {"objective": "a\x00b"},
    {"periods": [{"kind": "off", "start_date": "2027-03-13", "end_date": "2027-03-13", "label": "a\x00b"}]},
])
def test_create_invalid_content_is_422(client, over):
    before = roadmap_ids()
    r = client.post("/api/roadmaps", json=body(**over))
    assert r.status_code == 422, r.text
    assert roadmap_ids() == before


def test_create_topic_limit(client, monkeypatch):
    monkeypatch.setattr(main, "MAX_NODES", 2)
    before = roadmap_ids()
    r = client.post("/api/roadmaps", json=body(sections=NEW_SECTIONS))
    assert r.status_code == 422
    assert roadmap_ids() == before


def test_preview_with_topics_has_a_forecast(client):
    draft = {k: v for k, v in body(sections=NEW_SECTIONS).items() if k not in ("title", "objective")}
    out = ok(client.post("/api/roadmaps/preview", json=draft))
    assert (out["topics_total"], out["hours_total"]) == (3, 3)
    assert out["projected_finish"] is not None
    assert out["pace"] is not None
    empty = ok(client.post("/api/roadmaps/preview", json={**draft, "sections": []}))
    assert (empty["topics_total"], empty["projected_finish"], empty["pace"]) == (0, None, None)


# ---------------------------------------------------------------- "Tópicos por dia" fora do PR C


def test_topics_per_day_is_not_written(client):
    # O campo segue no banco sem uso: o Novo roadmap e o Editar roadmap não gravam o número.
    out = create(client, topics_per_day={"work_only": 2})
    with connect_direct() as conn:
        types = conn.execute("SELECT topics_per_day FROM day_types WHERE roadmap_id = %s", (out["id"],)).fetchall()
    assert {t["topics_per_day"] for t in types} == {None}
    switch(client, out["id"])
    types = {t["kind"]: t["id"] for t in client.get("/api/plan").json()["day_types"]}
    ok(client.put("/api/plan/edit", json=edit(client, topics_per_day={types["work_only"]: 3})))
    assert {t["topics_per_day"] for t in client.get("/api/plan").json()["day_types"]} == {None}


# ---------------------------------------------------------------- lows do PR B


def test_delete_session_of_another_roadmap_is_404(client):
    add_other_roadmap()
    with connect_direct() as conn:
        sid = conn.execute(
            "INSERT INTO sessions (day, minutes, note, roadmap_id) VALUES ('2027-01-20', 15, '', 'outro') RETURNING id"
        ).fetchone()["id"]
    assert client.delete(f"/api/sessions/{sid}").status_code == 404
    assert client.delete("/api/sessions/999999").status_code == 404
    with connect_direct() as conn:
        assert conn.execute("SELECT 1 FROM sessions WHERE id = %s", (sid,)).fetchone() is not None


def test_nul_in_existing_routes_is_422_not_500(client):
    r = client.post("/api/sessions", json={"day": "2027-01-21", "minutes": 10, "note": "a\x00b"})
    assert r.status_code == 422, r.text


def test_two_creates_at_once_do_not_pass_the_cap(client, monkeypatch):
    """Dois "Gerar timeline" juntos com 1 vaga: um cria (201) e o outro dá 422."""
    monkeypatch.setattr(main, "MAX_ROADMAPS", len(roadmap_ids()) + 1)
    results: list[int] = []

    def run(title: str) -> None:
        try:
            main.create_roadmap(main.NewRoadmapIn(**body(title=title)))
            results.append(201)
        except HTTPException as e:
            results.append(e.status_code)

    blocker = connect_direct()
    try:
        blocker.execute("UPDATE roadmaps SET title = title WHERE active")
        threads = [threading.Thread(target=run, args=(t,)) for t in ("Um", "Dois")]
        for t in threads:
            t.start()
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            with connect_direct() as conn:
                waiting = conn.execute(
                    """SELECT count(*) AS n FROM pg_stat_activity
                       WHERE wait_event_type = 'Lock' AND query LIKE 'LOCK TABLE roadmaps%%'"""
                ).fetchone()["n"]
            if waiting == 2:
                break
            time.sleep(0.05)
        assert waiting == 2
        blocker.commit()
    finally:
        blocker.close()
    for t in threads:
        t.join(20)
    assert sorted(results) == [201, 422]
    assert len(roadmap_ids()) == main.MAX_ROADMAPS


# ---------------------------------------------------------------- #54 e #55: materiais sem perda


def two_sections(client) -> tuple[str, str]:
    out = sections(client)["sections"]
    return out[0]["id"], out[1]["id"]


def test_stale_list_is_409_and_erases_nothing(client):
    """#55: a aba A grava X; a aba B, que ainda via a lista vazia, tenta gravar Y. B recebe 409 com a
    lista atual e X continua salvo."""
    sid, _ = two_sections(client)
    ok(client.put(f"/api/sections/{sid}/materials", json={"materials": [COURSE], "expected": []}))
    r = client.put(f"/api/sections/{sid}/materials", json={"materials": [BOOK], "expected": []})
    assert r.status_code == 409, r.text
    detail = r.json()["detail"]
    assert detail["message"] == main.MATERIALS_CHANGED
    assert next(s for s in detail["sections"] if s["id"] == sid)["materials"] == [COURSE]
    assert materials_of(sid) == [COURSE]
    # Remover pela posição a partir da lista velha também não passa.
    r = client.put(f"/api/sections/{sid}/materials", json={"materials": [], "expected": [BOOK]})
    assert r.status_code == 409
    assert materials_of(sid) == [COURSE]


def test_materials_without_expected_are_422(client):
    sid, _ = two_sections(client)
    assert client.put(f"/api/sections/{sid}/materials", json={"materials": [COURSE]}).status_code == 422
    assert materials_of(sid) == []


def test_two_saves_at_once_with_the_same_list(client):
    """#55 com as duas gravações ao mesmo tempo: a trava do roadmap põe uma depois da outra; a
    primeira grava e a segunda dá 409, sem apagar o que a primeira gravou."""
    sid, _ = two_sections(client)
    results: dict[str, int] = {}

    def run(title: str) -> None:
        body = main.MaterialsIn(materials=[{**COURSE, "title": title}], expected=[])
        try:
            main.put_materials(sid, body)
            results[title] = 200
        except HTTPException as e:
            results[title] = e.status_code

    blocker = connect_direct()
    try:
        blocker.execute("UPDATE roadmaps SET title = title WHERE active")
        threads = [threading.Thread(target=run, args=(t,)) for t in ("Material Um", "Material Dois")]
        for t in threads:
            t.start()
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            with connect_direct() as conn:
                waiting = conn.execute(
                    """SELECT count(*) AS n FROM pg_stat_activity
                       WHERE wait_event_type = 'Lock' AND query LIKE 'UPDATE roadmaps SET seed_sync%%'"""
                ).fetchone()["n"]
            if waiting == 2:
                break
            time.sleep(0.05)
        assert waiting == 2
        blocker.commit()
    finally:
        blocker.close()
    for t in threads:
        t.join(20)
    assert sorted(results.values()) == [200, 409]
    winner = next(t for t, code in results.items() if code == 200)
    assert materials_of(sid) == [{**COURSE, "title": winner}]


def test_move_material_changes_both_tracks_at_once(client):
    """#54: o material sai da origem e entra no fim do destino, já com a edição."""
    src, dst = two_sections(client)
    ok(client.put(f"/api/sections/{src}/materials", json={"materials": [COURSE, BOOK], "expected": []}))
    ok(client.put(f"/api/sections/{dst}/materials", json={"materials": [BOOK], "expected": []}))
    edited = {**COURSE, "title": "Curso fictício editado"}
    stored = [COURSE, {**BOOK, "url": None}]
    out = ok(client.put("/api/materials/move", json=move_body(src, dst, stored, [{**BOOK, "url": None}], 0, edited)))
    got = {s["id"]: s["materials"] for s in out["sections"]}
    assert got[src] == [{**BOOK, "url": None}]
    assert got[dst] == [{**BOOK, "url": None}, edited]
    assert (materials_of(src), materials_of(dst)) == (got[src], got[dst])
    assert not seed_sync()


def test_move_material_with_a_stale_list_is_409(client):
    src, dst = two_sections(client)
    ok(client.put(f"/api/sections/{src}/materials", json={"materials": [COURSE], "expected": []}))
    # Outra aba pôs um material no destino depois que esta abriu.
    ok(client.put(f"/api/sections/{dst}/materials", json={"materials": [BOOK], "expected": []}))
    r = client.put("/api/materials/move", json=move_body(src, dst, [COURSE], []))
    assert r.status_code == 409, r.text
    assert (materials_of(src), materials_of(dst)) == ([COURSE], [{**BOOK, "url": None}])
    r = client.put("/api/materials/move", json=move_body(src, dst, [], [{**BOOK, "url": None}]))
    assert r.status_code == 409
    assert (materials_of(src), materials_of(dst)) == ([COURSE], [{**BOOK, "url": None}])


def test_move_material_second_write_fails_and_nothing_changes(client):
    """#54: a gravação no destino falha depois da saída da origem. A transação volta inteira: o
    material fica só na origem, nunca nas duas trilhas."""
    src, dst = two_sections(client)
    ok(client.put(f"/api/sections/{src}/materials", json={"materials": [COURSE], "expected": []}))
    with connect_direct() as conn:
        conn.execute(
            """CREATE FUNCTION falha_no_destino() RETURNS trigger LANGUAGE plpgsql AS $$
               BEGIN RAISE EXCEPTION 'falha simulada na segunda gravação'; END $$"""
        )
        conn.execute(
            f"""CREATE TRIGGER falha_no_destino BEFORE UPDATE OF materials ON sections
                FOR EACH ROW WHEN (NEW.id = '{dst}') EXECUTE FUNCTION falha_no_destino()"""  # noqa: S608
        )
    try:
        body = main.MaterialMoveIn(**move_body(src, dst, [COURSE], []))
        with pytest.raises(Exception, match="falha simulada"):
            main.move_material(body)
    finally:
        with connect_direct() as conn:
            conn.execute("DROP TRIGGER falha_no_destino ON sections")
            conn.execute("DROP FUNCTION falha_no_destino()")
    assert (materials_of(src), materials_of(dst)) == ([COURSE], [])


def test_move_material_limits_and_bad_input(client, monkeypatch):
    src, dst = two_sections(client)
    ok(client.put(f"/api/sections/{src}/materials", json={"materials": [COURSE], "expected": []}))
    ok(client.put(f"/api/sections/{dst}/materials", json={"materials": [BOOK], "expected": []}))
    dst_list = [{**BOOK, "url": None}]
    monkeypatch.setattr(main, "MAX_MATERIALS", 1)
    r = client.put("/api/materials/move", json=move_body(src, dst, [COURSE], dst_list))
    assert (r.status_code, r.json()["detail"]) == (422, "Limite de 1 materiais por trilha.")
    monkeypatch.setattr(main, "MAX_MATERIALS", 50)
    bad = [
        move_body(src, src, [COURSE], [COURSE]),
        move_body(src, dst, [COURSE], dst_list, index=1),
        move_body(src, dst, [COURSE], dst_list, index=-1),
        move_body(src, dst, [COURSE], dst_list, index=50),
        move_body(src, dst, [COURSE], dst_list, material={**COURSE, "url": "http://exemplo.invalid"}),
        move_body(src, dst, [COURSE] * 51, dst_list),
    ]
    for payload in bad:
        r = client.put("/api/materials/move", json=payload)
        assert r.status_code == 422, (payload, r.text)
    assert (materials_of(src), materials_of(dst)) == ([COURSE], dst_list)
