import hashlib
import json
import math
import os
import secrets
from collections.abc import Callable
from contextlib import asynccontextmanager
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated, Literal, get_args
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, available_timezones

import psycopg
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from psycopg.types.json import Jsonb
from pydantic import AfterValidator, AwareDatetime, BaseModel, BeforeValidator, Field, ValidationError, WrapValidator
from pydantic_core import PydanticCustomError
from starlette.datastructures import Headers
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import agenda, engine, importer, streak
from .db import EXAMPLE_TZ, close_pool, get_conn, init_db, open_pool

STATIC_DIR = Path(os.environ.get("STATIC_DIR", Path(__file__).resolve().parent.parent / "static"))
TITLE_REQUIRED = "O roadmap precisa de um nome"

Status = Literal["pending", "in_progress", "done", "skipped"]
GoalMin = Literal[60, 120, 180, 240, 360, 480]  # as 6 opções (engine.GOAL_OPTIONS)
MAX_DAYS = 400  # limite do /api/days por chamada
MAX_PERIODS = 500  # períodos por roadmap: mais que isso deixa o motor lento sem uso real
# Datas do plano e dos períodos: fora disso o 422 sai na hora. Um fim em 9999 quebrava o cálculo
# do plano (500 em /api/plan, /api/summary e /api/days).
PlanDate = Annotated[date, Field(ge=date(2000, 1, 1), le=date(2100, 12, 31))]
NO_DAY_TYPE = "Tipo de dia não existe neste plano"
NO_PERIOD = "Período não encontrado"
NO_GOAL_TYPE = "Tipo de dia sem meta ou inexistente"
_ERRORS = {
    404: "Não encontrado",
    409: "O plano mudou em outra aba desde que a tela abriu",
    413: "O corpo da requisição passa de 1 MB",
    422: "Dado inválido (datas, tipo de dia, meta ou período)",
    503: "Plano ainda não criado no banco",
}


def errors(*codes: int) -> dict:
    """Erros possíveis da rota, para o OpenAPI (/docs)."""
    return {c: {"description": _ERRORS[c]} for c in codes}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    open_pool()
    try:
        init_db()
        yield
    finally:
        close_pool()


# Corpo de no máximo 1 MB em toda a API (413 acima disso), com ou sem Content-Length. O maior
# pedido de hoje (50 materiais) tem cerca de 110 KB; a importação manda até 256 KB de texto.
MAX_BODY = 1_048_576
TOO_LARGE = "O conteúdo passa de 1 MB."
app = FastAPI(title="Oh My Roadmap", lifespan=lifespan)


class BodyTooLarge(StarletteHTTPException):
    def __init__(self) -> None:
        super().__init__(status_code=413, detail=TOO_LARGE)


class BodyLimit:
    """Limite de corpo com 413 em português. O `max_body_size` do FastAPI troca qualquer resposta
    por "Content Too Large" em texto puro quando o Content-Length passa do limite. Aqui o
    Content-Length grande é recusado antes de chamar a rota, e sem ele (chunked) a leitura para
    ao passar de MAX_BODY: a rota recebe BodyTooLarge, que o tratador `http_error` responde."""

    def __init__(self, app: Callable, max_body: int) -> None:
        self.app = app
        self.max_body = max_body

    async def __call__(self, scope: dict, receive: Callable, send: Callable) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        length = Headers(scope=scope).get("content-length", "")
        if length.isascii() and length.isdigit() and (len(length) > 15 or int(length) > self.max_body):
            await too_large()(scope, receive, send)
            return
        total = 0
        started = False

        async def limited_receive() -> dict:
            nonlocal total
            message = await receive()
            if message["type"] == "http.request":
                total += len(message.get("body", b""))
                if total > self.max_body:
                    raise BodyTooLarge()
            return message

        async def tracked_send(message: dict) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracked_send)
        except BodyTooLarge:
            if started:
                raise
            await too_large()(scope, receive, send)


def too_large() -> JSONResponse:
    return JSONResponse(status_code=413, content={"detail": TOO_LARGE})


app.add_middleware(BodyLimit, max_body=MAX_BODY)


BAD_TEXT = {"detail": "Dado inválido: texto com caractere não permitido"}
ITEM_NOT_FOUND = "Item não encontrado"
# Confere se o tópico existe no roadmap da rota (parâmetros: id do tópico e id do roadmap).
NODE_IN_ROADMAP = "SELECT 1 FROM nodes WHERE id = %s AND roadmap_id = %s"


@app.exception_handler(StarletteHTTPException)
async def http_error(request: Request, exc: StarletteHTTPException) -> Response:
    """O 413 do limite de 1 MB sai em português. Os outros erros HTTP seguem o tratamento padrão."""
    if exc.status_code == 413:
        return too_large()
    return await http_exception_handler(request, exc)


@app.exception_handler(UnicodeEncodeError)
async def unencodable_text(_request: Request, _exc: UnicodeEncodeError) -> JSONResponse:
    """Rede de segurança: texto do pedido que não vira UTF-8 e chegou ao banco é dado inválido,
    não erro do servidor. Nada é gravado (a transação volta)."""
    return JSONResponse(status_code=422, content=BAD_TEXT)


@app.exception_handler(psycopg.DataError)
async def invalid_data(_request: Request, _exc: psycopg.DataError) -> JSONResponse:
    """Texto que o Postgres recusa (ex.: o caractere NUL) ou valor fora da faixa da coluna: é dado
    inválido do pedido, não erro do servidor. Nada é gravado (a transação volta)."""
    return JSONResponse(status_code=422, content=BAD_TEXT)


DB_BUSY = "O banco está ocupado com outra gravação e nada foi gravado. Tente de novo em alguns segundos."


@app.exception_handler(psycopg.errors.DeadlockDetected)
@app.exception_handler(psycopg.errors.LockNotAvailable)
@app.exception_handler(psycopg.errors.QueryCanceled)
async def db_busy(_request: Request, _exc: psycopg.OperationalError) -> JSONResponse:
    """#63: passou o tempo máximo de espera (lock_timeout ou statement_timeout, ver edit_roadmap) ou
    duas gravações esperavam uma pela outra e o banco cancelou esta.
    A transação já voltou inteira: 503 com texto claro, nunca 500."""
    return JSONResponse(status_code=503, content={"detail": DB_BUSY})


def _has_bad_text(value) -> bool:
    """Texto com surrogate solto (U+D800 a U+DFFF), em qualquer nível: não vira JSON nem UTF-8.
    Percorre com uma pilha, sem recursão: JSON muito aninhado não estoura a pilha do Python (500)."""
    stack = [value]
    while stack:
        item = stack.pop()
        if isinstance(item, str):
            if any(0xD800 <= ord(ch) <= 0xDFFF for ch in item):
                return True
        elif isinstance(item, dict):
            stack.extend(item.keys())
            stack.extend(item.values())
        elif isinstance(item, (list, tuple)):
            stack.extend(item)
    return False


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, exc: RequestValidationError) -> JSONResponse:
    """422 sem ecoar o que veio no pedido (#58): só tipo, campo e mensagem. Texto que nem vira JSON
    (surrogate solto) dá a mesma resposta do psycopg.DataError, nunca 500."""
    errors_ = exc.errors()
    if any(e.get("type") == "string_unicode" or _has_bad_text(e.get("loc")) or _has_bad_text(e.get("input"))
           for e in errors_):
        return JSONResponse(status_code=422, content=BAD_TEXT)
    detail = [{"type": e.get("type"), "loc": list(e.get("loc", ())), "msg": str(e.get("msg", ""))} for e in errors_]
    return JSONResponse(status_code=422, content={"detail": detail})


# ---------------------------------------------------------------- helpers

def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


# Relógio do app. Os testes trocam por um relógio fixo.
clock: Callable[[], datetime] = _utcnow


def today(tz: str) -> date:
    """Data de hoje no fuso do roadmap (ex.: 02:30 UTC ainda é o dia anterior em São Paulo)."""
    return clock().astimezone(ZoneInfo(tz)).date()


ROADMAP_COLS = ("id, title, objective, start_date, end_date, timezone, default_day_type_id, created_at, active, "
                "session_min")
# Colunas de cada tabela nas respostas da API, sem o roadmap_id (MOL-92): o formato não muda.
SECTION_COLS = "id, title, subtitle, position"
NODE_COLS = "id, section_id, title, description, materials, position"
SESSION_COLS = "id, day, minutes, node_id, note, created_at, item_id, started_at"


def load_roadmap(conn) -> dict:
    """O roadmap ativo (MOL-92). Todas as rotas que existiam operam nele."""
    row = conn.execute(f"SELECT {ROADMAP_COLS} FROM roadmaps WHERE active").fetchone()
    if row is None:
        raise HTTPException(503, "Plano ainda não criado")
    return row


def load_timeline(conn, active: dict, active_plan: engine.Plan) -> streak.Timeline:
    """Plano de cada dia para o streak da pessoa: o do roadmap ativo naquele dia
    (roadmap_activations). Sem histórico, vale só o plano ativo."""
    rows = conn.execute("SELECT active_from, roadmap_id FROM roadmap_activations ORDER BY active_from").fetchall()
    plans = {active["id"]: active_plan}
    changes = []
    for r in rows:
        rid = r["roadmap_id"]
        if rid not in plans:
            other = conn.execute(f"SELECT {ROADMAP_COLS} FROM roadmaps WHERE id = %s", (rid,)).fetchone()
            plans[rid] = load_plan(conn, other)
        changes.append((r["active_from"], plans[rid]))
    return streak.Timeline(tuple(changes)) if changes else streak.single(active_plan)


def load_plan(conn, roadmap: dict) -> engine.Plan:
    rid = roadmap["id"]
    types = conn.execute(
        "SELECT id, kind, name, topics_per_day, schedule FROM day_types WHERE roadmap_id = %s ORDER BY id", (rid,)
    ).fetchall()
    periods = conn.execute(
        """SELECT id, day_type_id, start_date, end_date, label FROM plan_periods
           WHERE roadmap_id = %s ORDER BY start_date, id""",
        (rid,),
    ).fetchall()
    goals = conn.execute(
        """SELECT g.day_type_id, g.day_class, g.valid_from, g.minutes FROM day_type_goals g
           JOIN day_types t ON t.id = g.day_type_id WHERE t.roadmap_id = %s""",
        (rid,),
    ).fetchall()
    return engine.Plan(
        start=roadmap["start_date"],
        end=roadmap["end_date"],
        default_day_type_id=roadmap["default_day_type_id"],
        day_types={t["id"]: dict(t) for t in types},
        periods=[dict(p) for p in periods],
        goals=engine.build_goals(goals),
    )


def studied_by_day(conn) -> dict[str, int]:
    """Minutos estudados por dia, da pessoa: soma das sessões de qualquer roadmap."""
    rows = conn.execute("SELECT day, SUM(minutes) AS m FROM sessions GROUP BY day").fetchall()
    return {r["day"].isoformat(): int(r["m"]) for r in rows}


def item_minutes_by_day(conn, roadmap_id: str) -> dict[date, dict[str, int]]:
    """Minutos registrados em cada item do roadmap, por dia (só sessões com item_id)."""
    rows = conn.execute(
        """SELECT day, item_id, SUM(minutes) AS m FROM sessions
           WHERE item_id IS NOT NULL AND roadmap_id = %s GROUP BY day, item_id""",
        (roadmap_id,),
    ).fetchall()
    out: dict[date, dict[str, int]] = {}
    for r in rows:
        out.setdefault(r["day"], {})[r["item_id"]] = int(r["m"])
    return out


def logged_by_item(per_day: dict[date, dict[str, int]]) -> dict[str, int]:
    """Total de minutos registrados por item, em todos os dias."""
    total: dict[str, int] = {}
    for per_item in per_day.values():
        for item_id, minutes in per_item.items():
            total[item_id] = total.get(item_id, 0) + minutes
    return total


def roadmap_rows(conn, roadmap_id: str):
    nodes = [
        dict(r)
        for r in conn.execute(
            f"SELECT {NODE_COLS} FROM nodes WHERE roadmap_id = %s ORDER BY position", (roadmap_id,)
        )
    ]
    items = [
        dict(r)
        for r in conn.execute(
            """SELECT i.id, i.node_id, i.title, i.hours, i.position, COALESCE(p.status, 'pending') AS status,
                      p.completed_at, i.source_url
               FROM items i LEFT JOIN progress p ON p.item_id = i.id
               WHERE i.roadmap_id = %s ORDER BY i.node_id, i.position""",
            (roadmap_id,),
        )
    ]
    by_node: dict[str, list] = {}
    for it in items:
        by_node.setdefault(it["node_id"], []).append(it)
    for n in nodes:
        n["items"] = by_node.get(n["id"], [])
    return nodes


def agenda_nodes(nodes: list[dict], tz: str) -> list[agenda.Node]:
    """Tópicos e itens no formato do motor da agenda; conclusão na data do fuso do roadmap."""
    zone = ZoneInfo(tz)
    return [
        agenda.Node(
            id=n["id"],
            title=n["title"],
            section_id=n["section_id"],
            items=[
                agenda.Item(
                    id=it["id"],
                    title=it["title"],
                    node_id=n["id"],
                    status=it["status"],
                    estimate_min=engine.estimate_min(it["hours"]),
                    completed_on=it["completed_at"].astimezone(zone).date() if it["completed_at"] else None,
                    link=it["source_url"],
                )
                for it in n["items"]
            ],
        )
        for n in nodes
    ]


def calendar_day(plan: engine.Plan, d: date, studied: dict[str, int]) -> dict:
    """Dia no formato do /api/calendar: fora do plano vira kind "outside"; sem meta, 0."""
    info = engine.day_info(plan, d)
    return {
        "day": info["date"],
        "kind": info["kind"] or "outside",
        "label": info["label"],
        "goal_min": info["goal_min"] or 0,
        "studied_min": studied.get(info["date"], 0),
    }


def day_type_out(plan: engine.Plan, t: dict, d: date) -> dict:
    """Tipo de dia no formato do /api/plan: metas que valem em `d` e o histórico de metas."""
    off = t["kind"] == "off"
    history = sorted({vf for (tid, _), rows in plan.goals.items() if tid == t["id"] for vf, _ in rows})
    return {
        "id": t["id"],
        "kind": t["kind"],
        "name": t["name"],
        "topics_per_day": t.get("topics_per_day"),
        "schedule": t.get("schedule", ""),
        "goal_min": None if off else engine.goal_on(plan, t["id"], d),
        "goals": None if off else {c: engine.goal_on(plan, t["id"], d, c) for c in engine.DAY_CLASSES},
        "goal_history": [
            {"valid_from": vf.isoformat(), **{c: engine.goal_on(plan, t["id"], vf, c) for c in engine.DAY_CLASSES}}
            for vf in history
        ],
    }


def periods_version(periods: list[dict]) -> str:
    """Versão dos períodos gravados: muda quando um período é criado, apagado ou alterado (tipo,
    datas ou rótulo). A tela "Editar roadmap" manda de volta a versão que carregou."""
    rows = sorted([p["id"], p["day_type_id"], p["start_date"].isoformat(), p["end_date"].isoformat(), p["label"]]
                  for p in periods)
    return hashlib.sha256(json.dumps(rows).encode()).hexdigest()


def period_out(p: dict) -> dict:
    return {
        "id": p["id"],
        "day_type_id": p["day_type_id"],
        "start_date": p["start_date"].isoformat(),
        "end_date": p["end_date"].isoformat(),
        "label": p["label"],
    }


def check_day_type(conn, roadmap: dict, day_type_id: str) -> dict:
    row = conn.execute(
        "SELECT * FROM day_types WHERE id = %s AND roadmap_id = %s", (day_type_id, roadmap["id"])
    ).fetchone()
    if row is None:
        raise HTTPException(422, NO_DAY_TYPE)
    return row


# ---------------------------------------------------------------- schemas

MAX_SECTIONS = 50  # trilhas por roadmap; os limites deixam o motor rápido, mesmo critério do MAX_PERIODS
MAX_NODES = 300  # tópicos por roadmap
MAX_ITEMS = 3000  # itens por roadmap
MAX_MATERIALS = 50  # materiais por trilha
NEW_TOPIC_HOURS = 1  # tópico criado pela tela: 1 item de 1 h, com o mesmo nome
NAME_RULE = "Dê um nome de 1 a 120 caracteres."
ITEMS_LIMIT = "Limite de 3.000 itens por roadmap."
LINK_RULE = "Use um link que comece com https://"
LINK_MAX = 2000
LINK_TOO_LONG = "O link pode ter até 2.000 caracteres."
# O limite é conferido em _link_size, com a mensagem em português; aqui ele só aparece no /docs.
LINK_SCHEMA = Field(json_schema_extra={"maxLength": LINK_MAX})


def _no_nul(value: str) -> str:
    """NUL e surrogate sozinho (\\ud800 a \\udfff, que não vira UTF-8) são recusados com 422."""
    if "\x00" in value or any(importer.is_surrogate(ch) for ch in value):
        raise ValueError("Texto com caractere não permitido")
    return value


def _link_size(value: str) -> str:
    if len(value) > LINK_MAX:
        raise PydanticCustomError("link_too_long", LINK_TOO_LONG)
    return value


def _https_link(value: str) -> str:
    """Link de material ou item: vazio (sem link) ou https com site. Nada de javascript:, data: nem
    http, nem NUL ou surrogate sozinho."""
    value = _link_size(_no_nul(value)).strip()
    if not value:
        return ""
    try:
        host = urlsplit(value).hostname
    except ValueError:  # "https://[abc": sem isso, a resposta sairia com o texto em inglês do Python
        host = None
    if (not value.startswith("https://") or not host
            or any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in value)):
        raise PydanticCustomError("invalid_link", LINK_RULE)
    return value


MATERIAL_TITLE_RULE = "Dê um título de 1 a 200 caracteres."


# O que sai das pontas de um nome: os espaços que o str.strip() tira (str.isspace) e o U+FEFF, que ele
# deixa e a tela tira (B4). É a mesma lista do SERVER_SPACES do frontend/src/content.js.
NAME_SPACES = ("\t\n\v\f\r\x1c\x1d\x1e\x1f \x85\xa0\u1680"
               "\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a"
               "\u2028\u2029\u202f\u205f\u3000\ufeff")


def _strip_name(value: str) -> str:
    """Tira das pontas os espaços e o U+FEFF. A tela grava o mesmo nome com o serverTrim, senão a
    conferência vê "mudou em outra aba" (#64). Um strip() só: em laço, um nome enorme que alterna
    espaço e U+FEFF seria copiado inteiro a cada volta."""
    return value.strip(NAME_SPACES)


def _title(max_length: int, rule: str) -> Callable[[str | None], str | None]:
    """Título sem os espaços das pontas, de 1 a max_length caracteres e sem NUL. Vazio ou só espaços
    dá 422 com a regra em português (#58), a mesma frase que a tela mostra."""
    def check(value: str | None) -> str | None:
        if value is None:
            return None
        value = _strip_name(value)
        if not 1 <= len(value) <= max_length:
            raise PydanticCustomError("invalid_title", rule)
        return _no_nul(value)
    return check


ROADMAP_SH_RULE = "Este link não é do roadmap.sh. Use um link como https://roadmap.sh/exemplo"
ROADMAP_SH_PREFIX = "https://roadmap.sh/"


def _roadmap_sh_link(value: str) -> str:
    """Link do roadmap.sh da importação: vazio ou https://roadmap.sh/..., sem espaço nem caractere
    de controle. O app só guarda o link; nunca acessa o site."""
    if not _link_size(value):
        return ""
    if (not value.startswith(ROADMAP_SH_PREFIX) or urlsplit(value).hostname != "roadmap.sh"
            or any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in value)):
        raise PydanticCustomError("invalid_link", ROADMAP_SH_RULE)
    return value


SESSION_RULE = "Use um valor de 5 a 180 min."


def _session_min(value: object) -> int:
    """Duração padrão da sessão do timer (#50): minutos inteiros de 5 a 180. Texto, fração ou
    booleano dão 422 com a regra em português, sem ecoar o valor recebido."""
    if isinstance(value, bool) or not isinstance(value, int) or not 5 <= value <= 180:
        raise PydanticCustomError("invalid_session_min", SESSION_RULE)
    return value


SessionMin = Annotated[int, BeforeValidator(_session_min)]
# Opcional no "Salvar" de "Editar roadmap": null não muda a duração. Um validador só, para o 422
# trazer uma mensagem só (a união com None somaria um erro em inglês).
OptionalSessionMin = Annotated[int | None, BeforeValidator(lambda v: v if v is None else _session_min(v))]


# Nome de trilha ou tópico: 1 a 120 caracteres depois de tirar os espaços das pontas.
Name = Annotated[str, AfterValidator(_title(120, NAME_RULE))]
OptionalName = Annotated[str | None, AfterValidator(_title(120, NAME_RULE))]


class MaterialIn(BaseModel):
    kind: Literal["course", "book", "other"]
    title: Annotated[str, AfterValidator(_title(200, MATERIAL_TITLE_RULE))]
    # Sem link, a API devolve null: a lista que a tela recebeu volta igual (ex.: em `expected`).
    url: Annotated[str, BeforeValidator(lambda v: "" if v is None else v), LINK_SCHEMA,
                   AfterValidator(_https_link)] = ""


class StatusIn(BaseModel):
    status: Status


class SessionIn(BaseModel):
    day: date | None = None  # padrão: hoje no fuso do roadmap
    minutes: int = Field(gt=0, le=24 * 60)
    node_id: Annotated[str, AfterValidator(_no_nul)] | None = None
    item_id: Annotated[str, AfterValidator(_no_nul)] | None = None
    note: Annotated[str, Field(max_length=500), AfterValidator(_no_nul)] = ""
    # Início da sessão do timer: chave de idempotência. Duas abas que gravam a mesma sessão mandam o
    # mesmo valor, e só a primeira entra. O registro manual não manda.
    started_at: AwareDatetime | None = None


class OpenSessionIn(BaseModel):
    """Sessão do timer em andamento (#57): enquanto existe, o tópico do item não pode ser removido."""
    started_at: AwareDatetime  # o mesmo início que a gravação manda depois (SessionIn.started_at)
    item_id: Annotated[str, Field(min_length=1, max_length=100), AfterValidator(_no_nul)]
    paused: bool = False


class PlanIn(BaseModel):
    title: str | None = Field(default=None, max_length=120)
    objective: str | None = Field(default=None, max_length=500)
    start_date: PlanDate | None = None
    end_date: PlanDate | None = None
    # "Termina em" vazio: o fim vira a previsão de término de agora (no máximo 3 anos) e não é
    # recalculado depois.
    end_auto: bool = False
    timezone: str | None = Field(default=None, max_length=64)


class GoalsIn(BaseModel):
    weekday: GoalMin
    saturday: GoalMin
    sunday: GoalMin


class PeriodIn(BaseModel):
    day_type_id: str = Field(max_length=100)
    start_date: PlanDate
    end_date: PlanDate
    label: str = Field(default="", max_length=200)


class DayTypeIn(BaseModel):
    schedule: str = Field(max_length=60)  # horário de estudo: só texto, sem lembrete


class DraftPeriodIn(PeriodIn):
    id: str | None = Field(default=None, max_length=100)  # período já salvo; None = novo


PREVIEW_MAX_PERIODS = 500


class PreviewIn(BaseModel):
    """Rascunho da tela "Editar roadmap". `goals` só traz os tipos com meta alterada, como no salvar."""
    start_date: PlanDate
    end_date: PlanDate | None = None
    goals: dict[str, GoalsIn] = Field(default_factory=dict, max_length=10)
    periods: list[DraftPeriodIn] = Field(default_factory=list, max_length=PREVIEW_MAX_PERIODS)


class PlanEditIn(PreviewIn):
    """O "Salvar" da tela "Editar roadmap": o rascunho inteiro. `periods` é a lista final (os já
    salvos levam o id; os que faltam são apagados). `goals` e `schedules` só trazem os tipos
    alterados. `base_ids` são os ids dos períodos que a tela carregou e `base_version` a versão
    deles (`periods_version` do GET /api/plan): se os gravados mudaram desde então (outra aba criou,
    apagou ou alterou um), o "Salvar" dá 409 em vez de desfazer a outra aba."""
    title: str = Field(max_length=120)
    objective: str = Field(default="", max_length=500)
    schedules: dict[str, Annotated[str, Field(max_length=60)]] = Field(default_factory=dict, max_length=10)
    base_ids: list[Annotated[str, Field(max_length=100)]] = Field(max_length=PREVIEW_MAX_PERIODS)
    base_version: str = Field(max_length=64)
    session_min: OptionalSessionMin = None  # duração padrão da sessão (#50); None = não muda


# ---------------------------------------------------------------- routes

@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/roadmap", responses=errors(503))
def get_roadmap():
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        plan = load_plan(conn, roadmap)
        nodes = roadmap_rows(conn, roadmap["id"])
        studied = studied_by_day(conn)
        logged = logged_by_item(item_minutes_by_day(conn, roadmap["id"]))
        sections = [
            dict(r)
            for r in conn.execute(
                f"SELECT {SECTION_COLS} FROM sections WHERE roadmap_id = %s ORDER BY position", (roadmap["id"],)
            )
        ]
    projection, _ = engine.project(nodes, plan, studied, today(roadmap["timezone"]), logged)
    for n in nodes:
        n["projected_end"] = projection[n["id"]]
    return {"objective": roadmap["objective"], "sections": sections, "nodes": nodes}


@app.put("/api/items/{item_id}/status", responses=errors(404, 503))
def set_status(item_id: str, body: StatusIn):
    """Só itens do roadmap ativo: o pausado é só leitura."""
    with get_conn() as conn:
        rid = load_roadmap(conn)["id"]
        if not conn.execute("SELECT 1 FROM items WHERE id = %s AND roadmap_id = %s", (item_id, rid)).fetchone():
            raise HTTPException(404, ITEM_NOT_FOUND)
        set_item_status(conn, rid, item_id, body.status)
    return {"id": item_id, "status": body.status}


def set_item_status(conn, rid: str, item_id: str, status: str) -> None:
    """Grava o status do item; concluído guarda a hora (clock) em completed_at."""
    completed = clock().replace(microsecond=0) if status == "done" else None
    conn.execute(
        """INSERT INTO progress (item_id, status, updated_at, completed_at, roadmap_id)
           VALUES (%s, %s, now(), %s, %s)
           ON CONFLICT(item_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at,
           completed_at = excluded.completed_at""",
        (item_id, status, completed, rid),
    )


@app.get("/api/calendar", responses=errors(503))
def get_calendar():
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        plan = load_plan(conn, roadmap)
        studied = studied_by_day(conn)
    t = today(roadmap["timezone"])
    d, last = min(plan.start, t), max(plan.end, t)
    days = []
    while d <= last:
        days.append(calendar_day(plan, d, studied))
        d += timedelta(days=1)
    return {"start": plan.start.isoformat(), "end": plan.end.isoformat(), "today": t.isoformat(), "days": days}


@app.get("/api/summary", responses=errors(503))
def get_summary():
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        plan = load_plan(conn, roadmap)
        timeline = load_timeline(conn, roadmap, plan)
        nodes = roadmap_rows(conn, roadmap["id"])
        studied = studied_by_day(conn)
        logged = logged_by_item(item_minutes_by_day(conn, roadmap["id"]))
        roadmap_min = conn.execute(
            "SELECT COALESCE(SUM(minutes), 0) AS m FROM sessions WHERE roadmap_id = %s", (roadmap["id"],)
        ).fetchone()["m"]
    t = today(roadmap["timezone"])
    info = calendar_day(plan, t, studied)
    items = [it for n in nodes for it in n["items"]]
    counted = [it for it in items if it["status"] != "skipped"]
    hours_total = sum(it["hours"] for it in counted)
    hours_left = sum(engine.remaining_hours(n["items"], logged) for n in nodes)

    capacity_min = 0
    d = max(t, plan.start)
    while d <= plan.end:
        g = engine.day_info(plan, d)["goal_min"] or 0
        capacity_min += max(g - studied.get(d.isoformat(), 0), 0) if d == t else g
        d += timedelta(days=1)

    _, finish = engine.project(nodes, plan, studied, t, logged)
    s = streak.compute_timeline(timeline, studied, t)
    return {
        "objective": roadmap["objective"],
        "today": t.isoformat(),
        "today_kind": info["kind"],
        "today_label": info["label"],
        "today_goal_min": info["goal_min"],
        "today_studied_min": info["studied_min"],
        "items_total": len(counted),
        "items_done": sum(1 for it in counted if it["status"] == "done"),
        "hours_total": round(hours_total, 1),
        "hours_left": round(hours_left, 1),
        "total_studied_min": int(roadmap_min),  # só o roadmap ativo; o streak usa os minutos da pessoa
        "streak_days": s.current,
        "shields": s.shields,
        "progress_to_next": s.progress,
        "plan_start": plan.start.isoformat(),
        "plan_end": plan.end.isoformat(),
        "plan_capacity_hours": round(capacity_min / 60, 1),
        "projected_finish": finish,
        "pace": engine.pace(finish, plan.end),
    }


@app.get("/api/streak", responses=errors(422, 503))
def get_streak(days: Annotated[int, Query(ge=1, le=MAX_DAYS)] = 14):
    """Streak com shield e os últimos `days` dias até hoje (pontos da semana do card)."""
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        timeline = load_timeline(conn, roadmap, load_plan(conn, roadmap))
        studied = studied_by_day(conn)
    t = today(roadmap["timezone"])
    s = streak.compute_timeline(timeline, studied, t)

    def day_out(d: date) -> dict:
        return {
            "date": d.isoformat(),
            "status": s.status(d, t),
            "goal_min": timeline.day_info(d)["goal_min"],
            "studied_min": studied.get(d.isoformat(), 0),
        }

    today_day = day_out(t)
    goal = today_day["goal_min"]
    return {
        "today": t.isoformat(),
        "current": s.current,
        "shields": s.shields,
        "progress_to_next": s.progress,
        "shield_every": streak.SHIELD_EVERY,
        "met_total": s.met_total,
        "today_status": today_day["status"],
        "today_goal_min": goal,
        "today_studied_min": today_day["studied_min"],
        "today_remaining_min": None if goal is None else max(goal - today_day["studied_min"], 0),
        "days": [day_out(t - timedelta(days=i)) for i in range(days - 1, -1, -1)],
    }


@app.get("/api/plan", responses=errors(503))
def get_plan():
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        plan = load_plan(conn, roadmap)
        nodes = roadmap_rows(conn, roadmap["id"])
        studied = studied_by_day(conn)
        logged = logged_by_item(item_minutes_by_day(conn, roadmap["id"]))
    t = today(roadmap["timezone"])
    _, finish = engine.project(nodes, plan, studied, t, logged)
    return {
        "id": roadmap["id"],
        "title": roadmap["title"],
        "objective": roadmap["objective"],
        "start_date": plan.start.isoformat(),
        "end_date": plan.end.isoformat(),
        "timezone": roadmap["timezone"],
        "today": t.isoformat(),
        "goal_options": list(engine.GOAL_OPTIONS),
        "default_day_type_id": plan.default_day_type_id,
        "day_types": [day_type_out(plan, dt, t) for dt in plan.day_types.values()],
        "periods": [period_out(p) for p in plan.periods],
        "periods_version": periods_version(plan.periods),
        "session_min": roadmap["session_min"],
        "totals": engine.totals(plan),
        "projected_finish": finish,
        "pace": engine.pace(finish, plan.end),
    }


@app.put("/api/plan", responses=errors(422, 503))
def put_plan(body: PlanIn):
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        title = roadmap["title"] if body.title is None else body.title.strip()
        objective = roadmap["objective"] if body.objective is None else body.objective.strip()
        start = body.start_date or roadmap["start_date"]
        tz = body.timezone or roadmap["timezone"]
        if not title:
            raise HTTPException(422, TITLE_REQUIRED)
        if tz not in available_timezones():
            raise HTTPException(422, "Fuso horário desconhecido")
        if body.end_auto:
            plan = replace(load_plan(conn, roadmap), start=start)
            end = auto_end(plan, roadmap_rows(conn, roadmap["id"]), studied_by_day(conn),
                           logged_by_item(item_minutes_by_day(conn, roadmap["id"])), today(tz))
        else:
            end = body.end_date or roadmap["end_date"]
        check_plan_dates(start, end)
        conn.execute(
            """UPDATE roadmaps SET title = %s, objective = %s, start_date = %s, end_date = %s, timezone = %s
               WHERE id = %s""",
            (title, objective, start, end, tz, roadmap["id"]),
        )
    return get_plan()


def check_plan_dates(start: date, end: date) -> None:
    if end < start:
        raise HTTPException(422, "O fim do plano não pode ser antes do início")
    if (end - start).days > engine.PROJECTION_DAYS:
        raise HTTPException(422, "O plano pode ter no máximo 3 anos")


def auto_end(plan: engine.Plan, nodes, studied: dict[str, int], logged: dict[str, int], t: date) -> date:
    """Fim do plano quando "Termina em" fica vazio: a previsão de término (o mesmo cálculo do card
    e do Progresso), entre o início e o início mais 3 anos."""
    cap = plan.start + timedelta(days=engine.PROJECTION_DAYS)
    _, finish = engine.project(nodes, replace(plan, end=cap), studied, t, logged)
    end = date.fromisoformat(finish) if finish else cap
    return min(max(end, plan.start), cap)


@app.put("/api/day-types/{day_type_id}/goal", responses=errors(404, 422, 503))
def put_goal(day_type_id: str, body: GoalsIn):
    """Grava as 3 metas do tipo a partir de hoje (ou do início do plano, se ele ainda não
    começou). Os dias anteriores continuam com a meta antiga. Duas trocas no mesmo dia: vale a
    última (upsert)."""
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        t = conn.execute(
            "SELECT * FROM day_types WHERE id = %s AND roadmap_id = %s", (day_type_id, roadmap["id"])
        ).fetchone()
        if t is None:
            raise HTTPException(404, "Tipo de dia não encontrado")
        if t["kind"] == "off":
            raise HTTPException(422, "Off não tem meta")
        valid_from = max(today(roadmap["timezone"]), roadmap["start_date"])
        write_goals(conn, day_type_id, roadmap["start_date"], valid_from, body)
        plan = load_plan(conn, roadmap)
    return day_type_out(plan, plan.day_types[day_type_id], today(roadmap["timezone"]))


def write_goals(conn, day_type_id: str, plan_start: date, valid_from: date, body: GoalsIn) -> None:
    """As 3 metas do tipo valem de `valid_from` em diante; os dias anteriores não mudam."""
    for cls, minutes in body.model_dump().items():
        # B1: com metas que só começam depois de valid_from (plano começou antes delas), a
        # linha nova viraria a "primeira" e valeria para o passado, e a linha futura
        # continuaria valendo por cima dela. Fixa a meta que o passado já usa no início do
        # plano e tira as linhas futuras, que a troca de hoje substitui. M1: vale também
        # quando a primeira meta começa em valid_from, senão o upsert troca a meta do passado.
        first = conn.execute(
            """SELECT minutes, valid_from FROM day_type_goals WHERE day_type_id = %s AND day_class = %s
               ORDER BY valid_from LIMIT 1""",
            (day_type_id, cls),
        ).fetchone()
        if first and first["valid_from"] >= valid_from and plan_start < valid_from:
            conn.execute(
                """INSERT INTO day_type_goals (day_type_id, day_class, valid_from, minutes)
                   VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING""",
                (day_type_id, cls, plan_start, first["minutes"]),
            )
        conn.execute(
            "DELETE FROM day_type_goals WHERE day_type_id = %s AND day_class = %s AND valid_from > %s",
            (day_type_id, cls, valid_from),
        )
        conn.execute(
            """INSERT INTO day_type_goals (day_type_id, day_class, valid_from, minutes)
               VALUES (%s, %s, %s, %s)
               ON CONFLICT (day_type_id, day_class, valid_from) DO UPDATE SET minutes = excluded.minutes""",
            (day_type_id, cls, valid_from, minutes),
        )


@app.get("/api/periods", responses=errors(503))
def list_periods():
    with get_conn() as conn:
        plan = load_plan(conn, load_roadmap(conn))
    return [period_out(p) for p in plan.periods]


def _check_period(conn, roadmap: dict, body: PeriodIn, period_id: str | None = None) -> None:
    if body.end_date < body.start_date:
        raise HTTPException(422, "O fim do período não pode ser antes do início")
    t = check_day_type(conn, roadmap, body.day_type_id)
    others = conn.execute(
        "SELECT id, day_type_id, start_date, end_date, label FROM plan_periods WHERE roadmap_id = %s",
        (roadmap["id"],),
    ).fetchall()
    check_overlap(others, t["name"], body, period_id)


def check_overlap(periods: list[dict], type_name: str, body: PeriodIn, period_id: str | None) -> None:
    """Períodos do mesmo tipo de dia não podem se cruzar. A mensagem diz com qual."""
    hit = engine.overlapping_period(periods, body.day_type_id, body.start_date, body.end_date, period_id)
    if hit:
        name = hit["label"] or type_name
        raise HTTPException(
            422,
            f"As datas se cruzam com o período \"{name}\" ({hit['start_date']:%d/%m/%Y} a "
            f"{hit['end_date']:%d/%m/%Y}), do mesmo tipo de dia",
        )


@app.post("/api/periods", status_code=201, responses=errors(422, 503))
def add_period(body: PeriodIn):
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        _check_period(conn, roadmap, body)
        count = conn.execute(
            "SELECT count(*) AS n FROM plan_periods WHERE roadmap_id = %s", (roadmap["id"],)
        ).fetchone()["n"]
        if count >= MAX_PERIODS:
            raise HTTPException(422, f"O roadmap pode ter no máximo {MAX_PERIODS} períodos")
        row = conn.execute(
            """INSERT INTO plan_periods (id, roadmap_id, day_type_id, start_date, end_date, label)
               VALUES (%s, %s, %s, %s, %s, %s) RETURNING *""",
            (f"p-{secrets.token_hex(6)}", roadmap["id"], body.day_type_id, body.start_date, body.end_date,
             body.label.strip()),
        ).fetchone()
    return period_out(row)


@app.put("/api/periods/{period_id}", responses=errors(404, 422, 503))
def update_period(period_id: str, body: PeriodIn):
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        _check_period(conn, roadmap, body, period_id)
        row = conn.execute(
            """UPDATE plan_periods SET day_type_id = %s, start_date = %s, end_date = %s, label = %s
               WHERE id = %s AND roadmap_id = %s RETURNING *""",
            (body.day_type_id, body.start_date, body.end_date, body.label.strip(), period_id, roadmap["id"]),
        ).fetchone()
        if row is None:
            raise HTTPException(404, NO_PERIOD)
    return period_out(row)


@app.delete("/api/periods/{period_id}", status_code=204, responses=errors(404, 503))
def delete_period(period_id: str):
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        deleted = conn.execute(
            "DELETE FROM plan_periods WHERE id = %s AND roadmap_id = %s RETURNING id", (period_id, roadmap["id"])
        ).fetchone()
        if deleted is None:
            raise HTTPException(404, NO_PERIOD)


@app.put("/api/day-types/{day_type_id}", responses=errors(404, 422, 503))
def put_day_type(day_type_id: str, body: DayTypeIn):
    """Horário de estudo do tipo de dia ("06:00 a 09:00"). Só texto informativo."""
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        row = conn.execute(
            "UPDATE day_types SET schedule = %s WHERE id = %s AND roadmap_id = %s RETURNING id",
            (body.schedule.strip(), day_type_id, roadmap["id"]),
        ).fetchone()
        if row is None:
            raise HTTPException(404, "Tipo de dia não encontrado")
        plan = load_plan(conn, roadmap)
    return day_type_out(plan, plan.day_types[day_type_id], today(roadmap["timezone"]))


def draft_goals(current: engine.Plan, changed: dict, start: date, valid_from: date) -> dict:
    """Metas do rascunho: as alteradas valem de `valid_from` em diante, como no PUT da meta."""
    goals = dict(current.goals)
    for tid, g in changed.items():
        dt = current.day_types.get(tid)
        if dt is None or dt["kind"] == "off":
            raise HTTPException(422, NO_GOAL_TYPE)
        for cls, minutes in g.model_dump().items():
            goals[(tid, cls)] = engine.apply_goal(goals.get((tid, cls), []), start, valid_from, minutes)
    return goals


def check_period_ids(current: engine.Plan, items: list) -> None:
    """Um período já salvo aparece no máximo uma vez no rascunho, e só com id deste plano."""
    saved = {p["id"] for p in current.periods}
    ids = [p.id for p in items if p.id is not None]
    if any(i not in saved for i in ids):
        raise HTTPException(422, NO_PERIOD)
    if len(ids) != len(set(ids)):
        raise HTTPException(422, "O mesmo período aparece duas vezes")


def draft_periods(current: engine.Plan, items: list) -> list[dict]:
    """Lista final de períodos do rascunho, com as mesmas validações do POST e do PUT de período,
    feitas contra o estado final e não contra o que está gravado."""
    check_period_ids(current, items)
    periods: list[dict] = []
    for i, p in enumerate(items):
        if p.end_date < p.start_date:
            raise HTTPException(422, "O fim do período não pode ser antes do início")
        dt = current.day_types.get(p.day_type_id)
        if dt is None:
            raise HTTPException(422, NO_DAY_TYPE)
        check_overlap(periods, dt["name"], p, None)
        periods.append({"id": p.id or f"novo-{i}", "day_type_id": p.day_type_id, "start_date": p.start_date,
                        "end_date": p.end_date, "label": p.label.strip()})
    return periods


@app.post("/api/plan/preview", responses=errors(422, 503))
def preview_plan(body: PreviewIn):
    """Prévia "Como vai ficar" do rascunho, sem gravar nada: as metas alteradas valem de hoje
    em diante (mesma regra do PUT da meta) e a previsão usa o mesmo cálculo do card."""
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        current = load_plan(conn, roadmap)
        nodes = roadmap_rows(conn, roadmap["id"])
        studied = studied_by_day(conn)
        logged = logged_by_item(item_minutes_by_day(conn, roadmap["id"]))
    t = today(roadmap["timezone"])
    start = body.start_date
    if body.end_date:
        check_plan_dates(start, body.end_date)
    goals = draft_goals(current, body.goals, start, max(t, start))
    periods = draft_periods(current, body.periods)
    draft = replace(current, start=start, end=body.end_date or start, periods=periods, goals=goals)
    end = body.end_date or auto_end(draft, nodes, studied, logged, t)
    draft = replace(draft, end=end)
    _, finish = engine.project(nodes, draft, studied, t, logged)
    late = max((date.fromisoformat(finish) - end).days, 0) if finish and body.end_date else None
    return {
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "end_auto": body.end_date is None,
        "today": t.isoformat(),
        "totals": engine.totals(draft),
        "segments": engine.segments(draft),
        "projected_finish": finish,
        "pace": None if body.end_date is None else engine.pace(finish, end),
        "days_late": late,
    }


PERIODS_CHANGED = ("Os períodos mudaram em outra aba desde que você abriu esta tela. "
                   "Feche e abra \"Editar roadmap\" de novo para ver a versão atual.")


@app.put("/api/plan/edit", responses=errors(409, 422, 503))
def save_plan_edit(body: PlanEditIn):
    """O "Salvar" da tela "Editar roadmap": nome, datas, metas, horários e a lista final de períodos
    numa transação só. Valida o estado final como a prévia; com qualquer erro, nada é gravado."""
    title = body.title.strip()
    if not title:
        raise HTTPException(422, TITLE_REQUIRED)
    if body.end_date:
        check_plan_dates(body.start_date, body.end_date)
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        # Dois "Salvar" ao mesmo tempo: o segundo espera o primeiro e valida sobre o resultado dele.
        # Se outra aba trocou o roadmap ativo nesse meio tempo, a tela está velha: 409.
        locked = conn.execute(
            "SELECT id FROM roadmaps WHERE id = %s AND active FOR UPDATE", (roadmap["id"],)
        ).fetchone()
        if locked is None:
            raise HTTPException(409, PERIODS_CHANGED)
        current = load_plan(conn, roadmap)
        if (set(body.base_ids) != {p["id"] for p in current.periods}
                or body.base_version != periods_version(current.periods)):
            raise HTTPException(409, PERIODS_CHANGED)
        check_draft_types(current, body)
        periods = draft_periods(current, body.periods)
        t = today(roadmap["timezone"])
        # Início e fim no mesmo UPDATE: o CHECK end_date >= start_date vale a cada comando. Com
        # "Termina em" vazio, o fim fica provisório (nunca antes do início) até o auto_end abaixo.
        conn.execute(
            """UPDATE roadmaps SET title = %s, objective = %s, start_date = %s,
                   end_date = COALESCE(%s, GREATEST(end_date, %s)) WHERE id = %s""",
            (title, body.objective.strip(), body.start_date, body.end_date, body.start_date, roadmap["id"]),
        )
        if body.session_min is not None:
            conn.execute("UPDATE roadmaps SET session_min = %s WHERE id = %s", (body.session_min, roadmap["id"]))
        valid_from = max(t, body.start_date)
        for tid, goals in body.goals.items():
            write_goals(conn, tid, body.start_date, valid_from, goals)
        for tid, schedule in body.schedules.items():
            conn.execute("UPDATE day_types SET schedule = %s WHERE id = %s AND roadmap_id = %s",
                         (schedule.strip(), tid, roadmap["id"]))
        write_periods(conn, roadmap["id"], current.periods, periods)
        if body.end_date is None:
            plan = replace(load_plan(conn, roadmap), start=body.start_date)
            end = auto_end(plan, roadmap_rows(conn, roadmap["id"]), studied_by_day(conn),
                           logged_by_item(item_minutes_by_day(conn, roadmap["id"])), t)
            conn.execute("UPDATE roadmaps SET end_date = %s WHERE id = %s", (end, roadmap["id"]))
    return get_plan()


def check_draft_types(current: engine.Plan, body: PlanEditIn) -> None:
    for tid in body.goals:
        dt = current.day_types.get(tid)
        if dt is None or dt["kind"] == "off":
            raise HTTPException(422, NO_GOAL_TYPE)
    if any(tid not in current.day_types for tid in body.schedules):
        raise HTTPException(422, NO_DAY_TYPE)


PERIOD_FIELDS = ("day_type_id", "start_date", "end_date", "label")


def write_periods(conn, roadmap_id: str, saved: list[dict], final: list[dict]) -> None:
    """Troca os períodos gravados pela lista final já validada: apaga os que saíram, atualiza os
    que mudaram e cria os novos. Dentro da transação do "Salvar", a ordem não importa."""
    before = {p["id"]: p for p in saved}
    kept = {p["id"] for p in final if p["id"] in before}
    gone = [i for i in before if i not in kept]
    if gone:
        conn.execute("DELETE FROM plan_periods WHERE roadmap_id = %s AND id = ANY(%s)", (roadmap_id, gone))
    for p in final:
        old = before.get(p["id"])
        if old is None:
            conn.execute(
                """INSERT INTO plan_periods (id, roadmap_id, day_type_id, start_date, end_date, label)
                   VALUES (%s, %s, %s, %s, %s, %s)""",
                (f"p-{secrets.token_hex(6)}", roadmap_id, p["day_type_id"], p["start_date"], p["end_date"],
                 p["label"]),
            )
        elif any(old[f] != p[f] for f in PERIOD_FIELDS):
            conn.execute(
                """UPDATE plan_periods SET day_type_id = %s, start_date = %s, end_date = %s, label = %s
                   WHERE id = %s AND roadmap_id = %s""",
                (p["day_type_id"], p["start_date"], p["end_date"], p["label"], p["id"], roadmap_id),
            )


@app.get("/api/days", responses=errors(422, 503))
def get_days(
    start: Annotated[date | None, Query(alias="from")] = None,
    end: Annotated[date | None, Query(alias="to")] = None,
):
    with get_conn() as conn:
        plan = load_plan(conn, load_roadmap(conn))
        studied = studied_by_day(conn)
    start, end = start or plan.start, end or plan.end
    if end < start:
        raise HTTPException(422, "'to' não pode ser antes de 'from'")
    if (end - start).days + 1 > MAX_DAYS:
        raise HTTPException(422, f"No máximo {MAX_DAYS} dias por chamada")
    return [{**info, "studied_min": studied.get(info["date"], 0)} for info in engine.days(plan, start, end)]


@app.get("/api/agenda", responses=errors(422, 503))
def get_agenda(
    on: Annotated[date | None, Query(alias="date")] = None,
    start: Annotated[date | None, Query(alias="from")] = None,
    end: Annotated[date | None, Query(alias="to")] = None,
):
    """Agenda de um dia (`date`, padrão hoje) ou de um intervalo (`from` e `to`, no máximo
    MAX_DAYS dias). `to` sem `from` começa hoje; `from` sem `to` é um dia só."""
    if on and (start or end):
        raise HTTPException(422, "Use 'date' ou 'from' e 'to', não os dois")
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        plan = load_plan(conn, roadmap)
        nodes = agenda_nodes(roadmap_rows(conn, roadmap["id"]), roadmap["timezone"])
        studied = studied_by_day(conn)
        per_item = item_minutes_by_day(conn, roadmap["id"])
    t = today(roadmap["timezone"])
    start = on or start or t
    end = on or end or start
    if end < start:
        raise HTTPException(422, "'to' não pode ser antes de 'from'")
    count = (end - start).days + 1
    if count > MAX_DAYS:
        raise HTTPException(422, f"No máximo {MAX_DAYS} dias por chamada")
    ag = agenda.build(plan, nodes, t, per_item, studied.get(t.isoformat(), 0), roadmap["session_min"])
    by_id = {n.id: n for n in nodes}
    dates = [start + timedelta(days=i) for i in range(count)]
    return {
        "today": t.isoformat(),
        "from": start.isoformat(),
        "to": end.isoformat(),
        "session_min": ag.session,
        "left_min": sum(ag.left.values()),
        "finish_date": ag.finish.isoformat() if ag.finish else None,
        "unscheduled_items": ag.unscheduled_items,
        "unscheduled_min": ag.unscheduled_min,
        "topics_total": len(nodes),
        "topics_done": sum(1 for n in nodes if agenda.node_status(n) == "done"),
        "days": [agenda.day_out(plan, ag, by_id, d, studied.get(d.isoformat(), 0)) for d in dates],
    }


@app.get("/api/sessions", responses=errors(503))
def list_sessions(day: date | None = None, include_all: Annotated[bool, Query(alias="all")] = False):
    """Sessões do roadmap ativo (padrão) ou de todos os roadmaps (`?all=1`)."""
    with get_conn() as conn:
        rid = load_roadmap(conn)["id"]
        scope, params = ("TRUE", ()) if include_all else ("roadmap_id = %s", (rid,))
        if day:
            rows = conn.execute(
                f"SELECT {SESSION_COLS} FROM sessions WHERE {scope} AND day = %s ORDER BY id DESC", (*params, day)
            )
        else:
            rows = conn.execute(
                f"SELECT {SESSION_COLS} FROM sessions WHERE {scope} ORDER BY day DESC, id DESC LIMIT 100", params
            )
        return [dict(r) for r in rows]


@app.post("/api/sessions", status_code=201, responses=errors(404, 409, 422, 503))
def add_session(body: SessionIn, response: Response):
    """Grava a sessão no roadmap ativo; item ou tópico de outro roadmap dá 404. Com item, a sessão fica
    no tópico em que o item está agora: o `node_id` do pedido (tela aberta antes de uma mudança de
    ordem) não conta. Se a espera por uma trava passar do limite, dá 503 e nada é gravado: o timer guarda
    a sessão e reenvia com o mesmo `started_at`, que grava uma vez só."""
    with get_conn() as conn:
        limit_waits(conn)
        roadmap = load_roadmap(conn)
        rid = roadmap["id"]
        t = today(roadmap["timezone"])
        day = body.day or t
        if day > t:
            raise HTTPException(422, "A sessão não pode ser num dia depois de hoje")
        node_id = body.node_id
        if body.item_id:
            # FOR SHARE espera uma mudança de tópico em andamento (move_item) e segura o item até gravar.
            # Sem deadlock: move_item trava o roadmap e depois o item; aqui só o item é travado, e a
            # chave estrangeira do INSERT (FOR KEY SHARE no roadmap) não espera a trava de edit_roadmap.
            item = conn.execute(
                "SELECT node_id FROM items WHERE id = %s AND roadmap_id = %s FOR SHARE", (body.item_id, rid)
            ).fetchone()
            if item is None:
                raise HTTPException(404, ITEM_NOT_FOUND)
            node_id = item["node_id"]
        elif node_id and not conn.execute(NODE_IN_ROADMAP, (node_id, rid)).fetchone():
            raise HTTPException(404, "Tópico não encontrado")
        row = conn.execute(
            "INSERT INTO sessions (day, minutes, node_id, item_id, note, started_at, roadmap_id) "
            f"VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (started_at) DO NOTHING RETURNING {SESSION_COLS}",
            (day, body.minutes, node_id, body.item_id, body.note.strip(), body.started_at, rid),
        ).fetchone()
        if row is None:
            # A mesma sessão já foi gravada (outra aba ou um novo envio): devolve a que existe, sem erro.
            response.status_code = 200
            row = conn.execute(
                f"SELECT {SESSION_COLS} FROM sessions WHERE started_at = %s AND roadmap_id = %s",
                (body.started_at, rid),
            ).fetchone()
            if row is None:
                # Gravada antes de outra aba trocar o roadmap ativo: fica no roadmap em que entrou.
                raise HTTPException(409, "Esta sessão já foi gravada em outro roadmap")
        if body.started_at is not None:
            # Gravou: a sessão não está mais aberta e o tópico pode ser removido (#57).
            conn.execute("DELETE FROM open_sessions WHERE started_at = %s", (body.started_at,))
        return row


# #57: sessão aberta há mais tempo que isso sem atualização não bloqueia mais a remoção do tópico.
OPEN_SESSION_TTL = timedelta(hours=12)
OPEN_SESSION_TOPIC = "Este tópico tem uma sessão de estudo aberta. Termine a sessão para remover."
OPEN_SESSION_SECTION = "Esta trilha tem um tópico com uma sessão de estudo aberta. Termine a sessão para remover."


@app.put("/api/open-session", status_code=204, responses=errors(404, 422, 503))
def open_session(body: OpenSessionIn):
    """Registra ou atualiza a sessão do timer em andamento (começar, pausar, retomar)."""
    with get_conn() as conn:
        limit_waits(conn)
        # FOR SHARE espera a remoção de tópico em andamento (edit_roadmap trava a mesma linha): ou o
        # registro entra antes e a remoção vê, ou o item já saiu e aqui dá 404.
        active = conn.execute("SELECT id FROM roadmaps WHERE active FOR SHARE").fetchone()
        if active is None or not conn.execute(
            "SELECT 1 FROM items WHERE id = %s AND roadmap_id = %s", (body.item_id, active["id"])
        ).fetchone():
            raise HTTPException(404, ITEM_NOT_FOUND)
        rid = active["id"]
        now = clock()
        conn.execute("DELETE FROM open_sessions WHERE updated_at <= %s", (now - OPEN_SESSION_TTL,))
        if conn.execute("SELECT 1 FROM sessions WHERE started_at = %s", (body.started_at,)).fetchone():
            return Response(status_code=204)  # já gravada (outra aba): não abre de novo
        conn.execute(
            """INSERT INTO open_sessions (started_at, roadmap_id, item_id, paused, updated_at)
               VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (started_at) DO UPDATE SET paused = EXCLUDED.paused, updated_at = EXCLUDED.updated_at""",
            (body.started_at, rid, body.item_id, body.paused, now),
        )
        return Response(status_code=204)


@app.delete("/api/open-session", status_code=204, responses=errors(422, 503))
def close_session(started_at: AwareDatetime):
    """A sessão do timer acabou ou foi cancelada: o tópico volta a poder ser removido. Sem erro se
    não existe (outra aba já fechou)."""
    with get_conn() as conn:
        conn.execute("DELETE FROM open_sessions WHERE started_at = %s", (started_at,))
    return Response(status_code=204)


def check_open_sessions(conn, rid: str, *, node_id: str | None = None, section_id: str | None = None) -> None:
    """409 se algum item do tópico (ou dos tópicos da trilha) tem sessão aberta e ainda válida (#57).
    Roda depois de edit_roadmap: o 409 volta a transação inteira e nada é gravado."""
    row = conn.execute(
        """SELECT 1 FROM open_sessions o
           JOIN items i ON i.id = o.item_id AND i.roadmap_id = o.roadmap_id
           JOIN nodes n ON n.id = i.node_id AND n.roadmap_id = i.roadmap_id
           WHERE o.roadmap_id = %(r)s AND o.updated_at > %(since)s
             AND (n.id = %(n)s OR n.section_id = %(s)s)
           LIMIT 1""",
        {"r": rid, "since": clock() - OPEN_SESSION_TTL, "n": node_id, "s": section_id},
    ).fetchone()
    if row is not None:
        message = OPEN_SESSION_TOPIC if node_id is not None else OPEN_SESSION_SECTION
        raise HTTPException(409, {"message": message, "reason": "open_session"})


@app.delete("/api/sessions/{session_id}", status_code=204, responses=errors(404, 503))
def delete_session(session_id: int):
    """Só apaga sessão do roadmap ativo; a de outro roadmap (ou que não existe) fica e dá 404."""
    with get_conn() as conn:
        rid = load_roadmap(conn)["id"]
        deleted = conn.execute(
            "DELETE FROM sessions WHERE id = %s AND roadmap_id = %s RETURNING id", (session_id, rid)
        ).fetchone()
        if deleted is None:
            raise HTTPException(404, "Sessão não encontrada")


class ActiveIn(BaseModel):
    roadmap_id: str = Field(max_length=100)


def roadmap_out(conn, roadmap: dict, studied: dict[str, int]) -> dict:
    """Um roadmap na lista: datas, itens e previsão, com o mesmo cálculo do resumo."""
    rid = roadmap["id"]
    plan = load_plan(conn, roadmap)
    nodes = roadmap_rows(conn, rid)
    logged = logged_by_item(item_minutes_by_day(conn, rid))
    counted = [it for n in nodes for it in n["items"] if it["status"] != "skipped"]
    _, finish = engine.project(nodes, plan, studied, today(roadmap["timezone"]), logged)
    if not counted:
        finish = None  # roadmap sem itens (recém-criado): "Sem previsão de fim", não "termina hoje"
    return {
        "id": rid,
        "title": roadmap["title"],
        "status": "active" if roadmap["active"] else "paused",
        "start_date": plan.start.isoformat(),
        "end_date": plan.end.isoformat(),
        "items_total": len(counted),
        "items_done": sum(1 for it in counted if it["status"] == "done"),
        "hours_left": round(sum(engine.remaining_hours(n["items"], logged) for n in nodes), 1),
        "projected_finish": finish,
        "pace": engine.pace(finish, plan.end),
    }


@app.get("/api/roadmaps")
def list_roadmaps():
    """Todos os roadmaps, o ativo primeiro e depois pela ordem de criação."""
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT {ROADMAP_COLS} FROM roadmaps ORDER BY active DESC, created_at, id"
        ).fetchall()
        studied = studied_by_day(conn)
        return [roadmap_out(conn, r, studied) for r in rows]


@app.put("/api/roadmaps/active", responses=errors(404))
def set_active_roadmap(body: ActiveIn):
    """Troca o roadmap ativo. Nada é apagado: o anterior fica pausado com progresso, sessões, metas e
    períodos. O streak usa o novo de hoje em diante (roadmap_activations); os dias que já passaram
    continuam com o plano de antes. Duas trocas no mesmo dia: vale a última."""
    with get_conn() as conn:
        # Trava todos os roadmaps: duas trocas ao mesmo tempo terminam com um ativo só.
        rows = conn.execute("SELECT id, active, timezone FROM roadmaps ORDER BY id FOR UPDATE").fetchall()
        target = next((r for r in rows if r["id"] == body.roadmap_id), None)
        if target is None:
            raise HTTPException(404, "Roadmap não encontrado")
        if not target["active"]:
            current = next((r for r in rows if r["active"]), target)
            t = today(current["timezone"])  # o dia acaba no fuso que a pessoa usava até agora
            # Dois UPDATEs: o índice único de "um ativo" é conferido a cada linha.
            conn.execute("UPDATE roadmaps SET active = false WHERE active")
            conn.execute("UPDATE roadmaps SET active = true WHERE id = %s", (target["id"],))
            record_activation(conn, t, target["id"], current["id"])
    return list_roadmaps()


def record_activation(conn, t: date, roadmap_id: str, previous_id: str) -> None:
    """Grava que `roadmap_id` vale de `t` em diante, sem mudar o plano de nenhum dia antes de `t`."""
    # Sem ativação antes de hoje, os dias passados usavam a primeira ativação (Timeline.plan_for).
    # Fixa esse roadmap em ontem, para os dias passados continuarem com ele.
    if not conn.execute("SELECT 1 FROM roadmap_activations WHERE active_from < %s", (t,)).fetchone():
        first = conn.execute("SELECT roadmap_id FROM roadmap_activations ORDER BY active_from LIMIT 1").fetchone()
        conn.execute(
            "INSERT INTO roadmap_activations (active_from, roadmap_id) VALUES (%s, %s)",
            (t - timedelta(days=1), first["roadmap_id"] if first else previous_id),
        )
    # Ativação marcada para depois de hoje (plano que ainda não tinha começado) daria a volta para
    # o roadmap antigo no futuro: sai. As de hoje para trás ficam.
    conn.execute("DELETE FROM roadmap_activations WHERE active_from > %s", (t,))
    conn.execute(
        """INSERT INTO roadmap_activations (active_from, roadmap_id) VALUES (%s, %s)
           ON CONFLICT (active_from) DO UPDATE SET roadmap_id = excluded.roadmap_id, created_at = now()""",
        (t, roadmap_id),
    )


# ---------------------------------------------------------------- novo roadmap (MOL-92 PR B)

MAX_ROADMAPS = 50  # só "ativo" e "pausado", sem excluir: um teto contra lista sem fim
GoalKind = Literal["work_college", "work_only", "work_vacation"]
Kind = Literal["work_college", "work_only", "work_vacation", "off"]
# Os 4 tipos de dia de todo roadmap, como no create_plan (0005): sufixo do id e nome.
NEW_DAY_TYPES = {
    "work_college": ("work-college", "Trabalho e faculdade"),
    "work_only": ("work-only", "Trabalho sem faculdade"),
    "work_vacation": ("work-vacation", "Férias do trabalho"),
    "off": ("off", "Off"),
}


class NewPeriodIn(BaseModel):
    kind: Kind  # o roadmap ainda não existe: o período diz o tipo de dia pelo tipo, não pelo id
    start_date: PlanDate
    end_date: PlanDate
    label: str = Field(default="", max_length=200)


class ItemIn(BaseModel):
    """Item que veio da importação: título, horas (padrão 1 h; o .json pode trazer de 0,25 a 100) e
    link opcional (só https)."""
    title: Name
    hours: float = Field(default=NEW_TOPIC_HOURS, ge=0.25, le=100, allow_inf_nan=False)
    url: Annotated[str, LINK_SCHEMA, AfterValidator(_https_link)] = ""


class TopicIn(BaseModel):
    """Tópico com os itens dele (vindo da importação)."""
    title: Name
    items: list[ItemIn] = Field(min_length=1, max_length=importer.MAX_TOPICS_PER_SECTION)


def topic_items(topic: "str | TopicIn") -> list[ItemIn]:
    """Os itens de um tópico do rascunho: o tópico só com nome nasce com 1 item de 1 h, com o mesmo nome."""
    return topic.items if isinstance(topic, TopicIn) else [ItemIn(title=topic)]


def topic_title(topic: "str | TopicIn") -> str:
    return topic.title if isinstance(topic, TopicIn) else topic


class NewSectionIn(BaseModel):
    """Trilha do roadmap novo. O tópico só com nome nasce com 1 item de 1 h, com o mesmo nome; o
    tópico da importação traz os itens dele."""
    title: Name
    topics: list[Name | TopicIn] = Field(default_factory=list, max_length=MAX_NODES)
    materials: list[MaterialIn] = Field(default_factory=list, max_length=MAX_MATERIALS)


class NewDraftIn(BaseModel):
    """Rascunho da tela "Novo roadmap": as 3 metas de cada tipo, os períodos (por tipo de dia), os
    tópicos por dia e as trilhas com tópicos e materiais."""
    start_date: PlanDate
    end_date: PlanDate
    goals: dict[GoalKind, GoalsIn]
    schedules: dict[Kind, Annotated[str, Field(max_length=60)]] = Field(default_factory=dict)
    periods: list[NewPeriodIn] = Field(default_factory=list, max_length=PREVIEW_MAX_PERIODS)
    sections: list[NewSectionIn] = Field(default_factory=list, max_length=MAX_SECTIONS)


class NewRoadmapIn(NewDraftIn):
    title: str = Field(max_length=120)
    objective: str = Field(default="", max_length=500)
    session_min: SessionMin = agenda.SESSION_MIN  # duração padrão da sessão do timer (#50)


def new_plan(rid: str, body: NewDraftIn) -> engine.Plan:
    """O plano do roadmap novo, com as mesmas validações da tela "Editar roadmap"."""
    check_plan_dates(body.start_date, body.end_date)
    if set(body.goals) != set(get_args(GoalKind)):
        raise HTTPException(422, "Informe as metas dos 3 tipos de dia com meta")
    if sum(len(s.topics) for s in body.sections) > MAX_NODES:
        raise HTTPException(422, f"Limite de {MAX_NODES} tópicos por roadmap.")
    if sum(len(topic_items(t)) for s in body.sections for t in s.topics) > MAX_ITEMS:
        raise HTTPException(422, ITEMS_LIMIT)
    ids = {k: f"{rid}-{suffix}" for k, (suffix, _) in NEW_DAY_TYPES.items()}
    types = {
        ids[k]: {"id": ids[k], "kind": k, "name": name, "topics_per_day": None,
                 "schedule": body.schedules.get(k, "").strip()}
        for k, (_, name) in NEW_DAY_TYPES.items()
    }
    goals = engine.build_goals(
        {"day_type_id": ids[k], "day_class": cls, "valid_from": body.start_date, "minutes": minutes}
        for k, g in body.goals.items() for cls, minutes in g.model_dump().items()
    )
    plan = engine.Plan(start=body.start_date, end=body.end_date, default_day_type_id=ids["work_college"],
                       day_types=types, goals=goals)
    drafts = [DraftPeriodIn(day_type_id=ids[p.kind], start_date=p.start_date, end_date=p.end_date, label=p.label)
              for p in body.periods]
    return replace(plan, periods=draft_periods(plan, drafts))


@app.post("/api/roadmaps/preview", responses=errors(422, 503))
def preview_new_roadmap(body: NewDraftIn):
    """Prévia "Como vai ficar" da tela "Novo roadmap", sem gravar nada. Com tópicos, a previsão
    usa o mesmo cálculo da lista de roadmaps (as horas dos itens); sem tópicos, não há previsão."""
    with get_conn() as conn:
        t = today(load_roadmap(conn)["timezone"])
        studied = studied_by_day(conn)
    plan = new_plan("novo", body)
    nodes = new_nodes(body)
    finish = engine.project(nodes, plan, studied, t)[1] if nodes else None
    return {
        "start_date": plan.start.isoformat(),
        "end_date": plan.end.isoformat(),
        "end_auto": False,
        "today": t.isoformat(),
        "totals": engine.totals(plan),
        "segments": engine.segments(plan),
        "topics_total": len(nodes),
        "hours_total": round(sum(it["hours"] for n in nodes for it in n["items"]), 2),
        "projected_finish": finish,
        "pace": engine.pace(finish, plan.end) if nodes else None,
        "days_late": max((date.fromisoformat(finish) - plan.end).days, 0) if finish else None,
    }


def new_nodes(body: NewDraftIn) -> list[dict]:
    """Os tópicos do rascunho no formato do motor, na ordem das trilhas (a ordem de estudo)."""
    return [
        {"id": f"n{i}", "items": [{"id": f"i{i}-{j}", "hours": it.hours, "status": "pending"}
                                  for j, it in enumerate(topic_items(t))]}
        for i, t in enumerate(t for s in body.sections for t in s.topics)
    ]


@app.post("/api/roadmaps", status_code=201, responses=errors(422))
def create_roadmap(body: NewRoadmapIn):
    """Cria um roadmap pausado, com as trilhas, os tópicos e os materiais do rascunho: o ativo não
    muda ("Tornar ativo" é o PUT /api/roadmaps/active). O fuso vem do roadmap ativo."""
    title = body.title.strip()
    if not title:
        raise HTTPException(422, TITLE_REQUIRED)
    rid = f"r-{secrets.token_hex(6)}"
    plan = new_plan(rid, body)
    with get_conn() as conn:
        # Dois "Gerar timeline" juntos não passam do teto: a trava da tabela (e não das linhas) faz o
        # segundo esperar o primeiro terminar e contar o roadmap que ele criou.
        conn.execute("LOCK TABLE roadmaps IN SHARE ROW EXCLUSIVE MODE")
        rows = conn.execute("SELECT id, active, timezone FROM roadmaps ORDER BY id").fetchall()
        if len(rows) >= MAX_ROADMAPS:
            raise HTTPException(422, f"No máximo {MAX_ROADMAPS} roadmaps")
        tz = next((r["timezone"] for r in rows if r["active"]), EXAMPLE_TZ)
        conn.execute(
            """INSERT INTO roadmaps (id, title, objective, start_date, end_date, timezone, default_day_type_id,
                                   session_min)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
            (rid, title, body.objective.strip(), plan.start, plan.end, tz, plan.default_day_type_id,
             body.session_min),
        )
        for dt in plan.day_types.values():
            conn.execute(
                "INSERT INTO day_types (id, roadmap_id, kind, name, schedule) VALUES (%s, %s, %s, %s, %s)",
                (dt["id"], rid, dt["kind"], dt["name"], dt["schedule"]),
            )
        for (tid, cls), history in plan.goals.items():
            for valid_from, minutes in history:
                conn.execute(
                    "INSERT INTO day_type_goals (day_type_id, day_class, valid_from, minutes) VALUES (%s, %s, %s, %s)",
                    (tid, cls, valid_from, minutes),
                )
        write_periods(conn, rid, [], plan.periods)
        write_new_content(conn, rid, body.sections)
        row = conn.execute(f"SELECT {ROADMAP_COLS} FROM roadmaps WHERE id = %s", (rid,)).fetchone()
        return roadmap_out(conn, row, studied_by_day(conn))


# ---------------------------------------------------------------- trilhas, tópicos e materiais (MOL-92 PR C)
#
# Operam no roadmap ativo. Cada mudança é salva na hora e devolve as trilhas como ficaram
# (sections_out). Remover trilha ou tópico apaga os tópicos e os itens; progresso e sessões ficam
# no banco, então o streak e o total estudado não mudam.

NO_SECTION = "Trilha não encontrada"
NO_NODE = "Tópico não encontrado"
CONTENT_CHANGED = 'O roadmap ativo mudou em outra aba. Feche e abra "Editar roadmap" de novo.'
MATERIALS_CHANGED = "Os materiais mudaram em outra aba. A lista foi atualizada: confira e faça a mudança de novo."
WRONG_ORDER = "A nova ordem precisa ter cada id da lista uma vez, sem faltar nem sobrar"


def new_id(prefix: str) -> str:
    return f"{prefix}-{secrets.token_hex(6)}"


def material_out(m: MaterialIn) -> dict:
    return {"kind": m.kind, "title": m.title, "url": m.url or None}


def write_new_content(conn, rid: str, sections: list[NewSectionIn]) -> None:
    """Trilhas, tópicos (com os itens deles) e materiais do roadmap novo. A posição dos tópicos é
    a ordem de estudo: trilha por trilha, na ordem da tela."""
    npos = 0
    for spos, s in enumerate(sections):
        sid = new_id("s")
        conn.execute(
            """INSERT INTO sections (id, title, subtitle, position, materials, roadmap_id)
               VALUES (%s, %s, '', %s, %s, %s)""",
            (sid, s.title, spos, Jsonb([material_out(m) for m in s.materials]), rid),
        )
        for topic in s.topics:
            insert_node(conn, rid, sid, topic_title(topic), npos, topic_items(topic))
            npos += 1


def insert_node(conn, rid: str, section_id: str, title: str, position: int,
                items: list[ItemIn] | None = None) -> None:
    """Tópico novo com os itens dele; sem itens, 1 item de 1 h com o mesmo nome."""
    nid = new_id("n")
    conn.execute(
        """INSERT INTO nodes (id, section_id, title, description, materials, position, roadmap_id)
           VALUES (%s, %s, %s, '', '[]'::jsonb, %s, %s)""",
        (nid, section_id, title, position, rid),
    )
    insert_items(conn, rid, nid, items or [ItemIn(title=title)], 0)


def insert_items(conn, rid: str, node_id: str, items: list[ItemIn], first: int) -> None:
    for pos, it in enumerate(items, first):
        conn.execute(
            """INSERT INTO items (id, node_id, title, hours, position, roadmap_id, source_url)
               VALUES (%s, %s, %s, %s, %s, %s, %s)""",
            (new_id("i"), node_id, it.title, it.hours, pos, rid, it.url or None),
        )


# #63: tempo máximo de espera nas gravações do Editar roadmap e das sessões de estudo.
LOCK_TIMEOUT = "5s"
STATEMENT_TIMEOUT = "10s"


def limit_waits(conn) -> None:
    """Limita a espera só nesta transação (SET LOCAL). Passou do limite: ela volta inteira e dá 503 (db_busy)."""
    conn.execute(
        "SELECT set_config('lock_timeout', %s, true), set_config('statement_timeout', %s, true)",
        (LOCK_TIMEOUT, STATEMENT_TIMEOUT),
    )


def edit_roadmap(conn) -> str:
    """O roadmap ativo, travado até o fim da transação: duas abas editando entram uma de cada vez,
    e limites e posições são conferidos sobre o resultado da outra. A primeira edição que dá certo
    tira o roadmap do sync do seed (seed_sync = false): um restart não desfaz a edição.
    Quem espera a trava desiste depois de LOCK_TIMEOUT e cada comando depois de STATEMENT_TIMEOUT:
    a transação volta inteira e a rota responde 503 (db_busy)."""
    limit_waits(conn)
    rid = load_roadmap(conn)["id"]
    row = conn.execute(
        "UPDATE roadmaps SET seed_sync = false WHERE id = %s AND active RETURNING id", (rid,)
    ).fetchone()
    if row is None:
        raise HTTPException(409, CONTENT_CHANGED)
    return rid


def check_limits(conn, rid: str, sections: int = 0, nodes: int = 0, items: int | None = None) -> None:
    """Trilhas, tópicos e itens a mais não passam dos limites (422). Sem `items`, cada tópico novo
    traz 1 item."""
    reason = limit_reason(conn, rid, sections, nodes, nodes if items is None else items)
    if reason:
        raise HTTPException(422, reason)


def limit_reason(conn, rid: str, sections: int, nodes: int, items: int) -> str | None:
    """O motivo de passar do limite, ou None se cabe."""
    n = conn.execute(
        """SELECT (SELECT count(*) FROM sections WHERE roadmap_id = %(r)s) AS s,
                  (SELECT count(*) FROM nodes WHERE roadmap_id = %(r)s) AS n,
                  (SELECT count(*) FROM items WHERE roadmap_id = %(r)s) AS i""",
        {"r": rid},
    ).fetchone()
    if n["s"] + sections > MAX_SECTIONS:
        return f"Limite de {MAX_SECTIONS} trilhas por roadmap."
    if n["n"] + nodes > MAX_NODES:
        return f"Limite de {MAX_NODES} tópicos por roadmap."
    if n["i"] + items > MAX_ITEMS:
        return ITEMS_LIMIT
    return None


def check_section(conn, rid: str, section_id: str, status: int = 404) -> None:
    if not conn.execute("SELECT 1 FROM sections WHERE id = %s AND roadmap_id = %s", (section_id, rid)).fetchone():
        raise HTTPException(status, NO_SECTION)


def check_order(current: list[str], wanted: list[str]) -> None:
    """Reordenar recebe a lista completa: falta, sobra, repetido ou id de outro roadmap dá 422."""
    if len(wanted) != len(set(wanted)) or set(wanted) != set(current):
        raise HTTPException(422, WRONG_ORDER)


def sections_out(conn, rid: str) -> dict:
    """As trilhas do roadmap, na ordem, com os tópicos (na ordem de estudo), as horas e os itens com
    progresso de cada tópico (status diferente de pendente ou com sessão), e os materiais."""
    sections = conn.execute(
        "SELECT id, title, materials FROM sections WHERE roadmap_id = %s ORDER BY position, id", (rid,)
    ).fetchall()
    nodes = conn.execute(
        """SELECT n.id, n.section_id, n.title, count(i.id) AS items, COALESCE(sum(i.hours), 0) AS hours,
                  count(i.id) FILTER (WHERE COALESCE(p.status, 'pending') <> 'pending'
                                         OR s.item_id IS NOT NULL) AS with_progress,
                  COALESCE(sum(s.m), 0) AS studied_min
           FROM nodes n
           LEFT JOIN items i ON i.node_id = n.id AND i.roadmap_id = n.roadmap_id
           LEFT JOIN progress p ON p.item_id = i.id
           LEFT JOIN (SELECT item_id, sum(minutes) AS m FROM sessions
                      WHERE roadmap_id = %(r)s AND item_id IS NOT NULL GROUP BY item_id) s ON s.item_id = i.id
           WHERE n.roadmap_id = %(r)s
           GROUP BY n.id ORDER BY n.position, n.id""",
        {"r": rid},
    ).fetchall()
    out = {s["id"]: {"id": s["id"], "title": s["title"], "materials": s["materials"], "nodes": []} for s in sections}
    for n in nodes:
        # #51: studied_min é o tempo estudado nos itens do tópico, para o diálogo de remover.
        out[n["section_id"]]["nodes"].append({
            "id": n["id"], "title": n["title"], "items": n["items"], "hours": float(n["hours"]),
            "with_progress": n["with_progress"], "studied_min": int(n["studied_min"]),
        })
    return {
        "sections": list(out.values()),
        "totals": {
            "sections": len(out),
            "nodes": len(nodes),
            "items": sum(n["items"] for n in nodes),
            "hours": round(sum(float(n["hours"]) for n in nodes), 1),
        },
    }


class SectionIn(BaseModel):
    title: Name


class OrderIn(BaseModel):
    ids: list[Annotated[str, Field(max_length=100)]] = Field(max_length=MAX_NODES)


class NodeIn(BaseModel):
    section_id: str = Field(max_length=100)
    title: Name


class NodeEditIn(BaseModel):
    """Renomear e/ou mover para outra trilha."""
    title: OptionalName = None
    section_id: str | None = Field(default=None, max_length=100)


class MaterialsIn(BaseModel):
    materials: list[MaterialIn] = Field(max_length=MAX_MATERIALS)
    # A lista que a tela tinha antes da mudança: se o banco estiver diferente (outra aba gravou), 409.
    expected: list[MaterialIn] = Field(max_length=MAX_MATERIALS)


class MaterialMoveIn(BaseModel):
    """Mover o material `index` da trilha `from_section_id` para o fim de `to_section_id`, já com o
    nome, o tipo e o link de `material`. As duas listas esperadas vêm da tela."""
    from_section_id: str = Field(max_length=100)
    index: int = Field(ge=0, lt=MAX_MATERIALS)
    to_section_id: str = Field(max_length=100)
    material: MaterialIn
    from_expected: list[MaterialIn] = Field(max_length=MAX_MATERIALS)
    to_expected: list[MaterialIn] = Field(max_length=MAX_MATERIALS)


@app.get("/api/sections", responses=errors(503))
def list_sections():
    with get_conn() as conn:
        return sections_out(conn, load_roadmap(conn)["id"])


@app.post("/api/sections", status_code=201, responses=errors(409, 422, 503))
def add_section(body: SectionIn):
    """Trilha nova, vazia, no fim da lista."""
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        check_limits(conn, rid, sections=1)
        conn.execute(
            """INSERT INTO sections (id, title, subtitle, position, roadmap_id) VALUES (%(id)s, %(t)s, '',
                   (SELECT COALESCE(max(position), -1) + 1 FROM sections WHERE roadmap_id = %(r)s), %(r)s)""",
            {"id": new_id("s"), "t": body.title, "r": rid},
        )
        return sections_out(conn, rid)


@app.put("/api/sections/order", responses=errors(409, 422, 503))
def order_sections(body: OrderIn):
    """Ordem das trilhas na tela. A ordem de estudo dos tópicos não muda."""
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        current = [r["id"] for r in conn.execute("SELECT id FROM sections WHERE roadmap_id = %s", (rid,))]
        check_order(current, body.ids)
        for pos, sid in enumerate(body.ids):
            conn.execute("UPDATE sections SET position = %s WHERE id = %s AND roadmap_id = %s", (pos, sid, rid))
        return sections_out(conn, rid)


@app.put("/api/sections/{section_id}", responses=errors(404, 409, 422, 503))
def rename_section(section_id: str, body: SectionIn):
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        row = conn.execute(
            "UPDATE sections SET title = %s WHERE id = %s AND roadmap_id = %s RETURNING id",
            (body.title, section_id, rid),
        ).fetchone()
        if row is None:
            raise HTTPException(404, NO_SECTION)
        return sections_out(conn, rid)


@app.delete("/api/sections/{section_id}", responses=errors(404, 409, 503))
def delete_section(section_id: str):
    """Remove a trilha com os tópicos, os itens e os materiais dela."""
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        check_section(conn, rid, section_id)
        check_open_sessions(conn, rid, section_id=section_id)
        conn.execute(
            """DELETE FROM items WHERE roadmap_id = %(r)s
               AND node_id IN (SELECT id FROM nodes WHERE roadmap_id = %(r)s AND section_id = %(s)s)""",
            {"r": rid, "s": section_id},
        )
        conn.execute("DELETE FROM nodes WHERE roadmap_id = %s AND section_id = %s", (rid, section_id))
        conn.execute("DELETE FROM sections WHERE roadmap_id = %s AND id = %s", (rid, section_id))
        return sections_out(conn, rid)


SET_MATERIALS = "UPDATE sections SET materials = %s WHERE id = %s AND roadmap_id = %s"


def stored_material(m) -> dict | None:
    """Material como está no banco, no mesmo formato de material_out, para comparar com a tela. O
    título passa pelo mesmo _strip_name do `expected`: um material gravado antes do B4 com U+FEFF nas
    pontas não dá 409 para sempre."""
    if not isinstance(m, dict):
        return None
    title = m.get("title")
    return {"kind": m.get("kind"), "title": _strip_name(title) if isinstance(title, str) else title,
            "url": m.get("url") or None}


def locked_materials(conn, rid: str, section_ids: list[str]) -> dict[str, list]:
    """Materiais das trilhas pedidas, travadas até o fim da transação. Trilha de outro roadmap: 404."""
    rows = conn.execute(
        "SELECT id, materials FROM sections WHERE roadmap_id = %s AND id = ANY(%s) FOR UPDATE",
        (rid, section_ids),
    ).fetchall()
    found = {r["id"]: r["materials"] for r in rows}
    if any(sid not in found for sid in section_ids):
        raise HTTPException(404, NO_SECTION)
    return found


def check_expected(conn, rid: str, current: list, expected: list[MaterialIn]) -> None:
    """A tela partiu de uma lista velha (outra aba gravou antes): 409 sem gravar nada, com as trilhas
    como estão agora, para a tela mostrar a lista atual."""
    if [stored_material(m) for m in current] != [material_out(m) for m in expected]:
        raise HTTPException(409, {"message": MATERIALS_CHANGED, "sections": sections_out(conn, rid)["sections"]})


@app.put("/api/sections/{section_id}/materials", responses=errors(404, 409, 422, 503))
def put_materials(section_id: str, body: MaterialsIn):
    """A lista inteira de materiais da trilha (adicionar, editar e remover mandam a lista nova), com a
    lista que a tela tinha em `expected`."""
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        current = locked_materials(conn, rid, [section_id])[section_id]
        check_expected(conn, rid, current, body.expected)
        conn.execute(
            SET_MATERIALS,
            (Jsonb([material_out(m) for m in body.materials]), section_id, rid),
        )
        return sections_out(conn, rid)


@app.put("/api/materials/move", responses=errors(404, 409, 422, 503))
def move_material(body: MaterialMoveIn):
    """Troca a trilha de um material numa transação só: sai da origem e entra no fim do destino
    juntos. Se algo falhar, nada muda, e o material nunca fica nas duas trilhas."""
    if body.from_section_id == body.to_section_id:
        raise HTTPException(422, "Para mudar o material na mesma trilha, salve a lista da trilha")
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        found = locked_materials(conn, rid, [body.from_section_id, body.to_section_id])
        source, target = found[body.from_section_id], found[body.to_section_id]
        check_expected(conn, rid, source, body.from_expected)
        check_expected(conn, rid, target, body.to_expected)
        if body.index >= len(source):
            raise HTTPException(422, "Material não encontrado na trilha de origem")
        if len(target) >= MAX_MATERIALS:
            raise HTTPException(422, f"Limite de {MAX_MATERIALS} materiais por trilha.")
        conn.execute(
            SET_MATERIALS,
            (Jsonb([m for i, m in enumerate(source) if i != body.index]), body.from_section_id, rid),
        )
        conn.execute(
            SET_MATERIALS,
            (Jsonb([*target, material_out(body.material)]), body.to_section_id, rid),
        )
        return sections_out(conn, rid)


@app.put("/api/sections/{section_id}/nodes/order", responses=errors(404, 409, 422, 503))
def order_nodes(section_id: str, body: OrderIn):
    """Nova ordem dos tópicos da trilha. Os tópicos trocam de lugar entre si, nas posições que a
    trilha já ocupava na ordem de estudo: os tópicos das outras trilhas não mudam de lugar."""
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        check_section(conn, rid, section_id)
        # Posições sem repetição (o seed antigo podia repetir), na mesma ordem de antes.
        conn.execute(
            """UPDATE nodes n SET position = o.pos FROM (
                   SELECT id, row_number() OVER (ORDER BY position, id) - 1 AS pos FROM nodes WHERE roadmap_id = %(r)s
               ) o WHERE n.id = o.id AND n.roadmap_id = %(r)s""",
            {"r": rid},
        )
        rows = conn.execute(
            "SELECT id, position FROM nodes WHERE roadmap_id = %s AND section_id = %s ORDER BY position",
            (rid, section_id),
        ).fetchall()
        check_order([r["id"] for r in rows], body.ids)
        for r, nid in zip(rows, body.ids):
            conn.execute("UPDATE nodes SET position = %s WHERE id = %s AND roadmap_id = %s", (r["position"], nid, rid))
        return sections_out(conn, rid)


@app.post("/api/nodes", status_code=201, responses=errors(409, 422, 503))
def add_node(body: NodeIn):
    """Tópico novo no fim da ordem de estudo, com 1 item de 1 h com o mesmo nome."""
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        check_section(conn, rid, body.section_id, 422)
        check_limits(conn, rid, nodes=1)
        last = conn.execute(
            "SELECT COALESCE(max(position), -1) AS p FROM nodes WHERE roadmap_id = %s", (rid,)
        ).fetchone()["p"]
        insert_node(conn, rid, body.section_id, body.title, last + 1)
        return sections_out(conn, rid)


@app.put("/api/nodes/{node_id}", responses=errors(404, 409, 422, 503))
def edit_node(node_id: str, body: NodeEditIn):
    """Renomeia e/ou move o tópico para outra trilha. Mover mantém o lugar na ordem de estudo."""
    if body.title is None and body.section_id is None:
        raise HTTPException(422, "Informe o nome novo ou a trilha de destino")
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        node = conn.execute(
            "SELECT id FROM nodes WHERE id = %s AND roadmap_id = %s", (node_id, rid)
        ).fetchone()
        if node is None:
            raise HTTPException(404, NO_NODE)
        if body.section_id is not None:
            check_section(conn, rid, body.section_id, 422)
            conn.execute("UPDATE nodes SET section_id = %s WHERE id = %s AND roadmap_id = %s",
                         (body.section_id, node_id, rid))
        if body.title is not None:
            # Como no desenho: o item criado junto com o tópico fica com o nome antigo.
            conn.execute("UPDATE nodes SET title = %s WHERE id = %s AND roadmap_id = %s", (body.title, node_id, rid))
        return sections_out(conn, rid)


@app.delete("/api/nodes/{node_id}", responses=errors(404, 409, 503))
def delete_node(node_id: str):
    """Remove o tópico e os itens dele. Progresso e sessões ficam."""
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        check_open_sessions(conn, rid, node_id=node_id)
        conn.execute("DELETE FROM items WHERE node_id = %s AND roadmap_id = %s", (node_id, rid))
        if conn.execute(
            "DELETE FROM nodes WHERE id = %s AND roadmap_id = %s RETURNING id", (node_id, rid)
        ).fetchone() is None:
            raise HTTPException(404, NO_NODE)
        return sections_out(conn, rid)


# ---------------------------------------------------------------- itens e horas (#51, PR 1)
#
# Tela "Conteúdo e ordem": a fila de estudo (tópicos na ordem de estudo, com os itens). Criar,
# renomear, mudar horas e link e remover item. Cada mudança é salva na hora e devolve a fila como
# ficou (queue_out). Item com sessão aberta no timer (#57) não muda de horas nem sai (409).

ITEM_HOURS_MIN = 0.5
ITEM_HOURS_MAX = 99
HOURS_RULE = "Use um valor entre 0,5 e 99 h."
ITEM_LOCKED = "Este item tem uma sessão de estudo aberta. Termine a sessão para mudar as horas ou remover o item."
ITEM_CONFIRM = "Este item já tem tempo estudado. Confirme para remover o item e esse tempo do progresso."
LAST_ITEM = "O tópico precisa de pelo menos 1 item. Para tirar tudo, remova o tópico em Editar roadmap."
NOTHING_TO_CHANGE = "Informe o nome, as horas ou o link"


def _hours_number(value):
    """Horas só como número (nada de texto, booleano ou infinito): o erro sai em português."""
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise PydanticCustomError("invalid_hours", HOURS_RULE)
    if isinstance(value, int):
        # Inteiro enorme não cabe num float: fora de 0,5 a 99 a regra de mínimo e máximo responde.
        return float(max(-1000, min(value, 1000)))
    if not math.isfinite(value):
        raise PydanticCustomError("invalid_hours", HOURS_RULE)
    return value


def _item_hours(value: float | None) -> float | None:
    """De 0,5 a 99 h, de meia em meia hora, com a mesma frase que a tela mostra."""
    if value is None:
        return None
    if value < ITEM_HOURS_MIN:
        raise PydanticCustomError("hours_min", "O mínimo é 0,5 h.")
    if value > ITEM_HOURS_MAX:
        raise PydanticCustomError("hours_max", "O máximo é 99 h.")
    if value * 2 != int(value * 2):
        raise PydanticCustomError("hours_step", "Use horas de meia em meia: 1 ou 1,5.")
    return value


ItemHours = Annotated[float | None, BeforeValidator(_hours_number), AfterValidator(_item_hours)]
ItemLink = Annotated[str, BeforeValidator(lambda v: "" if v is None else v), LINK_SCHEMA,
                     AfterValidator(_https_link)]


class NewItemIn(BaseModel):
    """Item novo no fim do tópico: nasce com 1 h e sem link, se a tela não mandar outros."""
    node_id: str = Field(max_length=100)
    title: Name
    hours: ItemHours = NEW_TOPIC_HOURS
    url: ItemLink = ""


class ItemEditIn(BaseModel):
    """Renomear, mudar as horas e/ou o link. Link vazio ou null tira o link."""
    title: OptionalName = None
    hours: ItemHours = None
    url: ItemLink = ""


def queue_out(conn, rid: str) -> dict:
    """A fila de estudo do roadmap: trilhas, tópicos na ordem de estudo e os itens de cada tópico com
    status, tempo estudado (minutos e sessões) e se têm sessão aberta no timer (`locked`)."""
    sections = conn.execute(
        "SELECT id, title FROM sections WHERE roadmap_id = %s ORDER BY position, id", (rid,)
    ).fetchall()
    nodes = conn.execute(
        "SELECT id, section_id, title FROM nodes WHERE roadmap_id = %s ORDER BY position, id", (rid,)
    ).fetchall()
    items = conn.execute(
        """SELECT i.id, i.node_id, i.title, i.hours, i.source_url, COALESCE(p.status, 'pending') AS status,
                  COALESCE(s.m, 0) AS studied_min, COALESCE(s.n, 0) AS sessions,
                  EXISTS (SELECT 1 FROM open_sessions o WHERE o.item_id = i.id AND o.roadmap_id = i.roadmap_id
                          AND o.updated_at > %(since)s) AS locked
           FROM items i
           LEFT JOIN progress p ON p.item_id = i.id
           LEFT JOIN (SELECT item_id, sum(minutes) AS m, count(*) AS n FROM sessions
                      WHERE roadmap_id = %(r)s AND item_id IS NOT NULL GROUP BY item_id) s ON s.item_id = i.id
           WHERE i.roadmap_id = %(r)s ORDER BY i.node_id, i.position, i.id""",
        {"r": rid, "since": clock() - OPEN_SESSION_TTL},
    ).fetchall()
    by_node: dict[str, list] = {}
    for it in items:
        by_node.setdefault(it["node_id"], []).append({
            "id": it["id"], "title": it["title"], "hours": float(it["hours"]), "url": it["source_url"] or None,
            "status": it["status"], "studied_min": int(it["studied_min"]), "sessions": int(it["sessions"]),
            "locked": it["locked"],
        })
    out_nodes = [{"id": n["id"], "section_id": n["section_id"], "title": n["title"], "items": by_node.get(n["id"], [])}
                 for n in nodes]
    all_items = [it for n in out_nodes for it in n["items"]]
    return {
        "sections": [{"id": s["id"], "title": s["title"]} for s in sections],
        "nodes": out_nodes,
        "totals": {
            "nodes": len(out_nodes),
            "items": len(all_items),
            "hours": round(sum(it["hours"] for it in all_items), 1),
        },
    }


def edit_item_row(conn, rid: str, item_id: str) -> dict:
    """O item do roadmap ativo, com status e tempo estudado. De outro roadmap ou inexistente: 404."""
    row = conn.execute(
        """SELECT i.id, i.node_id, i.hours, COALESCE(p.status, 'pending') AS status,
                  (SELECT COALESCE(sum(minutes), 0) FROM sessions s
                   WHERE s.item_id = i.id AND s.roadmap_id = i.roadmap_id) AS studied_min
           FROM items i LEFT JOIN progress p ON p.item_id = i.id
           WHERE i.id = %s AND i.roadmap_id = %s""",
        (item_id, rid),
    ).fetchone()
    if row is None:
        raise HTTPException(404, ITEM_NOT_FOUND)
    return row


def check_item_open_session(conn, rid: str, item_id: str, message: str = ITEM_LOCKED) -> None:
    """409 se o item tem sessão aberta e ainda válida (#57). Nada é gravado: a transação volta."""
    if conn.execute(
        "SELECT 1 FROM open_sessions WHERE roadmap_id = %s AND item_id = %s AND updated_at > %s LIMIT 1",
        (rid, item_id, clock() - OPEN_SESSION_TTL),
    ).fetchone():
        raise HTTPException(409, {"message": message, "reason": "open_session"})


def hours_status(item: dict, hours: float) -> str | None:
    """O status novo depois de mudar as horas, ou None se não muda. Horas iguais ou abaixo do que já
    foi estudado concluem o item (sem apagar minutos). Voltar a subir acima do estudado reabre o item
    que estava concluído por causa das horas."""
    studied = item["studied_min"]
    if not studied:
        return None
    new_min, old_min = engine.estimate_min(hours), engine.estimate_min(item["hours"])
    if new_min <= studied and item["status"] not in ("done", "skipped"):
        return "done"
    if item["status"] == "done" and old_min <= studied < new_min:
        return "in_progress"
    return None


@app.get("/api/queue", responses=errors(503))
def get_queue():
    with get_conn() as conn:
        return queue_out(conn, load_roadmap(conn)["id"])


@app.post("/api/items", status_code=201, responses=errors(409, 422, 503))
def add_item(body: NewItemIn):
    """Item novo no fim do tópico."""
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        if not conn.execute(NODE_IN_ROADMAP, (body.node_id, rid)).fetchone():
            raise HTTPException(422, NO_NODE)
        check_limits(conn, rid, items=1)
        last = conn.execute(
            "SELECT COALESCE(max(position), -1) AS p FROM items WHERE node_id = %s AND roadmap_id = %s",
            (body.node_id, rid),
        ).fetchone()["p"]
        hours = NEW_TOPIC_HOURS if body.hours is None else body.hours
        insert_items(conn, rid, body.node_id, [ItemIn(title=body.title, hours=hours, url=body.url)], last + 1)
        return queue_out(conn, rid)


@app.put("/api/items/{item_id}", responses=errors(404, 409, 422, 503))
def edit_item(item_id: str, body: ItemEditIn):
    """Renomeia, muda as horas e/ou o link. Progresso e sessões continuam ligados ao item. Com sessão
    aberta no timer, nome e link mudam, mas as horas não (409)."""
    sent = body.model_fields_set
    if body.title is None and body.hours is None and "url" not in sent:
        raise HTTPException(422, NOTHING_TO_CHANGE)
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        item = edit_item_row(conn, rid, item_id)
        if body.hours is not None and body.hours != item["hours"]:
            check_item_open_session(conn, rid, item_id)
            conn.execute("UPDATE items SET hours = %s WHERE id = %s AND roadmap_id = %s", (body.hours, item_id, rid))
            status = hours_status(item, body.hours)
            if status:
                set_item_status(conn, rid, item_id, status)
        if body.title is not None:
            conn.execute("UPDATE items SET title = %s WHERE id = %s AND roadmap_id = %s", (body.title, item_id, rid))
        if "url" in sent:
            conn.execute("UPDATE items SET source_url = %s WHERE id = %s AND roadmap_id = %s",
                         (body.url or None, item_id, rid))
        return queue_out(conn, rid)


CONFIRM_RULE = "O confirm aceita só true ou false."


def _confirm(value: object, parse: Callable[[object], bool]) -> bool:
    try:
        return parse(value)
    except ValidationError:
        raise PydanticCustomError("invalid_confirm", CONFIRM_RULE) from None


@app.delete("/api/items/{item_id}", responses=errors(404, 409, 422, 503))
def delete_item(item_id: str, confirm: Annotated[bool, WrapValidator(_confirm)] = False):
    """Remove o item e o progresso dele. As sessões ficam: os minutos dos dias passados continuam
    contando para a meta do dia, a sequência e os shields. Item com tempo estudado só sai com
    `confirm=true` (a tela pergunta antes)."""
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        item = edit_item_row(conn, rid, item_id)
        check_item_open_session(conn, rid, item_id)
        siblings = conn.execute(
            "SELECT count(*) AS n FROM items WHERE node_id = %s AND roadmap_id = %s", (item["node_id"], rid)
        ).fetchone()["n"]
        if siblings <= 1:
            raise HTTPException(422, LAST_ITEM)
        if item["studied_min"] and not confirm:
            raise HTTPException(409, {"message": ITEM_CONFIRM, "reason": "confirm",
                                      "studied_min": int(item["studied_min"])})
        conn.execute("DELETE FROM progress WHERE item_id = %s AND roadmap_id = %s", (item_id, rid))
        conn.execute("DELETE FROM items WHERE id = %s AND roadmap_id = %s", (item_id, rid))
        return queue_out(conn, rid)


# ---------------------------------------------------------------- ordem (#51, PR 2)
#
# A fila de estudo é a ordem dos tópicos (nodes.position, no roadmap todo) e, dentro de cada tópico, a
# ordem dos itens (items.position). A agenda e a previsão leem essas posições, então mudar a ordem
# muda os próximos dias; os dias passados vêm das sessões salvas e não mudam. Cada rota move uma coisa
# para uma posição e devolve a fila como ficou. Mover um tópico de trilha continua no PUT /api/nodes/{id}
# e não muda a posição dele na fila.

POSITION_RULE = "Escolha uma posição que exista na fila."
ITEM_LOCKED_MOVE = ("Este item está com uma sessão aberta no timer. Termine ou cancele a sessão para mudar "
                    "a ordem dele.")
ONLY_ITEM = ("Este é o único item do tópico, e o tópico precisa de pelo menos 1 item. Adicione outro item "
             "antes de mover este.")
MAX_POSITION = 10_000


def _position(value):
    """Posição na lista, de 0 em diante, só como número inteiro: o erro sai em português, sem ecoar."""
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= MAX_POSITION:
        raise PydanticCustomError("invalid_position", POSITION_RULE)
    return value


def _node_ref(value):
    if not isinstance(value, str) or not 0 < len(value) <= 100:
        raise PydanticCustomError("invalid_node", NO_NODE)
    return value


Position = Annotated[int, BeforeValidator(_position)]
NodeRef = Annotated[str, BeforeValidator(_node_ref)]


class NodePositionIn(BaseModel):
    """Lugar novo do tópico na fila de estudo: 0 é o primeiro."""
    index: Position


class ItemPositionIn(BaseModel):
    """Tópico de destino (o mesmo ou outro) e o lugar do item nele, contado sem o próprio item. Sem
    `index`, o item entra no fim do tópico."""
    node_id: NodeRef
    index: Position | None = None


def check_position(index: int, size: int) -> None:
    if index >= size:
        raise HTTPException(422, POSITION_RULE)


RENUMBER = {
    "nodes": """UPDATE nodes t SET position = o.pos - 1 FROM unnest(%s::text[]) WITH ORDINALITY AS o(id, pos)
                WHERE t.id = o.id AND t.roadmap_id = %s""",
    "items": """UPDATE items t SET position = o.pos - 1 FROM unnest(%s::text[]) WITH ORDINALITY AS o(id, pos)
                WHERE t.id = o.id AND t.roadmap_id = %s""",
}


def renumber(conn, table: str, rid: str, ids: list[str]) -> None:
    """Grava as posições 0, 1, 2... na ordem de `ids`, em nodes ou items."""
    if ids:
        conn.execute(RENUMBER[table], (ids, rid))


@app.put("/api/nodes/{node_id}/position", responses=errors(404, 409, 422, 503))
def move_node(node_id: str, body: NodePositionIn):
    """Leva o tópico para o lugar `index` da fila de estudo. Os outros andam uma casa. Tópico com item
    em sessão aberta também se move: o item continua no tópico, e a sessão, ligada a ele."""
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        ids = [r["id"] for r in conn.execute(
            "SELECT id FROM nodes WHERE roadmap_id = %s ORDER BY position, id", (rid,)
        )]
        if node_id not in ids:
            raise HTTPException(404, NO_NODE)
        check_position(body.index, len(ids))
        ids.remove(node_id)
        ids.insert(body.index, node_id)
        renumber(conn, "nodes", rid, ids)
        return queue_out(conn, rid)


@app.put("/api/items/{item_id}/position", responses=errors(404, 409, 422, 503))
def move_item(item_id: str, body: ItemPositionIn):
    """Muda a ordem do item no tópico ou leva o item para outro tópico. Progresso e sessões continuam
    ligados ao item (pelo id); as sessões passam a mostrar o tópico novo. Item com sessão aberta não se
    move (409), mas os vizinhos passam por ele. O tópico de origem não fica vazio (422)."""
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        item = edit_item_row(conn, rid, item_id)
        check_item_open_session(conn, rid, item_id, ITEM_LOCKED_MOVE)
        if not conn.execute(NODE_IN_ROADMAP, (body.node_id, rid)).fetchone():
            raise HTTPException(422, NO_NODE)
        source = item["node_id"]
        target = [r["id"] for r in conn.execute(
            "SELECT id FROM items WHERE node_id = %s AND roadmap_id = %s AND id <> %s ORDER BY position, id",
            (body.node_id, rid, item_id),
        )]
        index = len(target) if body.index is None else body.index
        check_position(index, len(target) + 1)
        if body.node_id != source:
            rest = [r["id"] for r in conn.execute(
                "SELECT id FROM items WHERE node_id = %s AND roadmap_id = %s AND id <> %s ORDER BY position, id",
                (source, rid, item_id),
            )]
            if not rest:
                raise HTTPException(422, ONLY_ITEM)
            conn.execute("UPDATE items SET node_id = %s WHERE id = %s AND roadmap_id = %s",
                         (body.node_id, item_id, rid))
            conn.execute("UPDATE sessions SET node_id = %s WHERE item_id = %s AND roadmap_id = %s",
                         (body.node_id, item_id, rid))
            renumber(conn, "items", rid, rest)
        target.insert(index, item_id)
        renumber(conn, "items", rid, target)
        return queue_out(conn, rid)


# ---------------------------------------------------------------- importar roadmap (#47, PR D)
#
# O navegador lê o arquivo e manda o texto num JSON (nada de multipart, nada gravado em disco). O
# app não acessa nenhum site. Cada seção do arquivo vira um tópico e cada tópico do arquivo vira
# um item. parse e preview só leem; o apply grava tudo numa transação.

IMPORT_CHANGED = "O roadmap ativo mudou em outra aba. Volte ao passo 1 e importe de novo."


class ImportParseIn(BaseModel):
    kind: Literal["md", "text", "json"]
    filename: str = Field(default="", max_length=255)
    content: str
    # Aba "Link do roadmap.sh": o link só é guardado nos tópicos sem link próprio.
    source_url: Annotated[str, LINK_SCHEMA, AfterValidator(_roadmap_sh_link)] = ""


class ImportTargetIn(BaseModel):
    """Para onde vai a seção: tópico novo numa trilha que existe ("section"), trilha nova com o
    nome da seção ("new_section") ou os itens no fim de um tópico que existe ("node")."""
    type: Literal["section", "new_section", "node"]
    id: str = Field(default="", max_length=100)


class ImportSectionIn(BaseModel):
    title: Name
    target: ImportTargetIn
    items: list[ItemIn] = Field(min_length=1, max_length=importer.MAX_TOPICS_PER_SECTION)


class ImportIn(BaseModel):
    """Corpo da prévia e do apply: o roadmap ativo que o passo 3 mostrou e as seções escolhidas."""
    roadmap_id: str = Field(max_length=100)
    sections: list[ImportSectionIn] = Field(min_length=1, max_length=importer.MAX_SECTIONS)


def import_counts(conn, rid: str, body: ImportIn) -> dict:
    """Confere os destinos no roadmap `rid` (422 se a trilha ou o tópico não é dele) e conta o que
    entra: trilhas, tópicos e itens novos."""
    sections = {r["id"] for r in conn.execute("SELECT id FROM sections WHERE roadmap_id = %s", (rid,))}
    nodes = {r["id"] for r in conn.execute("SELECT id FROM nodes WHERE roadmap_id = %s", (rid,))}
    for s in body.sections:
        if s.target.type == "section" and s.target.id not in sections:
            raise HTTPException(422, NO_SECTION)
        if s.target.type == "node" and s.target.id not in nodes:
            raise HTTPException(422, NO_NODE)
    return {
        "sections": sum(s.target.type == "new_section" for s in body.sections),
        "nodes": sum(s.target.type != "node" for s in body.sections),
        "items": sum(len(s.items) for s in body.sections),
        "hours": round(sum(it.hours for s in body.sections for it in s.items), 2),
    }


@app.post("/api/import/parse", responses=errors(413, 422, 503))
def import_parse(body: ImportParseIn):
    """Lê o texto e devolve seções, tópicos, avisos, linhas ignoradas e sugestões de "Juntar" com
    trilhas e tópicos do roadmap ativo. Não grava nada."""
    try:
        out = importer.parse(body.kind, body.content)
    except importer.ImportFailed as e:
        raise HTTPException(422, str(e)) from None
    with get_conn() as conn:
        rid = load_roadmap(conn)["id"]
        tracks = conn.execute("SELECT id, title FROM sections WHERE roadmap_id = %s ORDER BY position, id",
                              (rid,)).fetchall()
        nodes = conn.execute("SELECT id, title, section_id FROM nodes WHERE roadmap_id = %s ORDER BY position, id",
                             (rid,)).fetchall()
    if body.source_url:
        for section in out["sections"]:
            for topic in section["topics"]:
                topic["url"] = topic["url"] or body.source_url
    out["roadmap_id"] = rid
    out["suggestions"] = importer.suggestions(out["sections"], tracks, nodes)
    return out


@app.post("/api/import/preview", responses=errors(409, 422, 503))
def import_preview(body: ImportIn):
    """Passo 3: o que entra e a previsão de término antes e depois, com o mesmo cálculo do card.
    Só leitura: não chama o edit_roadmap. Os tópicos novos entram depois dos que já existem; os
    itens juntados entram no fim do tópico."""
    with get_conn() as conn:
        roadmap = load_roadmap(conn)
        rid = roadmap["id"]
        if rid != body.roadmap_id:
            raise HTTPException(409, IMPORT_CHANGED)
        counts = import_counts(conn, rid, body)
        reason = limit_reason(conn, rid, counts["sections"], counts["nodes"], counts["items"])
        plan = load_plan(conn, roadmap)
        nodes = roadmap_rows(conn, rid)
        studied = studied_by_day(conn)
        logged = logged_by_item(item_minutes_by_day(conn, rid))
    t = today(roadmap["timezone"])
    _, before = engine.project(nodes, plan, studied, t, logged)
    by_id = {n["id"]: n for n in nodes}
    after = [{"id": n["id"], "items": list(n["items"])} for n in nodes]
    after_by_id = {n["id"]: n for n in after}
    for i, s in enumerate(body.sections):
        new_items = [{"id": f"import-{i}-{j}", "hours": it.hours, "status": "pending"} for j, it in enumerate(s.items)]
        if s.target.type == "node":
            after_by_id[s.target.id]["items"] += new_items
        else:
            after.append({"id": f"import-{i}", "items": new_items})
    _, finish = engine.project(after, plan, studied, t, logged)
    return {
        "roadmap_id": rid,
        "topics_new": counts["nodes"],
        "items_new": counts["items"],
        "hours_new": counts["hours"],
        "joined": [by_id[s.target.id]["title"] for s in body.sections if s.target.type == "node"],
        "end_date": plan.end.isoformat(),
        "finish_before": before,
        "projected_finish": finish,
        "pace": engine.pace(finish, plan.end),
        "limit": reason,
    }


@app.post("/api/import/apply", status_code=201, responses=errors(409, 422, 503))
def import_apply(body: ImportIn):
    """Grava no roadmap ativo, numa transação só (um erro no meio não grava nada). Os ids saem do
    servidor. Devolve as trilhas como ficaram."""
    with get_conn() as conn:
        rid = edit_roadmap(conn)
        if rid != body.roadmap_id:
            raise HTTPException(409, IMPORT_CHANGED)
        counts = import_counts(conn, rid, body)
        check_limits(conn, rid, sections=counts["sections"], nodes=counts["nodes"], items=counts["items"])
        spos = conn.execute("SELECT COALESCE(max(position), -1) AS p FROM sections WHERE roadmap_id = %s",
                            (rid,)).fetchone()["p"]
        npos = conn.execute("SELECT COALESCE(max(position), -1) AS p FROM nodes WHERE roadmap_id = %s",
                            (rid,)).fetchone()["p"]
        for s in body.sections:
            if s.target.type == "node":
                last = conn.execute(
                    "SELECT COALESCE(max(position), -1) AS p FROM items WHERE node_id = %s AND roadmap_id = %s",
                    (s.target.id, rid),
                ).fetchone()["p"]
                insert_items(conn, rid, s.target.id, s.items, last + 1)
                continue
            section_id = s.target.id
            if s.target.type == "new_section":
                spos += 1
                section_id = new_id("s")
                conn.execute(
                    "INSERT INTO sections (id, title, subtitle, position, roadmap_id) VALUES (%s, %s, '', %s, %s)",
                    (section_id, s.title, spos, rid),
                )
            npos += 1
            insert_node(conn, rid, section_id, s.title, npos, s.items)
        return sections_out(conn, rid)


# Front-end (build do Vite) servido pelo próprio FastAPI: um monólito, uma porta.
if STATIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
