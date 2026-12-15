"""Importar roadmap de arquivo ou texto colado (#47, PR D). Funções puras, sem banco e sem rede.

Entradas: `.md`/`.markdown`, `.txt`, texto colado e o `.json` próprio (`format: "oh-my-roadmap"`,
`version: 1`). Saída: seções com tópicos, avisos e linhas ignoradas. Cada seção do arquivo vira um
tópico do roadmap, e cada tópico do arquivo vira um item.

Entrada hostil: o texto tem limite de tamanho, de linhas e de caracteres por linha, e só usa
regex ancorada (`match`/`fullmatch`) com repetição limitada. Links, número de página e o fim do
título são tratados com métodos de string, em tempo linear.
"""
import re
import unicodedata
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import (BaseModel, BeforeValidator, ConfigDict, Field, StrictBool, StrictInt, ValidationError,
                      field_validator, model_validator)

MAX_BYTES = 256 * 1024
MAX_LINES = 5000
MAX_LINE_CHARS = 4096
MAX_SECTIONS = 100
MAX_TOPICS = 1000
MAX_TOPICS_PER_SECTION = 300
TITLE_MAX = 120
URL_MAX = 2000
HOURS_MIN = 0.25
HOURS_MAX = 100
DEFAULT_HOURS = 1
MAX_DEPTH = 6
NO_SECTION = "Sem seção"

NO_TOPICS = "Não achei tópicos. Use # para seções e - para tópicos, ou cole um sumário com um item por linha."
BAD_CHAR = "Texto com caractere não permitido"
TOO_BIG = "O conteúdo passa de 256 KB."
TOO_MANY_LINES = f"O texto passa de {MAX_LINES:,} linhas.".replace(",", ".")
TOO_MANY_SECTIONS = f"O arquivo passa de {MAX_SECTIONS} seções."
TOO_MANY_TOPICS = f"O arquivo passa de {MAX_TOPICS:,} tópicos.".replace(",", ".")
TOO_MANY_IN_SECTION = f"A seção {{}} passa de {MAX_TOPICS_PER_SECTION} tópicos."
BAD_VERSION = "Versão do arquivo não suportada"

LONE_NUMBER = re.compile(r"(?:\d{1,3}|[IVXLC]{1,7})\.?")
SECTION_WORDS = {"capítulo", "capitulo", "chapter", "parte", "part", "módulo", "modulo", "module",
                 "seção", "secao", "section", "unidade", "unit"}
LEADERS = " \t.·…"


class ImportFailed(ValueError):
    """Entrada recusada: a rota responde 422 com esta mensagem."""


# ---------------------------------------------------------------- texto

def is_surrogate(ch: str) -> bool:
    return 0xD800 <= ord(ch) <= 0xDFFF


def clean_text(text: str) -> str:
    """BOM fora, quebras de linha unificadas, NFC, NUL e surrogate recusados, outros caracteres de
    controle (menos tab e quebra de linha) removidos e, por fim, o limite de 256 KB."""
    if text.startswith("﻿"):
        text = text[1:]
    if len(text) > MAX_BYTES:  # cada caractere tem ao menos 1 byte: recusa cedo, sem percorrer tudo
        raise ImportFailed(TOO_BIG)
    if any(is_surrogate(ch) for ch in text):
        raise ImportFailed(BAD_CHAR)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = unicodedata.normalize("NFC", text)
    if "\x00" in text:
        raise ImportFailed(BAD_CHAR)
    text = "".join(ch for ch in text if ch in "\t\n" or unicodedata.category(ch) != "Cc")
    if len(text.encode()) > MAX_BYTES:
        raise ImportFailed(TOO_BIG)
    return text


def https_url(url: str) -> bool:
    """Link aceito: https com site, sem espaço nem controle, até 2.000 caracteres."""
    if len(url) > URL_MAX or not url.startswith("https://"):
        return False
    if any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in url):
        return False
    try:
        return bool(urlsplit(url).hostname)
    except ValueError:
        return False


def split_links(text: str) -> tuple[str, list[str]]:
    """Troca cada `[texto](url)` pelo texto e devolve os links na ordem. Linear: cada volta anda
    para depois do `](` achado."""
    parts: list[str] = []
    urls: list[str] = []
    i = 0
    while True:
        b = text.find("](", i)
        if b < 0:
            break
        a = text.rfind("[", i, b)
        c = text.find(")", b + 2)
        if c < 0:
            break
        if a < 0:
            parts.append(text[i:b + 2])
            i = b + 2
            continue
        target = text[b + 2:c].split()
        parts.append(text[i:a])
        parts.append(text[a + 1:b])
        urls.append(target[0] if target else "")
        i = c + 1
    parts.append(text[i:])
    return "".join(parts), urls


def strip_marks(text: str) -> str:
    """Tira a ênfase do markdown (`**`, `__`, `~~`, crase) e o `*`/`_` que envolve o título todo.
    HTML fica como texto."""
    for mark in ("**", "__", "~~", "`"):
        text = text.replace(mark, "")
    text = text.strip()
    if len(text) > 2 and text[0] == text[-1] and text[0] in "*_":
        text = text[1:-1]
    return text


def strip_page(text: str) -> str:
    """Tira o número de página do fim da linha de um sumário ("Introdução ..... 15"): até 4
    dígitos, depois de pontilhado, tab ou de um título com mais de uma palavra."""
    k = len(text)
    while k > 0 and len(text) - k < 4 and "0" <= text[k - 1] <= "9":
        k -= 1
    if k == len(text) or k == 0 or text[k - 1] not in LEADERS:
        return text
    rest = text[:k].rstrip(LEADERS)
    leaders = text[len(rest):k]
    if rest and (len(rest.split()) > 1 or any(ch in ".·…\t" for ch in leaders)):
        return rest
    return text


def heading_text(rest: str) -> str:
    """Texto do título sem os `#` de fecho (`## Seção ##`). `C#` continua `C#`."""
    rest = rest.rstrip(" \t")
    bare = rest.rstrip("#")
    if bare != rest and (not bare or bare[-1] in " \t"):
        return bare.rstrip(" \t")
    return rest


def thematic_break(line: str) -> bool:
    chars = line.replace(" ", "").replace("\t", "")
    return len(chars) >= 3 and len(set(chars)) == 1 and chars[0] in "-*_"


class Doc:
    """Resultado em construção: seções, avisos e contadores."""

    def __init__(self):
        self.title: str | None = None
        self.sections: list[dict] = []
        self.ignored = 0
        self.truncated = 0
        self.dropped_links = 0

    def title_of(self, raw: str) -> tuple[str, str | None]:
        """Título limpo (até 120 caracteres) e o primeiro link https dele."""
        text, urls = split_links(raw)
        text = " ".join(strip_marks(text).split())
        if len(text) > TITLE_MAX:
            text = text[:TITLE_MAX].rstrip()
            self.truncated += 1
        url = None
        for u in urls:
            if https_url(u):
                url = u
                break
        if url is None and urls:
            self.dropped_links += 1
        return text, url

    def section(self, raw: str) -> bool:
        title, _ = self.title_of(raw)
        if not title:
            return False
        self.sections.append({"title": title, "topics": []})
        return True

    def topic(self, raw: str, depth: int = 0, known: bool = False, hours: float = DEFAULT_HOURS,
              url: str | None = None) -> bool:
        title, link = self.title_of(raw)
        if not title:
            return False
        if url is not None:
            if https_url(url):
                link = url
            else:
                self.dropped_links += 1
        if not self.sections:
            self.sections.append({"title": NO_SECTION, "topics": []})
        self.sections[-1]["topics"].append(
            {"title": title, "hours": hours, "url": link, "known": known, "depth": min(depth, MAX_DEPTH)}
        )
        return True

    def result(self) -> dict:
        kept = [s for s in self.sections if s["topics"]]
        empty = [s["title"] for s in self.sections if not s["topics"]]
        if not kept:
            raise ImportFailed(NO_TOPICS)
        if len(kept) > MAX_SECTIONS:
            raise ImportFailed(TOO_MANY_SECTIONS)
        for s in kept:
            if len(s["topics"]) > MAX_TOPICS_PER_SECTION:
                raise ImportFailed(TOO_MANY_IN_SECTION.format(f'"{s["title"]}"'))
        if sum(len(s["topics"]) for s in kept) > MAX_TOPICS:
            raise ImportFailed(TOO_MANY_TOPICS)
        warnings = []
        if empty:
            names = ", ".join(empty[:3]) + (" e outras" if len(empty) > 3 else "")
            warnings.append(f"{plural(len(empty), 'seção sem tópicos ficou', 'seções sem tópicos ficaram')} de fora: {names}.")
        if self.dropped_links:
            warnings.append(f"{plural(self.dropped_links, 'link foi descartado', 'links foram descartados')}: "
                            "só links que começam com https:// entram.")
        if self.truncated:
            warnings.append(f"{plural(self.truncated, 'título foi cortado', 'títulos foram cortados')} "
                            f"em {TITLE_MAX} caracteres.")
        sections = []
        for si, s in enumerate(kept, 1):
            topics = [{"key": f"s{si}-t{ti}", **t} for ti, t in enumerate(s["topics"], 1)]
            sections.append({"key": f"s{si}", "title": s["title"], "topics": topics})
        return {"title": self.title, "sections": sections, "warnings": warnings, "ignored_lines": self.ignored}


def plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


# ---------------------------------------------------------------- markdown e sumário

def lines_of(text: str) -> list[str]:
    lines = clean_text(text).split("\n")
    if len(lines) > MAX_LINES:
        raise ImportFailed(TOO_MANY_LINES)
    return lines


def indent_width(line: str) -> int:
    width = 0
    for ch in line:
        if ch == " ":
            width += 1
        elif ch == "\t":
            width += 4
        else:
            break
    return width


def parse_text(text: str) -> dict:
    """`.md`, `.txt` ou texto colado. Com algum `#` ou marcador de lista, vale a regra do markdown;
    sem nenhum, cada linha segue a regra do sumário."""
    lines = lines_of(text)
    doc = Doc()
    rows = []  # (tipo, nível ou recuo, texto)
    fence = False
    for line in lines:
        if len(line) > MAX_LINE_CHARS:
            doc.ignored += 1
            continue
        bare = line.strip(" \t")
        if bare.startswith(("```", "~~~")):
            fence = not fence
            continue
        # Linha só com espaço (inclusive NBSP, U+2028 e U+3000, comuns em texto copiado) é linha vazia.
        if fence or not bare.strip() or thematic_break(bare):
            continue
        level, text = split_heading(bare)
        if level:
            rows.append(("h", level, heading_text(text)))
            continue
        text = list_item_text(bare)
        if text is not None:
            rows.append(("li", indent_width(line), text))
            continue
        rows.append(("p", 0, bare))
    if any(kind != "p" for kind, _, _ in rows):
        markdown(doc, rows)
    else:
        summary(doc, rows)
    return doc.result()


def after_marker(bare: str, end: int) -> str | None:
    """O texto depois do marcador que termina em `end`, se vier espaço ou tab logo depois."""
    if end >= len(bare) or bare[end] not in " \t":
        return None
    return bare[end:].lstrip(" \t")


def split_heading(bare: str) -> tuple[int, str]:
    """"## Título" dá (2, "Título"); o que não é título dá (0, ""). De 1 a 6 "#" e espaço depois."""
    level = len(bare) - len(bare.lstrip("#"))
    text = after_marker(bare, level) if 1 <= level <= 6 else None
    return (level, text) if text is not None else (0, "")


def list_item_text(bare: str) -> str | None:
    """Texto do item de lista ("- x", "* x", "+ x", "1. x", "2) x"); None se não é item."""
    if bare[:1] in ("-", "*", "+"):
        return after_marker(bare, 1)
    digits = len(bare) - len(bare.lstrip("0123456789"))
    if 1 <= digits <= 9 and bare[digits:digits + 1] in (".", ")"):
        return after_marker(bare, digits + 1)
    return None


def has_own_topics(rows: list[tuple[str, int, str]]) -> bool:
    """Se há item de lista entre o único h1 e o próximo título."""
    start = next(i for i, (kind, level, _) in enumerate(rows) if kind == "h" and level == 1)
    for kind, _, _ in rows[start + 1:]:
        if kind == "h":
            return False
        if kind == "li":
            return True
    return False


def markdown(doc: Doc, rows: list[tuple[str, int, str]]) -> None:
    levels = [level for kind, level, _ in rows if kind == "h"]
    title_level = 1 if levels.count(1) == 1 and any(level > 1 for level in levels) else None
    if title_level and has_own_topics(rows):
        title_level = None  # o h1 tem tópicos logo abaixo: é seção, não título
    stack: list[int] = []  # recuos das listas abertas, para o depth
    for kind, level, text in rows:
        if kind == "h":
            stack.clear()
            if level == title_level:
                doc.title = doc.title_of(text)[0] or None
                continue
            ok = doc.section(text)
        elif kind == "li":
            ok = list_topic(doc, stack, level, text)
        else:
            ok = False
        if not ok:
            doc.ignored += 1


def list_topic(doc: Doc, stack: list[int], indent: int, text: str) -> bool:
    """Item de lista vira tópico. O depth vem dos recuos abertos; "[ ]" e "[x]" marcam "Já sei"."""
    while stack and stack[-1] >= indent:
        stack.pop()
    depth = len(stack)
    stack.append(indent)
    known = False
    if text[:3] in ("[ ]", "[x]", "[X]") and (len(text) == 3 or text[3] in " \t"):
        known = text[1] != " "
        text = text[3:]
    return bool(doc.topic(text, depth=depth, known=known))


def summary(doc: Doc, rows: list[tuple[str, int, str]]) -> None:
    """Sumário de livro ou curso: "Capítulo 1 ...", "3 ..." ou "III ..." abrem seção; "3.1 ..." e o
    resto viram tópico. O número de página do fim sai. Sumário só com capítulos, sem subitens:
    cada capítulo vira tópico, e uma única linha antes deles vira o título do roadmap."""
    lines: list[tuple[bool, str]] = []
    for _, _, text in rows:
        text = strip_page(text)
        words = text.split(maxsplit=1)
        if not words:  # só espaço depois de tirar a página (ex.: NBSP antes do pontilhado)
            doc.ignored += 1
            continue
        first = words[0]
        is_section = first.lower().rstrip(":.") in SECTION_WORDS or (
            LONE_NUMBER.fullmatch(first) is not None and len(text) > len(first))
        lines.append((is_section, text))
    start = next((i for i, (is_section, _) in enumerate(lines) if is_section), None)
    if start is not None and all(is_section for is_section, _ in lines[start:]):
        if start == 1:
            doc.title = doc.title_of(lines[0][1])[0] or None
            lines = lines[1:]
        lines = [(False, text) for _, text in lines]
    for is_section, text in lines:
        ok = doc.section(text) if is_section else doc.topic(text)
        if not ok:
            doc.ignored += 1


# ---------------------------------------------------------------- .json próprio

def _topic_from_str(value):
    return {"title": value} if isinstance(value, str) else value


class JsonTopic(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    title: Annotated[str, Field(min_length=1, max_length=MAX_LINE_CHARS)]
    hours: Annotated[float, Field(ge=HOURS_MIN, le=HOURS_MAX, allow_inf_nan=False)] = DEFAULT_HOURS
    url: Annotated[str, Field(max_length=URL_MAX)] | None = None
    known: StrictBool = False


class JsonSection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    title: Annotated[str, Field(min_length=1, max_length=MAX_LINE_CHARS)]
    topics: list[Annotated[JsonTopic, BeforeValidator(_topic_from_str)]] = Field(max_length=MAX_TOPICS_PER_SECTION)


class JsonRoadmap(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    format: Literal["oh-my-roadmap"]
    version: StrictInt
    title: Annotated[str, Field(max_length=MAX_LINE_CHARS)] | None = None
    sections: list[JsonSection] = Field(min_length=1, max_length=MAX_SECTIONS)

    @field_validator("version")
    @classmethod
    def supported(cls, v: int) -> int:
        if v != 1:
            raise ValueError(BAD_VERSION)
        return v

    @model_validator(mode="after")
    def total(self):
        if sum(len(s.topics) for s in self.sections) > MAX_TOPICS:
            raise ValueError(TOO_MANY_TOPICS)
        return self


HOURS_RANGE = "use de 0,25 a 100"
ERRORS = {
    "missing": "campo obrigatório",
    "extra_forbidden": "campo não reconhecido",
    "literal_error": 'use "oh-my-roadmap"',
    "string_too_short": "texto vazio",
    "string_too_long": "texto longo demais",
    "too_short": "lista vazia",
    "too_long": "lista longa demais",
    "greater_than_equal": HOURS_RANGE,
    "less_than_equal": HOURS_RANGE,
    "finite_number": HOURS_RANGE,
    "json_invalid": "o arquivo não é um JSON válido",
    "recursion_loop": "aninhamento fundo demais",
}


def error_path(loc: tuple) -> str:
    out = ""
    for part in loc:
        if isinstance(part, int):
            out += f"[{part}]"
        elif str(part) in ("function-before[_topic_from_str(), JsonTopic]",):
            continue
        else:
            out += ("." if out else "") + str(part)
    return out


def error_text(err: dict) -> str:
    kind = err["type"]
    if kind == "value_error":
        msg = str(err.get("ctx", {}).get("error", "valor inválido"))
    else:
        msg = ERRORS.get(kind, "tipo errado" if kind.endswith("_type") else "valor inválido")
    path = error_path(err["loc"])
    return f"{path}: {msg}" if path else msg


def parse_json(text: str) -> dict:
    text = clean_text(text)
    try:
        data = JsonRoadmap.model_validate_json(text)
    except ValidationError as e:
        errs = e.errors(include_url=False, include_input=False)
        texts = [error_text(err) for err in errs[:3]]
        if any(err["type"] == "value_error" and BAD_VERSION in str(err.get("ctx", {}).get("error", "")) for err in errs):
            raise ImportFailed(BAD_VERSION) from None
        more = f" (e mais {len(errs) - 3})" if len(errs) > 3 else ""
        raise ImportFailed("Arquivo .json com erro: " + "; ".join(texts) + more) from None
    doc = Doc()
    if data.title:
        doc.title = doc.title_of(check_str(data.title))[0] or None
    for s in data.sections:
        doc.sections.append({"title": doc.title_of(check_str(s.title))[0] or NO_SECTION, "topics": []})
        for t in s.topics:
            doc.topic(check_str(t.title), known=t.known, hours=t.hours, url=t.url)
    return doc.result()


def check_str(value: str) -> str:
    """Texto que veio dentro do JSON (com escape \\u): mesmas regras do texto do arquivo."""
    if "\x00" in value or any(is_surrogate(ch) for ch in value):
        raise ImportFailed(BAD_CHAR)
    return "".join(ch for ch in value if unicodedata.category(ch) != "Cc")


def parse(kind: str, content: str) -> dict:
    return parse_json(content) if kind == "json" else parse_text(content)


# ---------------------------------------------------------------- sugestão "Juntar"

def words(title: str) -> frozenset[str]:
    """Palavras do título em minúsculas e sem acento."""
    plain = "".join(ch for ch in unicodedata.normalize("NFKD", title.lower()) if not unicodedata.combining(ch))
    return frozenset("".join(ch if ch.isalnum() else " " for ch in plain).split())


def jaccard(a: frozenset[str], b: frozenset[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def suggestions(sections: list[dict], tracks: list[dict], nodes: list[dict], limit: int = 3) -> list[dict]:
    """Até 3 trilhas ou tópicos do roadmap ativo parecidos com cada seção (Jaccard >= 0,5)."""
    targets = [("section", t["id"], t["title"], None, words(t["title"])) for t in tracks]
    track_title = {t["id"]: t["title"] for t in tracks}
    targets += [("node", n["id"], n["title"], track_title.get(n["section_id"]), words(n["title"])) for n in nodes]
    out = []
    for s in sections:
        mine = words(s["title"])
        scored = []
        for kind, tid, title, track, w in targets:
            score = jaccard(mine, w)
            if score >= 0.5:
                target = {"type": kind, "id": tid, "title": title}
                if kind == "node":
                    target["track"] = track
                scored.append((score, kind == "section", target))
        scored.sort(key=lambda x: (-x[0], x[1]))
        out += [{"section_key": s["key"], "target": t, "score": round(sc, 2)} for sc, _, t in scored[:limit]]
    return out
