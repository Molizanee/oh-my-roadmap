"""Conteúdo do roadmap (seções, tópicos e itens).

Edite este arquivo para mudar tópicos ou materiais. No start o conteúdo é sincronizado com o
banco pelo `id`, então o progresso já registrado é preservado. As horas são estimativas para a
previsão de término.

Ids fixos: cada item tem o número escrito na linha (id = tópico + número). Nunca renumere nem
reuse um número. Item removido some do mapa no próximo start, mas o progresso e as sessões dele
ficam no banco; para trazer de volta, recoloque a linha com o mesmo número (docs/DEVELOPMENT.md,
"Editar o conteúdo").

O plano (datas, tipos de dia, metas e períodos) vive no banco e muda pela API, não por aqui:
este repo é público e não guarda datas pessoais.
"""

OBJECTIVE = "Elevar meus conhecimentos e skills como AI Engineer"

# Clone novo (banco sem roadmap): o init_db cria um plano de exemplo que começa hoje, dura
# estas semanas e não tem nenhum período. Tipos de dia e metas iniciais: ver create_plan na
# migração 0002.
EXAMPLE_PLAN = {"weeks": 12}

SECTIONS = [
    {"id": "swe", "title": "SWE", "subtitle": "Python para apps de IA, algoritmos e arquitetura"},
    {"id": "de", "title": "DE", "subtitle": "Fundamentos de data engineering para projetos de IA"},
    {"id": "ai", "title": "AI", "subtitle": "Apps com LLM, AI Engineering, evals, RAG e escolha de modelos"},
]


def _items(prefix, rows):
    """Itens na ordem das linhas; o id vem do número da linha, não da posição."""
    return [{"id": f"{prefix}-{n:02d}", "title": t, "hours": h} for n, t, h in rows]


# Ordem dos tópicos = ordem de estudo: a agenda segue a posição global dos tópicos, não a trilha.
NODES = [
    # ---------------- Etapa 1: caminhos da Real Python ----------------
    {
        "id": "llm-apps", "section": "ai", "title": "Apps com LLM em Python",
        "description": "Construir aplicações com modelos de linguagem, do prompt ao agente.",
        "materials": ["Real Python: caminho LLM Application Development With Python"],
        "items": _items("llm-apps", [
            (1, "APIs de modelos: OpenAI, Ollama e OpenRouter", 4), (2, "Prompt engineering", 3),
            (3, "LangChain e LlamaIndex", 4), (4, "Embeddings e ChromaDB", 3),
            (5, "RAG: de documentos a respostas (MarkItDown)", 4), (6, "Agentes de IA", 3),
            (7, "Pydantic AI", 3), (8, "LangGraph", 4), (9, "MCP", 3),
            (10, "Projeto: protótipo de Q&A sobre documentos", 6),
        ]),
    },
    {
        "id": "pythonic", "section": "swe", "title": "Python idiomático",
        "description": "Código Python claro, tipado e fácil de manter.",
        "materials": ["Real Python: caminho Write More Pythonic Code"],
        "items": _items("pythonic", [
            (1, "Zen of Python e PEP 8", 1), (2, "Comprehensions e código idiomático", 2),
            (3, "Layout de aplicações", 1), (4, "Refatoração", 2), (5, "Duck typing e Protocols", 2),
            (6, "Type hints e checagem de tipos", 2), (7, "Documentação: docstrings e MkDocs", 1),
            (8, "Qualidade de código e Pylint", 1),
        ]),
    },
    {
        "id": "py-packages", "section": "swe", "title": "Módulos e pacotes",
        "description": "Organizar, instalar e distribuir código Python.",
        "materials": ["Real Python: caminho Modules and Packages"],
        "items": _items("py-packages", [
            (1, "Módulos, pacotes e __init__.py", 2), (2, "Sistema de import, namespace packages e __all__", 2),
            (3, "pip, PyPI e uv", 2), (4, "Publicar um pacote", 1), (5, "Executáveis com PyInstaller", 1),
        ]),
    },
    {
        "id": "fastapi", "section": "swe", "title": "FastAPI",
        "description": "APIs em Python para servir o protótipo de IA.",
        "materials": ["Real Python: caminho FastAPI: Python API Development With Light Speed"],
        "items": _items("fastapi", [
            (1, "Primeira API REST com FastAPI", 2), (2, "Modelos de requisição e resposta com Pydantic", 1),
            (3, "Páginas com Jinja2", 1), (4, "Projeto: API para o protótipo de IA", 3),
        ]),
    },
    {
        # Mesmo id do tópico "Python Avançado": as sessões ligadas a ele continuam num tópico que existe.
        "id": "py-advanced", "section": "swe", "title": "Python assíncrono",
        "description": "Chamadas em paralelo a modelos e APIs assíncronas.",
        "materials": [],
        "items": _items("py-advanced", [
            (2, "asyncio", 5),
        ]),
    },
    {
        "id": "testing-ci", "section": "swe", "title": "Testes e CI",
        "description": "Testes automatizados e integração contínua para apps de IA confiáveis.",
        "materials": ["Real Python: caminho Testing and Continuous Integration"],
        "items": _items("testing-ci", [
            (1, "pytest e TDD", 2), (2, "doctest e mocks", 2), (3, "Docker para testes", 1),
            (4, "CI com GitHub Actions", 2), (5, "Testar um app de IA: tools, dados e partes sem modelo", 1),
        ]),
    },
    # ---------------- Etapa 2: Entendendo Algoritmos ----------------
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
    # ---------------- Etapa 3: fundamentos de DE ----------------
    {
        "id": "databases", "section": "de", "title": "Databases",
        "description": "Modelagem, SQL e os tipos de banco usados em dados.",
        "materials": [],
        "items": _items("databases", [
            (1, "Modelagem relacional e normalização", 2), (2, "SQL avançado: joins, CTEs e window functions", 3),
            (5, "OLTP vs OLAP", 1), (7, "Data warehouse, data lake e lakehouse", 2),
        ]),
    },
    {
        "id": "py-data", "section": "de", "title": "Dados com Python",
        "description": "Ler, consultar e analisar dados em Python.",
        "materials": ["Real Python: caminho Database Access With Python (só a parte de dados)"],
        # NumPy e pandas vêm do antigo ML Aplicado com o mesmo id, para manter o progresso.
        "items": [
            *_items("applied-ml", [(1, "NumPy e pandas", 3)]),
            *_items("py-data", [
                (1, "SQL no Python e SQLAlchemy", 2), (2, "DuckDB para análise local", 1),
                (3, "Bancos vetoriais: quando usar cada um", 1),
            ]),
        ],
    },
    {
        "id": "aws", "section": "de", "title": "AWS",
        "description": "Serviços de nuvem mais usados em pipelines de dados.",
        "materials": [],
        "items": _items("aws", [
            (1, "IAM", 1.5), (2, "S3", 1.5), (5, "Glue e Athena", 2),
        ]),
    },
    {
        "id": "airflow", "section": "de", "title": "Airflow",
        "description": "Orquestração de pipelines.",
        "materials": [],
        "items": _items("airflow", [
            (1, "DAGs, tasks e operators", 2), (6, "Boas práticas: idempotência e retries", 1),
        ]),
    },
    {
        "id": "kafka", "section": "de", "title": "Kafka",
        "description": "Streaming de eventos.",
        "materials": [],
        "items": _items("kafka", [
            (6, "Streaming vs batch", 1.5),
        ]),
    },
    {
        "id": "spark", "section": "de", "title": "Spark",
        "description": "Processamento distribuído.",
        "materials": [],
        "items": _items("spark", [
            (1, "Arquitetura: driver e executors", 1.5), (6, "Formatos: Parquet e Delta", 1.5),
        ]),
    },
    {
        "id": "cube", "section": "de", "title": "Cube",
        "description": "Semantic layer entre os dados e quem consome.",
        "materials": [],
        "items": _items("cube", [
            (1, "O que é uma semantic layer", 1),
        ]),
    },
    # ---------------- Etapa 4: Arquitetura Limpa ----------------
    {
        "id": "clean-architecture", "section": "swe", "title": "Arquitetura Limpa",
        "description": "Princípios de design e arquitetura para estruturar apps de IA.",
        "materials": ["Livro: Arquitetura Limpa"],
        "items": _items("clean-architecture", [
            (3, "Parte III: Princípios de design (SOLID)", 3), (5, "Parte V: Arquitetura", 5),
            (6, "Parte VI: Detalhes", 2),
        ]),
    },
    # ---------------- Etapa 5: livro AI Engineering ----------------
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
    # ---------------- Etapa 6: próximos conceitos de AI Engineering ----------------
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
        "description": "Variações avançadas de RAG e quando usar cada uma.",
        "materials": ["Livro AI Engineering, cap. 6"],
        "items": _items("rag", [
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
            (3, "Modelos abertos vs proprietários", 1),
            (5, "Prompt vs RAG vs fine-tuning", 1.5), (6, "Roteamento e cascata de modelos", 1),
            (7, "Avaliar com os próprios dados", 1.5),
        ]),
    },
]
