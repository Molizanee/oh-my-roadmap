# Oh My Roadmap

Roadmap pessoal de estudos para devs, numa linha do tempo horizontal de dias e semanas, no estilo
do roadmap.sh. Roda no seu computador, sem conta e sem login: os dados ficam num arquivo SQLite local.
O conteúdo de exemplo é o roadmap AI Engineer do autor.

- Frontend: React + Vite (JS puro), visual baseado no `DESIGN.md` (ElevenLabs).
- Backend: FastAPI + SQLite. Guarda status dos tópicos, sessões de estudo e metas diárias.
- Monolito: o FastAPI serve a API em `/api` e o build do React em `/`. Uma imagem, um serviço.

## Rodar

```bash
docker compose up -d --build
```

App em `http://127.0.0.1:3333`.

**Onde ficam os dados:** num volume do Docker, `my-own-roadmap-sh_roadmap-data`, no arquivo
`/data/roadmap.db`. Reiniciar ou reconstruir o app não apaga nada. O nome do projeto do compose é
fixo (`name: my-own-roadmap-sh`) para o volume continuar o mesmo mesmo se a pasta mudar de nome.

Para acessar de outra máquina pela tailnet:

```bash
tailscale serve --bg 3333
```

## Desenvolvimento

### Ambiente de teste em Docker (porta 3334)

Separado do app real: projeto `oh-my-roadmap-dev`, imagem, container e volume próprios
(`oh-my-roadmap-dev_dev-data`). Limites: app 0.5 vCPU / 256 MB, seed 0.25 vCPU / 64 MB.

```bash
# 1. (opcional) usar uma cópia de um backup como banco inicial
mkdir -p .dev-seed && cp /caminho/do/backup/roadmap-AAAA-MM-DD.db .dev-seed/roadmap.db

# 2. subir
docker compose -f docker-compose.dev.yml up -d --build
```

App de teste em `http://127.0.0.1:3334`. Sem `.dev-seed/roadmap.db`, o app cria um banco novo
a partir do seed. A cópia só é usada quando o volume de teste está vazio.

```bash
docker compose -f docker-compose.dev.yml logs -f app   # logs
docker compose -f docker-compose.dev.yml down          # derrubar, mantém o banco de teste
docker compose -f docker-compose.dev.yml down -v       # derrubar e apagar o banco de teste
```

`.dev-seed/` e qualquer `.db` ficam fora do git e da imagem.

### Backup do banco real

O banco usa WAL. Faça o backup pela API do SQLite, nunca copiando só o `.db`:

```bash
docker exec my-own-roadmap-sh python -c "import sqlite3; s=sqlite3.connect('file:/data/roadmap.db?mode=ro', uri=True); d=sqlite3.connect('/tmp/roadmap-backup.db'); s.backup(d); d.close()"
docker cp my-own-roadmap-sh:/tmp/roadmap-backup.db ./roadmap-$(date +%F).db
docker exec my-own-roadmap-sh rm -f /tmp/roadmap-backup.db
```

### Testes

```bash
cd backend && pip install --only-binary :all: --require-hashes -r requirements-dev.lock && python -m pytest -q
```

O CI (GitHub Actions) roda esses testes e o build do front em cada PR. As dependências do CI ficam travadas com hash em `backend/requirements-dev.lock`. Depois de mudar `requirements.txt` ou `requirements-dev.txt`, gere o lock de novo com Python 3.13:

```bash
cd backend && pip install pip-tools && pip-compile --generate-hashes --allow-unsafe --strip-extras --no-emit-index-url -o requirements-dev.lock requirements-dev.txt
```

### Sem Docker

```bash
# backend
cd backend && pip install -r requirements.txt
DB_PATH=./roadmap.db uvicorn app.main:app --reload --port 8000

# frontend (proxy de /api para :8000)
cd frontend && npm install && npm run dev
```

## Editar o conteúdo

Tudo fica em `backend/app/seed.py`:

- `SECTIONS`, `NODES` e itens com horas estimadas.
- `PERIODS`: férias do trabalho (estudo o dia todo ou off).
- `PLAN_START` / `PLAN_END`: janela das férias da faculdade.
- `DEFAULT_SETTINGS`: meta diária em férias (x) e em dia de trabalho (y). Editável na tela.

Ao reiniciar, o seed é sincronizado por id sem apagar o progresso dos itens que continuam existindo.

## API

| Método | Rota | Uso |
|---|---|---|
| GET | `/api/roadmap` | Nós, itens, status e previsão por nó |
| PUT | `/api/items/{id}/status` | `pending`, `in_progress`, `done`, `skipped` |
| GET | `/api/calendar` | Dias do plano com tipo, meta e minutos estudados |
| GET | `/api/summary` | Números do topo (hoje, progresso, sequência, previsão) |
| GET/POST/DELETE | `/api/sessions` | Sessões de estudo |
| PUT | `/api/settings` | Metas x e y em minutos |

## Licença

[MIT](LICENSE).
