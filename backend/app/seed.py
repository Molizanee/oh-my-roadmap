"""Conteúdo do roadmap e do calendário.

Edite este arquivo para mudar tópicos, materiais ou períodos. No startup o
conteúdo é sincronizado com o SQLite pelo `id`, então o progresso já registrado
é preservado. As horas são estimativas para a previsão de término.
"""

OBJECTIVE = "Elevar meus conhecimentos e skills como AI Engineer"

# Período das férias da faculdade (11/12 até a semana pós-Carnaval de 2027).
PLAN_START = "2026-12-11"
PLAN_END = "2027-02-14"

# kind: "study" = férias do trabalho, estudo o dia todo (meta x)
#       "off"   = férias do trabalho, viagem (meta 0)
# Dias fora destes períodos são dias de trabalho (meta y).
PERIODS = [
    {"id": "ferias-dez-estudo", "start": "2026-12-15", "end": "2026-12-21", "kind": "study", "label": "Férias do trabalho: estudo o dia todo"},
    {"id": "ferias-dez-viagem", "start": "2026-12-22", "end": "2026-12-29", "kind": "off", "label": "Férias do trabalho: viagem (off)"},
    {"id": "ferias-jan-estudo", "start": "2027-01-15", "end": "2027-01-21", "kind": "study", "label": "Férias do trabalho: estudo o dia todo"},
    {"id": "ferias-jan-viagem", "start": "2027-01-22", "end": "2027-01-29", "kind": "off", "label": "Férias do trabalho: viagem (off)"},
]

DEFAULT_SETTINGS = {
    "goal_study_min": "360",  # meta x: dias de férias do trabalho (6 h)
    "goal_work_min": "120",   # meta y: dias normais de trabalho (2 h)
}

SECTIONS = [
    {"id": "swe", "title": "SWE", "subtitle": "Python sênior e algoritmos fundamentais"},
    {"id": "de", "title": "DE", "subtitle": "Fundamentos e conceitos de data engineering"},
    {"id": "ai", "title": "AI", "subtitle": "AI Engineering, evals, RAG e escolha de modelos"},
]


def _items(prefix, rows):
    return [{"id": f"{prefix}-{i + 1:02d}", "title": t, "hours": h} for i, (t, h) in enumerate(rows)]


NODES = [
    # ---------------- SWE ----------------
    {
        "id": "py-beginner", "section": "swe", "title": "Python Beginner",
        "description": "Base sólida da linguagem. Trilha de nível iniciante da Real Python.",
        "materials": ["Real Python: trilhas e cursos de nível Beginner"],
        "items": _items("py-beginner", [
            ("Variáveis, tipos e operadores", 2), ("Strings e f-strings", 2),
            ("Listas, tuplas, dicts e sets", 3), ("Controle de fluxo e loops", 2),
            ("Funções e escopo", 3), ("Arquivos e exceções", 3),
            ("Módulos e pacotes", 2), ("Ambientes virtuais e pip", 2),
        ]),
    },
    {
        "id": "py-intermediate", "section": "swe", "title": "Python Intermediário",
        "description": "Idiomas do Python que separam quem escreve script de quem escreve software.",
        "materials": ["Real Python: trilhas e cursos de nível Intermediate"],
        "items": _items("py-intermediate", [
            ("OOP: classes, herança e composição", 4), ("Comprehensions e generators", 3),
            ("Decorators", 3), ("Context managers", 2), ("Type hints", 3),
            ("Testes com pytest", 4), ("Logging", 2), ("Consumir APIs com requests/httpx", 3),
        ]),
    },
    {
        "id": "algorithms", "section": "swe", "title": "Algoritmos fundamentais",
        "description": "Entender e implementar do zero em Python os algoritmos clássicos.",
        "materials": ["Livro: Entendendo Algoritmos"],
        "items": _items("algorithms", [
            ("Busca binária e notação Big O", 2), ("Arrays, listas encadeadas e ordenação por seleção", 2),
            ("Recursão e pilha de chamadas", 2), ("Dividir para conquistar e quicksort", 3),
            ("Tabelas hash", 2), ("Grafos e pesquisa em largura (BFS)", 3),
            ("Algoritmo de Dijkstra", 3), ("Algoritmos gulosos", 2),
            ("Programação dinâmica", 3), ("K-vizinhos mais próximos (KNN)", 2),
        ]),
    },
    {
        "id": "py-advanced", "section": "swe", "title": "Python Avançado",
        "description": "Concorrência, internals e performance.",
        "materials": ["Real Python: trilhas e cursos de nível Advanced"],
        "items": _items("py-advanced", [
            ("Threading e multiprocessing", 4), ("asyncio", 5), ("GIL e gerenciamento de memória", 3),
            ("Descritores e metaclasses", 4), ("Profiling e performance", 3),
            ("Empacotamento com pyproject.toml", 3), ("Padrões de projeto em Python", 4),
        ]),
    },
    {
        "id": "fluent-python", "section": "swe", "title": "Fluent Python",
        "description": "Leitura completa para chegar ao nível sênior em Python.",
        "materials": ["Livro: Fluent Python"],
        "items": _items("fluent-python", [
            ("Parte I: Estruturas de dados", 8), ("Parte II: Funções como objetos", 7),
            ("Parte III: Classes e protocolos", 10), ("Parte IV: Controle de fluxo", 10),
            ("Parte V: Metaprogramação", 7),
        ]),
    },
    {
        "id": "py-backend", "section": "swe", "title": "Backend com Python",
        "description": "Construir e colocar no ar APIs de produção.",
        "materials": ["Real Python: trilha de Backend"],
        "items": _items("py-backend", [
            ("HTTP e REST", 2), ("FastAPI", 4), ("Django ou Flask", 4),
            ("SQLAlchemy e migrações", 4), ("Autenticação (JWT e OAuth)", 3),
            ("Testes de API", 3), ("Docker e deploy", 3),
        ]),
    },
    {
        "id": "clean-architecture", "section": "swe", "title": "Arquitetura Limpa",
        "description": "Princípios de design e arquitetura para código que dura.",
        "materials": ["Livro: Arquitetura Limpa"],
        "items": _items("clean-architecture", [
            ("Parte I: Introdução", 1), ("Parte II: Paradigmas de programação", 2),
            ("Parte III: Princípios de design (SOLID)", 3), ("Parte IV: Princípios dos componentes", 3),
            ("Parte V: Arquitetura", 5), ("Parte VI: Detalhes", 2),
        ]),
    },
    # ---------------- DE ----------------
    {
        "id": "databases", "section": "de", "title": "Databases",
        "description": "Modelagem, SQL e os tipos de banco usados em dados.",
        "materials": [],
        "items": _items("databases", [
            ("Modelagem relacional e normalização", 2), ("SQL avançado: joins, CTEs e window functions", 3),
            ("Índices e planos de execução", 2), ("Transações e ACID", 1),
            ("OLTP vs OLAP", 1), ("Modelagem dimensional (star schema)", 2),
            ("Data warehouse, data lake e lakehouse", 2), ("NoSQL: documento, chave-valor e colunar", 2),
        ]),
    },
    {
        "id": "aws", "section": "de", "title": "AWS",
        "description": "Serviços de nuvem mais usados em pipelines de dados.",
        "materials": [],
        "items": _items("aws", [
            ("IAM", 1.5), ("S3", 1.5), ("EC2 e VPC básico", 2), ("Lambda", 1.5),
            ("Glue e Athena", 2), ("Redshift", 1.5), ("RDS", 1),
        ]),
    },
    {
        "id": "airflow", "section": "de", "title": "Airflow",
        "description": "Orquestração de pipelines.",
        "materials": [],
        "items": _items("airflow", [
            ("DAGs, tasks e operators", 2), ("Scheduling e backfill", 1),
            ("XComs e dependências", 1), ("Sensors e hooks", 1),
            ("Airflow local com Docker", 2), ("Boas práticas: idempotência e retries", 1),
        ]),
    },
    {
        "id": "kafka", "section": "de", "title": "Kafka",
        "description": "Streaming de eventos.",
        "materials": [],
        "items": _items("kafka", [
            ("Tópicos, partições e offsets", 1.5), ("Produtores e consumidores", 1.5),
            ("Consumer groups", 1), ("Garantias de entrega", 1.5),
            ("Kafka Connect", 1), ("Streaming vs batch", 1.5),
        ]),
    },
    {
        "id": "spark", "section": "de", "title": "Spark",
        "description": "Processamento distribuído.",
        "materials": [],
        "items": _items("spark", [
            ("Arquitetura: driver e executors", 1.5), ("DataFrames e Spark SQL", 2),
            ("Lazy evaluation e DAG", 1), ("Particionamento e shuffle", 2),
            ("PySpark na prática", 2), ("Formatos: Parquet e Delta", 1.5),
        ]),
    },
    {
        "id": "redash", "section": "de", "title": "Redash",
        "description": "Consultas e dashboards em cima dos dados.",
        "materials": [],
        "items": _items("redash", [
            ("Data sources e queries", 1), ("Visualizações e dashboards", 1), ("Parâmetros e alertas", 1),
        ]),
    },
    {
        "id": "cube", "section": "de", "title": "Cube",
        "description": "Semantic layer entre os dados e quem consome.",
        "materials": [],
        "items": _items("cube", [
            ("O que é uma semantic layer", 1), ("Cubes, measures e dimensions", 1.5),
            ("Joins e data modeling", 1.5), ("Pre-aggregations e cache", 1),
            ("APIs: REST, SQL e GraphQL", 1),
        ]),
    },
    # ---------------- AI ----------------
    {
        "id": "applied-ml", "section": "ai", "title": "ML Aplicado",
        "description": "Base de machine learning para conversar de igual para igual com modelos.",
        "materials": ["Real Python: trilha de ML Aplicado"],
        "items": _items("applied-ml", [
            ("NumPy e pandas", 3), ("Visualização de dados", 2),
            ("scikit-learn: regressão e classificação", 4), ("Avaliação: métricas e validação cruzada", 3),
            ("Feature engineering", 2), ("Overfitting e regularização", 2), ("Introdução a redes neurais", 4),
        ]),
    },
    {
        "id": "ai-engineering-book", "section": "ai", "title": "Livro AI Engineering",
        "description": "Finalizar a leitura. Marque como concluído o que já leu.",
        "materials": ["Livro: AI Engineering"],
        "items": _items("ai-engineering-book", [
            ("Cap. 1: Aplicações com foundation models", 2), ("Cap. 2: Entendendo foundation models", 3),
            ("Cap. 3: Metodologia de avaliação", 3), ("Cap. 4: Avaliando sistemas de IA", 3),
            ("Cap. 5: Prompt engineering", 3), ("Cap. 6: RAG e agentes", 4),
            ("Cap. 7: Finetuning", 3), ("Cap. 8: Dataset engineering", 3),
            ("Cap. 9: Otimização de inferência", 3), ("Cap. 10: Arquitetura e feedback do usuário", 3),
        ]),
    },
    {
        "id": "evals", "section": "ai", "title": "Evals",
        "description": "Medir qualidade de sistemas com LLM de forma confiável.",
        "materials": ["Livro AI Engineering, caps. 3 e 4"],
        "items": _items("evals", [
            ("Eval-driven development", 1), ("Métricas: exact match e similaridade", 1),
            ("Com referência vs sem referência", 1), ("LLM-as-a-judge", 2),
            ("Comparação pareada e ranking", 1), ("Construir datasets de eval", 2),
            ("Evals de RAG: retrieval e geração", 2), ("Evals de agentes", 2),
            ("Evals em produção e monitoramento", 1),
        ]),
    },
    {
        "id": "rag", "section": "ai", "title": "Tipos de RAG",
        "description": "Do RAG simples às variações avançadas e quando usar cada uma.",
        "materials": ["Livro AI Engineering, cap. 6"],
        "items": _items("rag", [
            ("RAG simples (naive)", 1), ("Chunking e embeddings", 2),
            ("Busca híbrida: BM25 + vetorial", 1.5), ("Reranking", 1),
            ("Query rewriting e HyDE", 1), ("GraphRAG", 2), ("Agentic RAG", 2),
            ("Self-RAG e Corrective RAG", 1.5), ("RAG multimodal", 1),
        ]),
    },
    {
        "id": "model-choice", "section": "ai", "title": "Escolha de modelos",
        "description": "Quando escolher um modelo ou outro.",
        "materials": ["Livro AI Engineering, caps. 2 e 4"],
        "items": _items("model-choice", [
            ("Qualidade, custo e latência", 1), ("Benchmarks e seus limites", 1),
            ("Modelos abertos vs proprietários", 1), ("Janela de contexto e tokens", 1),
            ("Prompt vs RAG vs fine-tuning", 1.5), ("Roteamento e cascata de modelos", 1),
            ("Avaliar com os próprios dados", 1.5),
        ]),
    },
]
