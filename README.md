# Oh My Roadmap

A self-hosted study planner for developers. You list what you want to learn, set the dates you have, and set how many hours you can study on each kind of day. The app tells you what to study each day, tracks what you finished, and shows whether you will finish on time.

![Main screen: plan dates, today's goal, progress, day streak and projected finish](docs/screenshots/screenshot-main.png)

![Calendar with each day's goal, and daily goals by day type](docs/screenshots/screenshot-calendar-goals.png)

Screenshots use sample data.

## Who it is for

Developers who study on their own, with a deadline, around a schedule that changes: work days, college days, vacations, and days with no study at all.

## The problem

Learning roadmaps list topics, but they do not say what to study today, whether your daily goal fits your calendar, or when you will actually finish. A single fixed daily goal also breaks as soon as your week changes. Oh My Roadmap connects the roadmap to your calendar, with a goal for each kind of day.

## What it does today

- **Study roadmap.** Tracks, topics and items with estimated hours. Mark each item as pending, in progress, done or skipped. Progress shows topics done out of the total.
- **Plan with dates.** Set a start date, an end date and a time zone. A plan can be up to 3 years long.
- **Day types with goals.** Four day types: work and college, work without college, work vacation, and off. Each type has its own goal for Monday to Friday, Saturday and Sunday, chosen from 1h, 2h, 3h, 4h, 6h or 8h. Off days have no goal.
- **Periods.** Mark a date range as vacation or off. When periods overlap, the most specific one wins. Changing a goal applies from today on and does not rewrite past days.
- **Calendar.** Every day of the plan with its type, its goal and the minutes you studied.
- **Daily agenda.** Each study day fills its goal with the time left on the next items, in roadmap order. Each item has its own estimate (1h to 10h), and an item that does not fit continues on the next study day: a 3h item with a 1h goal takes 3 days. An item you already studied enters only with what is left (estimate minus the minutes logged on it). Off days get no items, and what does not fit before the end date is shown as unscheduled. Today's goal counts what you already studied today; past days keep what was studied and finished on them. The agenda and the projected finish use the same hours.
- **Study sessions.** Log the minutes you studied, optionally linked to a roadmap item.
- **Pace and projected finish.** The app spreads the remaining work (each item's estimate minus the minutes logged on it) over the goals of the coming days. It shows the projected finish date, whether you are on track, the hours left, and how many goal hours fit before the end date.
- **Day streak with shields.** A day counts only when its goal is met. Every 3 goals met, in a row or not, earn 1 shield. A shield is used automatically on the first missed study day, so the streak does not break; that day keeps the streak but does not add to it. Off days and days outside the plan do not break it. The day closes at midnight in the plan's time zone.
- **Your data, your database.** Runs on your machine with Docker, with no account and no login. Data lives in Postgres: a local one by default, or a cloud database on Supabase or Neon.

The interface is in Brazilian Portuguese. The example content is an AI Engineer roadmap. The layout is inspired by roadmap.sh, but the project is not affiliated with it.

## Next steps

These are planned and not built yet:

- **Horizontal timeline as the main screen.** Days and weeks view, a row with the type of each day, a row with each day's goal, and a strip with the full plan.
- **Today card.** The topic and items for today, the day's goal, and how much is done.
- **Timer per item.** Start a session with the item's estimated time. It rings an alarm at zero and saves the minutes when the session ends.

## Stack

- Frontend: React and Vite.
- Backend: FastAPI and Postgres (psycopg 3).
- One Docker image: FastAPI serves the API under `/api` and the React build under `/`.

## How this project was built

This app was built by a team of AI agents running on OpenBot, orchestrated by me. I acted as the product owner and the only person who approves what reaches `main`. The agents planned, designed, coded, reviewed and tested; I set the direction, made the product decisions and validated every merge.

### The team

Each agent has one job, its own instructions and only the tools that job needs. They talk in a shared project channel and hand work to each other, like a small company.

| Agent | Responsibility | Main tools |
|---|---|---|
| CEO | Single point of contact with me. Routes requests to the right lead and returns one consolidated answer. | Team channel |
| CPO | Owns the product: what gets built and in which order. | Team channel, GitHub Issues |
| CTO | Owns engineering: breaks epics into pull requests, assigns work, checks results. | GitHub, CI results |
| Product Manager | Turns a request into an issue with scope, out of scope and acceptance criteria. | GitHub Issues and Projects |
| Scope Writer | Writes dated scope documents that wait for my approval. | GitHub Issues |
| UX & UI Designer | Designs every screen and state before code starts. | Paper (design tool, via MCP) |
| Software Engineer | Plans and implements features in small pull requests, with tests. | Git, Docker, GitHub, test runners |
| Research Engineer | Checks official docs, versions and trade-offs before a technical decision. | Web search |
| Bug Fixer | Finds the cause of a reported failure and proves the fix on it. | Git, test runners |
| DevOps Engineer | Keeps the dev and test environments in Docker, inside a fixed CPU and memory budget. | Docker |
| Change Reviewer | Reviews each diff for bugs, with the trigger and the smallest fix. | `gh pr diff` |
| Security Reviewer | Reviews each diff for security risks, with code evidence and a fix. | `gh pr diff`, code scanning |
| QA Tester | Tests the running app against the acceptance criteria and gives pass or fail with screenshots. | Headless browser |
| PR Shepherd | Keeps open pull requests moving to green. | GitHub |

### From a request to `main`

```mermaid
flowchart LR
    A[My request] --> B[CEO]
    B --> C[CPO and Product Manager:<br/>issue with acceptance criteria]
    C --> D[UX & UI Designer:<br/>screens in Paper]
    D --> E[CTO: split into PRs]
    E --> F[Software Engineer:<br/>branch, code, tests]
    F --> G[CI: tests, build,<br/>CodeQL, SonarCloud]
    G --> H[Change Reviewer and<br/>Security Reviewer]
    H --> I[QA Tester on a<br/>test environment]
    I --> J{My approval}
    J -->|approved| K[Merge to main]
    J -->|changes| F
```

1. **Scope first.** Every feature starts as a GitHub issue with what is in, what is out and how "done" is checked. Large epics are split into slices, and each slice becomes one or more small pull requests.
2. **Design before code.** The designer delivers every screen and state (empty, error, loading, limits) before implementation. Open questions come back to me as numbered decisions, not guesses.
3. **Small, verified changes.** The engineer works on its own branch and worktree, writes tests with each change and runs the full backend and frontend suites before opening the pull request. The pull request says what changed, what ran, and what was not verified.
4. **Independent review.** The code is reviewed by agents that did not write it: one for bugs, one for security. Findings are fixed in the code or recorded as follow-up issues.
5. **QA on a running app.** The QA agent tests the build on a separate test environment with sample data, never on the real one.
6. **I merge.** No agent merges on its own. A pull request reaches `main` only after I review and approve it.

### Guardrails

- **Protected `main`.** A repository ruleset requires a pull request for every change, blocks force pushes and branch deletion, requires the branch to be up to date with `main`, and blocks the merge on high-severity CodeQL alerts.
- **Automated checks on every pull request.** Backend tests against a disposable Postgres, frontend build and tests, CodeQL and SonarCloud. Issues are fixed in the code; nothing is marked as a false positive to make a check pass.
- **Separated permissions.** Review and QA agents report findings; the fixes go back to the engineers, who write code only on their own branches. Production changes need my explicit OK and a backup first.
- **Public by default, safe by default.** No secrets, personal data or real dates in the repository. Test data is fictional, and test databases are created per run and removed afterwards.
- **Shared memory and decisions.** Product decisions are written down once in the team channel and reused by every agent, so the same question is not asked twice.

Setup and development docs below are in Brazilian Portuguese.

## Rodar

O banco é Postgres. O app lê a conexão só da variável `DATABASE_URL` e não sobe sem ela.
A URL precisa dizer o `sslmode`: `disable` só vale para banco local (serviço do compose,
`localhost` ou IP privado); banco na nuvem exige `require`, `verify-ca` ou `verify-full`.
Três jeitos de rodar, todos com o mesmo `docker-compose.yml`:

```bash
# Local (padrão, sem internet depois do build): sobe app + Postgres
docker compose up -d --build

# Supabase ou Neon: o Postgres local não sobe (OMR_LOCAL_DB=0 e DATABASE_URL no .env, chmod 600)
docker compose up -d --build

# Supabase ou Neon sem .env, lendo a URL de um arquivo fora do repo
OMR_LOCAL_DB=0 DATABASE_URL="$(cat /caminho/seguro/database-url)" docker compose up -d --build
```

| Jeito | Precisa de internet | Postgres local sobe | O que definir |
|---|---|---|---|
| Local (padrão) | só no build | sim | nada (as senhas são geradas no primeiro start) |
| Supabase | sim | não | `OMR_LOCAL_DB=0` e `DATABASE_URL` |
| Neon | sim | não | `OMR_LOCAL_DB=0` e `DATABASE_URL` |

### 1. Local (padrão)

```bash
docker compose up -d --build
```

App em `http://127.0.0.1:3333`. Sobem o `app` e o `db` (`postgres:17-alpine`). O banco não publica
porta no host; só o app o alcança. Não há senha no repo nem no `.env`: no primeiro start, o serviço
`secrets` (roda e sai) gera senhas aleatórias para o Postgres e para o role `omr_app` no volume
`my-own-roadmap-sh_db-secrets`, e o bootstrap do compose cria o role `omr_app` (sem superuser) e o
schema `omr` com elas. Nos starts seguintes as senhas são as mesmas. O app lê a senha de um arquivo
`pgpass` desse volume, então a `DATABASE_URL` local não leva senha.

**Volume de banco criado antes das senhas geradas** (só uma vez, se o seu `pg-data` já existia com
as senhas padrão antigas): suba com `docker compose up -d --build` e troque as senhas dos roles para
as geradas, pelo socket local do container (nada aparece na tela):

```bash
docker compose exec db sh -c 'for r in postgres:db-admin-password omr_app:db-app-password; do
  psql -q -U postgres -d omr -v r="${r%%:*}" -v pw="$(cat /run/omr-secrets/${r#*:})" \
    <<< "ALTER ROLE :\"r\" PASSWORD :'"'"'pw'"'"';"; done'
docker compose restart app
```

**Onde ficam os dados:** no volume `my-own-roadmap-sh_pg-data`. O SQLite antigo continua no volume
`my-own-roadmap-sh_roadmap-data` (`/data/roadmap.db`) e não é apagado. Reiniciar ou reconstruir não
apaga nada. Nunca rode `docker compose down -v`: isso apaga os volumes. O nome do projeto é fixo
(`name: my-own-roadmap-sh`) para os volumes continuarem os mesmos mesmo se a pasta mudar de nome.

### 2. Supabase

1. Crie o projeto (plano free serve) e, no SQL Editor, rode uma vez o bootstrap do role
   (mesmo SQL de `deploy/postgres/initdb/01-omr-bootstrap.sh`, com a sua senha no lugar de `:'pw'`).
2. Desligue a Data API (Project Settings, Data API), já que o app fala direto com o Postgres, e rode
   `revoke execute on function public.rls_auto_enable() from anon, authenticated;` se ela existir.
3. Baixe o certificado CA do Supabase (Database Settings, SSL Configuration) para
   `deploy/certs/supabase-ca.crt`. O compose monta essa pasta em `/etc/omr/certs` (só leitura).
   O certificado é público; mesmo assim a pasta fica fora do git.
4. Use o **session pooler** (porta 5432, IPv4). A conexão direta do Supabase é só IPv6.
   No pooler o usuário leva o ref do projeto: `omr_app.<project-ref>`.

```bash
# .env (fora do git, chmod 600)
OMR_LOCAL_DB=0
DATABASE_URL=postgresql://omr_app.<project-ref>:<senha>@aws-0-<regiao>.pooler.supabase.com:5432/postgres?sslmode=verify-full&sslrootcert=/etc/omr/certs/supabase-ca.crt
```

`verify-full` confere o certificado do servidor. `sslmode=require` também funciona (só cifra, sem
conferir quem responde); use apenas para teste. No plano free o projeto pausa após 7 dias sem
atividade no banco; o uso diário do app já conta como atividade.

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

As senhas do Postgres de teste também são geradas no primeiro start (volume
`oh-my-roadmap-dev_dev-secrets`). Se o `dev-pg` já existia com as senhas padrão antigas, troque-as
uma vez como em "Volume de banco criado antes das senhas geradas", usando
`docker compose -f docker-compose.dev.yml exec db ...` e `restart app`.

App de teste em `http://127.0.0.1:3334`, já em Postgres. No start o app aplica as migrações e o
seed. Se o volume tiver uma cópia de backup do SQLite com progresso (`.dev-seed/roadmap.db`, que o
serviço `seed` coloca em `/data/roadmap.db`) e o Postgres ainda estiver vazio, o app **não sobe**
até você copiar os dados (ver "Trava de start" abaixo):

```bash
docker compose -f docker-compose.dev.yml run --rm app python -m app.migrate_sqlite /data/roadmap.db
docker compose -f docker-compose.dev.yml up -d app
```

```bash
docker compose -f docker-compose.dev.yml logs -f app   # logs
docker compose -f docker-compose.dev.yml down          # derrubar, mantém o banco de teste
docker compose -f docker-compose.dev.yml down -v       # derrubar e apagar o banco de teste
```

`.dev-seed/` e qualquer `.db` ficam fora do git e da imagem.

### Migrar do SQLite (app antigo) para o Postgres

`python -m app.migrate_sqlite <arquivo.db>` copia um backup do SQLite para o Postgres de
`DATABASE_URL`:

- abre o arquivo só para leitura (use sempre uma cópia do backup, nunca o volume do app real);
- aplica as migrações antes, então funciona com um banco vazio;
- faz tudo numa transação e confere a contagem de cada tabela; se algo não bater, nada é gravado;
- acerta a sequência de `sessions.id`;
- rodar de novo com o mesmo arquivo não muda nada;
- nunca sobrescreve nem ressuscita dado do usuário. Ele para sem gravar se o Postgres tiver
  progresso, sessão ou meta que não está no arquivo. Se o Postgres já tiver progresso ou sessões
  (depois da virada), para também quando um item, sessão ou meta está diferente do arquivo ou foi
  apagado no Postgres. A mensagem diz a tabela e as chaves.

Na primeira cópia (Postgres sem progresso nem sessões), as settings do arquivo substituem as do
Postgres, e o plano é refeito com `create_plan` (migração 0002) a partir dos períodos do arquivo.

O passo a passo da virada do app real está no runbook da MOL-82 (fora do repo).

### Trava de start

Se o arquivo SQLite antigo existir (`/data/roadmap.db`, ou o caminho em `LEGACY_SQLITE_PATH`) e
tiver progresso ou sessões, mas `progress` e `sessions` do Postgres estiverem vazias, o app recusa
subir e diz para rodar `python -m app.migrate_sqlite <arquivo>`. Isso evita o deploy que sobe um
Postgres novo e mostra o progresso zerado sem avisar. O arquivo só é lido. Como o app não sobe, rode a cópia
num container avulso (`docker compose run --rm app ...`), não com `exec`. Para começar do zero de
propósito, suba com `OMR_IGNORE_LEGACY_SQLITE=1`.

### Migrações do schema

Arquivos SQL numerados em `backend/app/migrations/` (`0001_init.sql`, ...). O app aplica as
pendentes no start, uma transação por arquivo, registradas em `schema_migrations`; rodar de novo
não tem efeito. Para aplicar à mão: `python -m app.migrate`. Nunca edite um arquivo já aplicado:
mudança nova é arquivo novo. Toda tabela nova leva `ENABLE ROW LEVEL SECURITY` (sem policies: só o
role do app, dono das tabelas, acessa). Antes de aplicar qualquer coisa, a migração confere a
conexão e para se o schema atual não for `omr` ou se o role tiver superuser ou BYPASSRLS: rode o
bootstrap (`deploy/postgres/initdb/01-omr-bootstrap.sh`) e conecte como `omr_app`.

### Backup do SQLite antigo

O banco antigo usa WAL. Faça o backup pela API do SQLite, nunca copiando só o `.db`:

```bash
docker exec my-own-roadmap-sh python -c "import sqlite3; s=sqlite3.connect('file:/data/roadmap.db?mode=ro', uri=True); d=sqlite3.connect('/tmp/roadmap-backup.db'); s.backup(d); d.close()"
docker cp my-own-roadmap-sh:/tmp/roadmap-backup.db ./roadmap-$(date +%F).db
docker exec my-own-roadmap-sh rm -f /tmp/roadmap-backup.db
```

### Testes

Os testes precisam de um Postgres **descartável**: eles apagam as tabelas do schema no início.
Nunca aponte para o banco real nem para o do 3334. Um jeito rápido com Docker:

```bash
# senhas geradas na hora; o libpq lê a do omr_app de um pgpass temporário
export OMR_DB_PASSWORD="$(openssl rand -hex 24)" PGPASSFILE="$(mktemp)"
echo "localhost:55432:omr:omr_app:$OMR_DB_PASSWORD" > "$PGPASSFILE"
docker run -d --name omr-test-pg -e POSTGRES_PASSWORD="$(openssl rand -hex 24)" -e POSTGRES_DB=omr \
  -e OMR_DB_PASSWORD -v "$PWD/deploy/postgres/initdb:/docker-entrypoint-initdb.d:ro" \
  -p 127.0.0.1:55432:5432 postgres:17-alpine
cd backend && pip install --only-binary :all: --require-hashes -r requirements-dev.lock
DATABASE_URL='postgresql://omr_app@localhost:55432/omr?sslmode=disable' python -m pytest -q
docker rm -f omr-test-pg && rm -f "$PGPASSFILE"
```

O teste de RLS com um segundo role só roda com `OMR_TEST_PROBE_URL`, e o teste que barra superuser
só roda com `OMR_TEST_ADMIN_URL` (URL do superuser do mesmo banco descartável). O CI define os dois.

O CI (GitHub Actions) sobe um `postgres:17-alpine` descartável com `docker run`, com senhas geradas
na hora (`openssl rand`, mascaradas no log, lidas de um `pgpass` temporário), roda os testes e o
build do front em cada PR. As dependências do CI ficam travadas com hash em
`backend/requirements-dev.lock`. Depois de mudar `requirements.txt` ou `requirements-dev.txt`, gere o
lock de novo com Python 3.13:

```bash
cd backend && pip install pip-tools && pip-compile --generate-hashes --allow-unsafe --strip-extras --no-emit-index-url -o requirements-dev.lock requirements-dev.txt
```

### Sem Docker

```bash
# backend
cd backend && pip install -r requirements.txt
DATABASE_URL='postgresql://omr_app:<senha>@localhost:5432/omr?sslmode=disable' \
  uvicorn app.main:app --reload --port 8000

# frontend (proxy de /api para :8000)
cd frontend && npm install && npm run dev
```

## Editar o conteúdo

O conteúdo fica em `backend/app/seed.py`: `SECTIONS`, `NODES` e itens com horas estimadas. Ao
reiniciar, o seed é sincronizado por id sem apagar o progresso dos itens que continuam existindo.

Cada item tem o número escrito na linha, e o id é o tópico mais esse número (`(5, "OLTP vs OLAP", 1)`
em `databases` é `databases-05`). Remover uma linha não muda o id das outras. Nunca renumere nem
reuse um número.

Item ou tópico removido do seed sai de `items` e `nodes` no próximo start. As linhas dele em
`progress` e `sessions` ficam no banco:

- As sessões continuam contando os minutos do dia (calendário, streak e metas).
- O progresso dele não entra em itens feitos, total, horas restantes, previsão nem agenda, porque
  essas contas partem dos itens que existem.
- Para trazer de volta, recoloque a linha com o mesmo tópico e o mesmo número (e o tópico, se ele
  saiu inteiro). No próximo start o item volta com o status e as sessões de antes. O histórico do
  git guarda o texto de cada linha removida.

Antes de subir um corte no banco real, faça um backup do Postgres: o sync apaga as linhas de
`items` e `nodes` que saíram.

## Plano, tipos de dia e metas

O plano vive no banco (tabelas `roadmaps`, `day_types`, `day_type_goals` e `plan_periods`, criadas
pela migração 0002) e muda pela API ou pela tela de metas, nunca pelo repo. O repo é público e não
guarda datas pessoais. Num banco novo, o start cria um plano de exemplo de 12 semanas a partir de
hoje, sem nenhum período.

- **Tipos de dia:** Trabalho e faculdade (padrão), Trabalho sem faculdade, Férias do trabalho e Off.
- **Tipo de cada dia:** o período que cobre a data. Se dois se cruzam, vence o mais específico:
  Off, depois Férias do trabalho, depois Trabalho sem faculdade. Sem período, vale o tipo padrão.
  Sábado e domingo seguem a mesma regra.
- **Meta:** por tipo e por classe do dia (seg a sex, sábado, domingo), escolhida entre 1h, 2h, 3h,
  4h, 6h e 8h. Off não tem meta. Trocar uma meta vale de hoje em diante; os dias que já passaram
  continuam com a meta antiga.
- **Metas iniciais (seg a sex / sáb / dom):** Trabalho sem faculdade 3h/6h/3h, Trabalho e faculdade
  1h/1h/1h, Férias do trabalho 6h/6h/3h.
- **Fora do plano:** dias antes do início ou depois do fim não têm tipo nem meta. Sessões e progresso
  nesses dias continuam guardados e contam no total estudado.
- **Fuso:** "hoje" é a data no fuso do roadmap (`America/Sao_Paulo` por padrão, muda com
  `PUT /api/plan`). O pacote `tzdata` está no `requirements.txt` para o fuso funcionar em imagens
  sem a base de fusos do sistema.

### Ajustar as datas do plano

Um banco que já tinha conteúdo antes da migração 0002 (ou a primeira cópia de um SQLite antigo)
recebe as datas do plano do autor. Para usar as suas, mude início, fim e fuso pelo `PUT /api/plan`
(todos os campos são opcionais). O plano pode ter no máximo 3 anos. Exemplo com datas fictícias:

```bash
curl -X PUT http://127.0.0.1:3333/api/plan -H 'Content-Type: application/json' \
  -d '{"start_date": "2030-01-07", "end_date": "2030-03-31", "timezone": "America/Sao_Paulo"}'
```

Os períodos (férias, dias off) mudam pelo `/api/periods`, e as metas pela tela ou pelo
`PUT /api/day-types/{id}/goal`.

## API

| Método | Rota | Uso |
|---|---|---|
| GET | `/api/roadmap` | Nós, itens, status e previsão por nó |
| PUT | `/api/items/{id}/status` | `pending`, `in_progress`, `done`, `skipped` |
| GET | `/api/calendar` | Dias do plano (e hoje) com tipo, meta e minutos estudados |
| GET | `/api/summary` | Números do topo (hoje, progresso, sequência, shields, previsão, ritmo) |
| GET | `/api/streak?days=14` | Sequência, shields, progresso do próximo shield e o status dos últimos dias (até 400) |
| GET/POST/DELETE | `/api/sessions` | Sessões de estudo (`item_id` opcional; `day` padrão hoje, nunca no futuro) |
| GET/PUT | `/api/plan` | Plano: datas, fuso, tipos de dia, metas, períodos, totais e ritmo |
| PUT | `/api/day-types/{id}/goal` | As 3 metas do tipo (`weekday`, `saturday`, `sunday`) |
| GET/POST | `/api/periods` | Períodos do plano |
| PUT/DELETE | `/api/periods/{id}` | Editar ou apagar um período |
| GET | `/api/days?from=&to=` | Tipo e meta de cada dia (até 400 dias por chamada) |
| GET | `/api/agenda?date=` ou `?from=&to=` | Agenda do dia (padrão hoje) ou de até 400 dias: por item, minutos no dia, quanto falta, se continua de outro dia e se termina no dia; tópicos, trilha e "dia x/y" de cada tópico; o que não cabe até o fim do plano |

## Licença

[MIT](LICENSE).
