"""Cópia de um arquivo SQLite (backup do app antigo) para o Postgres de DATABASE_URL.

Uso: python -m app.migrate_sqlite <arquivo.db>

- Abre o SQLite só para leitura. Use sempre uma CÓPIA do backup, nunca o volume do app real.
- Aplica as migrações antes, então serve para um banco vazio.
- Tudo numa transação: se uma conferência falhar, nada fica gravado.
- Idempotente: rodar de novo com o mesmo arquivo não muda nada.
  * Conteúdo do roadmap (sections, nodes, items, periods): o Postgres fica igual ao arquivo.
  * Dados do usuário (progress, sessions, settings): o script para sem gravar nada se o
    Postgres tiver linha que não está no arquivo (ex.: sessão criada depois da virada). Se o
    Postgres já tiver progress ou sessions, para também quando uma chave tem valor diferente
    (ex.: item desmarcado, meta trocada) ou sumiu do Postgres (ex.: sessão apagada). Assim,
    rodar de novo depois da virada nunca sobrescreve nem ressuscita dado.
- No fim confere as contagens por tabela e acerta a sequência de sessions.id.
- Plano (MOL-77, migração 0002): na primeira cópia (destino sem progress nem sessions), o
  roadmap é recriado a partir dos períodos do arquivo, com as metas iniciais. Depois da virada
  (destino com dado do usuário) o plano não é tocado.
"""
import json
import sqlite3
import sys
import urllib.parse
from datetime import date, datetime, timezone
from pathlib import Path

from psycopg.types.json import Jsonb

from . import seed
from .db import connect_direct
from .migrate import migrate

TABLES = ["sections", "nodes", "items", "progress", "sessions", "periods", "settings"]
# Tabela -> (chave, colunas). A ordem das colunas é a do INSERT.
COLUMNS = {
    "sections": ("id", ["id", "title", "subtitle", "position"]),
    "nodes": ("id", ["id", "section_id", "title", "description", "materials", "position"]),
    "items": ("id", ["id", "node_id", "title", "hours", "position"]),
    "progress": ("item_id", ["item_id", "status", "updated_at", "completed_at"]),
    "sessions": ("id", ["id", "day", "minutes", "node_id", "note", "created_at"]),
    "periods": ("id", ["id", "start", "end", "kind", "label"]),
    "settings": ("key", ["key", "value"]),
}
MIRROR = {"sections", "nodes", "items", "periods"}  # conteúdo do seed: o destino fica igual à origem
USER_TABLES = ["progress", "sessions", "settings"]  # dados do usuário: nunca sobrescritos
ROADMAP_TABLES = {"sections", "nodes", "items", "progress", "sessions"}  # têm roadmap_id (0005)
# Plano real (mesmas datas da 0002): início, fim e fim das férias da faculdade.
PLAN_START, PLAN_END, COLLEGE_BREAK_END = date(2026, 12, 13), date(2027, 2, 28), date(2027, 2, 14)


class CopyError(RuntimeError):
    pass


def _ts(value):
    """Texto do SQLite -> datetime com fuso. `datetime('now')` do SQLite é UTC sem fuso."""
    if value in (None, ""):
        return None
    dt = datetime.fromisoformat(str(value).replace(" ", "T", 1))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _convert(table: str, row: dict) -> dict:
    row = dict(row)
    if table == "nodes":
        row["materials"] = Jsonb(json.loads(row["materials"]))
    elif table == "items":
        row["hours"] = float(row["hours"])
    elif table == "progress":
        row["updated_at"] = _ts(row["updated_at"])
        row["completed_at"] = _ts(row["completed_at"])
    elif table == "sessions":
        row["day"] = date.fromisoformat(row["day"])
        row["created_at"] = _ts(row["created_at"])
    elif table == "periods":
        row["start"] = date.fromisoformat(row["start"])
        row["end"] = date.fromisoformat(row["end"])
    return row


def sqlite_readonly_uri(path: Path) -> str:
    """URI só leitura para um arquivo que existe. O caminho vem da linha de comando: é resolvido
    (absoluto, sem links) e codificado, para que `?`, `#` ou `%` no nome não mudem os parâmetros."""
    try:
        resolved = Path(path).resolve(strict=True)
    except (OSError, RuntimeError):
        raise CopyError(f"Arquivo não encontrado: {path}") from None
    if not resolved.is_file():
        raise CopyError(f"Não é um arquivo: {path}")
    return f"file:{urllib.parse.quote(str(resolved))}?mode=ro"


def read_sqlite(path: Path) -> dict[str, list[dict]]:
    src = sqlite3.connect(sqlite_readonly_uri(path), uri=True)
    src.row_factory = sqlite3.Row
    try:
        if src.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise CopyError("SQLite com integridade quebrada (PRAGMA integrity_check)")
        if src.execute("PRAGMA foreign_key_check").fetchall():
            raise CopyError("SQLite com linhas órfãs (PRAGMA foreign_key_check)")
        data = {}
        for table in TABLES:
            key, cols = COLUMNS[table]
            quoted = ", ".join(f'"{c}"' for c in cols)
            rows = src.execute(f"SELECT {quoted} FROM {table} ORDER BY \"{key}\"").fetchall()
            data[table] = [_convert(table, dict(r)) for r in rows]
        return data
    finally:
        src.close()


def _upsert(conn, table: str, rows: list[dict], roadmap_id: str | None = None) -> None:
    """Upsert pelas colunas do arquivo. `roadmap_id` (tabelas do roadmap, MOL-92) entra só no
    INSERT: uma linha que já existe nunca muda de roadmap."""
    key, cols = COLUMNS[table]
    quoted = [f'"{c}"' for c in cols]
    updates = ", ".join(f"{q} = excluded.{q}" for q in quoted if q != f'"{key}"')
    extra = [] if roadmap_id is None else [roadmap_id]
    insert_cols = quoted + ['"roadmap_id"'] * len(extra)
    sql = (
        f"INSERT INTO {table} ({', '.join(insert_cols)}) VALUES ({', '.join(['%s'] * len(insert_cols))}) "
        f'ON CONFLICT ("{key}") DO UPDATE SET {updates}'
    )
    for r in rows:
        conn.execute(sql, [r[c] for c in cols] + extra)


def _sample(keys) -> str:
    keys = sorted(keys, key=str)
    more = f" e mais {len(keys) - 5}" if len(keys) > 5 else ""
    return ", ".join(str(k) for k in keys[:5]) + more


def has_user_data(conn) -> bool:
    return conn.execute(
        "SELECT EXISTS (SELECT 1 FROM progress) OR EXISTS (SELECT 1 FROM sessions) AS e"
    ).fetchone()["e"]


def check_user_data(conn, data: dict[str, list[dict]]) -> None:
    """Para antes de gravar se a cópia fosse sobrescrever, apagar ou ressuscitar dado do usuário.

    Destino sem progress nem sessions = primeira cópia: o arquivo manda (inclusive nas metas,
    que o start do app preenche com o padrão). Destino já com dado do usuário = depois da
    virada: o arquivo só passa se for idêntico ao Postgres nessas três tabelas.
    """
    first_copy = not has_user_data(conn)
    problems = []
    for table in USER_TABLES:
        key, cols = COLUMNS[table]
        quoted = ", ".join(f'"{c}"' for c in cols)
        dst = {r[key]: r for r in conn.execute(f"SELECT {quoted} FROM {table}").fetchall()}
        src = {r[key]: r for r in data[table]}
        extra = dst.keys() - src.keys()
        if extra:
            problems.append(f"{table}: {len(extra)} linha(s) no Postgres que não estão no arquivo ({_sample(extra)})")
        if first_copy:
            continue
        changed = [k for k in src.keys() & dst.keys() if any(src[k][c] != dst[k][c] for c in cols)]
        missing = src.keys() - dst.keys()
        if changed:
            problems.append(f"{table}: {len(changed)} linha(s) com valor diferente no Postgres ({_sample(changed)})")
        if missing:
            problems.append(
                f"{table}: {len(missing)} linha(s) do arquivo que não existem mais no Postgres ({_sample(missing)})"
            )
    if problems:
        raise CopyError(
            "O Postgres já tem dados do usuário diferentes do arquivo: "
            + "; ".join(problems)
            + ". Parei para não sobrescrever, apagar nem trazer de volta dado"
        )


def _copy_table(conn, table: str, rows: list[dict], roadmap_id: str | None) -> None:
    """Conteúdo do seed: o destino fica igual à origem (no roadmap `roadmap_id`, se a tabela tem
    um). Dados do usuário: só upsert."""
    key, _ = COLUMNS[table]
    if table in MIRROR:
        keys = [r[key] for r in rows]
        if roadmap_id is None:
            conn.execute(f'DELETE FROM {table} WHERE "{key}" <> ALL(%s)', (keys,))
        else:
            conn.execute(f'DELETE FROM {table} WHERE roadmap_id = %s AND "{key}" <> ALL(%s)', (roadmap_id, keys))
    _upsert(conn, table, rows, roadmap_id)


def _target_roadmap(conn, first_copy: bool) -> str:
    """Roadmap que recebe seções, tópicos, itens, progresso e sessões do arquivo (MOL-92).

    Primeira cópia: o plano sai dos períodos do arquivo, nunca do roadmap de exemplo do start do
    app. O exemplo (e o conteúdo dele) sai e o create_plan recria o roadmap, já ativo. Depois da
    virada: o roadmap que o seed sincroniza, que é o do arquivo.
    """
    if first_copy:
        for table in ("items", "nodes", "sections", "roadmap_activations", "roadmaps"):
            conn.execute(f"DELETE FROM {table}")
        return conn.execute(
            "SELECT create_plan(%s, %s, %s, %s) AS id", (PLAN_START, PLAN_END, COLLEGE_BREAK_END, seed.OBJECTIVE)
        ).fetchone()["id"]
    row = conn.execute("SELECT id FROM roadmaps WHERE seed_sync").fetchone()
    if row is None:
        raise CopyError("Nenhum roadmap sincronizado pelo seed para receber o arquivo")
    return row["id"]


def copy(conn, data: dict[str, list[dict]]) -> dict[str, tuple[int, int]]:
    """Copia dentro da transação corrente e devolve {tabela: (origem, destino)}."""
    # Ninguém grava nessas tabelas entre a conferência e a cópia (ex.: app ainda ligado).
    conn.execute(f"LOCK TABLE {', '.join(USER_TABLES)} IN SHARE ROW EXCLUSIVE MODE")
    check_user_data(conn, data)
    first_copy = not has_user_data(conn)
    # periods primeiro: na primeira cópia o create_plan lê os períodos do arquivo.
    _copy_table(conn, "periods", data["periods"], None)
    rid = _target_roadmap(conn, first_copy)
    for table in TABLES:
        if table != "periods":
            _copy_table(conn, table, data[table], rid if table in ROADMAP_TABLES else None)

    conn.execute(
        """SELECT setval(pg_get_serial_sequence('sessions', 'id'),
                         COALESCE((SELECT max(id) FROM sessions), 1),
                         (SELECT max(id) FROM sessions) IS NOT NULL)"""
    )

    counts = {}
    for table in TABLES:
        dst = conn.execute(f"SELECT count(*) AS n FROM {table}").fetchone()["n"]
        counts[table] = (len(data[table]), dst)
    wrong = {t: c for t, c in counts.items() if c[0] != c[1]}
    if wrong:
        raise CopyError(f"Contagens diferentes (origem, destino): {wrong}")
    return counts


def run(path: Path) -> dict[str, tuple[int, int]]:
    data = read_sqlite(path)
    with connect_direct() as conn:
        migrate(conn)
        with conn.transaction():
            return copy(conn, data)


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("uso: python -m app.migrate_sqlite <arquivo.db>", file=sys.stderr)
        return 2
    try:
        counts = run(Path(argv[1]))
    except CopyError as exc:
        print(f"ERRO: {exc}. Nada foi gravado.", file=sys.stderr)
        return 1
    print("tabela      origem  destino")
    for table, (src, dst) in counts.items():
        print(f"{table:<11} {src:>6}  {dst:>7}")
    print("ok: contagens iguais, sequência de sessions ajustada")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
