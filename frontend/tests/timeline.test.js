// Regras da timeline (MOL-89). Dados de exemplo, no formato de /api/plan e /api/days.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addDays, daysBetween } from '../src/today.js'
import {
  chunkRanges, clampWeek, dayCenterPct, goalLabel, headerCaption, initialWeek, monthMarks, offLabel, offMarks,
  planRangeLabel, planStatus, progressLine, rangeLabel, segments, shortDate, weekCount, weekdayShort,
  windowDates, windowLabel, windowSegments, windowWeeks,
} from '../src/timeline.js'

function plan(over = {}) {
  return { start_date: '2030-03-04', end_date: '2030-05-26', today: '2030-03-06', ...over }
}

// Plano de exemplo: dias úteis com um período de férias e um Off no meio.
function sampleDays(p) {
  const out = []
  for (let i = 0; i <= daysBetween(p.start_date, p.end_date); i++) {
    const date = addDays(p.start_date, i)
    let day = { day_type_id: 'work', kind: 'work_only', label: 'Trabalho', goal_min: 180 }
    if (date >= '2030-03-18' && date <= '2030-03-24') day = { day_type_id: 'off', kind: 'off', label: 'Viagem', goal_min: null }
    if (date >= '2030-03-25' && date <= '2030-04-07') day = { day_type_id: 'vac', kind: 'work_vacation', label: 'Férias', goal_min: 360 }
    out.push({ date, weekday: ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1, in_plan: true, ...day })
  }
  return out
}

test('datas curtas e intervalos em pt-BR', () => {
  assert.equal(shortDate('2030-12-13'), '13 dez')
  assert.equal(rangeLabel('2030-12-13', '2030-12-19'), '13 a 19 dez')
  assert.equal(rangeLabel('2030-12-29', '2031-01-04'), '29 dez a 4 jan')
  assert.equal(rangeLabel('2030-12-13', '2030-12-13'), '13 dez')
  assert.equal(weekdayShort(1), 'seg')
  assert.equal(weekdayShort(7), 'dom')
})

test('divide os pedidos ao /api/days em blocos de no máximo 400 dias', () => {
  assert.deepEqual(chunkRanges('2030-01-01', '2030-01-10'), [['2030-01-01', '2030-01-10']])
  const parts = chunkRanges('2030-01-01', '2032-12-31')
  assert.equal(parts.length, 3)
  assert.equal(parts[0][0], '2030-01-01')
  assert.equal(parts.at(-1)[1], '2032-12-31')
  for (const [a, b] of parts) assert.ok(daysBetween(a, b) + 1 <= 400)
  for (let i = 1; i < parts.length; i++) assert.equal(parts[i][0], addDays(parts[i - 1][1], 1))
  assert.deepEqual(chunkRanges('2030-01-01', '2030-01-03', 2), [['2030-01-01', '2030-01-02'], ['2030-01-03', '2030-01-03']])
})

test('semanas contam a partir do início do plano', () => {
  const p = plan()
  assert.equal(weekCount(p), 12) // 84 dias
  assert.equal(weekCount(plan({ end_date: '2030-05-27' })), 13)
  assert.deepEqual(planStatus(p), { state: 'active', week: 1, weeks: 12 })
  assert.deepEqual(planStatus(plan({ today: '2030-03-11' })), { state: 'active', week: 2, weeks: 12 })
  assert.equal(headerCaption(p), 'Roadmap ativo · Semana 1 de 12')
  assert.equal(headerCaption(plan({ today: '2030-05-26' })), 'Roadmap ativo · Semana 12 de 12')
})

test('antes do início e depois do fim o cabeçalho não quebra', () => {
  const before = plan({ today: '2030-02-20' })
  assert.equal(planStatus(before).state, 'before')
  assert.equal(headerCaption(before), 'Roadmap ativo · Começa em 4 mar')
  assert.equal(initialWeek(before), 0)
  const after = plan({ today: '2030-06-10' })
  assert.equal(planStatus(after).state, 'after')
  assert.equal(headerCaption(after), 'Roadmap ativo · Terminou em 26 mai')
  assert.equal(initialWeek(after), 10) // últimas duas semanas
})

test('linha de progresso do cabeçalho', () => {
  assert.equal(
    progressLine({ topics_done: 4, topics_total: 17 }, { items_done: 34, items_total: 101 }),
    '4/17 tópicos concluídos · 34 de 101 itens',
  )
  assert.equal(progressLine(null, { items_done: 0, items_total: 5 }), '0 de 5 itens')
  assert.equal(progressLine(null, null), '')
})

test('janela de duas semanas a partir da semana de hoje, sem passar do plano', () => {
  const p = plan({ today: '2030-03-20' }) // semana 3
  assert.equal(initialWeek(p), 2)
  assert.equal(clampWeek(p, -1), 0)
  assert.equal(clampWeek(p, 99), 10)
  const dates = windowDates(p, 2)
  assert.equal(dates.length, 14)
  assert.equal(dates[0], '2030-03-18')
  assert.equal(dates.at(-1), '2030-03-31')
  assert.equal(windowLabel(p, 2), 'Semanas 3 e 4')
  assert.deepEqual(windowWeeks(p, 0).map((w) => [w.number, w.from, w.to]), [
    [1, '2030-03-04', '2030-03-10'],
    [2, '2030-03-11', '2030-03-17'],
  ])
})

test('última semana incompleta e plano de uma semana só', () => {
  const p = plan({ end_date: '2030-03-20' }) // 17 dias: 3 semanas, a última com 3 dias
  assert.equal(weekCount(p), 3)
  assert.deepEqual(windowWeeks(p, 1).map((w) => w.days), [7, 3])
  const short = plan({ end_date: '2030-03-07' })
  assert.equal(clampWeek(short, 5), 0)
  assert.equal(windowLabel(short, 0), 'Semana 1')
})

test('segmentos juntam dias seguidos do mesmo tipo e rótulo', () => {
  const p = plan()
  const segs = segments(sampleDays(p))
  assert.deepEqual(segs.map((s) => [s.kind, s.from, s.to, s.days, s.index]), [
    ['work_only', '2030-03-04', '2030-03-17', 14, 0],
    ['off', '2030-03-18', '2030-03-24', 7, 14],
    ['work_vacation', '2030-03-25', '2030-04-07', 14, 21],
    ['work_only', '2030-04-08', '2030-05-26', 49, 35],
  ])
  assert.equal(offLabel(segs[1]), 'Off, viagem 18 a 24 mar')
  assert.equal(offLabel({ ...segs[1], label: 'Off' }), 'Off 18 a 24 mar')
})

test('segmentos da janela cortam nas bordas e guardam o fim real', () => {
  const p = plan()
  const segs = segments(sampleDays(p))
  const win = windowSegments(segs, windowDates(p, 2)) // 18/03 a 31/03
  assert.deepEqual(win.map((s) => [s.kind, s.start, s.span, s.until]), [
    ['off', 0, 7, '2030-03-24'],
    ['work_vacation', 7, 7, '2030-04-07'],
  ])
  const first = windowSegments(segs, windowDates(p, 1)) // 11/03 a 24/03
  assert.deepEqual(first.map((s) => [s.kind, s.start, s.span, s.until]), [
    ['work_only', 0, 7, '2030-03-17'],
    ['off', 7, 7, '2030-03-24'],
  ])
})

test('faixa do plano: meses, rótulo e marcador de hoje', () => {
  const p = plan()
  assert.equal(planRangeLabel(p), '4 mar a 26 mai · 84 dias')
  const marks = monthMarks(p)
  assert.deepEqual(marks.map((m) => [m.label, m.date]), [['mar', '2030-03-04'], ['abr', '2030-04-01'], ['mai', '2030-05-01']])
  assert.equal(marks[0].left, 0)
  assert.ok(Math.abs(marks[1].left - (28 / 84) * 100) < 1e-9)
  assert.ok(Math.abs(dayCenterPct(p, '2030-03-04') - (0.5 / 84) * 100) < 1e-9)
  const yearTurn = monthMarks(plan({ start_date: '2030-12-13', end_date: '2031-02-28' }))
  assert.deepEqual(yearTurn.map((m) => m.label), ['dez', 'jan', 'fev'])
})

test('meta do dia segue o tipo e a classe do dia', () => {
  assert.equal(goalLabel({ in_plan: true, kind: 'work_only', goal_min: 180 }), '3h')
  assert.equal(goalLabel({ in_plan: true, kind: 'work_only', goal_min: 90 }), '1h30')
  assert.equal(goalLabel({ in_plan: true, kind: 'off', goal_min: null }), 'Off')
  assert.equal(goalLabel({ in_plan: false, kind: null, goal_min: null }), '—')
  assert.equal(goalLabel(undefined), '—')
})

test('rótulos de dois Off vizinhos ficam em linhas diferentes, sem sobreposição e com o texto inteiro', () => {
  // Plano de 78 dias (datas fictícias) com dois Off seguidos e um Off longe deles.
  const total = 78
  const segs = [
    { kind: 'work_college', index: 0, days: 9, from: '2030-12-13', to: '2030-12-21', label: 'Trabalho e faculdade' },
    { kind: 'off', index: 9, days: 8, from: '2030-12-22', to: '2030-12-29', label: 'Viagem' },
    { kind: 'off', index: 17, days: 7, from: '2030-12-30', to: '2031-01-05', label: 'Ano novo' },
    { kind: 'work_college', index: 24, days: 40, from: '2031-01-06', to: '2031-02-14', label: 'Trabalho e faculdade' },
    { kind: 'off', index: 64, days: 3, from: '2031-02-15', to: '2031-02-17', label: 'Carnaval' },
  ]
  const marks = offMarks(segs, total)
  assert.deepEqual(marks.map((m) => [m.text, m.lane]), [
    ['Off, viagem 22 a 29 dez', 0],
    ['Off, ano novo 30 dez a 5 jan', 1],
    ['Off, carnaval 15 a 17 fev', 0],
  ])
  // cada rótulo vai no máximo até o próximo da mesma linha (ou o fim da faixa)
  assert.ok(Math.abs(marks[0].maxWidth - (64 - 9) / total * 100) < 1e-9)
  assert.ok(Math.abs(marks[1].maxWidth - (100 - (17 / total) * 100)) < 1e-9)
  assert.ok(Math.abs(marks[2].maxWidth - (100 - (64 / total) * 100)) < 1e-9)
  for (const m of marks) assert.ok(m.left + m.maxWidth <= 100 + 1e-9)
})

test('rótulos Off longe um do outro ficam na mesma linha', () => {
  const segs = [
    { kind: 'off', index: 0, days: 5, from: '2030-03-04', to: '2030-03-08', label: 'Off' },
    { kind: 'work_only', index: 5, days: 50, from: '2030-03-09', to: '2030-04-27', label: 'Trabalho' },
    { kind: 'off', index: 55, days: 5, from: '2030-04-28', to: '2030-05-02', label: 'Off' },
  ]
  assert.deepEqual(offMarks(segs, 84).map((m) => m.lane), [0, 0])
})
