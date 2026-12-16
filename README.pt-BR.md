# Oh My Roadmap

Um planejador de estudos para devs, que roda na sua máquina. Você lista o que quer aprender, define as datas que tem e quantas horas pode estudar em cada tipo de dia. O app diz o que estudar a cada dia, cronometra as sessões, guarda o que você terminou e mostra se você vai terminar no prazo.

[Read in English](README.md)

![Tela principal: timeline horizontal, card Hoje, progresso, sequência de dias e previsão de término](docs/screenshots/main.png)

O print usa dados de exemplo. A interface do app é em português.

## Para quem é

Devs que estudam por conta própria, com prazo, em volta de uma rotina que muda: dias de trabalho, dias de faculdade, férias e dias sem estudo nenhum.

## O problema

Roadmaps de estudo listam tópicos, mas não dizem o que estudar hoje, se a sua meta diária cabe no seu calendário nem quando você vai terminar de verdade. Uma meta diária fixa também quebra assim que a semana muda. O Oh My Roadmap liga o roadmap ao seu calendário, com uma meta para cada tipo de dia.

## Funcionalidades (v1.1)

- **Timeline horizontal.** A tela principal. Visões Dias e Semanas, uma linha com o tipo de cada dia, uma linha com a meta de cada dia e os minutos estudados, e uma faixa com o plano inteiro.
- **Card Hoje.** O tópico e os itens de hoje, a meta do dia e quanto já foi feito.
- **Timer da sessão.** Comece uma sessão num item. Ela dura o que o roadmap define, 45 minutos por padrão, e nunca passa do tempo que falta no item. Escolha 25, 45, 60 ou 90 minutos, ou qualquer número inteiro de 5 a 180, em Editar roadmap, ou outra duração só para uma sessão antes de começar. O timer pausa e retoma, aceita 10 minutos a mais ou a menos rodando ou pausado, toca um alarme no zero, pode somar mais 10 minutos quando o tempo acaba e salva os minutos quando a sessão termina.
- **Vários roadmaps.** Crie, edite e troque de roadmap. Um roadmap fica ativo por vez.
- **Editar o conteúdo.** Crie, renomeie, reordene, mova e remova trilhas e tópicos, e edite os materiais de cada trilha. Um tópico criado no app começa com um item de 1h.
- **Conteúdo e ordem.** Essa tela, aberta por Editar roadmap, mostra a fila de estudo. Crie, renomeie e remova os itens de cada tópico, guarde um link em cada um, defina as horas de 0,5 a 99, de meia em meia hora, e mova um item para outro tópico. Mude a ordem dos tópicos e dos itens com o mouse, o teclado ou os menus, e com setas no celular. Com uma sessão aberta no timer, as horas e o lugar do item ficam travados.
- **Importar um roadmap.** De um arquivo `.md`, `.markdown`, `.txt` ou `.json`, ou de um texto colado, para o roadmap ativo, com prévia antes de salvar. Um arquivo `.json` pode definir as horas estimadas de cada item; os outros formatos usam 1h por item.
- **Link do roadmap.sh.** Ao importar tópicos, você pode guardar neles o link de uma página do roadmap.sh. O app guarda só o link e nunca lê esse site.
- **Plano com datas.** Data de início e data de fim, com até 3 anos entre elas. O fuso padrão é `America/Sao_Paulo` e pode ser trocado pela API.
- **Tipos de dia com metas.** Quatro tipos: trabalho e faculdade, trabalho sem faculdade, férias do trabalho e off. Cada tipo tem a sua meta para segunda a sexta, sábado e domingo, escolhida entre 1h, 2h, 3h, 4h, 6h e 8h. Dias off não têm meta.
- **Períodos.** Dê a um intervalo de datas o seu próprio tipo de dia, como férias ou off. Quando dois períodos se cruzam, vence o mais específico. Trocar uma meta vale de hoje em diante e não reescreve os dias passados.
- **Agenda do dia.** Cada dia de estudo preenche a meta com o que falta nos próximos itens, na ordem do roadmap. Um item que não cabe continua no próximo dia de estudo. O que não cabe até a data de fim fica fora da agenda, e a previsão de término mostra a data mais tarde.
- **Ritmo e previsão de término.** O trabalho que falta é distribuído pelas metas dos próximos dias. O app mostra a data prevista de término, se você está no ritmo e as horas que faltam.
- **Sequência de dias com shields.** Um dia só conta quando a meta é cumprida. A cada 3 metas cumpridas você ganha 1 shield, usado sozinho num dia de estudo perdido para a sequência não quebrar. Dias off não quebram a sequência.
- **Celular.** Todas as telas funcionam no navegador do celular.
- **Seus dados, seu banco.** Roda na sua máquina com Docker, sem conta e sem login. O app não tem autenticação: quem abrir o endereço dele pode ver e mudar os seus dados, então deixe só no `127.0.0.1` ou numa rede privada. Os dados ficam no Postgres: um local por padrão, ou um banco na nuvem no Supabase ou no Neon.

O layout é inspirado no roadmap.sh, mas o projeto não tem ligação com ele.

## Como rodar

Você precisa do Docker com Compose 2.23.1 ou mais novo. O app lê a conexão com o banco só da variável `DATABASE_URL`. Todos os jeitos usam o mesmo `docker-compose.yml`.

| Jeito | Precisa de internet | Postgres local sobe | O que definir |
|---|---|---|---|
| Local (padrão) | só no build | sim | nada, as senhas são geradas no primeiro start |
| Supabase | sim | não | `OMR_LOCAL_DB=0` e `DATABASE_URL` |
| Neon | sim | não | `OMR_LOCAL_DB=0` e `DATABASE_URL` |

### Local (padrão)

```bash
docker compose up -d --build
```

Abra `http://127.0.0.1:3333`. O Compose sobe o app e um banco `postgres:17-alpine`. O banco não publica porta no host. As senhas são geradas no primeiro start e ficam num volume do Docker, então não há senha no repositório nem no `.env`. No primeiro start o app traz um roadmap de exemplo. Edite esse ou crie o seu em Novo roadmap.

Os dados ficam no volume `my-own-roadmap-sh_pg-data`. Reiniciar ou reconstruir não apaga nada. Nunca rode `docker compose down -v`: isso apaga os volumes.

### Supabase

1. Crie o projeto e rode uma vez o bootstrap do role no SQL Editor. É o mesmo SQL de `deploy/postgres/initdb/01-omr-bootstrap.sh`, com a sua senha no lugar de `:'pw'`.
2. Desligue a Data API, porque o app fala direto com o Postgres, e rode `revoke execute on function public.rls_auto_enable() from public, anon, authenticated;` no SQL Editor se essa função existir.
3. Baixe o certificado CA do Supabase para `deploy/certs/supabase-ca.crt`. O Compose monta essa pasta só para leitura.
4. Use o session pooler (porta 5432, IPv4). No pooler, o usuário leva o ref do projeto: `omr_app.<project-ref>`.

```bash
# .env (fora do git, chmod 600)
OMR_LOCAL_DB=0
DATABASE_URL=postgresql://omr_app.<project-ref>:<senha>@<host-do-pooler>:5432/postgres?sslmode=verify-full&sslrootcert=/etc/omr/certs/supabase-ca.crt
```

Depois suba o app com `docker compose up -d --build`.

### Neon

Crie o projeto, crie o role `omr_app` e o schema `omr` com o mesmo SQL do bootstrap e use a string de conexão do painel:

```bash
# .env (fora do git, chmod 600)
OMR_LOCAL_DB=0
DATABASE_URL=postgresql://omr_app:<senha>@<endpoint>/<db>?sslmode=verify-full&sslrootcert=system
```

Depois suba o app com `docker compose up -d --build`.

### Como guardar a `DATABASE_URL`

- Ela fica só no backend. Nunca vai para o git, para a imagem nem para o front.
- Nunca use o prefixo `VITE_`: o Vite coloca as variáveis `VITE_*` no código que vai para o navegador.
- Guarde num `.env` com `chmod 600`, ou num arquivo fora do repositório que você passa na hora do start:

  ```bash
  OMR_LOCAL_DB=0 DATABASE_URL="$(cat /caminho/seguro/database-url)" docker compose up -d --build
  ```

- A URL de um banco na nuvem precisa ter `sslmode` igual a `require`, `verify-ca` ou `verify-full`. `disable` só vale para banco local. `require` cifra a conexão, mas não confere a identidade do servidor. Use `verify-full`, como nos exemplos acima: ele confere o certificado e o nome do servidor. `verify-ca` confere só o certificado.

Ambiente de desenvolvimento, testes, migrações e a referência da API estão em [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Stack e arquitetura

- Frontend: React e Vite.
- Backend: FastAPI e Postgres (psycopg 3).
- Uma imagem Docker: o FastAPI serve a API em `/api` e o build do React em `/`.

```mermaid
flowchart LR
    B[Navegador<br/>desktop ou celular] -->|HTTP| A[App FastAPI<br/>/api e build do React]
    A -->|DATABASE_URL| P[(Postgres<br/>local, Supabase ou Neon)]
```

## Design

As telas foram desenhadas no Paper antes de qualquer código. Veja a [página pública do design](https://app.paper.design/file/01M9V93J4T6EEM73RCRZMMYPB1). As legendas da página estão em inglês e as telas mostram o app em português.

## Como este projeto foi construído

Este app foi construído por um time de agentes de IA rodando no OpenBot, orquestrado por mim como AI Engineer. Eu fiz o papel de dono do produto: defini a direção, tomei as decisões de produto e defini as regras que toda mudança precisa passar. Os agentes planejaram, desenharam, programaram, revisaram e testaram.

### O time

Cada agente tem um trabalho, as suas próprias instruções e só as ferramentas que esse trabalho pede. Eles conversam num canal do projeto e passam o trabalho uns para os outros, como uma empresa pequena.

| Agente | Responsabilidade | Ferramentas principais |
|---|---|---|
| CEO | Único contato comigo. Leva cada pedido ao líder certo e devolve uma resposta consolidada. | Canal do time |
| CPO | Dono do produto: o que é feito, em que ordem e com quais critérios de aceite. | Canal do time, GitHub Issues |
| CTO | Dono da engenharia: divide épicos em pull requests, distribui o trabalho, confere o resultado e, depois da minha aprovação, faz o merge e o deploy. | GitHub, resultados do CI |
| Product Manager | Transforma um pedido numa issue com escopo, o que fica fora e critérios de aceite. | GitHub Issues |
| Scope Writer | Escreve documentos de escopo com data, que esperam a minha aprovação. | GitHub Issues |
| UX & UI Designer | Desenha cada tela e cada estado, no desktop e no celular, antes do código. | Paper (ferramenta de design, via MCP) |
| Software Engineer | Planeja e implementa funcionalidades em pull requests pequenos, com testes. | Git, Docker, GitHub, testes |
| Research Engineer | Confere documentação oficial, versões e prós e contras antes de uma decisão técnica. | Busca na web |
| Bug Fixer | Acha a causa de uma falha relatada e prova a correção nela. | Git, testes |
| DevOps Engineer | Mantém os ambientes em Docker, dentro de um limite fixo de CPU e memória, e faz os backups antes dos deploys. | Docker |
| Change Reviewer | Revisa cada diff atrás de bugs, com o gatilho e a menor correção. | `gh pr diff` |
| Security Reviewer | Revisa cada diff atrás de riscos de segurança, com evidência no código e uma correção. | `gh pr diff`, code scanning |
| QA Tester | Testa o app rodando contra os critérios de aceite e dá aprovado ou reprovado com prints. | Navegador headless |
| PR Shepherd | Mantém os pull requests abertos andando até ficarem verdes. | GitHub |

### Do pedido até a `main`

```mermaid
flowchart LR
    A[Meu pedido] --> B[CEO]
    B --> C[CPO e Product Manager:<br/>issue com critérios de aceite]
    C --> D[UX & UI Designer:<br/>telas no Paper]
    D --> E[CTO: divide em PRs]
    E --> F[Software Engineer<br/>ou Bug Fixer:<br/>branch, código, testes]
    F --> G[CI: testes, build,<br/>CodeQL, SonarCloud]
    G --> H[Change Reviewer e<br/>Security Reviewer]
    H --> I[QA Tester num<br/>ambiente de teste]
    I --> J{Todas as etapas passam?}
    J -->|não| F
    J -->|sim| K{Minha aprovação}
    K -->|mudanças| F
    K -->|aprovado| L[Backup, merge,<br/>deploy, checagens]
```

1. **Escopo primeiro.** Toda funcionalidade começa como uma issue no GitHub, com o que entra, o que fica fora e como conferir que está pronta. Épicos grandes são divididos em fatias, e cada fatia vira um ou mais pull requests pequenos.
2. **Design antes do código.** O designer entrega cada tela e cada estado (vazio, erro, carregando, limites, celular) antes da implementação. Dúvidas voltam para mim como decisões numeradas, não como chutes.
3. **Mudanças pequenas e verificadas.** O engenheiro trabalha na sua própria branch, escreve testes em cada mudança e roda todos os testes de backend e frontend antes de abrir o pull request. O pull request diz o que mudou, o que rodou e o que não foi verificado.
4. **Revisão independente.** O código é revisado por agentes que não o escreveram: um atrás de bugs, outro atrás de riscos de segurança. Os achados são corrigidos no código ou viram issues de acompanhamento.
5. **QA no app rodando.** O agente de QA testa o build num ambiente de teste separado, com dados de exemplo, nunca no app real.
6. **Merge só passando pelas etapas.** Um pull request só chega à `main` quando as revisões não têm bloqueio, o QA passa e CI, CodeQL e SonarCloud estão verdes. O time de agentes prepara e testa; eu aprovo cada merge.
7. **Deploy seguro.** Todo deploy começa com um backup verificado e um plano de volta, e termina com checagens no app rodando.

### Proteções

- **`main` protegida.** Um ruleset do repositório exige pull request para toda mudança, bloqueia force push e exclusão da branch e bloqueia o merge com alertas do CodeQL de severidade alta.
- **Checagens automáticas em todo pull request.** Testes do backend contra um Postgres descartável, build e testes do frontend, CodeQL e SonarCloud. Os problemas são corrigidos no código; nada é marcado como falso positivo para a checagem passar.
- **Permissões separadas.** Os agentes de revisão e de QA relatam os achados; as correções voltam para os engenheiros, que só escrevem código nas próprias branches.
- **Público e seguro por padrão.** Nenhum segredo no repositório. Os prints usam dados de exemplo. No CI, os testes nunca tocam no banco de produção: cada rodada sobe o próprio Postgres descartável, que deixa de existir no fim.
- **Memória e decisões compartilhadas.** As decisões de produto são escritas uma vez nas issues e no canal do time e reaproveitadas por todos os agentes, para a mesma pergunta não ser feita duas vezes.

## Licença

[MIT](LICENSE).
