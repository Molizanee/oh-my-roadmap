// Regras do card "Estudo de hoje" (MOL-86). Dados de exemplo, no formato de /api/agenda.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  actionFor, addDays, daysBetween, firstDayLabel, goalMetSummary, itemLink, itemMeta, localIso, longDate,
  needsMarkDone, nextDaySummary, notStartedSummary, notStartedTitle, studySummary, studyTitle, todayView,
} from '../src/today.js'

function item(over = {}) {
  return {
    id: 'i1', title: 'Item A', node_id: 'n1', node_title: 'Tópico A', section_id: 'swe', status: 'pending',
    estimate_min: 180, minutes: 90, studied_min: 0, left_min: 180, session_min: 45,
    continued: false, finishes: false, ...over,
  }
}

function day(date, over = {}) {
  return {
    date, when: 'future', in_plan: true, kind: 'work_only', label: 'Trabalho', goal_min: 180, studied_min: 0,
    planned_min: 0, items_count: 0, items_finishing: 0, topics_count: 0, items: [], topics: [], ...over,
  }
}

function agenda(days, over = {}) {
  return {
    today: days[0].date, from: days[0].date, to: days.at(-1).date, session_min: 45, left_min: 600,
    finish_date: null, unscheduled_items: 0, unscheduled_min: 0, topics_total: 3, topics_done: 0, days, ...over,
  }
}

test('datas em português', () => {
  assert.equal(longDate('2026-12-19'), 'sábado, 19 de dezembro')
  assert.equal(longDate('2027-01-03'), 'domingo, 3 de janeiro')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(daysBetween('2026-12-12', '2026-12-15'), 3)
  assert.equal(localIso(new Date(2026, 11, 5, 23, 30)), '2026-12-05')
})

test('item mostra o tempo de hoje e o que falta', () => {
  assert.equal(itemMeta(item()), '1h30 hoje · faltam 3h')
  assert.equal(itemMeta(item({ minutes: 45, left_min: 45, finishes: true })), '45min hoje · termina hoje')
  assert.equal(itemMeta(item({ status: 'done', minutes: 60 })), '1h hoje · feito')
  assert.equal(itemMeta(item({ status: 'done', minutes: 0 })), 'feito')
  assert.equal(itemMeta(item({ status: 'skipped' })), 'pulado')
})

test('sessão de 45 min, ou menos se faltar menos', () => {
  assert.deepEqual(actionFor(item()), { kind: 'session', item: item(), minutes: 45 })
  const short = item({ left_min: 20, session_min: 20 })
  assert.equal(actionFor(short).minutes, 20)
  assert.equal(actionFor(null), null)
})

test('left_min 0 ou session_min 0: marcar como feito, sem timer', () => {
  const noLeft = item({ left_min: 0, session_min: 0 })
  assert.equal(needsMarkDone(noLeft), true)
  assert.deepEqual(actionFor(noLeft), { kind: 'mark_done', item: noLeft })
  assert.equal(actionFor(item({ session_min: 0 })).kind, 'mark_done')
  assert.equal(needsMarkDone(item({ status: 'done', left_min: 0, session_min: 0 })), false)
  assert.equal(needsMarkDone(item()), false)
})

test('link do roadmap.sh só quando o item tem link https', () => {
  assert.equal(itemLink(item()), null)
  assert.equal(itemLink(item({ link: 'https://example.com/x' })), 'https://example.com/x')
  assert.equal(itemLink(item({ link: 'roadmap.sh/x' })), null)
  assert.equal(itemLink(undefined), null)
})

test('dia de estudo: próximo item pendente, título do tópico e resumo', () => {
  const done = item({ id: 'i0', title: 'Feito', status: 'done', minutes: 45, left_min: 0, session_min: 0 })
  const next = item({ id: 'i1', node_title: 'Tópico B' })
  const today = day('2026-12-19', {
    kind: 'work_vacation', label: 'Férias do trabalho', goal_min: 360, studied_min: 45, items_count: 2, items: [done, next],
  })
  const view = todayView(agenda([today]))
  assert.equal(view.state, 'study')
  assert.equal(view.next.id, 'i1')
  assert.equal(studyTitle(today, view.next), 'Tópico B')
  assert.equal(studySummary(today), 'Férias do trabalho. Meta do dia: 6h, 2 itens. Feito: 45 de 360 min.')
})

test('meta batida: oferece adiantar o próximo item da agenda', () => {
  const today = day('2026-12-19', {
    studied_min: 180, items: [item({ status: 'done', left_min: 0, session_min: 0 })],
  })
  const tomorrow = day('2026-12-20', { items: [item({ id: 'i9', title: 'Próximo' })] })
  const view = todayView(agenda([today, tomorrow]))
  assert.equal(view.state, 'goal_met')
  assert.equal(view.ahead.id, 'i9')
  assert.equal(goalMetSummary(today), 'Feito: 180 de 180 min, 1 de 1 item concluídos.')
})

test('meta batida sem nada à frente', () => {
  const today = day('2026-12-19', { studied_min: 200 })
  assert.equal(todayView(agenda([today])).ahead, null)
})

test('dia Off: sem ação de estudo, mostra o próximo dia de estudo', () => {
  const off = day('2026-12-22', { kind: 'off', label: 'Off', goal_min: 0 })
  const later = day('2026-12-23', { kind: 'off', label: 'Off', goal_min: 0 })
  const next = day('2026-12-24', { label: 'Trabalho, sem faculdade', goal_min: 180, items_count: 4 })
  const view = todayView(agenda([off, later, next]))
  assert.equal(view.state, 'off')
  assert.equal(view.next.date, '2026-12-24')
  assert.equal(nextDaySummary(view.next), 'Trabalho, sem faculdade. Meta de 3h, 4 itens.')
})

test('plano ainda não começou: primeiro dia e itens só para leitura', () => {
  const before = day('2026-12-12', { in_plan: false, kind: 'outside', label: 'Fora do plano', goal_min: null })
  const first = day('2026-12-13', {
    goal_min: 180, items_count: 1, items: [item()], topics: [{ node_id: 'n1', title: 'Python Beginner' }],
  })
  const view = todayView(agenda([before, first]))
  assert.equal(view.state, 'not_started')
  assert.equal(view.daysUntil, 1)
  assert.equal(notStartedTitle(1), 'O plano começa amanhã')
  assert.equal(notStartedTitle(3), 'O plano começa em 3 dias')
  assert.equal(notStartedSummary(first), 'Primeiro dia: domingo, 13 de dezembro. Meta de 3h, 1 item. Hoje não conta para a sequência.')
  assert.equal(firstDayLabel(first, 1), 'Amanhã · Python Beginner')
  assert.equal(firstDayLabel(first, 3), 'Domingo, 13 de dezembro · Python Beginner')
})

test('fora do plano sem dia à frente', () => {
  const after = day('2027-03-01', { in_plan: false, kind: 'outside', goal_min: null })
  assert.equal(todayView(agenda([after])).state, 'outside')
})

test('agenda vazia e roadmap concluído', () => {
  const today = day('2026-12-19')
  assert.equal(todayView(agenda([today], { left_min: 0, topics_total: 0 })).state, 'empty')
  assert.equal(todayView(agenda([today], { left_min: 0, topics_total: 3, topics_done: 3 })).state, 'finished')
  const doneToday = day('2026-12-19', { studied_min: 30, items: [item({ status: 'done', left_min: 0, session_min: 0 })] })
  assert.equal(todayView(agenda([doneToday], { left_min: 0 })).state, 'finished')
})

test('o dia de hoje vem de agenda.today, não da posição', () => {
  const yesterday = day('2026-12-18', { studied_min: 999 })
  const today = day('2026-12-19', { items: [item()] })
  assert.equal(todayView(agenda([yesterday, today], { today: '2026-12-19' })).state, 'study')
})
