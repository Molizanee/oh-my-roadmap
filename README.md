# my own roadmap.sh

Roadmap pessoal de estudos para virar AI Engineer, no estilo roadmap.sh, em linha horizontal.

- Frontend: React + Vite (JS puro), visual baseado no `DESIGN.md` (ElevenLabs).
- Backend: FastAPI + SQLite. Guarda status dos tópicos, sessões de estudo e metas diárias.
- Monolito: o FastAPI serve a API em `/api` e o build do React em `/`. Uma imagem, um serviço.

## Rodar

```bash
docker compose up -d --build
```

App em `http://127.0.0.1:3333`. O banco fica no volume `roadmap-data` (`/data/roadmap.db`).

Para acessar de outra máquina pela tailnet:

```bash
tailscale serve --bg 3333
```

## Desenvolvimento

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
