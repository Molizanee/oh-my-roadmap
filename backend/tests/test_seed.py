"""Conteúdo do seed depois do corte de fundamentos: totais e ids estáveis."""
from collections import Counter, defaultdict

from app import seed

# Seed antes do corte: tópicos na ordem e quantos itens cada um tinha. O id era gerado pela
# posição (tópico-01, tópico-02, ...), então isto reconstrói a lista de ids de antes.
IDS_BEFORE_CUT = [
    ("py-beginner", 8), ("py-intermediate", 8), ("algorithms", 10), ("py-advanced", 7),
    ("fluent-python", 5), ("py-backend", 7), ("clean-architecture", 6),
    ("databases", 8), ("aws", 7), ("airflow", 6), ("kafka", 6), ("spark", 6), ("redash", 3), ("cube", 5),
    ("applied-ml", 7), ("ai-engineering-book", 10), ("evals", 9), ("rag", 9), ("model-choice", 7),
]
REMOVED_TOPICS = {"fluent-python", "redash"}
REMOVED_ITEMS = {
    "databases": [3, 4, 6, 8],
    "aws": [3, 4, 6, 7],
    "airflow": [2, 3, 4, 5],
    "kafka": [1, 2, 3, 4, 5],
    "spark": [2, 3, 4, 5],
    "cube": [2, 3, 4, 5],
}

# Ids que saíram no corte (PR #8). Lista fixa, separada do snapshot acima: um id daqui nunca pode
# voltar ao seed, senão o item novo herda o progresso e as sessões órfãs do item antigo.
RETIRED_IDS = frozenset({
    "airflow-02", "airflow-03", "airflow-04", "airflow-05", "aws-03", "aws-04", "aws-06", "aws-07",
    "cube-02", "cube-03", "cube-04", "cube-05", "databases-03", "databases-04", "databases-06",
    "databases-08", "fluent-python-01", "fluent-python-02", "fluent-python-03", "fluent-python-04",
    "fluent-python-05", "kafka-01", "kafka-02", "kafka-03", "kafka-04", "kafka-05", "redash-01", "redash-02",
    "redash-03", "spark-02", "spark-03", "spark-04", "spark-05",
})


def item_ids() -> list[str]:
    return [it["id"] for n in seed.NODES for it in n["items"]]


def ids_before() -> list[str]:
    return [f"{node}-{i:02d}" for node, count in IDS_BEFORE_CUT for i in range(1, count + 1)]


def removed_ids() -> set[str]:
    whole = {i for i in ids_before() if i.rsplit("-", 1)[0] in REMOVED_TOPICS}
    return whole | {f"{node}-{i:02d}" for node, nums in REMOVED_ITEMS.items() for i in nums}


def test_totals_after_the_cut():
    hours, items = defaultdict(float), Counter()
    for n in seed.NODES:
        for it in n["items"]:
            hours[n["section"]] += it["hours"]
            items[n["section"]] += 1
    assert len(seed.NODES) == 17
    assert sum(items.values()) == 101
    assert sum(hours.values()) == 237.5
    assert dict(hours) == {"swe": 132, "de": 21.5, "ai": 84}
    assert items["de"] == 13


def test_removed_topics_are_gone():
    node_ids = [n["id"] for n in seed.NODES]
    assert not REMOVED_TOPICS & set(node_ids)
    assert [s["id"] for s in seed.SECTIONS] == ["swe", "de", "ai"]
    assert {n["section"] for n in seed.NODES} == {"swe", "de", "ai"}


def test_kept_items_keep_their_ids_and_order():
    removed = removed_ids()
    assert len(removed) == 33
    assert removed <= set(ids_before())
    assert [i for i in ids_before() if i not in removed] == item_ids()


def test_ids_are_unique_and_follow_the_topic():
    ids = item_ids()
    assert len(ids) == len(set(ids))
    for n in seed.NODES:
        assert all(it["id"].startswith(n["id"] + "-") for it in n["items"])
    assert len({n["id"] for n in seed.NODES}) == len(seed.NODES)


def test_retired_ids_are_never_reused():
    assert len(RETIRED_IDS) == 33
    assert not RETIRED_IDS & set(item_ids())
    assert RETIRED_IDS == removed_ids()  # a lista fixa bate com o corte reconstruído do snapshot
