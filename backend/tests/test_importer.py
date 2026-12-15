"""#47 (PR D): parser da importação (app/importer.py), sem banco.

Todo o conteúdo é inventado ("Seção A", "Tópico 1", https://exemplo.invalid).
"""
import json
import time

import pytest

from app import importer
from app.importer import ImportFailed, parse


def titles(out: dict) -> list[tuple[str, list[str]]]:
    return [(s["title"], [t["title"] for t in s["topics"]]) for s in out["sections"]]


def topic(out: dict, si: int = 0, ti: int = 0) -> dict:
    return out["sections"][si]["topics"][ti]


# ---------------------------------------------------------------- markdown

def test_headings_make_sections_and_list_lines_make_topics():
    out = parse("md", "# Seção A\n- Tópico 1\n* Tópico 2\n+ Tópico 3\n1. Tópico 4\n2) Tópico 5\n## Seção B\n- Tópico 6\n")
    assert titles(out) == [("Seção A", ["Tópico 1", "Tópico 2", "Tópico 3", "Tópico 4", "Tópico 5"]),
                           ("Seção B", ["Tópico 6"])]
    assert out["title"] is None
    assert out["ignored_lines"] == 0
    assert out["warnings"] == []
    assert [s["key"] for s in out["sections"]] == ["s1", "s2"]
    assert topic(out) == {"key": "s1-t1", "title": "Tópico 1", "hours": 1, "url": None, "known": False, "depth": 0}


def test_single_h1_with_h2_below_is_the_title():
    out = parse("md", "# Roadmap de exemplo\n## Seção A\n- Tópico 1\n### Seção B\n- Tópico 2\n")
    assert out["title"] == "Roadmap de exemplo"
    assert titles(out) == [("Seção A", ["Tópico 1"]), ("Seção B", ["Tópico 2"])]


def test_two_h1_are_both_sections():
    out = parse("md", "# Seção A\n- Tópico 1\n# Seção B\n## Seção C\n- Tópico 2\n")
    assert out["title"] is None
    assert titles(out) == [("Seção A", ["Tópico 1"]), ("Seção C", ["Tópico 2"])]


def test_all_heading_levels_and_closing_hashes():
    text = "".join(f"{'#' * n} Seção {n} {'#' * n}\n- Tópico {n}\n" for n in range(1, 7))
    out = parse("md", text)
    assert out["title"] is None
    assert [s["title"] for s in out["sections"]] == [f"Seção {n}" for n in range(1, 7)]
    out = parse("md", "# Roadmap #\n" + "".join(f"{'#' * n} Seção {n} {'#' * n}\n- Tópico {n}\n" for n in range(2, 7)))
    assert out["title"] == "Roadmap"
    assert [s["title"] for s in out["sections"]] == [f"Seção {n}" for n in range(2, 7)]
    assert parse("md", "## C#\n- Tópico 1")["sections"][0]["title"] == "C#"


def test_seven_hashes_and_no_space_are_not_headings():
    out = parse("md", "####### Sete\n#semespaco\n- Tópico 1\n")
    assert titles(out) == [("Sem seção", ["Tópico 1"])]
    assert out["ignored_lines"] == 2


def test_topics_before_first_heading_go_to_sem_secao():
    out = parse("md", "- Tópico 1\n# Seção A\n- Tópico 2\n")
    assert titles(out) == [("Sem seção", ["Tópico 1"]), ("Seção A", ["Tópico 2"])]


def test_nesting_keeps_depth():
    out = parse("md", "# Seção A\n- Tópico 1\n  - Tópico 2\n    - Tópico 3\n  - Tópico 4\n\t- Tópico 5\n- Tópico 6\n")
    assert [t["depth"] for t in out["sections"][0]["topics"]] == [0, 1, 2, 1, 2, 0]


def test_checkbox_marks_known():
    out = parse("md", "# Seção A\n- [ ] Tópico 1\n- [x] Tópico 2\n- [X] Tópico 3\n- [x]Tópico 4\n")
    assert [(t["title"], t["known"]) for t in out["sections"][0]["topics"]] == [
        ("Tópico 1", False), ("Tópico 2", True), ("Tópico 3", True), ("[x]Tópico 4", False)]


def test_plain_lines_in_markdown_are_ignored_and_counted():
    out = parse("md", "# Seção A\nTexto solto\n- Tópico 1\n> citação\n| a | b |\n")
    assert titles(out) == [("Seção A", ["Tópico 1"])]
    assert out["ignored_lines"] == 3


def test_blank_lines_rules_and_code_fences_are_skipped_without_counting():
    text = "# Seção A\n\n---\n***\n- - -\n```\n- Dentro do bloco\n# Também dentro\n```\n~~~\n- Outro bloco\n~~~\n- Tópico 1\n"
    out = parse("md", text)
    assert titles(out) == [("Seção A", ["Tópico 1"])]
    assert out["ignored_lines"] == 0


def test_title_cleanup_marks_links_spaces_and_html():
    out = parse("md", "# **Seção**   A\n- __Tópico__ `1` ~~velho~~\n- [Tópico 2](https://exemplo.invalid/t2)\n"
                      "- <b>Tópico 3</b>\n- _Tópico 4_\n- *Tópico 5*\n- Tópico_6_x\n")
    assert out["sections"][0]["title"] == "Seção A"
    got = [(t["title"], t["url"]) for t in out["sections"][0]["topics"]]
    assert got == [("Tópico 1 velho", None), ("Tópico 2", "https://exemplo.invalid/t2"),
                   ("<b>Tópico 3</b>", None), ("Tópico 4", None), ("Tópico 5", None), ("Tópico_6_x", None)]


def test_first_https_link_wins_and_http_links_are_dropped_with_warning():
    out = parse("md", "# Seção A\n- [a](http://exemplo.invalid) e [b](https://exemplo.invalid/b) x\n"
                      "- [c](javascript:alert(1))\n- [d](http://exemplo.invalid/d)\n")
    ts = out["sections"][0]["topics"]
    assert (ts[0]["title"], ts[0]["url"]) == ("a e b x", "https://exemplo.invalid/b")
    assert ts[1]["url"] is None
    assert ts[2]["url"] is None
    assert out["warnings"] == ["2 links foram descartados: só links que começam com https:// entram."]


def test_long_titles_are_cut_at_120_with_warning():
    out = parse("md", f"# {'S' * 130}\n- {'T' * 121}\n- {'U' * 120}\n")
    assert out["sections"][0]["title"] == "S" * 120
    assert [t["title"] for t in out["sections"][0]["topics"]] == ["T" * 120, "U" * 120]
    assert out["warnings"] == ["2 títulos foram cortados em 120 caracteres."]


def test_section_without_topics_is_left_out_with_warning():
    out = parse("md", "# Seção A\n# Seção B\n- Tópico 1\n# Seção C\n")
    assert titles(out) == [("Seção B", ["Tópico 1"])]
    assert out["warnings"] == ["2 seções sem tópicos ficaram de fora: Seção A, Seção C."]


def test_no_topics_is_an_error():
    for text in ("", "# Seção A\n## Seção B\n", "---\n\n", "```\n- dentro\n```", "# Seção A\nTexto solto\n"):
        with pytest.raises(ImportFailed, match="Não achei tópicos"):
            parse("md", text)


# ---------------------------------------------------------------- sumário (texto sem markdown)

def test_summary_rule():
    text = ("Capítulo 1 Fundamentos ........ 3\n1.1 Tópico 1 ..... 4\n1.2 Tópico 2\t7\n"
            "2 Segunda parte 15\n2.1 Tópico 3 18\nIII. Terceira parte\nTópico 4\n"
            "Module 4 Extra\nTópico 5\nUnidade 5\nTópico 6 123456\n")
    out = parse("text", text)
    assert titles(out) == [
        ("Capítulo 1 Fundamentos", ["1.1 Tópico 1", "1.2 Tópico 2"]),
        ("2 Segunda parte", ["2.1 Tópico 3"]),
        ("III. Terceira parte", ["Tópico 4"]),
        ("Module 4 Extra", ["Tópico 5"]),
        ("Unidade 5", ["Tópico 6 123456"]),
    ]


def test_summary_with_only_chapters_makes_each_chapter_a_topic():
    out = parse("text", "Livro de exemplo\nCapítulo 1 Início .... 3\nCapítulo 2 Meio 20\n3 Fim\n")
    assert out["title"] == "Livro de exemplo"
    assert titles(out) == [("Sem seção", ["Capítulo 1 Início", "Capítulo 2 Meio", "3 Fim"])]
    assert out["warnings"] == []
    out = parse("text", "Capítulo 1 Início\nCapítulo 2 Meio\n")
    assert out["title"] is None
    assert titles(out) == [("Sem seção", ["Capítulo 1 Início", "Capítulo 2 Meio"])]
    # Com duas linhas antes dos capítulos, nenhuma vira título: todas são tópicos.
    out = parse("text", "Prefácio\nIntrodução\nCapítulo 1 Início\n")
    assert out["title"] is None
    assert titles(out) == [("Sem seção", ["Prefácio", "Introdução", "Capítulo 1 Início"])]
    # Um capítulo com subitem mantém a regra de seção (e o vazio fica de fora com aviso).
    out = parse("text", "Capítulo 1 Início\n1.1 Tópico um\nCapítulo 2 Meio\n")
    assert titles(out) == [("Capítulo 1 Início", ["1.1 Tópico um"])]


def test_summary_without_sections_goes_to_sem_secao():
    out = parse("text", "Tópico 1\nTópico 2\n")
    assert titles(out) == [("Sem seção", ["Tópico 1", "Tópico 2"])]


@pytest.mark.parametrize("space", [" ", " ", "　", " 　 \t"])
def test_line_with_only_unicode_space_is_blank(space):
    out = parse("text", f"Introdução\n{space}\nConclusão")
    assert titles(out) == [("Sem seção", ["Introdução", "Conclusão"])]
    assert out["ignored_lines"] == 0
    out = parse("md", f"# Seção A\n- Tópico 1\n{space}\n- Tópico 2\n")
    assert titles(out) == [("Seção A", ["Tópico 1", "Tópico 2"])]
    assert out["ignored_lines"] == 0


@pytest.mark.parametrize("space", [" ", " ", "　"])
def test_summary_line_left_empty_by_the_page_number_is_ignored(space):
    out = parse("text", f"Introdução\n{space}..... 12\nConclusão")
    assert titles(out) == [("Sem seção", ["Introdução", "Conclusão"])]
    assert out["ignored_lines"] == 1


def test_page_number_rule():
    assert importer.strip_page("Tópico 1") == "Tópico 1"
    assert importer.strip_page("Tópico longo 12") == "Tópico longo"
    assert importer.strip_page("Tópico .... 12") == "Tópico"
    assert importer.strip_page("Tópico · · 9") == "Tópico"
    assert importer.strip_page("Tópico… 1234") == "Tópico"
    assert importer.strip_page("Tópico longo 12345") == "Tópico longo 12345"
    assert importer.strip_page("12") == "12"
    assert importer.strip_page("Tópico longo x12") == "Tópico longo x12"


def test_markdown_wins_when_any_line_has_markdown():
    out = parse("text", "Capítulo 1\n- Tópico 1\n")
    assert titles(out) == [("Sem seção", ["Tópico 1"])]
    assert out["ignored_lines"] == 1


# ---------------------------------------------------------------- limpeza e limites

def test_bom_crlf_cr_and_nfc():
    out = parse("md", "﻿# Seção A\r\n- Tópico 1\r- Tópico 2\n")
    assert titles(out) == [("Seção A", ["Tópico 1", "Tópico 2"])]


def test_control_characters_are_removed_and_nul_is_refused():
    out = parse("md", "# Seção\x07 A\n- Tópico\x1b 1\x7f\n")
    assert titles(out) == [("Seção A", ["Tópico 1"])]
    with pytest.raises(ImportFailed, match="caractere não permitido"):
        parse("md", "# Seção A\n- Tópico\x00 1\n")


def test_lone_surrogate_is_refused():
    for kind in ("md", "text", "json"):
        with pytest.raises(ImportFailed, match="caractere não permitido"):
            parse(kind, "# Seção A\n- Tópico \ud800\n")
    raw = json.dumps({"format": "oh-my-roadmap", "version": 1, "sections": [{"title": "A", "topics": ["\\ud800"]}]})
    raw = raw.replace("\\\\ud800", "\\ud800")
    with pytest.raises(ImportFailed):
        parse("json", raw)


def test_size_limit_256_kb_exact_and_one_above():
    head = "# Seção A\n- Tópico 1\n"
    filler = "x" * 4000 + "\n"
    body = head + filler * ((importer.MAX_BYTES - len(head)) // len(filler))
    body += "y" * (importer.MAX_BYTES - len(body.encode()))
    assert len(body.encode()) == importer.MAX_BYTES
    assert parse("md", body)["sections"][0]["topics"][0]["title"] == "Tópico 1"
    with pytest.raises(ImportFailed, match="256 KB"):
        parse("md", body + "z")
    with pytest.raises(ImportFailed, match="256 KB"):
        parse("md", body[:-1] + "é")


def test_line_limit_exact_and_one_above():
    lines = ["# Seção A"] + ["- Tópico 1"] + [""] * (importer.MAX_LINES - 2)
    assert len(parse("md", "\n".join(lines))["sections"]) == 1
    too_many = "\n".join(lines + [""])
    with pytest.raises(ImportFailed, match="5.000 linhas"):
        parse("md", too_many)


def test_line_over_4096_characters_is_ignored():
    out = parse("md", f"# Seção A\n- {'T' * 4094}\n- {'T' * 4095}\n- Tópico 2\n")
    assert [t["title"] for t in out["sections"][0]["topics"]] == ["T" * 120, "Tópico 2"]
    assert out["ignored_lines"] == 1


def test_section_limit_exact_and_one_above():
    text = "".join(f"# Seção {i}\n- Tópico {i}\n" for i in range(100))
    assert len(parse("md", text)["sections"]) == 100
    with pytest.raises(ImportFailed, match="100 seções"):
        parse("md", text + "# Seção extra\n- Tópico extra\n")


def test_topics_per_section_limit_exact_and_one_above():
    text = "# Seção A\n" + "- Tópico\n" * 300
    assert len(parse("md", text)["sections"][0]["topics"]) == 300
    with pytest.raises(ImportFailed, match='seção "Seção A" passa de 300'):
        parse("md", text + "- Tópico\n")


def test_total_topic_limit_exact_and_one_above():
    text = "".join(f"# Seção {i}\n" + "- Tópico\n" * 250 for i in range(4))
    assert sum(len(s["topics"]) for s in parse("md", text)["sections"]) == 1000
    with pytest.raises(ImportFailed, match="1.000 tópicos"):
        parse("md", text + "- Tópico\n")


@pytest.mark.parametrize("hostile", [
    "x" * (256 * 1024 - 1),
    "#\n" * 5000,
    "# " + "#" * 4000 + " x\n" + "- " + " #" * 2000 + "\n",
    "".join(" " * i + "- t\n" for i in range(0, 5000)),
    "".join(" " * i + "- t\n" for i in range(0, 700)),
    ("[" * 4000 + "\n") * 60,
    ("](" * 2000 + "\n") * 60,
    ("- " + "[a](" * 1000 + "\n") * 60,
    "[" * 100_000,
    ("- " + "a " * 2000 + "1\n") * 60,
    ("Capítulo " + ". " * 2000 + "9\n") * 60,
])
def test_hostile_input_finishes_fast(hostile):
    start = time.perf_counter()
    try:
        parse("md", hostile)
        parse("text", hostile)
    except ImportFailed:
        pass
    assert time.perf_counter() - start < 1


# ---------------------------------------------------------------- .json

def doc(**over) -> str:
    return json.dumps({"format": "oh-my-roadmap", "version": 1, "title": "Roadmap de exemplo",
                       "sections": [{"title": "Seção A", "topics": ["Tópico 1", {
                           "title": "Tópico 2", "hours": 2.5, "url": "https://exemplo.invalid/t2", "known": True}]}],
                       **over}, ensure_ascii=False)


def test_json_format():
    out = parse("json", "﻿" + doc())
    assert out["title"] == "Roadmap de exemplo"
    assert out["sections"][0]["topics"] == [
        {"key": "s1-t1", "title": "Tópico 1", "hours": 1, "url": None, "known": False, "depth": 0},
        {"key": "s1-t2", "title": "Tópico 2", "hours": 2.5, "url": "https://exemplo.invalid/t2", "known": True,
         "depth": 0},
    ]


def test_json_integer_hours_are_accepted():
    raw = doc(sections=[{"title": "Seção A", "topics": [{"title": "Tópico 1", "hours": 3}]}])
    assert topic(parse("json", raw))["hours"] == 3


@pytest.mark.parametrize("over, message", [
    ({"extra": 1}, "extra: campo não reconhecido"),
    ({"format": "outro"}, 'format: use "oh-my-roadmap"'),
    ({"version": 2}, "Versão do arquivo não suportada"),
    ({"version": "1"}, "version: tipo errado"),
    ({"version": True}, "version: tipo errado"),
    ({"sections": []}, "sections: lista vazia"),
    ({"sections": [{"title": "A", "topics": [{"title": "T", "hours": 0.2}]}]}, "sections[0].topics[0].hours: use de 0,25 a 100"),
    ({"sections": [{"title": "A", "topics": [{"title": "T", "hours": 101}]}]}, "sections[0].topics[0].hours: use de 0,25 a 100"),
    ({"sections": [{"title": "A", "topics": [{"title": "T", "hours": "1"}]}]}, "sections[0].topics[0].hours: tipo errado"),
    ({"sections": [{"title": "A", "topics": [{"title": "T", "known": "sim"}]}]}, "sections[0].topics[0].known: tipo errado"),
    ({"sections": [{"title": "A", "topics": [{"title": "T", "cor": "azul"}]}]}, "sections[0].topics[0].cor: campo não reconhecido"),
    ({"sections": [{"title": "", "topics": ["T"]}]}, "sections[0].title: texto vazio"),
    ({"sections": [{"title": "A", "topics": [1]}]}, "sections[0].topics[0]: tipo errado"),
    ({"sections": [{"title": "A", "topics": ["T"] * 301}]}, "sections[0].topics: lista longa demais"),
    ({"sections": [{"title": f"S{i}", "topics": ["T"]} for i in range(101)]}, "sections: lista longa demais"),
    ({"sections": [{"title": f"S{i}", "topics": ["T"] * 250} for i in range(4)] + [{"title": "X", "topics": ["T"]}]},
     "1.000 tópicos"),
])
def test_json_errors_say_where(over, message):
    raw = doc(**over)
    with pytest.raises(ImportFailed) as e:
        parse("json", raw)
    assert message in str(e.value)


def test_json_hours_out_of_range_or_not_finite():
    for bad in ("NaN", "Infinity", "1e999"):
        raw = doc().replace('"hours": 2.5', f'"hours": {bad}')
        with pytest.raises(ImportFailed):
            parse("json", raw)


def test_json_invalid_and_deep_nesting():
    with pytest.raises(ImportFailed, match="não é um JSON válido"):
        parse("json", "{")
    with pytest.raises(ImportFailed, match="não é um JSON válido"):
        parse("json", "# Seção A\n- Tópico 1")
    deep = '{"format": "oh-my-roadmap", "version": 1, "sections": ' + "[" * 100_000 + "]" * 100_000 + "}"
    start = time.perf_counter()
    with pytest.raises(ImportFailed):
        parse("json", deep)
    assert time.perf_counter() - start < 1


def test_json_links_only_https():
    raw = doc(sections=[{"title": "A", "topics": [{"title": "T1", "url": "javascript:alert(1)"},
                                                  {"title": "T2", "url": "http://exemplo.invalid"},
                                                  {"title": "T3", "url": "https://exemplo.invalid/ok"}]}])
    out = parse("json", raw)
    assert [t["url"] for t in out["sections"][0]["topics"]] == [None, None, "https://exemplo.invalid/ok"]
    assert out["warnings"] == ["2 links foram descartados: só links que começam com https:// entram."]


def test_json_escaped_nul_is_refused():
    raw = doc().replace("Tópico 1", "Tópico\\u0000 1")
    with pytest.raises(ImportFailed, match="caractere não permitido"):
        parse("json", raw)


def test_json_empty_section_is_left_out_and_long_title_cut():
    raw = doc(sections=[{"title": "Vazia", "topics": []}, {"title": "A", "topics": ["T" * 200]}])
    out = parse("json", raw)
    assert titles(out) == [("A", ["T" * 120])]
    assert len(out["warnings"]) == 2


# ---------------------------------------------------------------- sugestões

def test_suggestions_jaccard_at_least_half_and_at_most_three():
    sections = [{"key": "s1", "title": "Seção de Exemplo"}, {"key": "s2", "title": "Nada parecido"}]
    tracks = [{"id": "t1", "title": "Seção exemplo"}, {"id": "t2", "title": "Outra trilha"}]
    nodes = [{"id": f"n{i}", "title": f"Seção de exemplo {i}", "section_id": "t1"} for i in range(5)]
    nodes.append({"id": "n9", "title": "Secao de Exemplo", "section_id": "t2"})
    out = importer.suggestions(sections, tracks, nodes)
    assert [s["section_key"] for s in out] == ["s1", "s1", "s1"]
    assert out[0] == {"section_key": "s1", "target": {"type": "node", "id": "n9", "title": "Secao de Exemplo",
                                                      "track": "Outra trilha"}, "score": 1.0}
    assert all(s["score"] >= 0.5 for s in out)
    assert importer.jaccard(importer.words("A b"), importer.words("a B c d")) == 0.5
