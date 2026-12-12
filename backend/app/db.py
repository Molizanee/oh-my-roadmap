"""Camada de banco: Postgres via psycopg 3 + pool (MOL-82).

- A URL vem só da variável de ambiente DATABASE_URL (local, Supabase ou Neon). Nunca é
  impressa nem logada.
- `prepare_threshold=None` sempre: funciona igual em Postgres local, no pooler do Supabase
  (5432 e 6543) e no Neon pooled.
- Banco fora da máquina/compose exige sslmode=require (ou verify-ca/verify-full).
- No start, recusa subir com Postgres vazio se o SQLite antigo ainda guarda o progresso.
"""
import ipaddress
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

from . import seed
from .migrate import migrate

SECURE_SSLMODES = {"require", "verify-ca", "verify-full"}
CONN_KWARGS = {"prepare_threshold": None, "row_factory": dict_row}
# Arquivo do app antigo (volume roadmap-data). Só é lido, nunca alterado.
LEGACY_SQLITE_DEFAULT = "/data/roadmap.db"
EXAMPLE_TZ = "America/Sao_Paulo"  # mesmo default de roadmaps.timezone (migração 0002)

_pool: ConnectionPool | None = None


def database_url() -> str:
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError(
            "DATABASE_URL não definida. O app só usa Postgres: veja o README (local, Supabase ou Neon)."
        )
    check_database_url(url)
    return url


def check_database_url(url: str) -> None:
    """Valida a URL sem nunca incluir o valor dela na mensagem de erro."""
    try:
        params = conninfo_to_dict(url)
    except psycopg.ProgrammingError:
        raise RuntimeError("DATABASE_URL inválida (formato não reconhecido).") from None
    sslmode = params.get("sslmode")
    if not sslmode:
        raise RuntimeError("DATABASE_URL precisa dizer o sslmode (ex.: sslmode=require; disable só em banco local).")
    hosts = [h for h in str(params.get("host", "")).split(",") if h] or ["localhost"]
    if any(not _is_local_host(h) for h in hosts) and sslmode not in SECURE_SSLMODES:
        raise RuntimeError("Banco fora desta máquina exige sslmode=require, verify-ca ou verify-full.")


def _is_local_host(host: str) -> bool:
    """Local = socket Unix, IP de loopback/rede privada, ou nome sem ponto (serviço do compose,
    container, localhost). Qualquer nome com domínio (Supabase, Neon, etc.) é remoto."""
    if host.startswith("/"):
        return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return "." not in host
    return ip.is_loopback or ip.is_private


def open_pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            database_url(),
            open=False,
            min_size=1,
            max_size=5,
            check=ConnectionPool.check_connection,
            max_idle=300,
            max_lifetime=1800,
            reconnect_timeout=60,
            kwargs=CONN_KWARGS,
        )
        _pool.open(wait=True, timeout=30)
    return _pool


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


@contextmanager
def get_conn():
    """Uma transação por bloco: commit no fim, rollback se der erro."""
    with open_pool().connection() as conn:
        yield conn


def connect_direct() -> psycopg.Connection:
    """Conexão avulsa, fora do pool (scripts de linha de comando)."""
    return psycopg.connect(database_url(), **CONN_KWARGS)


def legacy_sqlite_path() -> Path:
    return Path(os.environ.get("LEGACY_SQLITE_PATH", LEGACY_SQLITE_DEFAULT))


def _legacy_user_rows(path: Path) -> int | None:
    """Linhas de progress + sessions no SQLite antigo (só leitura). None se não der para ler."""
    try:
        src = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        try:
            return sum(src.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in ("progress", "sessions"))
        finally:
            src.close()
    except sqlite3.Error:
        return None


def check_legacy_sqlite(conn) -> None:
    """Recusa subir com o Postgres vazio se o SQLite antigo ainda tem o progresso do usuário.

    Evita o deploy "normal" que sobe um Postgres novo e mostra o progresso zerado sem avisar. Para
    começar do zero de propósito: OMR_IGNORE_LEGACY_SQLITE=1.
    """
    if os.environ.get("OMR_IGNORE_LEGACY_SQLITE") == "1":
        return
    path = legacy_sqlite_path()
    if not path.is_file():
        return
    pg_rows = conn.execute(
        "SELECT (SELECT count(*) FROM progress) + (SELECT count(*) FROM sessions) AS n"
    ).fetchone()["n"]
    if pg_rows:
        return
    legacy = _legacy_user_rows(path)
    if legacy == 0:
        return  # o arquivo antigo também não tem dado do usuário: nada a perder
    found = "não consegui ler o arquivo para conferir" if legacy is None else f"tem {legacy} linha(s) de progresso/sessões"
    raise RuntimeError(
        f"O SQLite antigo em {path} existe ({found}), mas progress e sessions do Postgres estão vazias. "
        f"Copie os dados antes de subir o app: python -m app.migrate_sqlite {path} "
        "(README, seção 'Migrar do SQLite'). Para começar do zero de propósito, defina OMR_IGNORE_LEGACY_SQLITE=1."
    )


def init_db() -> None:
    """Aplica as migrações e sincroniza o conteúdo do seed sem perder progresso.

    Seções, tópicos e itens vêm do seed. O plano não: só é criado (de exemplo) num banco sem
    roadmap, e nunca é apagado nem regravado aqui.
    """
    with get_conn() as conn:
        migrate(conn)

    with get_conn() as conn:
        check_legacy_sqlite(conn)

    with get_conn() as conn:
        conn.execute("DELETE FROM sections")
        for pos, s in enumerate(seed.SECTIONS):
            conn.execute(
                "INSERT INTO sections (id, title, subtitle, position) VALUES (%s,%s,%s,%s)",
                (s["id"], s["title"], s["subtitle"], pos),
            )

        node_ids, item_ids = [], []
        for npos, n in enumerate(seed.NODES):
            node_ids.append(n["id"])
            conn.execute(
                """INSERT INTO nodes (id, section_id, title, description, materials, position)
                   VALUES (%s,%s,%s,%s,%s,%s)
                   ON CONFLICT (id) DO UPDATE SET section_id=excluded.section_id, title=excluded.title,
                   description=excluded.description, materials=excluded.materials, position=excluded.position""",
                (n["id"], n["section"], n["title"], n["description"], Jsonb(n["materials"]), npos),
            )
            for ipos, it in enumerate(n["items"]):
                item_ids.append(it["id"])
                conn.execute(
                    """INSERT INTO items (id, node_id, title, hours, position) VALUES (%s,%s,%s,%s,%s)
                       ON CONFLICT (id) DO UPDATE SET node_id=excluded.node_id, title=excluded.title,
                       hours=excluded.hours, position=excluded.position""",
                    (it["id"], n["id"], it["title"], it["hours"], ipos),
                )

        # Remove do mapa o que saiu do seed. `progress` e `sessions` não têm FK para items: as
        # linhas do item removido ficam e voltam a valer se o mesmo id voltar ao seed.
        conn.execute("DELETE FROM items WHERE id <> ALL(%s)", (item_ids,))
        conn.execute("DELETE FROM nodes WHERE id <> ALL(%s)", (node_ids,))

        # Clone novo: plano de exemplo, sem período pessoal. Banco com plano: nada muda aqui
        # (períodos e metas só mudam pela API).
        if not conn.execute("SELECT 1 FROM roadmaps LIMIT 1").fetchone():
            start = datetime.now(ZoneInfo(EXAMPLE_TZ)).date()
            end = start + timedelta(weeks=seed.EXAMPLE_PLAN["weeks"], days=-1)
            conn.execute("SELECT create_plan(%s, %s, NULL, %s)", (start, end, seed.OBJECTIVE))
