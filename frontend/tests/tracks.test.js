// Trilhas da timeline (MOL-90). Dados de exemplo fictícios, no formato de /api/plan, /api/roadmap e /api/agenda.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addDays } from '../src/today.js'
import { clampWeek, initialWeek, pct, weekIndex, windowDates, windowLabel } from '../src/timeline.js'
import {
  anchorDay, clampDay, colWidth, DAYS_WINDOW, dayWindow, daysLabel, DEFAULT_COL_PX, fits, goalAria, goalTopics,
  LABEL_PX, nodeProgress, nodeStatus, pillContent, trackPills, trackSummary, weeksInDates,
} from '../src/tracks.js'

function plan(over = {}) {
  return { start_date: '2030-03-04', end_date: '2030-05-26', today: '2030-03-13', ...over }
}

const sections = [
  { id: 'swe', title: 'SWE', subtitle: 'Exemplo A', position: 0 },
  { id: 'de', title: 'DE', subtitle: 'Exemplo B', position: 1 },
  { id: 'ai', title: 'AI', subtitle: 'Exemplo C', position: 2 },
]

function items(...statuses) {
  return statuses.map((status, i) => ({ id: `i${i}`, status }))
}

const nodes = [
  { id: 'n1', section_id: 'swe', title: 'Tópico Alfa', items: items('done', 'done') },
  { id: 'n2', section_id: 'swe', title: 'Tópico Beta', items: items('done', 'in_progress', 'pending', 'skipped') },
  { id: 'n3', section_id: 'swe', title: 'Tópico Gama', items: items('pending', 'pending') },
  { id: 'n4', section_id: 'de', title: 'Tópico Delta', items: items('done') },
  { id: 'n5', section_id: 'de', title: 'Tópico Épsilon', items: items('pending') },
  { id: 'n6', section_id: 'ai', title: 'Tópico Zeta', items: items('pending', 'pending', 'pending') },
]

function topic(nodeId, section, status, dayIndex, dayCount, extra = {}) {
  const title = nodes.find((n) => n.id === nodeId).title
  return { node_id: nodeId, title, section_id: section, status, day_index: dayIndex, day_count: dayCount, items: 1, ...extra }
}

function day(date, topics, extra = {}) {
  return { date, in_plan: true, kind: 'work_only', goal_min: 180, topics, topics_count: topics.length, ...extra }
}

test('visão Dias: sete dias a partir de um dia, sem sair do plano', () => {
  const p = plan()
  assert.equal(DAYS_WINDOW, 7)
  assert.deepEqual(dayWindow('2030-03-13'), [
    '2030-03-13', '2030-03-14', '2030-03-15', '2030-03-16', '2030-03-17', '2030-03-18', '2030-03-19',
  ])
  assert.equal(clampDay(p, '2030-03-13'), '2030-03-13')
  assert.equal(clampDay(p, '2030-01-01'), '2030-03-04') // antes do início: primeiro dia do plano
  assert.equal(clampDay(p, '2030-05-25'), '2030-05-20') // a janela termina no último dia do plano
  assert.equal(clampDay(plan({ end_date: '2030-03-06' }), '2030-03-05'), '2030-03-04') // plano menor que a janela
})

test('Anterior, Hoje e Próximo na visão Dias andam um dia e param nas pontas', () => {
  const p = plan()
  const today = clampDay(p, p.today)
  assert.equal(today, '2030-03-13')
  assert.equal(clampDay(p, addDays(today, 1)), '2030-03-14')
  assert.equal(clampDay(p, addDays(today, -1)), '2030-03-12')
  assert.equal(clampDay(p, addDays(p.start_date, -1)), p.start_date)
  const last = clampDay(p, p.end_date)
  assert.equal(clampDay(p, addDays(last, 1)), last)
})

test('trocar Dias e Semanas mantém hoje visível, ou o primeiro dia da janela', () => {
  const p = plan()
  const weeks = windowDates(p, initialWeek(p))
  assert.equal(anchorDay(weeks, p.today), p.today)
  assert.equal(clampDay(p, anchorDay(weeks, p.today)), p.today)
  // Semana 5 e 6, sem hoje: a visão Dias começa no primeiro dia da janela.
  const later = windowDates(p, 4)
  assert.equal(anchorDay(later, p.today), '2030-04-01')
  // De volta para Semanas: a semana do dia âncora.
  const days = dayWindow('2030-04-03')
  assert.equal(clampWeek(p, weekIndex(p, anchorDay(days, p.today))), 4)
})

test('a faixa "Plano completo" acompanha a janela nas duas visões', () => {
  const p = plan() // 84 dias
  assert.equal(pct(p, windowDates(p, 1)[0]), (7 / 84) * 100)
  assert.equal(pct(p, dayWindow(clampDay(p, '2030-03-13'))[0]), (9 / 84) * 100)
  assert.equal(pct(p, dayWindow(clampDay(p, '2030-03-14'))[0]), (10 / 84) * 100)
  assert.equal(windowLabel(p, 1), 'Semanas 2 e 3')
  assert.equal(daysLabel(p, dayWindow('2030-03-13')), '13 a 19 mar')
  assert.equal(daysLabel(p, dayWindow('2030-05-24')), '24 a 26 mai') // não passa do fim do plano
})

test('semanas da visão Dias: as semanas do plano que aparecem na janela', () => {
  const p = plan()
  assert.deepEqual(weeksInDates(p, dayWindow('2030-03-13')), [
    { number: 2, from: '2030-03-11', to: '2030-03-17', days: 5 },
    { number: 3, from: '2030-03-18', to: '2030-03-24', days: 2 },
  ])
  assert.deepEqual(weeksInDates(p, dayWindow('2030-05-24')), [
    { number: 12, from: '2030-05-20', to: '2030-05-26', days: 3 },
  ])
})

test('status e progresso do tópico seguem a regra do servidor', () => {
  assert.equal(nodeStatus(nodes[0]), 'done')
  assert.equal(nodeStatus(nodes[1]), 'in_progress')
  assert.equal(nodeStatus(nodes[2]), 'pending')
  assert.equal(nodeStatus({ items: [] }), 'pending')
  assert.equal(nodeStatus({ items: items('skipped', 'done') }), 'done')
  assert.deepEqual(nodeProgress(nodes[1]), { done: 1, total: 3 }) // pular não conta
})

test('uma linha por trilha, com o tópico atual no rótulo', () => {
  const upcoming = [day('2030-03-13', []), day('2030-03-21', [topic('n6', 'ai', 'pending', 1, 3)])]
  const labels = sections.map((s) => trackSummary(s, nodes, upcoming))
  assert.deepEqual(labels.map((l) => l.count), ['1 de 3 tópicos', '1 de 2 tópicos', '0 de 1 tópico'])
  assert.equal(labels[0].now, 'Agora: Tópico Beta')
  assert.equal(labels[0].current, 'n2')
  assert.equal(labels[1].now, 'Próximo: Tópico Épsilon') // já começou, nada em andamento
  assert.equal(labels[2].now, 'Começa em 21 mar') // nada começou: primeiro dia da trilha na agenda
  const done = nodes.map((n) => ({ ...n, items: items('done') }))
  assert.equal(trackSummary(sections[0], done, []).now, 'Concluída')
  assert.equal(trackSummary({ id: 'x', title: 'X' }, nodes, []).now, 'Sem tópicos')
  assert.equal(trackSummary(sections[2], nodes, []).now, 'Próximo: Tópico Zeta') // sem dia na agenda
})

test('pílulas: dias seguidos do mesmo tópico viram uma pílula, só da trilha pedida', () => {
  const dates = dayWindow('2030-03-11')
  const agenda = [
    day('2030-03-11', [topic('n1', 'swe', 'done', 3, 3)]),
    day('2030-03-12', [topic('n2', 'swe', 'in_progress', 1, 4), topic('n4', 'de', 'done', 1, 1)]),
    day('2030-03-13', [topic('n2', 'swe', 'in_progress', 2, 4)]),
    day('2030-03-14', [topic('n2', 'swe', 'in_progress', 3, 4)]),
    day('2030-03-15', [topic('n2', 'swe', 'in_progress', 4, 4), topic('n3', 'swe', 'pending', 1, 2)]),
    day('2030-03-16', [topic('n3', 'swe', 'pending', 2, 2)]),
    day('2030-03-20', [topic('n3', 'swe', 'pending', 2, 2)]), // fora da janela
  ]
  const swe = trackPills(agenda, dates, 'swe', '2030-03-13')
  assert.deepEqual(swe.map((p) => [p.nodeId, p.status, p.start, p.span, p.lane]), [
    ['n1', 'done', 0, 1, 0],
    ['n2', 'in_progress', 1, 4, 0],
    ['n3', 'pending', 4, 2, 1], // divide o dia 15 com n2: vai para a segunda linha
  ])
  assert.deepEqual(swe[1].day, { index: 2, count: 4 }) // "Dia x/y" contado em hoje
  assert.deepEqual(swe[2].day, { index: 1, count: 2 }) // sem hoje: o primeiro dia da pílula
  assert.deepEqual(trackPills(agenda, dates, 'de', '2030-03-13').map((p) => p.nodeId), ['n4'])
  assert.deepEqual(trackPills(agenda, dates, 'ai', '2030-03-13'), [])
  assert.deepEqual(trackPills(null, dates, 'swe', '2030-03-13'), [])
})

test('um tópico que some e volta vira duas pílulas', () => {
  const dates = dayWindow('2030-03-11')
  const agenda = [
    day('2030-03-11', [topic('n3', 'swe', 'pending', 1, 2)]),
    day('2030-03-13', [topic('n3', 'swe', 'pending', 2, 2)]),
  ]
  assert.deepEqual(trackPills(agenda, dates, 'swe', '2030-03-11').map((p) => [p.start, p.span, p.lane]), [[0, 1, 0], [2, 1, 0]])
})

test('pílulas com o nome inteiro: Concluído, Em andamento com "Dia x/y" e pendente', () => {
  const base = { start: 0, span: 4, items: 2, day: { index: 2, count: 5 } }
  const done = pillContent({ ...base, title: 'Tópico Alfa', status: 'done' }, nodes[0])
  assert.deepEqual([done.short, done.text, done.extra], [false, 'Tópico Alfa', ''])
  assert.equal(done.label, 'Tópico Alfa: concluído')
  const now = pillContent({ ...base, title: 'Tópico Beta', status: 'in_progress' }, nodes[1])
  assert.deepEqual([now.short, now.text, now.extra], [false, 'Tópico Beta', 'Dia 2/5'])
  assert.equal(now.label, 'Tópico Beta: em andamento, dia 2/5')
  const next = pillContent({ ...base, title: 'Tópico Gama', status: 'pending' }, nodes[2])
  assert.deepEqual([next.short, next.text, next.extra], [false, 'Tópico Gama', ''])
  assert.equal(next.label, 'Tópico Gama: planejado')
})

test('quando o nome não cabe: check, "x de y" e "n itens"', () => {
  const base = { start: 0, span: 1, items: 2, day: { index: 1, count: 3 } }
  const long = 'Um nome de tópico comprido demais'
  const done = pillContent({ ...base, title: long, status: 'done' }, nodes[0])
  assert.deepEqual([done.short, done.text], [true, ''])
  const now = pillContent({ ...base, title: long, status: 'in_progress' }, nodes[1])
  assert.deepEqual([now.short, now.text], [true, '1 de 3'])
  assert.match(now.label, /1 de 3 itens feitos/)
  const next = pillContent({ ...base, title: long, status: 'pending' }, nodes[2])
  assert.deepEqual([next.short, next.text], [true, '2 itens'])
  const one = pillContent({ ...base, title: long, status: 'pending' }, nodes[4])
  assert.equal(one.text, '1 item')
  // Sem o tópico do roadmap: conta os itens da pílula.
  assert.equal(pillContent({ ...base, title: long, status: 'pending', items: 4 }).text, '4 itens')
})

test('o nome cabe ou não conforme a largura da pílula na tela', () => {
  const pill = { title: 'Tópico Beta', status: 'in_progress', span: 1, day: { index: 1, count: 3 } }
  assert.equal(fits(pill, DEFAULT_COL_PX), false)
  assert.equal(fits({ ...pill, span: 3 }, DEFAULT_COL_PX), true)
  assert.equal(fits(pill, 200), true) // visão Dias: colunas mais largas
  assert.equal(colWidth(LABEL_PX + 1120, 14), 80)
  assert.equal(colWidth(LABEL_PX + 1120, 7), 160)
  assert.equal(colWidth(0, 14), DEFAULT_COL_PX) // antes de medir a tela
})

test('"Meta do dia" com as horas e o número de tópicos', () => {
  assert.equal(goalTopics(day('2030-03-13', [topic('n2', 'swe', 'in_progress', 1, 2), topic('n4', 'de', 'done', 1, 1)])), '2 tópicos')
  assert.equal(goalTopics(day('2030-03-13', [topic('n2', 'swe', 'in_progress', 1, 2)])), '1 tópico')
  assert.equal(goalTopics(day('2030-03-13', [])), '0 tópicos')
  assert.equal(goalTopics(day('2030-03-13', [], { kind: 'off', goal_min: null })), '')
  assert.equal(goalTopics(day('2030-06-01', [], { in_plan: false })), '')
  assert.equal(goalAria(day('2030-03-13', [topic('n2', 'swe', 'in_progress', 1, 2)])), 'Meta 3h, 1 tópico')
  assert.equal(goalAria(day('2030-03-13', [], { kind: 'off', goal_min: null })), 'Off')
  assert.equal(goalAria(day('2030-06-01', [], { in_plan: false })), 'Fora do plano')
})
