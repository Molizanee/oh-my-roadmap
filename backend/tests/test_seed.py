"""Conteúdo do seed no roadmap v2: totais, ordem, ids estáveis e ids aposentados."""
from collections import Counter, defaultdict

from app import seed

# Ordem de estudo do roadmap v2 (a agenda segue esta posição global, não a trilha).
NODE_ORDER = [
    "llm-apps", "pythonic", "py-packages", "fastapi", "py-advanced", "testing-ci",
    "algorithms",
    "databases", "py-data", "aws", "airflow", "kafka", "spark", "cube",
    "clean-architecture",
    "ai-engineering-book",
    "evals", "rag", "model-choice",
]

# Item que mudou de tópico e manteve o id (o progresso dele continua valendo).
MOVED = {"applied-ml-01": "py-data"}

# Ids que já saíram do seed. Um id daqui nunca pode voltar com outro conteúdo, senão o item novo
# herda o progresso e as sessões órfãs do item antigo.
RETIRED_FUNDAMENTALS_CUT = frozenset({  # PR #8
    "airflow-02", "airflow-03", "airflow-04", "airflow-05", "aws-03", "aws-04", "aws-06", "aws-07",
    "cube-02", "cube-03", "cube-04", "cube-05", "databases-03", "databases-04", "databases-06",
    "databases-08", "fluent-python-01", "fluent-python-02", "fluent-python-03", "fluent-python-04",
    "fluent-python-05", "kafka-01", "kafka-02", "kafka-03", "kafka-04", "kafka-05", "redash-01", "redash-02",
    "redash-03", "spark-02", "spark-03", "spark-04", "spark-05",
})


def _ids(topic: str, numbers) -> set[str]:
    return {f"{topic}-{n:02d}" for n in numbers}


RETIRED_V2 = frozenset(  # roadmap v2
    _ids("py-beginner", range(1, 9)) | _ids("py-intermediate", range(1, 9))
    | _ids("py-advanced", [1, 3, 4, 5, 6, 7]) | _ids("py-backend", range(1, 8))
    | _ids("clean-architecture", [1, 2, 4]) | _ids("applied-ml", range(2, 8))
    | {"rag-01", "rag-02", "model-choice-04"}
)
RETIRED_IDS = RETIRED_FUNDAMENTALS_CUT | RETIRED_V2

# Seed antes do v2 (depois do PR #8): tópico e números dos itens.
IDS_BEFORE_V2 = [
    ("py-beginner", range(1, 9)), ("py-intermediate", range(1, 9)), ("algorithms", range(1, 11)),
    ("py-advanced", range(1, 8)), ("py-backend", range(1, 8)), ("clean-architecture", range(1, 7)),
    ("databases", [1, 2, 5, 7]), ("aws", [1, 2, 5]), ("airflow", [1, 6]), ("kafka", [6]), ("spark", [1, 6]),
    ("cube", [1]), ("applied-ml", range(1, 8)), ("ai-engineering-book", range(1, 11)), ("evals", range(1, 10)),
    ("rag", range(1, 10)), ("model-choice", range(1, 8)),
]
NEW_TOPICS = {"llm-apps", "pythonic", "py-packages", "fastapi", "testing-ci", "py-data"}
REMOVED_TOPICS = {"py-beginner", "py-intermediate", "py-backend", "applied-ml"}


def item_ids() -> list[str]:
    return [it["id"] for n in seed.NODES for it in n["items"]]


def ids_before_v2() -> set[str]:
    return set().union(*(_ids(topic, nums) for topic, nums in IDS_BEFORE_V2))


def test_totals_of_roadmap_v2():
    hours, items = defaultdict(float), Counter()
    for n in seed.NODES:
        for it in n["items"]:
            hours[n["section"]] += it["hours"]
            items[n["section"]] += 1
    assert len(seed.NODES) == 19
    assert sum(items.values()) == 95
    assert sum(hours.values()) == 199.5
    assert dict(hours) == {"swe": 74, "de": 28.5, "ai": 97}
    assert dict(items) == {"swe": 36, "de": 17, "ai": 42}


def test_topics_follow_the_study_order():
    assert [n["id"] for n in seed.NODES] == NODE_ORDER
    assert [s["id"] for s in seed.SECTIONS] == ["swe", "de", "ai"]
    assert {n["section"] for n in seed.NODES} == {"swe", "de", "ai"}
    assert not REMOVED_TOPICS & set(NODE_ORDER)


def test_kept_ids_stay_the_same():
    ids = set(item_ids())
    assert {"algorithms-01", "py-advanced-02", "applied-ml-01"} <= ids
    advanced = next(n for n in seed.NODES if n["id"] == "py-advanced")
    assert (advanced["title"], [it["id"] for it in advanced["items"]]) == ("Python assíncrono", ["py-advanced-02"])
    # Tudo o que já existia antes do v2 e não foi aposentado continua com o mesmo id.
    assert ids_before_v2() - RETIRED_V2 == ids - {i for i in ids if i.rsplit("-", 1)[0] in NEW_TOPICS}


def test_ids_are_unique_and_follow_the_topic():
    ids = item_ids()
    assert len(ids) == len(set(ids))
    for n in seed.NODES:
        assert all(it["id"].startswith(n["id"] + "-") or MOVED.get(it["id"]) == n["id"] for it in n["items"])
    assert len({n["id"] for n in seed.NODES}) == len(seed.NODES)


def test_retired_ids_are_never_reused():
    assert (len(RETIRED_FUNDAMENTALS_CUT), len(RETIRED_V2), len(RETIRED_IDS)) == (33, 41, 74)
    assert not RETIRED_IDS & set(item_ids())
    assert RETIRED_V2 == ids_before_v2() - set(item_ids())  # a lista fixa bate com o que saiu do snapshot
    retired_prefixes = {i.rsplit("-", 1)[0] for i in RETIRED_IDS}
    assert not NEW_TOPICS & retired_prefixes


def test_nothing_starts_as_done():
    assert all(set(it) == {"id", "title", "hours"} for n in seed.NODES for it in n["items"])
