"""Cópia de um arquivo SQLite (backup do app antigo) para o Postgres de DATABASE_URL.

Uso: python -m app.migrate_sqlite <arquivo.db>

- Abre o SQLite só para leitura. Use sempre uma CÓPIA do backup, nunca o volume do app real.
- Aplica as migrações antes, então serve para um banco vazio.
- Tudo numa transação: se uma conferência falhar, nada fica gravado.
- Idempotente: rodar de novo com o mesmo arquivo não muda nada.
  * Conteúdo do roadmap (sections, nodes, items, periods): o Postgres fica igual ao arquivo.
  * Dados do usuário (progress, sessions, settings): upsert pela chave. Se o Postgres já tiver
    linha que não existe no arquivo (ex.: sessão criada depois da virada), o script para sem
    gravar nada, para não apagar dado novo.
- No fim confere as contagens por tabela e acerta a sequência de sessions.id.
"""
import json
import sqlite3
import sys
from datetime import date, datetime, timezone
from pathlib import Path

from psycopg.types.json import Jsonb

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


def read_sqlite(path: Path) -> dict[str, list[dict]]:
    if not path.is_file():
        raise CopyError(f"Arquivo não encontrado: {path}")
    src = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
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


def _upsert(conn, table: str, rows: list[dict]) -> None:
    key, cols = COLUMNS[table]
    quoted = [f'"{c}"' for c in cols]
    updates = ", ".join(f"{q} = excluded.{q}" for q in quoted if q != f'"{key}"')
    sql = (
        f"INSERT INTO {table} ({', '.join(quoted)}) VALUES ({', '.join(['%s'] * len(cols))}) "
        f'ON CONFLICT ("{key}") DO UPDATE SET {updates}'
    )
    for r in rows:
        conn.execute(sql, [r[c] for c in cols])


def copy(conn, data: dict[str, list[dict]]) -> dict[str, tuple[int, int]]:
    """Copia dentro da transação corrente e devolve {tabela: (origem, destino)}."""
    for table in TABLES:
        key, _ = COLUMNS[table]
        keys = [r[key] for r in data[table]]
        if table in MIRROR:
            conn.execute(f'DELETE FROM {table} WHERE "{key}" <> ALL(%s)', (keys,))
        else:
            extra = conn.execute(
                f'SELECT count(*) AS n FROM {table} WHERE "{key}" <> ALL(%s)', (keys,)
            ).fetchone()["n"]
            if extra:
                raise CopyError(
                    f"{table}: o Postgres tem {extra} linha(s) que não estão no arquivo. "
                    "Parei para não apagar dado novo."
                )
        _upsert(conn, table, data[table])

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
