"""#57: tópico com sessão do timer aberta não sai. #58: título vazio dá 422 em português, sem ecoar.

Mesmo banco de partida do test_multi_roadmap_api (plano ai-engineer do seed, hoje 21/01/2027).
Nomes e horários novos são fictícios.
"""
import json
import sys
from datetime import timedelta

import pytest

from app import main
from app.db import connect_direct
from test_multi_roadmap_api import NOW, OTHER_ITEMS, add_other_roadmap, client, counts  # noqa: F401
from test_tracks_api import BOOK, COURSE, ok, sections, seed_sync

STARTED = "2027-01-21T14:30:00+00:00"


def blocked_topic(client) -> tuple[dict, dict, str]:
    """Primeira trilha com 2 tópicos ou mais: (trilha, primeiro tópico, um item dele)."""
    sec = next(s for s in sections(client)["sections"] if len(s["nodes"]) >= 2)
    node = sec["nodes"][0]
    with connect_direct() as conn:
        item = conn.execute(
            "SELECT id FROM items WHERE node_id = %s ORDER BY position LIMIT 1", (node["id"],)
        ).fetchone()["id"]
    return sec, node, item


def open_session(client, item: str, started_at: str = STARTED, paused: bool = False):
    return client.put("/api/open-session", json={"started_at": started_at, "item_id": item, "paused": paused})


def open_rows() -> list:
    with connect_direct() as conn:
        return conn.execute("SELECT item_id, paused, updated_at FROM open_sessions ORDER BY started_at").fetchall()


def set_clock(monkeypatch, at):
    monkeypatch.setattr(main, "clock", lambda: at)


# ---------------------------------------------------------------- remoção bloqueada


def test_topic_with_open_session_is_409_and_nothing_is_written(client):
    _sec, node, item = blocked_topic(client)
    assert open_session(client, item).status_code == 204
    before, rows = sections(client), counts()

    r = client.delete(f"/api/nodes/{node['id']}")
    assert r.status_code == 409
    assert r.json()["detail"] == {"message": main.OPEN_SESSION_TOPIC, "reason": "open_session"}
    assert node["id"] not in r.text  # não ecoa o pedido
    assert sections(client) == before
    assert counts() == rows
    assert seed_sync() is True  # a edição voltou inteira, o sync do seed continua


def test_section_with_a_blocked_topic_is_409(client):
    sec, node, item = blocked_topic(client)
    assert open_session(client, item, paused=True).status_code == 204
    before = sections(client)

    r = client.delete(f"/api/sections/{sec['id']}")
    assert r.status_code == 409
    assert r.json()["detail"] == {"message": main.OPEN_SESSION_SECTION, "reason": "open_session"}
    assert sec["id"] not in r.text
    assert sections(client) == before
    assert seed_sync() is True


def test_rename_materials_and_other_topics_stay_free(client):
    sec, node, item = blocked_topic(client)
    assert open_session(client, item).status_code == 204
    ok(client.put(f"/api/nodes/{node['id']}", json={"title": "Tópico renomeado"}))
    ok(client.put(f"/api/sections/{sec['id']}", json={"title": "Trilha renomeada"}))
    ok(client.put(f"/api/sections/{sec['id']}/materials",
                  json={"materials": [COURSE, BOOK], "expected": sec["materials"]}))
    other = sec["nodes"][1]
    out = ok(client.delete(f"/api/nodes/{other['id']}"))
    assert other["id"] not in [n["id"] for s in out["sections"] for n in s["nodes"]]
    assert client.delete(f"/api/nodes/{node['id']}").status_code == 409


def test_saving_the_session_frees_the_topic(client):
    _sec, node, item = blocked_topic(client)
    assert open_session(client, item).status_code == 204
    r = client.post("/api/sessions", json={"minutes": 25, "item_id": item, "started_at": STARTED})
    assert r.status_code == 201, r.text
    assert open_rows() == []
    # Um registro atrasado da mesma sessão (outra aba) não abre de novo o que já foi gravado.
    assert open_session(client, item, paused=True).status_code == 204
    assert open_rows() == []
    ok(client.delete(f"/api/nodes/{node['id']}"))


def test_cancel_frees_the_topic_and_is_idempotent(client):
    sec, _node, item = blocked_topic(client)
    assert open_session(client, item).status_code == 204
    assert client.delete("/api/open-session", params={"started_at": STARTED}).status_code == 204
    assert client.delete("/api/open-session", params={"started_at": STARTED}).status_code == 204
    assert open_rows() == []
    ok(client.delete(f"/api/sections/{sec['id']}"))


def test_pause_and_resume_update_the_same_record(client, monkeypatch):
    _sec, _node, item = blocked_topic(client)
    assert open_session(client, item).status_code == 204
    set_clock(monkeypatch, NOW + timedelta(minutes=10))
    assert open_session(client, item, paused=True).status_code == 204
    rows = open_rows()
    assert len(rows) == 1
    assert rows[0]["paused"] is True
    assert rows[0]["updated_at"] == NOW + timedelta(minutes=10)


def test_record_expires_after_12_hours_without_update(client, monkeypatch):
    _sec, node, item = blocked_topic(client)
    assert open_session(client, item).status_code == 204
    set_clock(monkeypatch, NOW + timedelta(hours=11))
    assert open_session(client, item, paused=True).status_code == 204  # pausa: conta de novo
    set_clock(monkeypatch, NOW + timedelta(hours=12, seconds=1))
    assert client.delete(f"/api/nodes/{node['id']}").status_code == 409  # 1 h desde a pausa
    set_clock(monkeypatch, NOW + timedelta(hours=23, seconds=1))
    ok(client.delete(f"/api/nodes/{node['id']}"))


# ---------------------------------------------------------------- registro inválido


def test_item_outside_the_active_roadmap_is_404(client):
    add_other_roadmap()
    assert open_session(client, OTHER_ITEMS[0]).status_code == 404
    assert open_session(client, "nao-existe").status_code == 404
    assert open_rows() == []


@pytest.mark.parametrize("raw", [
    '{"started_at": "2027-01-21T14:30:00+00:00", "item_id": "a\\u0000b"}',
    '{"started_at": "2027-01-21T14:30:00+00:00", "item_id": "a\\ud800b"}',
    '{"started_at": "2027-01-21T14:30:00+00:00", "item_id": "\\udfff"}',
    '{"started_at": "2027-01-21T14:30:00", "item_id": "x"}',  # sem fuso
    '{"started_at": "2027-01-21T14:30:00+00:00", "item_id": ""}',
    # Campo inválido muito aninhado: a busca por surrogate não pode estourar a pilha (500).
    '{"started_at": "2027-01-21T14:30:00+00:00", "item_id": ' + "[" * 2500 + "]" * 2500 + "}",
])
def test_invalid_record_is_422_never_500(client, raw):
    r = client.put("/api/open-session", content=raw.encode(), headers={"Content-Type": "application/json"})
    assert r.status_code == 422, r.text
    assert "input" not in r.text
    assert open_rows() == []


# ---------------------------------------------------------------- #58: títulos


# B4 (QA da main 003f3b2): só U+FEFF, ou FEFF com espaços, também é vazio.
@pytest.mark.parametrize("title", ["", "   ", "\t \n", "\ufeff", " \ufeff\u00a0\ufeff "])
def test_empty_titles_are_422_in_portuguese_without_echo(client, title):
    before = sections(client)
    sec = before["sections"][0]
    nid = sec["nodes"][0]["id"]
    calls = [
        ("post", "/api/sections", {"title": title}),
        ("put", f"/api/sections/{sec['id']}", {"title": title}),
        ("post", "/api/nodes", {"section_id": sec["id"], "title": title}),
        ("put", f"/api/nodes/{nid}", {"title": title}),
    ]
    for method, path, body in calls:
        r = getattr(client, method)(path, json=body)
        assert r.status_code == 422, (path, r.text)
        detail = r.json()["detail"]
        assert [d["msg"] for d in detail] == [main.NAME_RULE], (path, detail)
        assert all(set(d) == {"type", "loc", "msg"} for d in detail)
    material = {**COURSE, "title": title}
    r = client.put(f"/api/sections/{sec['id']}/materials", json={"materials": [material], "expected": sec["materials"]})
    assert r.status_code == 422
    assert [d["msg"] for d in r.json()["detail"]] == [main.MATERIAL_TITLE_RULE]
    assert sections(client) == before


def test_long_title_is_422_without_echo(client):
    sec = sections(client)["sections"][0]
    long_name = "Nome fictício " * 10  # 140 caracteres
    r = client.put(f"/api/sections/{sec['id']}", json={"title": long_name})
    assert r.status_code == 422
    assert "fictício" not in r.text
    assert r.json()["detail"][0]["msg"] == main.NAME_RULE


def test_title_with_spaces_around_is_saved_trimmed(client):
    sec = sections(client)["sections"][0]
    out = ok(client.put(f"/api/sections/{sec['id']}", json={"title": "  Trilha fictícia  "}))
    assert next(s for s in out["sections"] if s["id"] == sec["id"])["title"] == "Trilha fictícia"


def test_feff_at_the_ends_is_taken_out_like_the_screen_does(client):
    """B4: o backend tira o U+FEFF das pontas, como o serverTrim da tela; no meio do nome ele fica."""
    sec = sections(client)["sections"][0]
    ok(client.put(f"/api/sections/{sec['id']}", json={"title": "\ufeff Trilha fictícia \ufeff"}))
    assert section_title(client, sec["id"]) == "Trilha fictícia"
    ok(client.post("/api/nodes", json={"section_id": sec["id"], "title": " \ufeffTópico\ufefffictício\u00a0"}), 201)
    node_titles = [n["title"] for s in sections(client)["sections"] for n in s["nodes"]]
    assert "Tópico\ufefffictício" in node_titles
    assert not any(t[:1] == "\ufeff" or t[-1:] == "\ufeff" for t in node_titles)
    material = {**COURSE, "title": "\ufeffCurso fictício\ufeff"}
    ok(client.put(f"/api/sections/{sec['id']}/materials", json={"materials": [material], "expected": sec["materials"]}))
    assert [m["title"] for m in next(s for s in sections(client)["sections"] if s["id"] == sec["id"])["materials"]] \
        == ["Curso fictício"]


def test_name_spaces_are_the_python_ones_plus_feff():
    """A lista escrita à mão é a do str.strip() do Python mais o U+FEFF, sem faltar nem sobrar."""
    python_spaces = {chr(c) for c in range(sys.maxunicode + 1) if chr(c).isspace()}
    assert set(main.NAME_SPACES) == python_spaces | {"\ufeff"}
    assert len(main.NAME_SPACES) == len(python_spaces) + 1


class CountedStr(str):
    """str que conta as chamadas de strip(), e o que sai do strip() continua contando."""
    calls = 0

    def strip(self, chars=None):
        CountedStr.calls += 1
        return CountedStr(super().strip(chars))


@pytest.mark.parametrize("left, right", [(" \ufeff" * 500, "\ufeff " * 500), ("\ufeff\u00a0" * 500, ""), ("", "")])
def test_name_is_stripped_in_one_pass(monkeypatch, left, right):
    """Nome que alterna espaço e U+FEFF: um strip() só, não um por volta, que trava com um nome de
    1 MB. Conta as chamadas em vez de medir tempo."""
    monkeypatch.setattr(CountedStr, "calls", 0)
    assert main._strip_name(CountedStr(f"{left}Nome \ufeff fictício{right}")) == "Nome \ufeff fictício"
    assert CountedStr.calls == 1


def test_material_saved_with_feff_before_b4_does_not_give_409_forever(client):
    """Material gravado antes do B4 com U+FEFF nas pontas: a tela manda a lista que recebeu em
    `expected`, o validador tira o FEFF, e a conferência com o banco não pode dar 409 por isso."""
    sec = sections(client)["sections"][0]
    old = [{"kind": "book", "title": "\ufeffLivro fictício antigo", "url": None}]
    with connect_direct() as conn:
        conn.execute("UPDATE sections SET materials = %s::jsonb WHERE id = %s", (json.dumps(old), sec["id"]))
    expected = next(s for s in sections(client)["sections"] if s["id"] == sec["id"])["materials"]
    assert expected[0]["title"] == "\ufeffLivro fictício antigo"
    ok(client.put(f"/api/sections/{sec['id']}/materials", json={"materials": [*expected, BOOK], "expected": expected}))
    assert [m["title"] for m in next(s for s in sections(client)["sections"] if s["id"] == sec["id"])["materials"]] \
        == ["Livro fictício antigo", "Livro fictício"]


def section_title(client, section_id: str) -> str:
    return next(s for s in sections(client)["sections"] if s["id"] == section_id)["title"]
