"""#47 (PR D): rotas da importação, limite de 1 MB, link do item e roadmap novo com itens.

Mesmo banco de partida do test_multi_roadmap_api (plano ai-engineer do seed, hoje 21/01/2027).
Todo o conteúdo importado é inventado ("Seção A", "Tópico 1", https://exemplo.invalid).
"""
import inspect
import json
import re

import psycopg
import pytest

from app import main, seed
from app.db import connect_direct
from test_multi_roadmap_api import add_other_roadmap, client, counts  # noqa: F401
from test_new_roadmap_api import body as new_body
from test_new_roadmap_api import create
from test_tracks_api import history, ok, sections, seed_sync

MB = 1_048_576
LINK = "https://exemplo.invalid/t1"


def body(rid: str = "ai-engineer", **target) -> dict:
    """Uma seção do arquivo ("Seção A", 2 itens) para o destino pedido (padrão: trilha nova)."""
    return {"roadmap_id": rid, "sections": [{
        "title": "Seção A", "target": target or {"type": "new_section"},
        "items": [{"title": "Tópico 1", "url": LINK}, {"title": "Tópico 2", "hours": 2.5}],
    }]}


def first_section(client) -> str:
    return sections(client)["sections"][0]["id"]


def items_of(node_id: str) -> list[dict]:
    with connect_direct() as conn:
        return conn.execute(
            "SELECT title, hours, position, source_url FROM items WHERE node_id = %s ORDER BY position", (node_id,)
        ).fetchall()


# ---------------------------------------------------------------- limite de 1 MB

def padded(size: int) -> bytes:
    """Corpo JSON do parse com exatamente `size` bytes."""
    base = json.dumps({"kind": "md", "content": ""}).encode()
    return base.replace(b'""', b'"' + b"x" * (size - len(base)) + b'"')


def test_body_of_exactly_1_mb_passes_the_limit(client):
    data = padded(MB)
    assert len(data) == MB
    r = client.post("/api/import/parse", content=data, headers={"content-type": "application/json"})
    assert r.status_code == 422
    assert r.json() == {"detail": "O conteúdo passa de 256 KB."}


TOO_BIG = {"detail": "O conteúdo passa de 1 MB."}


def test_body_over_1_mb_is_413_with_content_length(client):
    r = client.post("/api/import/parse", content=padded(MB + 1), headers={"content-type": "application/json"})
    assert r.status_code == 413
    assert r.json() == TOO_BIG


def test_body_over_1_mb_is_413_when_chunked(client):
    data = padded(MB + 1)

    def chunks():
        for i in range(0, len(data), 65536):
            yield data[i:i + 65536]

    r = client.post("/api/import/parse", content=chunks(), headers={"content-type": "application/json"})
    assert r.status_code == 413
    assert r.json() == TOO_BIG


def test_limit_holds_for_other_routes_and_get_still_works(client):
    big = {"title": "x" * (MB + 1)}
    r = client.post("/api/sections", json=big)
    assert r.status_code == 413
    assert r.json() == TOO_BIG
    assert client.get("/api/sections").status_code == 200


def test_other_http_errors_keep_the_default_shape(client):
    r = client.get("/api/rota-que-nao-existe")
    assert r.status_code == 404
    assert r.json() == {"detail": "Not Found"}
    r = client.delete("/api/import/parse")
    assert r.status_code == 405


# ---------------------------------------------------------------- parse

def test_parse_returns_sections_and_suggestions(client):
    track = sections(client)["sections"][0]
    text = f"# {track['title']}\n- Tópico 1\n- [x] Tópico 2\nTexto solto\n# Seção B\n- [Tópico 3]({LINK})\n"
    out = ok(client.post("/api/import/parse", json={"kind": "md", "filename": "exemplo.md", "content": text}))
    assert out["roadmap_id"] == "ai-engineer"
    assert [(s["key"], s["title"], len(s["topics"])) for s in out["sections"]] == [
        ("s1", track["title"], 2), ("s2", "Seção B", 1)]
    assert out["sections"][0]["topics"][1]["known"] is True
    assert out["sections"][1]["topics"][0]["url"] == LINK
    assert out["ignored_lines"] == 1
    assert {"section_key": "s1", "target": {"type": "section", "id": track["id"], "title": track["title"]},
            "score": 1.0} in out["suggestions"]


def test_parse_json_kind(client):
    content = json.dumps({"format": "oh-my-roadmap", "version": 1, "sections": [{"title": "Seção A", "topics": ["T"]}]})
    out = ok(client.post("/api/import/parse", json={"kind": "json", "content": content}))
    assert out["sections"][0]["topics"][0]["title"] == "T"


@pytest.mark.parametrize("kind, content, detail", [
    ("md", "Só texto\n\n# Seção\n", "Não achei tópicos. Use # para seções e - para tópicos, ou cole um sumário com um item por linha."),
    ("json", '{"format": "oh-my-roadmap", "version": 2, "sections": []}', "Versão do arquivo não suportada"),
    ("md", "# Seção A\n- T\x00\n", "Texto com caractere não permitido"),
])
def test_parse_errors_are_422(client, kind, content, detail):
    r = client.post("/api/import/parse", json={"kind": kind, "content": content})
    assert r.status_code == 422
    assert r.json() == {"detail": detail}


def test_lone_surrogate_is_422_everywhere(client):
    raw = '{"kind": "md", "content": "# Se\\ud800\\n- T"}'
    r = client.post("/api/import/parse", content=raw, headers={"content-type": "application/json"})
    assert r.status_code == 422
    r = client.post("/api/sections", content='{"title": "Trilha \\udfff"}', headers={"content-type": "application/json"})
    assert r.status_code == 422
    assert "caractere não permitido" in r.text


def body_routes() -> list[tuple[str, str, type]]:
    """(método, caminho, modelo do corpo) de cada rota da API que recebe corpo JSON."""
    out = []
    for route in main.app.routes:
        model = getattr(route, "endpoint", None) and inspect.signature(route.endpoint).parameters.get("body")
        if model is None:
            continue
        path = re.sub(r"\{[^}]+\}", "x", route.path)
        out += [(m, path, model.annotation) for m in sorted(route.methods & {"POST", "PUT"})]
    return out


ROUTES = body_routes()
BAD = "Dado inválido: texto com caractere não permitido"


def send(client, method: str, path: str, raw: str):
    return client.request(method, path, content=raw, headers={"content-type": "application/json"})


def test_every_body_route_is_covered():
    assert len(ROUTES) == 28
    assert ("POST", "/api/import/apply", main.ImportIn) in ROUTES
    assert any(m == "PUT" and p == "/api/open-session" for m, p, _ in ROUTES)


@pytest.mark.parametrize("method, path, model", ROUTES)
def test_lone_surrogate_anywhere_in_a_bad_body_is_422_on_every_route(client, method, path, model):
    """Surrogate solto num corpo com outro erro (tipo errado, chave extra, campo faltando): 422 com a
    frase de caractere inválido, nunca 500. Nada é gravado."""
    before = counts()
    cases = ['["\\ud800"]']
    if any(f.is_required() for f in model.model_fields.values()):  # chave extra com campo faltando
        cases += ['{"\\ud800": 1}', '{"x": "\\udfff"}']
    cases += [json.dumps({name: {"\ud800": 1}}) for name in model.model_fields]
    for raw in cases:
        r = send(client, method, path, raw)
        assert r.status_code == 422, (raw, r.status_code, r.text)
        assert r.json() == {"detail": BAD}, raw
    assert counts() == before


@pytest.mark.parametrize("method, path, model", ROUTES)
def test_validation_errors_do_not_echo_the_input(client, method, path, model):
    """Sem surrogate, o 422 lista os erros sem o valor recebido (`input`) nem o contexto (`ctx`)."""
    for raw in ('["valor secreto"]', json.dumps({name: [{"v": "valor secreto"}] for name in model.model_fields})):
        r = send(client, method, path, raw)
        assert r.status_code == 422, (raw, r.text)
        assert "valor secreto" not in r.text
        for e in r.json()["detail"]:
            assert set(e) == {"type", "loc", "msg"}


@pytest.mark.parametrize("value", ["NaN", "Infinity", "-Infinity", "1e309"])
def test_hours_not_finite_is_422_not_500(client, value):
    raw = json.dumps(body()).replace("2.5", value)
    for path in ("/api/import/preview", "/api/import/apply"):
        r = send(client, "POST", path, raw)
        assert r.status_code == 422, (path, r.text)


@pytest.mark.parametrize("field", ["node_id", "item_id", "note"])
def test_lone_surrogate_in_session_text_is_422(client, field):
    before = counts()
    raw = '{"day": "2027-01-21", "minutes": 10, "%s": "a\\ud800"}' % field
    r = send(client, "POST", "/api/sessions", raw)
    assert r.status_code == 422, r.text
    assert r.json() == {"detail": BAD}
    assert counts() == before


def test_parse_text_with_unicode_space_lines(client):
    for space in ("\u00a0", "\u2028", "\u3000"):
        out = ok(client.post("/api/import/parse", json={"kind": "text", "content": f"Introdução\n{space}\nConclusão"}))
        assert [t["title"] for t in out["sections"][0]["topics"]] == ["Introdução", "Conclusão"]


def test_parse_writes_nothing(client):
    before = counts()
    ok(client.post("/api/import/parse", json={"kind": "text", "content": "Tópico 1\nTópico 2"}))
    assert counts() == before
    assert seed_sync() is True


# ---------------------------------------------------------------- preview

def test_preview_counts_and_moves_the_finish_without_writing(client):
    before, hist = counts(), history()
    plan = client.get("/api/plan").json()
    out = ok(client.post("/api/import/preview", json=body()))
    assert (out["roadmap_id"], out["topics_new"], out["items_new"], out["hours_new"]) == ("ai-engineer", 1, 2, 3.5)
    assert out["finish_before"] == plan["projected_finish"]
    assert out["projected_finish"] >= out["finish_before"]
    assert out["end_date"] == plan["end_date"]
    assert out["limit"] is None
    assert out["joined"] == []
    assert (counts(), history()) == (before, hist)
    assert seed_sync() is True


def test_preview_join_names_the_topic(client):
    nid = seed.NODES[0]["id"]
    out = ok(client.post("/api/import/preview", json=body(type="node", id=nid)))
    assert (out["topics_new"], out["items_new"], out["joined"]) == (0, 2, [seed.NODES[0]["title"]])


def test_preview_reports_the_limit(client):
    """O seed já tem itens: 3.000 a mais passam do limite."""
    before = counts()
    many = {"roadmap_id": "ai-engineer", "sections": [
        {"title": f"Seção {i}", "target": {"type": "new_section"}, "items": [{"title": "T"}] * 300}
        for i in range(10)]}
    out = ok(client.post("/api/import/preview", json=many))
    assert out["limit"] == "Limite de 3.000 itens por roadmap."
    r = client.post("/api/import/apply", json=many)
    assert (r.status_code, r.json()["detail"]) == (422, "Limite de 3.000 itens por roadmap.")
    assert counts() == before


def test_preview_and_apply_refuse_a_changed_roadmap(client):
    add_other_roadmap()
    before = counts()
    for path in ("/api/import/preview", "/api/import/apply"):
        r = client.post(path, json=body("outro"))
        assert r.status_code == 409
        assert "mudou em outra aba" in r.json()["detail"]
    assert counts() == before


# ---------------------------------------------------------------- apply

def test_apply_new_track(client):
    before = sections(client)["totals"]
    out = ok(client.post("/api/import/apply", json=body()), 201)
    track = out["sections"][-1]
    assert track["title"] == "Seção A"
    assert [(n["title"], n["items"], n["hours"]) for n in track["nodes"]] == [("Seção A", 2, 3.5)]
    assert out["totals"]["nodes"] == before["nodes"] + 1
    rows = items_of(track["nodes"][0]["id"])
    assert [(r["title"], r["hours"], r["position"], r["source_url"]) for r in rows] == [
        ("Tópico 1", 1, 0, LINK), ("Tópico 2", 2.5, 1, None)]
    assert seed_sync() is False
    # Tópico novo no fim da ordem de estudo.
    assert client.get("/api/roadmap").json()["nodes"][-1]["id"] == track["nodes"][0]["id"]


def test_apply_existing_track(client):
    sid = first_section(client)
    out = ok(client.post("/api/import/apply", json=body(type="section", id=sid)), 201)
    track = next(s for s in out["sections"] if s["id"] == sid)
    assert track["nodes"][-1]["title"] == "Seção A"
    assert len(out["sections"]) == len(sections(client)["sections"])


def test_apply_join_appends_items_at_the_end_of_the_topic(client):
    nid = seed.NODES[0]["id"]
    old = items_of(nid)
    before = sections(client)["totals"]
    out = ok(client.post("/api/import/apply", json=body(type="node", id=nid)), 201)
    rows = items_of(nid)
    assert rows[:len(old)] == old
    assert [(r["title"], r["position"]) for r in rows[len(old):]] == [
        ("Tópico 1", old[-1]["position"] + 1), ("Tópico 2", old[-1]["position"] + 2)]
    assert out["totals"]["nodes"] == before["nodes"]
    assert out["totals"]["items"] == before["items"] + 2


def test_apply_ignores_client_ids(client):
    b = body()
    b["sections"][0]["id"] = "s-do-cliente"
    b["sections"][0]["items"][0]["id"] = "i-do-cliente"
    ok(client.post("/api/import/apply", json=b), 201)
    with connect_direct() as conn:
        assert not conn.execute("SELECT 1 FROM items WHERE id = 'i-do-cliente'").fetchone()
        assert not conn.execute("SELECT 1 FROM sections WHERE id = 's-do-cliente'").fetchone()


def test_apply_is_one_transaction(client):
    """A segunda seção aponta para um tópico de outro roadmap: 422 e nada da primeira fica."""
    add_other_roadmap()
    before, hist = counts(), history()
    b = body()
    b["sections"].append({"title": "Seção B", "target": {"type": "node", "id": "outro-n"}, "items": [{"title": "T"}]})
    r = client.post("/api/import/apply", json=b)
    assert (r.status_code, r.json()["detail"]) == (422, main.NO_NODE)
    b["sections"][1]["target"] = {"type": "section", "id": "outro-s"}
    r = client.post("/api/import/apply", json=b)
    assert (r.status_code, r.json()["detail"]) == (422, main.NO_SECTION)
    assert (counts(), history()) == (before, hist)
    assert seed_sync() is True


def test_apply_fails_midway_and_rolls_back(client, monkeypatch):
    """Erro do banco depois de gravar a primeira seção: a transação volta inteira."""
    before = counts()
    calls = []
    real = main.insert_items

    def flaky(conn, *args):
        calls.append(1)
        if len(calls) == 2:
            raise psycopg.errors.CheckViolation("falha simulada")
        return real(conn, *args)

    monkeypatch.setattr(main, "insert_items", flaky)
    b = body()
    b["sections"].append({"title": "Seção B", "target": {"type": "new_section"}, "items": [{"title": "T"}]})
    with pytest.raises(psycopg.errors.CheckViolation):
        client.post("/api/import/apply", json=b)
    assert counts() == before


@pytest.mark.parametrize("bad", [
    {"url": "http://exemplo.invalid"},
    {"url": "javascript:alert(1)"},
    {"hours": 0.1},
    {"hours": 101},
    {"title": ""},
    {"title": "x" * 121},
])
def test_apply_validates_items(client, bad):
    b = body()
    b["sections"][0]["items"][0].update(bad)
    assert client.post("/api/import/apply", json=b).status_code == 422


@pytest.mark.parametrize("url", ["https://[abc", "https://[abc]/aula"])
def test_apply_explains_a_broken_link_in_portuguese(client, url):
    before = counts()
    b = body()
    b["sections"][0]["items"][0]["url"] = url
    r = client.post("/api/import/apply", json=b)
    assert r.status_code == 422
    assert [e["msg"] for e in r.json()["detail"]] == [main.LINK_RULE]
    assert counts() == before


def test_link_column_accepts_only_https(client):  # o client cria as tabelas e o seed
    with connect_direct() as conn:
        with pytest.raises(psycopg.errors.CheckViolation):
            conn.execute("UPDATE items SET source_url = 'http://exemplo.invalid' WHERE id = %s",
                         (seed.NODES[0]["items"][0]["id"],))


# ---------------------------------------------------------------- card e agenda

def test_agenda_items_carry_the_link(client):
    day = client.get("/api/agenda").json()["days"][0]
    assert all(it["link"] is None for it in day["items"])
    iid = day["items"][0]["id"]
    with connect_direct() as conn:
        conn.execute("UPDATE items SET source_url = %s WHERE id = %s", (LINK, iid))
    again = client.get("/api/agenda").json()["days"][0]
    assert next(it for it in again["items"] if it["id"] == iid)["link"] == LINK


# ---------------------------------------------------------------- roadmap novo com os itens

def test_new_roadmap_with_imported_items(client):
    topics = [{"title": "Seção A", "items": [{"title": "Tópico 1", "hours": 2, "url": LINK}, {"title": "Tópico 2"}]},
              "Tópico solto"]
    sections_in = [{"title": "Trilha 1", "topics": topics}]
    preview = ok(client.post("/api/roadmaps/preview", json=new_body(sections=sections_in)))
    assert (preview["topics_total"], preview["hours_total"]) == (2, 4)
    rid = create(client, sections=sections_in)["id"]
    with connect_direct() as conn:
        rows = conn.execute(
            """SELECT n.title AS node, i.title, i.hours, i.position, i.source_url FROM items i
               JOIN nodes n ON n.id = i.node_id WHERE i.roadmap_id = %s ORDER BY n.position, i.position""",
            (rid,)).fetchall()
    assert [tuple(r.values()) for r in rows] == [
        ("Seção A", "Tópico 1", 2, 0, LINK), ("Seção A", "Tópico 2", 1, 1, None), ("Tópico solto", "Tópico solto", 1, 0, None)]


def test_new_roadmap_item_limit(client):
    topics = [{"title": f"T{i}", "items": [{"title": "x"}] * 300} for i in range(11)]
    r = client.post("/api/roadmaps", json=new_body(sections=[{"title": "A", "topics": topics}]))
    assert r.status_code == 422
    assert r.json()["detail"] == "Limite de 3.000 itens por roadmap."


# ---------------------------------------------------------------- link do roadmap.sh (PR E)
# O link é inventado ("exemplo"); o app só guarda o link e nunca acessa o site.

RS = "https://roadmap.sh/exemplo"


def test_parse_with_roadmap_link_fills_topics_without_own_link(client):
    text = f"# Seção A\n- Tópico 1\n- [Tópico 2]({LINK})\n# Seção B\n- Tópico 3\n"
    out = ok(client.post("/api/import/parse", json={"kind": "text", "content": text, "source_url": RS}))
    urls = [t["url"] for s in out["sections"] for t in s["topics"]]
    assert urls == [RS, LINK, RS]


def test_parse_without_roadmap_link_keeps_topics_without_link(client):
    out = ok(client.post("/api/import/parse", json={"kind": "text", "content": "- Tópico 1", "source_url": ""}))
    assert out["sections"][0]["topics"][0]["url"] is None


@pytest.mark.parametrize("bad", [
    "http://roadmap.sh/exemplo",
    "https://roadmap.sh",
    "https://exemplo.invalid/roadmap.sh/x",
    "https://roadmap.sh.exemplo.invalid/x",
    "https://roadmap.sh@exemplo.invalid/x",
    "https://roadmap.sh:8443/x",
    "https://ROADMAP.SH/x",
    " https://roadmap.sh/exemplo",
    "https://roadmap.sh/a b",
    "https://roadmap.sh/a\tb",
    "https://roadmap.sh/a\nb",
    "https://roadmap.sh/a\x7fb",
    "https://roadmap.sh/a b",
    "javascript:alert(1)//https://roadmap.sh/",
    "https://roadmap.sh/" + "a" * 2000,
])
def test_parse_refuses_a_link_that_is_not_roadmap_sh(client, bad):
    before = counts()
    r = client.post("/api/import/parse", json={"kind": "text", "content": "- Tópico 1", "source_url": bad})
    assert r.status_code == 422, bad
    [error] = r.json()["detail"]  # a resposta não ecoa o link recebido
    assert error["loc"] == ["body", "source_url"]
    assert set(error) == {"type", "loc", "msg"}
    assert error["msg"] in {main.ROADMAP_SH_RULE, main.LINK_TOO_LONG}
    assert counts() == before


@pytest.mark.parametrize("raw", ['"https://roadmap.sh/a\\u0000b"', '"https://roadmap.sh/a\\ud800"'])
def test_parse_refuses_nul_and_surrogate_in_the_link(client, raw):
    r = send(client, "POST", "/api/import/parse", '{"kind": "text", "content": "- T", "source_url": %s}' % raw)
    assert r.status_code == 422
    assert "roadmap.sh/a" not in r.text


def test_roadmap_link_is_saved_in_the_imported_items(client):
    text = f"# Seção A\n- Tópico 1\n- [Tópico 2]({LINK})\n"
    out = ok(client.post("/api/import/parse", json={"kind": "text", "content": text, "source_url": RS}))
    items = [{"title": t["title"], "hours": t["hours"], "url": t["url"]} for t in out["sections"][0]["topics"]]
    sent = {"roadmap_id": out["roadmap_id"], "sections": [
        {"title": "Seção A", "target": {"type": "new_section"}, "items": items}]}
    track = ok(client.post("/api/import/apply", json=sent), 201)["sections"][-1]
    rows = items_of(track["nodes"][0]["id"])
    assert [(r["title"], r["source_url"]) for r in rows] == [("Tópico 1", RS), ("Tópico 2", LINK)]


HTTP_CLIENTS = {"http", "httpx", "requests", "aiohttp", "urllib3", "socket", "ssl", "ftplib", "smtplib", "webbrowser",
                "urllib.request", "http.client"}


def test_the_backend_never_requests_a_site():
    """#47: o app não acessa o roadmap.sh (nem outro site). Nenhum módulo do app importa cliente
    HTTP, socket ou urllib.request; o único uso de urllib é o urllib.parse, que só lê o texto."""
    import ast
    from pathlib import Path

    app_dir = Path(main.__file__).parent
    found = []
    for path in sorted(app_dir.glob("*.py")):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            names = []
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
                names = [node.module] + [f"{node.module}.{a.name}" for a in node.names]
            found += [(path.name, n) for n in names if n in HTTP_CLIENTS or n.split(".")[0] in HTTP_CLIENTS]
    assert found == []
    for path in sorted(app_dir.glob("*.py")):
        assert "urlopen" not in path.read_text(encoding="utf-8"), path.name
