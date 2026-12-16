# Oh My Roadmap

A self-hosted study planner for developers. You list what you want to learn, set the dates you have, and set how many hours you can study on each kind of day. The app tells you what to study each day, times your study sessions, tracks what you finished, and shows whether you will finish on time.

[Read in Brazilian Portuguese](README.pt-BR.md)

![Main screen: horizontal timeline, today's card, progress, day streak and projected finish](docs/screenshots/main.png)

The screenshot uses sample data. The app interface is in Brazilian Portuguese.

## Who it is for

Developers who study on their own, with a deadline, around a schedule that changes: work days, college days, vacations, and days with no study at all.

## The problem

Learning roadmaps list topics, but they do not say what to study today, whether your daily goal fits your calendar, or when you will actually finish. A single fixed daily goal also breaks as soon as your week changes. Oh My Roadmap connects the roadmap to your calendar, with a goal for each kind of day.

## Features (v1.1)

- **Horizontal timeline.** The main screen. Days and Weeks views, a row with the type of each day, a row with each day's goal and the minutes studied, and a strip with the full plan.
- **Today card.** The topic and items to study today, the day's goal and how much is done.
- **Session timer.** Start a session on an item. It lasts as long as the roadmap says, 45 minutes by default, and never more than the time left on the item. Choose 25, 45, 60 or 90 minutes, or any whole number from 5 to 180, in the roadmap edit form, or pick another length for one session before you start it. The timer pauses and resumes, takes 10 minutes more or less while it runs or is paused, rings an alarm at zero, can add 10 more minutes when the time is up, and saves the minutes when the session ends.
- **Several roadmaps.** Create, edit and switch roadmaps. One roadmap is active at a time.
- **Edit the content.** Add, rename, reorder, move and remove tracks and topics, and edit the materials of each track. A topic created in the app starts with one item of 1h.
- **Content and order.** The screen Conteúdo e ordem ("Content and order"), opened from the roadmap edit form, shows the study queue. Add, rename, link and remove the items of each topic, set the hours of each item from 0.5 to 99 in steps of 0.5, and move an item to another topic. Change the order of topics and items by mouse, by keyboard or from the menus, and with arrows on a phone. While an item has an open timer session, its hours and place are locked.
- **Import a roadmap.** From a `.md`, `.markdown`, `.txt` or `.json` file, or from pasted text, into the active roadmap, with a preview before saving. A `.json` file can set the estimated hours of each item; the other formats use 1h per item.
- **roadmap.sh link.** When you import topics, you can attach the link of a roadmap.sh page to them. The app stores the link only and never reads that site.
- **Plan with dates.** A start date and an end date, up to 3 years apart. The default time zone is `America/Sao_Paulo`, and it can be changed through the API.
- **Day types with goals.** Four day types: work and college, work without college, work vacation, and off. Each type has its own goal for Monday to Friday, Saturday and Sunday, chosen from 1h, 2h, 3h, 4h, 6h or 8h. Off days have no goal.
- **Periods.** Give a date range its own day type, such as vacation or off. When periods overlap, the most specific one wins. Changing a goal applies from today on and does not rewrite past days.
- **Daily agenda.** Each study day fills its goal with the time left on the next items, in roadmap order. An item that does not fit continues on the next study day. What does not fit before the end date stays out of the agenda, and the projected finish shows the later date.
- **Pace and projected finish.** The remaining work is spread over the goals of the coming days. The app shows the projected finish date, whether you are on track and the hours left.
- **Day streak with shields.** A day counts only when its goal is met. Every 3 goals met earn 1 shield, used automatically on a missed study day so the streak does not break. Off days do not break it.
- **Phone layout.** Every screen works on a phone browser.
- **Your data, your database.** Runs on your machine with Docker, with no account and no login. The app has no authentication: anyone who can open its address can read and change your data, so keep it only on `127.0.0.1` or on a private network. Data lives in Postgres: a local one by default, or a cloud database on Supabase or Neon.

The layout is inspired by roadmap.sh, but the project is not affiliated with it.

## Quick start

You need Docker with Compose 2.23.1 or newer. The app reads the database connection only from the `DATABASE_URL` variable. Every option uses the same `docker-compose.yml`.

| Option | Needs internet | Local Postgres starts | What to set |
|---|---|---|---|
| Local (default) | only for the build | yes | nothing, passwords are generated on first start |
| Supabase | yes | no | `OMR_LOCAL_DB=0` and `DATABASE_URL` |
| Neon | yes | no | `OMR_LOCAL_DB=0` and `DATABASE_URL` |

### Local (default)

```bash
docker compose up -d --build
```

Open `http://127.0.0.1:3333`. Compose starts the app and a `postgres:17-alpine` database. The database publishes no port on the host. Passwords are generated on the first start and kept in a Docker volume, so there is no password in the repository or in `.env`. On the first start the app comes with a sample roadmap. Edit it or create your own in Novo roadmap ("New roadmap").

Data lives in the `my-own-roadmap-sh_pg-data` volume. Restarting or rebuilding keeps it. Never run `docker compose down -v`: it deletes the volumes.

### Supabase

1. Create a project and run the role bootstrap once in the SQL Editor. It is the same SQL as `deploy/postgres/initdb/01-omr-bootstrap.sh`, with your own password in place of `:'pw'`.
2. Turn off the Data API, because the app talks to Postgres directly, and run `revoke execute on function public.rls_auto_enable() from public, anon, authenticated;` in the SQL Editor if that function exists.
3. Download the Supabase CA certificate to `deploy/certs/supabase-ca.crt`. Compose mounts that folder read-only.
4. Use the session pooler (port 5432, IPv4). On the pooler, the user includes the project ref: `omr_app.<project-ref>`.

```bash
# .env (kept out of git, chmod 600)
OMR_LOCAL_DB=0
DATABASE_URL=postgresql://omr_app.<project-ref>:<password>@<pooler-host>:5432/postgres?sslmode=verify-full&sslrootcert=/etc/omr/certs/supabase-ca.crt
```

Then start the app with `docker compose up -d --build`.

### Neon

Create the project, create the `omr_app` role and the `omr` schema with the same bootstrap SQL, and use the connection string from the dashboard:

```bash
# .env (kept out of git, chmod 600)
OMR_LOCAL_DB=0
DATABASE_URL=postgresql://omr_app:<password>@<endpoint>/<db>?sslmode=verify-full&sslrootcert=system
```

Then start the app with `docker compose up -d --build`.

### Keeping `DATABASE_URL` secret

- It stays in the backend only. It never goes into git, the image or the frontend.
- Never prefix it with `VITE_`: Vite puts `VITE_*` variables in the browser bundle.
- Keep it in a `.env` file with `chmod 600`, or in a file outside the repository that you pass at start time:

  ```bash
  OMR_LOCAL_DB=0 DATABASE_URL="$(cat /secure/path/database-url)" docker compose up -d --build
  ```

- A cloud database URL must set `sslmode` to `require`, `verify-ca` or `verify-full`. `disable` is accepted only for a local database. `require` encrypts the connection but does not check the identity of the server. Use `verify-full`, as in the examples above: it checks the certificate and the host name. `verify-ca` checks only the certificate.

Development setup, tests, migrations and the API reference are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) (in Brazilian Portuguese).

## Stack and architecture

- Frontend: React and Vite.
- Backend: FastAPI and Postgres (psycopg 3).
- One Docker image: FastAPI serves the API under `/api` and the React build under `/`.

```mermaid
flowchart LR
    B[Browser<br/>desktop or phone] -->|HTTP| A[FastAPI app<br/>/api and React build]
    A -->|DATABASE_URL| P[(Postgres<br/>local, Supabase or Neon)]
```

## Design

The screens were designed in Paper before any code was written. See the [public design page](https://app.paper.design/file/01M9V93J4T6EEM73RCRZMMYPB1). The captions on that page are in English, and the screens show the app in Portuguese.

## How this project was built

This app was built by a team of AI agents running on OpenBot, orchestrated by me as an AI Engineer. I acted as the product owner: I set the direction, made the product decisions and defined the rules every change must pass. The agents planned, designed, coded, reviewed and tested.

### The team

Each agent has one job, its own instructions and only the tools that job needs. They talk in a shared project channel and hand work to each other, like a small company.

| Agent | Responsibility | Main tools |
|---|---|---|
| CEO | Single point of contact with me. Routes requests to the right lead and returns one consolidated answer. | Team channel |
| CPO | Owns the product: what gets built, in which order, and the acceptance criteria. | Team channel, GitHub Issues |
| CTO | Owns engineering: breaks epics into pull requests, assigns work, checks results, then merges and deploys after I approve. | GitHub, CI results |
| Product Manager | Turns a request into an issue with scope, out of scope and acceptance criteria. | GitHub Issues |
| Scope Writer | Writes dated scope documents that wait for my approval. | GitHub Issues |
| UX & UI Designer | Designs every screen and state, on desktop and phone, before code starts. | Paper (design tool, via MCP) |
| Software Engineer | Plans and implements features in small pull requests, with tests. | Git, Docker, GitHub, test runners |
| Research Engineer | Checks official docs, versions and trade-offs before a technical decision. | Web search |
| Bug Fixer | Finds the cause of a reported failure and proves the fix on it. | Git, test runners |
| DevOps Engineer | Keeps the environments in Docker, inside a fixed CPU and memory budget, and runs backups before deploys. | Docker |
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
    E --> F[Software Engineer<br/>or Bug Fixer:<br/>branch, code, tests]
    F --> G[CI: tests, build,<br/>CodeQL, SonarCloud]
    G --> H[Change Reviewer and<br/>Security Reviewer]
    H --> I[QA Tester on a<br/>test environment]
    I --> J{All gates pass?}
    J -->|no| F
    J -->|yes| K{My approval}
    K -->|changes| F
    K -->|approved| L[Backup, merge,<br/>deploy, checks]
```

1. **Scope first.** Every feature starts as a GitHub issue with what is in, what is out and how "done" is checked. Large epics are split into slices, and each slice becomes one or more small pull requests.
2. **Design before code.** The designer delivers every screen and state (empty, error, loading, limits, phone) before implementation. Open questions come back to me as numbered decisions, not guesses.
3. **Small, verified changes.** The engineer works on its own branch, writes tests with each change and runs the full backend and frontend suites before opening the pull request. The pull request says what changed, what ran and what was not verified.
4. **Independent review.** The code is reviewed by agents that did not write it: one for bugs, one for security. Findings are fixed in the code or recorded as follow-up issues.
5. **QA on a running app.** The QA agent tests the build on a separate test environment with sample data, never on the real one.
6. **Merge only through the gates.** A pull request reaches `main` only when the reviews have no blocker, QA passes and CI, CodeQL and SonarCloud are green. The agent team prepares and tests; I approve each merge.
7. **Safe deploys.** Every deploy starts with a verified backup and a rollback path, and ends with checks on the running app.

### Guardrails

- **Protected `main`.** A repository ruleset requires a pull request for every change, blocks force pushes and branch deletion, and blocks the merge on high-severity CodeQL alerts.
- **Automated checks on every pull request.** Backend tests against a disposable Postgres, frontend build and tests, CodeQL and SonarCloud. Issues are fixed in the code; nothing is marked as a false positive to make a check pass.
- **Separated permissions.** Review and QA agents report findings; the fixes go back to the engineers, who write code only on their own branches.
- **Public by default, safe by default.** No secrets in the repository. Screenshots use sample data. In CI, tests never touch the production database: each run starts its own throwaway Postgres, which is gone when the run ends.
- **Shared memory and decisions.** Product decisions are written down once in the issues and the team channel and reused by every agent, so the same question is not asked twice.

## License

[MIT](LICENSE).
