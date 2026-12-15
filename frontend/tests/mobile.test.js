// Telas no celular (#49). Regras puras de src/mobile.js e da janela de uma semana, mais leitura do código-fonte
// para o que só existe no CSS ou no JSX (os testes rodam sem navegador). Dados de exemplo, fictícios.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  MAX_PAGE_DOTS, PHONE_QUERY, isPhone, menuValues, pageDots, sessionsHint, swipeStep, timelineFooter, topicsCaption,
  topicsProgress,
} from '../src/mobile.js'
import { clampWeek, initialWeek, windowDates, windowLabel, windowWeeks } from '../src/timeline.js'
import { DEFAULT_COL_PX, LABEL_PX, colWidth } from '../src/tracks.js'

const src = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const plan = (over = {}) => ({ start_date: '2030-03-04', end_date: '2030-05-26', today: '2030-03-06', ...over })

test('celular é até 767 px; sem matchMedia conta como computador', () => {
  assert.equal(PHONE_QUERY, '(max-width: 767px)')
  assert.equal(isPhone({ matchMedia: (q) => ({ matches: q === PHONE_QUERY }) }), true)
  assert.equal(isPhone({ matchMedia: () => ({ matches: false }) }), false)
  assert.equal(isPhone({}), false)
  assert.equal(isPhone(undefined), false)
})

test('arrasto troca de semana só para o lado e acima de 48 px', () => {
  assert.equal(swipeStep(-60, 0), 1)
  assert.equal(swipeStep(60, 10), -1)
  assert.equal(swipeStep(-40, 0), 0)
  assert.equal(swipeStep(-60, 50), 0) // diagonal: é rolagem da página
  assert.equal(swipeStep(-60, 39), 1)
  assert.equal(swipeStep(0, 0), 0)
})

test('frase abaixo de "Começar sessão"', () => {
  assert.equal(sessionsHint(45), 'Sessões de 45 min, alarme no fim')
  assert.equal(sessionsHint(30), 'Sessões de 30 min, alarme no fim')
  assert.equal(sessionsHint(undefined), 'Sessões de 0 min, alarme no fim')
})

test('valores do menu do topo', () => {
  assert.deepEqual(menuValues({}), { roadmaps: '', today: '', progress: '' })
  assert.deepEqual(
    menuValues({
      roadmaps: [{}, {}, {}],
      summary: { today_goal_min: 180, today_studied_min: 45 },
      agenda: { topics_done: 2, topics_total: 7 },
    }),
    { roadmaps: '3 roadmaps', today: '45 de 180 min', progress: '2 de 7 tópicos' },
  )
  assert.equal(menuValues({ roadmaps: [{}] }).roadmaps, '1 roadmap')
  assert.equal(menuValues({ summary: { today_goal_min: 0, today_studied_min: 0 } }).today, 'Off')
  assert.equal(menuValues({ agenda: { topics_done: 0, topics_total: 0 } }).progress, '0 de 0 tópicos')
})

test('progresso dos tópicos no topo da tela principal', () => {
  assert.equal(topicsProgress(null), null)
  assert.equal(topicsProgress({}), null)
  assert.deepEqual(topicsProgress({ topics_done: 2, topics_total: 8 }), { text: '2/8', pct: 25 })
  assert.deepEqual(topicsProgress({ topics_done: 0, topics_total: 0 }), { text: '0/0', pct: 0 })
  assert.equal(topicsCaption(null), 'tópicos concluídos')
  assert.equal(topicsCaption({ items_done: 9, items_total: 28 }), 'tópicos concluídos · 9 de 28 itens')
})

test('pontos de página: um por semana, só de 2 a 12 semanas', () => {
  assert.equal(pageDots(1, 0), null)
  assert.equal(pageDots(MAX_PAGE_DOTS + 1, 0), null)
  assert.deepEqual(pageDots(3, 1), [{ week: 1, on: false }, { week: 2, on: true }, { week: 3, on: false }])
  assert.equal(pageDots(12, 11).length, 12)
})

test('rodapé da timeline no celular', () => {
  assert.match(timelineFooter(true), /troca de semana/)
  assert.match(timelineFooter(false), /troca de dia/)
})

test('janela de uma semana no celular', () => {
  const p = plan() // 12 semanas
  assert.equal(windowDates(p, 0, 1).length, 7)
  assert.equal(windowDates(p, 0).length, 14) // computador continua com 2
  assert.equal(clampWeek(p, 99, 1), 11)
  assert.equal(clampWeek(p, 99), 10)
  assert.equal(clampWeek(p, -3, 1), 0)
  assert.equal(windowWeeks(p, 11, 1).length, 1)
  assert.equal(windowLabel(p, 4, 1), 'Semana 5')
  assert.equal(initialWeek(plan({ today: '2030-05-25' }), 1), 11)
  assert.equal(initialWeek(plan({ today: '2030-05-25' })), 10)
})

test('sem coluna de rótulos, o dia ocupa a largura toda', () => {
  assert.equal(colWidth(358, 7, 0), 358 / 7)
  assert.equal(colWidth(1120 + LABEL_PX, 14), 80)
  assert.equal(colWidth(0, 7, 0), DEFAULT_COL_PX)
})

test('CSS de celular só abaixo de 768 px, área segura e campos de 16 px', () => {
  for (const file of ['src/styles.css', 'src/components/Timeline.css', 'src/components/RoadmapList.css', 'src/components/RoadmapForm.css']) {
    assert.match(src(file), /@media \(max-width: 767px\)/, file)
  }
  assert.match(src('index.html'), /viewport-fit=cover/)
  const phoneCss = src('src/styles.css').split('@media (max-width: 767px)')[1]
  assert.match(phoneCss, /\.input, select, textarea, input \{ font-size: 16px; \}/)
  assert.match(phoneCss, /env\(safe-area-inset-top\)/)
  assert.match(phoneCss, /100dvh/)
  const form = src('src/components/RoadmapForm.css').split('@media (max-width: 767px)')[1]
  assert.match(form, /\.rf-period-fields \.input \{ height: 44px; padding: 8px 12px; font-size: 16px; \}/)
  assert.match(form, /"label remove" "start start" "end end" "type type"/)
  const tl = src('src/components/Timeline.css').split('@media (max-width: 767px)')[1]
  assert.match(tl, /min-height: 52px/)
})

test('menu do topo: Importar roadmap depois de Editar roadmap, os dois ativos', () => {
  const menu = src('src/components/PhoneMenu.jsx')
  const edit = menu.indexOf('<span>Editar roadmap</span>')
  const imp = menu.indexOf('<span>Importar roadmap</span>')
  assert.ok(edit > 0 && imp > edit)
  assert.doesNotMatch(menu, /Em breve|aria-disabled/)
  assert.match(menu, /onClick=\{run\(onImport\)\}/)
  const app = src('src/App.jsx')
  assert.match(app, /onImport=\{openImport\}\n\s+onCreate=\{openCreate\}/)
  assert.match(app, /\{phone && !timer && <MenuButton /) // B10: na sessão o menu não abre nada
  assert.match(app, /\{!phone && \(<>/)
})

test('no celular "Estudo de hoje" vem antes da timeline', () => {
  assert.match(src('src/App.jsx'), /\{phone \? <>\{todayCard\}\{timeline\}<\/> : <>\{timeline\}\{todayCard\}<\/>\}/)
})

test('estado vazio da agenda: Editar roadmap ativo; Importar só fora do celular', () => {
  const card = src('src/components/TodayCard.jsx')
  assert.match(card, /onClick=\{onEdit\}/)
  assert.doesNotMatch(card, /Em breve/)
  assert.match(card, /\{!phone && <button type="button" className="btn-text today-link" onClick=\{onImport\}>Importar roadmap/)
  assert.match(card, /sessionsHint\(action\.minutes\)/)
})

test('sessão no celular: aviso do alarme próprio', () => {
  assert.match(src('src/components/SessionTimer.jsx'), /\{PHONE_ALARM_TEXT\}/)
})

test('timeline no celular: sem tooltip, toque abre o tópico, visão Dias em lista', () => {
  const tl = src('src/components/Timeline.jsx')
  assert.match(tl, /<DayList /)
  assert.match(tl, /onOpenNode\(t\.node_id\)/)
  assert.match(tl, /title=\{phone \? undefined/)
})

test('pílula da timeline no celular com alvo de toque de 44 px', () => {
  const tl = src('src/components/Timeline.css').split('@media (max-width: 767px)')[1]
  assert.match(tl, /\.tl-phone \.tl-pill \{ height: 44px;/)
  assert.doesNotMatch(tl, /\.tl-pill \{ height: 36px/)
})

test('B3: no celular os títulos de trilha, tópico e material têm linha própria; o computador não muda', () => {
  const [desktop, phone] = src('src/components/RoadmapForm.css').split('@media (max-width: 767px)')
  assert.match(phone, /\.ct-head, \.ct-node \{ flex-wrap: wrap;/)
  assert.match(phone, /\.ct-head > \.ct-title, \.ct-head > \.ct-name \{ flex-basis: calc\(100% - 20px\);/)
  assert.match(phone, /\.ct-node > \.ct-node-title, \.ct-node > \.ct-name \{ flex-basis: 100%;/)
  assert.match(phone, /\.ct-material:has\(> \.ct-tag\) \{ flex-wrap: wrap;/)
  assert.match(phone, /\.ct-material:has\(> \.ct-tag\)::after \{ content: ''; flex-basis: 100%; order: 1; \}/)
  assert.match(phone, /\.ct-material > \.ct-tag \{ order: 2; flex-shrink: 1; min-width: 0;/)
  // No computador a linha continua a mesma: etiqueta sem encolher e nada quebra de linha.
  assert.match(desktop, /\.ct-tag \{\n {2}display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0;/)
  assert.match(desktop, /\.ct-head \{ display: flex; align-items: center; gap: 8px; min-height: 32px; \}/)
  assert.doesNotMatch(desktop, /flex-wrap: wrap; row-gap/)
})

const PHONE = '@media (max-width: 767px)'

test('B7: na visão Dias o nome longo quebra dentro da tela', () => {
  const tl = src('src/components/Timeline.css').split(PHONE)[1]
  assert.match(tl, /\.tl-dl-topics > li \{ min-width: 0; max-width: 100%; \}/)
  assert.match(tl, /\.tl-dl-topic \.tl-pill-name \{ white-space: normal; overflow-wrap: anywhere;/)
})

test('B8 e B16: alvos de toque de 44 px só no celular, sem mudar o desenho', () => {
  const [desktop, phone] = src('src/styles.css').split(PHONE)
  const rule = phone.match(/\.btn-text::after,[^{]*\{[^}]*\}/)[0]
  for (const name of ['.wordmark', '.pill', '.segmented button', '.tl-mode button', '.ct-seg button', '.ct-link',
    '.today-check', '.today-item-link', '.im-tab', '.im-known']) {
    assert.ok(rule.includes(`${name}::after`), name)
  }
  assert.match(rule, /min-width: 44px; min-height: 44px;/)
  assert.doesNotMatch(desktop, /min-width: 44px; min-height: 44px;/)
  const form = src('src/components/RoadmapForm.css').split(PHONE)[1]
  assert.match(form, /\.ct-name-box, \.ct-chip-input \.ct-name-box, \.ct-mform \.ct-name-box \{ height: 44px; \}/)
})

test('B16: Importar com campos de 16 px e caixa, seta, lápis e lista de 44 px', () => {
  const [desktop, phone] = src('src/components/ImportScreen.css').split(PHONE)
  assert.match(desktop, /\.im-check-hit \{ display: contents; \}/) // no computador a caixa nova não ocupa lugar
  assert.match(phone, /\.im-textarea, \.input\.im-select \{ font-size: 16px; \}/)
  assert.match(phone, /\.input\.im-select \{ height: 44px;/)
  assert.match(phone, /\.im-check-hit \{ display: flex;[^}]*height: 44px; \}/)
  assert.match(phone, /\.btn-icon\.im-pencil::after, \.btn-icon\.im-open::after \{ content: ''; position: absolute; inset: -11px; \}/)
  assert.match(src('src/components/ImportScreen.jsx'), /<label className="im-check-hit">\s*<input type="checkbox"/)
})

test('B9: em tela baixa a sessão encolhe e os dois botões ficam lado a lado', () => {
  const low = src('src/styles.css').split('@media (max-width: 767px) and (max-height: 760px)')[1]
  assert.match(low, /\.session-screen:not\(\.finished\) \.session-buttons \{ flex-direction: row; \}/)
  assert.match(low, /\.session-clock \{ font-size: 88px;/)
})

test('o nome de uma palavra só não alarga a tela da sessão, no celular e no computador', () => {
  assert.match(src('src/styles.css').split('@media')[0], /\.session-title \{[^}]*overflow-wrap: anywhere;\s*\}/)
})

test('no fim da sessão, "+10 min" fica em uma linha só no celular', () => {
  assert.match(src('src/styles.css').split(PHONE)[1], /\.finished \.session-buttons \{ display: grid; grid-template-columns: 1fr max-content; \}/)
})

test('B12: o entalhe só conta quando é maior que a margem', () => {
  const css = src('src/styles.css')
  assert.match(css, /padding: 0 max\(var\(--spacing-lg\), env\(safe-area-inset-right\)\) 0 max\(var\(--spacing-lg\), env\(safe-area-inset-left\)\);/)
  assert.match(css, /padding: 24px max\(32px, env\(safe-area-inset-right\)\) 48px 32px;/)
})

test('B12: no celular deitado o topo e a lista cabem entre os dois lados do entalhe', () => {
  const LANDSCAPE = '@media (min-width: 768px) and (max-height: 480px)'
  const block = (path) => src(path).split(LANDSCAPE)[1].split('\n}')[0]
  assert.match(block('src/styles.css'), /\.nav-inner \{ gap: 16px; \}/)
  assert.match(block('src/components/RoadmapList.css'), /\.rl-identity \{ flex: 1 1 0; width: auto; \}/)
})

test('B11: no celular o painel "Tornar ativo" encosta embaixo', () => {
  const phone = src('src/components/RoadmapList.css').split(PHONE)[1]
  assert.match(phone, /\.overlay\.center\.ad-overlay \{ align-items: flex-end; padding: 0; \}/)
})

test('B14 e B15: "Salvo" no lugar da contagem, e o aviso de falha vem para a tela', () => {
  const phone = src('src/components/RoadmapForm.css').split(PHONE)[1]
  assert.match(phone, /\.ct-head:has\(> \.ct-menu-wrap\):has\(> \.ct-saved\) > \.ct-count \{ display: none; \}/)
  const blocks = src('src/components/ContentBlocks.jsx')
  assert.match(blocks, /if \(failure && isPhone\(window\)\) failureRef\.current\?\.scrollIntoView\(\{ block: 'nearest' \}\)/)
  assert.doesNotMatch(src('src/content.js'), /lista abaixo/i) // o aviso fica embaixo da lista
})
