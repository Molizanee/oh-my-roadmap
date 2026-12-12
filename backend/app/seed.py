"""Conteúdo do roadmap (seções, tópicos e itens).

Edite este arquivo para mudar tópicos ou materiais. No start o conteúdo é sincronizado com o
banco pelo `id`, então o progresso já registrado é preservado. As horas são estimativas para a
previsão de término.

Ids fixos: cada item tem o número escrito na linha (id = tópico + número). Nunca renumere nem
reuse um número. Item removido some do mapa no próximo start, mas o progresso e as sessões dele
ficam no banco; para trazer de volta, recoloque a linha com o mesmo número (README, "Editar o
conteúdo").

O plano (datas, tipos de dia, metas e períodos) vive no banco e muda pela API, não por aqui:
este repo é público e não guarda datas pessoais.
"""

OBJECTIVE = "Elevar meus conhecimentos e skills como AI Engineer"

# Clone novo (banco sem roadmap): o init_db cria um plano de exemplo que começa hoje, dura
# estas semanas e não tem nenhum período. Tipos de dia e metas iniciais: ver create_plan na
# migração 0002.
EXAMPLE_PLAN = {"weeks": 12}

SECTIONS = [
    {"id": "swe", "title": "SWE", "subtitle": "Python sênior e algoritmos fundamentais"},
    {"id": "de", "title": "DE", "subtitle": "Fundamentos e conceitos de data engineering"},
    {"id": "ai", "title": "AI", "subtitle": "AI Engineering, evals, RAG e escolha de modelos"},
]


def _items(prefix, rows):
    """Itens na ordem das linhas; o id vem do número da linha, não da posição."""
    return [{"id": f"{prefix}-{n:02d}", "title": t, "hours": h} for n, t, h in rows]


NODES = [
    # ---------------- SWE ----------------
    {
        "id": "py-beginner", "section": "swe", "title": "Python Beginner",
        "description": "Base sólida da linguagem. Trilha de nível iniciante da Real Python.",
        "materials": ["Real Python: trilhas e cursos de nível Beginner"],
        "items": _items("py-beginner", [
            (1, "Variáveis, tipos e operadores", 2), (2, "Strings e f-strings", 2),
            (3, "Listas, tuplas, dicts e sets", 3), (4, "Controle de fluxo e loops", 2),
            (5, "Funções e escopo", 3), (6, "Arquivos e exceções", 3),
            (7, "Módulos e pacotes", 2), (8, "Ambientes virtuais e pip", 2),
        ]),
    },
    {
        "id": "py-intermediate", "section": "swe", "title": "Python Intermediário",
        "description": "Idiomas do Python que separam quem escreve script de quem escreve software.",
        "materials": ["Real Python: trilhas e cursos de nível Intermediate"],
        "items": _items("py-intermediate", [
            (1, "OOP: classes, herança e composição", 4), (2, "Comprehensions e generators", 3),
            (3, "Decorators", 3), (4, "Context managers", 2), (5, "Type hints", 3),
            (6, "Testes com pytest", 4), (7, "Logging", 2), (8, "Consumir APIs com requests/httpx", 3),
        ]),
    },
    {
        "id": "algorithms", "section": "swe", "title": "Algoritmos fundamentais",
        "description": "Entender e implementar do zero em Python os algoritmos clássicos.",
        "materials": ["Livro: Entendendo Algoritmos"],
        "items": _items("algorithms", [
            (1, "Busca binária e notação Big O", 2), (2, "Arrays, listas encadeadas e ordenação por seleção", 2),
            (3, "Recursão e pilha de chamadas", 2), (4, "Dividir para conquistar e quicksort", 3),
            (5, "Tabelas hash", 2), (6, "Grafos e pesquisa em largura (BFS)", 3),
            (7, "Algoritmo de Dijkstra", 3), (8, "Algoritmos gulosos", 2),
            (9, "Programação dinâmica", 3), (10, "K-vizinhos mais próximos (KNN)", 2),
        ]),
    },
    {
        "id": "py-advanced", "section": "swe", "title": "Python Avançado",
        "description": "Concorrência, internals e performance.",
        "materials": ["Real Python: trilhas e cursos de nível Advanced"],
        "items": _items("py-advanced", [
            (1, "Threading e multiprocessing", 4), (2, "asyncio", 5), (3, "GIL e gerenciamento de memória", 3),
            (4, "Descritores e metaclasses", 4), (5, "Profiling e performance", 3),
            (6, "Empacotamento com pyproject.toml", 3), (7, "Padrões de projeto em Python", 4),
        ]),
    },
    {
        "id": "fluent-python", "section": "swe", "title": "Fluent Python",
        "description": "Leitura completa para chegar ao nível sênior em Python.",
        "materials": ["Livro: Fluent Python"],
        "items": _items("fluent-python", [
            (1, "Parte I: Estruturas de dados", 8), (2, "Parte II: Funções como objetos", 7),
            (3, "Parte III: Classes e protocolos", 10), (4, "Parte IV: Controle de fluxo", 10),
            (5, "Parte V: Metaprogramação", 7),
        ]),
    },
    {
        "id": "py-backend", "section": "swe", "title": "Backend com Python",
        "description": "Construir e colocar no ar APIs de produção.",
        "materials": ["Real Python: trilha de Backend"],
        "items": _items("py-backend", [
            (1, "HTTP e REST", 2), (2, "FastAPI", 4), (3, "Django ou Flask", 4),
            (4, "SQLAlchemy e migrações", 4), (5, "Autenticação (JWT e OAuth)", 3),
            (6, "Testes de API", 3), (7, "Docker e deploy", 3),
        ]),
    },
    {
        "id": "clean-architecture", "section": "swe", "title": "Arquitetura Limpa",
        "description": "Princípios de design e arquitetura para código que dura.",
        "materials": ["Livro: Arquitetura Limpa"],
        "items": _items("clean-architecture", [
            (1, "Parte I: Introdução", 1), (2, "Parte II: Paradigmas de programação", 2),
            (3, "Parte III: Princípios de design (SOLID)", 3), (4, "Parte IV: Princípios dos componentes", 3),
            (5, "Parte V: Arquitetura", 5), (6, "Parte VI: Detalhes", 2),
        ]),
    },
    # ---------------- DE ----------------
    {
        "id": "databases", "section": "de", "title": "Databases",
        "description": "Modelagem, SQL e os tipos de banco usados em dados.",
        "materials": [],
        "items": _items("databases", [
            (1, "Modelagem relacional e normalização", 2), (2, "SQL avançado: joins, CTEs e window functions", 3),
            (3, "Índices e planos de execução", 2), (4, "Transações e ACID", 1),
            (5, "OLTP vs OLAP", 1), (6, "Modelagem dimensional (star schema)", 2),
            (7, "Data warehouse, data lake e lakehouse", 2), (8, "NoSQL: documento, chave-valor e colunar", 2),
        ]),
    },
    {
        "id": "aws", "section": "de", "title": "AWS",
        "description": "Serviços de nuvem mais usados em pipelines de dados.",
        "materials": [],
        "items": _items("aws", [
            (1, "IAM", 1.5), (2, "S3", 1.5), (3, "EC2 e VPC básico", 2), (4, "Lambda", 1.5),
            (5, "Glue e Athena", 2), (6, "Redshift", 1.5), (7, "RDS", 1),
        ]),
    },
    {
        "id": "airflow", "section": "de", "title": "Airflow",
        "description": "Orquestração de pipelines.",
        "materials": [],
        "items": _items("airflow", [
            (1, "DAGs, tasks e operators", 2), (2, "Scheduling e backfill", 1),
            (3, "XComs e dependências", 1), (4, "Sensors e hooks", 1),
            (5, "Airflow local com Docker", 2), (6, "Boas práticas: idempotência e retries", 1),
        ]),
    },
    {
        "id": "kafka", "section": "de", "title": "Kafka",
        "description": "Streaming de eventos.",
        "materials": [],
        "items": _items("kafka", [
            (1, "Tópicos, partições e offsets", 1.5), (2, "Produtores e consumidores", 1.5),
            (3, "Consumer groups", 1), (4, "Garantias de entrega", 1.5),
            (5, "Kafka Connect", 1), (6, "Streaming vs batch", 1.5),
        ]),
    },
    {
        "id": "spark", "section": "de", "title": "Spark",
        "description": "Processamento distribuído.",
        "materials": [],
        "items": _items("spark", [
            (1, "Arquitetura: driver e executors", 1.5), (2, "DataFrames e Spark SQL", 2),
            (3, "Lazy evaluation e DAG", 1), (4, "Particionamento e shuffle", 2),
            (5, "PySpark na prática", 2), (6, "Formatos: Parquet e Delta", 1.5),
        ]),
    },
    {
        "id": "redash", "section": "de", "title": "Redash",
        "description": "Consultas e dashboards em cima dos dados.",
        "materials": [],
        "items": _items("redash", [
            (1, "Data sources e queries", 1), (2, "Visualizações e dashboards", 1), (3, "Parâmetros e alertas", 1),
        ]),
    },
    {
        "id": "cube", "section": "de", "title": "Cube",
        "description": "Semantic layer entre os dados e quem consome.",
        "materials": [],
        "items": _items("cube", [
            (1, "O que é uma semantic layer", 1), (2, "Cubes, measures e dimensions", 1.5),
            (3, "Joins e data modeling", 1.5), (4, "Pre-aggregations e cache", 1),
            (5, "APIs: REST, SQL e GraphQL", 1),
        ]),
    },
    # ---------------- AI ----------------
    {
        "id": "applied-ml", "section": "ai", "title": "ML Aplicado",
        "description": "Base de machine learning para conversar de igual para igual com modelos.",
        "materials": ["Real Python: trilha de ML Aplicado"],
        "items": _items("applied-ml", [
            (1, "NumPy e pandas", 3), (2, "Visualização de dados", 2),
            (3, "scikit-learn: regressão e classificação", 4), (4, "Avaliação: métricas e validação cruzada", 3),
            (5, "Feature engineering", 2), (6, "Overfitting e regularização", 2), (7, "Introdução a redes neurais", 4),
        ]),
    },
    {
        "id": "ai-engineering-book", "section": "ai", "title": "Livro AI Engineering",
        "description": "Finalizar a leitura. Marque como concluído o que já leu.",
        "materials": ["Livro: AI Engineering"],
        "items": _items("ai-engineering-book", [
            (1, "Cap. 1: Aplicações com foundation models", 2), (2, "Cap. 2: Entendendo foundation models", 3),
            (3, "Cap. 3: Metodologia de avaliação", 3), (4, "Cap. 4: Avaliando sistemas de IA", 3),
            (5, "Cap. 5: Prompt engineering", 3), (6, "Cap. 6: RAG e agentes", 4),
            (7, "Cap. 7: Finetuning", 3), (8, "Cap. 8: Dataset engineering", 3),
            (9, "Cap. 9: Otimização de inferência", 3), (10, "Cap. 10: Arquitetura e feedback do usuário", 3),
        ]),
    },
    {
        "id": "evals", "section": "ai", "title": "Evals",
        "description": "Medir qualidade de sistemas com LLM de forma confiável.",
        "materials": ["Livro AI Engineering, caps. 3 e 4"],
        "items": _items("evals", [
            (1, "Eval-driven development", 1), (2, "Métricas: exact match e similaridade", 1),
            (3, "Com referência vs sem referência", 1), (4, "LLM-as-a-judge", 2),
            (5, "Comparação pareada e ranking", 1), (6, "Construir datasets de eval", 2),
            (7, "Evals de RAG: retrieval e geração", 2), (8, "Evals de agentes", 2),
            (9, "Evals em produção e monitoramento", 1),
        ]),
    },
    {
        "id": "rag", "section": "ai", "title": "Tipos de RAG",
        "description": "Do RAG simples às variações avançadas e quando usar cada uma.",
        "materials": ["Livro AI Engineering, cap. 6"],
        "items": _items("rag", [
            (1, "RAG simples (naive)", 1), (2, "Chunking e embeddings", 2),
            (3, "Busca híbrida: BM25 + vetorial", 1.5), (4, "Reranking", 1),
            (5, "Query rewriting e HyDE", 1), (6, "GraphRAG", 2), (7, "Agentic RAG", 2),
            (8, "Self-RAG e Corrective RAG", 1.5), (9, "RAG multimodal", 1),
        ]),
    },
    {
        "id": "model-choice", "section": "ai", "title": "Escolha de modelos",
        "description": "Quando escolher um modelo ou outro.",
        "materials": ["Livro AI Engineering, caps. 2 e 4"],
        "items": _items("model-choice", [
            (1, "Qualidade, custo e latência", 1), (2, "Benchmarks e seus limites", 1),
            (3, "Modelos abertos vs proprietários", 1), (4, "Janela de contexto e tokens", 1),
            (5, "Prompt vs RAG vs fine-tuning", 1.5), (6, "Roteamento e cascata de modelos", 1),
            (7, "Avaliar com os próprios dados", 1.5),
        ]),
    },
]
