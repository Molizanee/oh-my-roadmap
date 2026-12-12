# Oh My Roadmap

Roadmap pessoal de estudos para devs, numa linha do tempo horizontal de dias e semanas, no estilo
do roadmap.sh. Roda no seu computador, sem conta e sem login: os dados ficam num arquivo SQLite local.
O conteúdo de exemplo é o roadmap AI Engineer do autor.

- Frontend: React + Vite (JS puro), visual baseado no `DESIGN.md` (ElevenLabs).
- Backend: FastAPI + SQLite. Guarda status dos tópicos, sessões de estudo e metas diárias.
- Monolito: o FastAPI serve a API em `/api` e o build do React em `/`. Uma imagem, um serviço.

## Rodar

O banco é Postgres (migração do SQLite em andamento, MOL-82). O app lê a conexão da variável
`DATABASE_URL`. Três jeitos de rodar, todos com o mesmo `docker-compose.yml`:

| Jeito | Precisa de internet | Postgres local sobe | O que definir |
|---|---|---|---|
| Local (padrão) | só no build | sim | nada (ou senhas no `.env`) |
| Supabase | sim | não | `OMR_LOCAL_DB=0` e `DATABASE_URL` |
| Neon | sim | não | `OMR_LOCAL_DB=0` e `DATABASE_URL` |

### 1. Local (padrão)

```bash
cp .env.example .env && chmod 600 .env   # opcional: troque as senhas locais
docker compose up -d --build
```

App em `http://127.0.0.1:3333`. Sobem dois serviços: `app` e `db` (`postgres:17-alpine`). O banco
não publica porta no host; só o app o alcança. No primeiro start, `deploy/postgres/initdb/` cria o
role `omr_app` (sem superuser) e o schema `omr`. Sem `.env`, valem senhas padrão de uso local; como
o banco não tem porta aberta, elas só importam se você expuser o Postgres.

**Onde ficam os dados:** no volume `my-own-roadmap-sh_pg-data`. O SQLite antigo continua no volume
`my-own-roadmap-sh_roadmap-data` (`/data/roadmap.db`) e não é apagado. Reiniciar ou reconstruir não
apaga nada. Nunca rode `docker compose down -v`: isso apaga os volumes. O nome do projeto é fixo
(`name: my-own-roadmap-sh`) para os volumes continuarem os mesmos mesmo se a pasta mudar de nome.

### 2. Supabase

1. Crie o projeto (plano free serve) e, no SQL Editor, rode uma vez o bootstrap do role
   (mesmo SQL de `deploy/postgres/initdb/01-omr-bootstrap.sh`, com a sua senha no lugar de `:'pw'`).
2. Desligue a Data API (Project Settings, Data API), já que o app fala direto com o Postgres.
3. Use o **session pooler** (porta 5432, IPv4). A conexão direta do Supabase é só IPv6.
   No pooler o usuário leva o ref do projeto: `omr_app.<project-ref>`.

```bash
# .env (fora do git, chmod 600)
OMR_LOCAL_DB=0
DATABASE_URL=postgresql://omr_app.<project-ref>:<senha>@aws-0-<regiao>.pooler.supabase.com:5432/postgres?sslmode=require
```

Para `sslmode=verify-full`, baixe o certificado CA do Supabase (Database Settings) e acrescente
`&sslrootcert=/caminho/no/container/prod-ca-2021.crt`. No plano free o projeto pausa após 7 dias
sem atividade no banco; o uso diário do app já conta como atividade.

### 3. Neon

Crie o projeto, crie o role `omr_app` e o schema `omr` (mesmo SQL do bootstrap) e use a string de
conexão do painel:

```bash
# .env (fora do git, chmod 600)
OMR_LOCAL_DB=0
DATABASE_URL=postgresql://omr_app:<senha>@<endpoint>.<regiao>.aws.neon.tech/<db>?sslmode=verify-full&sslrootcert=system
```

O Neon suspende o compute ocioso e acorda sozinho na próxima conexão (a primeira demora um pouco).

### Onde fica o segredo `DATABASE_URL`

- Só no backend. O compose passa a variável para o container `app` por interpolação; ela nunca vai
  para o git, para a imagem (o `.env` está no `.gitignore` e no `.dockerignore`) nem para o front.
- Nunca use o prefixo `VITE_`: o Vite coloca variáveis `VITE_*` no bundle que vai para o navegador.
- Guarde em um `.env` com `chmod 600` ou, num servidor, em um arquivo fora do repo e passe na hora:

  ```bash
  OMR_LOCAL_DB=0 DATABASE_URL="$(cat /caminho/seguro/database-url)" docker compose up -d
  ```

- Quem tem acesso ao Docker do host consegue ler a variável (`docker inspect`). Trate esse acesso
  como acesso de administrador.

Para acessar de outra máquina pela tailnet:

```bash
tailscale serve --bg 3333
```

## Desenvolvimento

### Ambiente de teste em Docker (porta 3334)

Separado do app real: projeto `oh-my-roadmap-dev`, imagem, containers e volumes próprios
(`oh-my-roadmap-dev_dev-data` para o SQLite de teste, `oh-my-roadmap-dev_dev-pg` para o Postgres de
teste). Limites: app 0.3 vCPU / 256 MB, db 0.25 vCPU / 256 MB, seed 0.1 vCPU / 64 MB (roda e sai).
O Postgres de teste não tem porta no host; para um `psql`:
`docker compose -f docker-compose.dev.yml exec db psql -U omr_app -d omr`.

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
cd backend && pip install -r requirements-dev.txt && python -m pytest -q
```

O CI (GitHub Actions) roda esses testes e o build do front em cada PR.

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
