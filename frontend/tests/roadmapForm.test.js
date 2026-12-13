import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  changedGoals, changedSchedules, distribution, draftFromPlan, errorText, forecast, hoursPerDay, hoursText,
  newPeriod, periodChanges, periodError, previewBody, runSteps, saveSteps, summaryLine, validateDraft,
} from '../src/roadmapForm.js'

// Dados de exemplo, com datas fictícias.
const TYPES = [
  { id: 'off', kind: 'off', name: 'Off', schedule: '', goals: null },
  { id: 'vac', kind: 'work_vacation', name: 'Férias do trabalho', schedule: '', goals: { weekday: 360, saturday: 360, sunday: 180 } },
  { id: 'col', kind: 'work_college', name: 'Trabalho e faculdade', schedule: '', goals: { weekday: 60, saturday: 60, sunday: 60 } },
  { id: 'only', kind: 'work_only', name: 'Trabalho, sem faculdade', schedule: '06:00 a 09:00', goals: { weekday: 180, saturday: 360, sunday: 180 } },
]

function plan(over = {}) {
  return {
    title: 'Roadmap de exemplo',
    objective: 'Objetivo de exemplo',
    start_date: '2030-03-04',
    end_date: '2030-05-26',
    today: '2030-03-10',
    default_day_type_id: 'col',
    day_types: TYPES,
    periods: [
      { id: 'p1', day_type_id: 'off', start_date: '2030-03-18', end_date: '2030-03-24', label: 'Viagem' },
      { id: 'p2', day_type_id: 'vac', start_date: '2030-04-01', end_date: '2030-04-14', label: '' },
    ],
    ...over,
  }
}

test('rascunho inicial é igual ao salvo: nada muda e o salvar só grava o básico', () => {
  const p = plan()
  const d = draftFromPlan(p)
  assert.equal(d.title, 'Roadmap de exemplo')
  assert.deepEqual(d.goals.only, { weekday: 180, saturday: 360, sunday: 180 })
  assert.equal(d.goals.off, undefined)
  assert.equal(d.schedules.only, '06:00 a 09:00')
  assert.deepEqual(changedGoals(p, d), [])
  assert.deepEqual(changedSchedules(p, d), [])
  assert.deepEqual(periodChanges(p, d), { removed: [], updated: [], added: [] })
  assert.deepEqual(validateDraft(d, TYPES), {})
  assert.deepEqual(saveSteps(p, d), [{
    op: 'savePlan',
    args: [{ title: 'Roadmap de exemplo', objective: 'Objetivo de exemplo', start_date: '2030-03-04', end_date: '2030-05-26' }],
  }])
})

test('o salvar grava só o que mudou, na ordem: plano, períodos, metas e horário', () => {
  const p = plan()
  const d = draftFromPlan(p)
  d.title = '  Outro nome '
  d.goals.only = { ...d.goals.only, weekday: 120 }
  d.schedules.vac = ' 08:00 a 12:00 '
  d.periods = [
    { ...d.periods[0], label: 'Viagem longa', end_date: '2030-03-25' },
    newPeriod('2030-05-01', TYPES),
  ]
  d.periods[1].end_date = '2030-05-03'
  assert.deepEqual(saveSteps(p, d).map((s) => [s.op, ...s.args]), [
    ['savePlan', { title: 'Outro nome', objective: 'Objetivo de exemplo', start_date: '2030-03-04', end_date: '2030-05-26' }],
    ['deletePeriod', 'p2'],
    ['updatePeriod', 'p1', { day_type_id: 'off', start_date: '2030-03-18', end_date: '2030-03-25', label: 'Viagem longa' }],
    ['addPeriod', { day_type_id: 'off', start_date: '2030-05-01', end_date: '2030-05-03', label: '' }],
    ['saveGoal', 'only', { weekday: 120, saturday: 360, sunday: 180 }],
    ['saveDayType', 'vac', { schedule: '08:00 a 12:00' }],
  ])
})

test('"Termina em" vazio: o fim é a previsão, recalculada depois de metas e períodos', () => {
  const p = plan()
  const d = draftFromPlan(p)
  d.end_date = ''
  assert.deepEqual(saveSteps(p, d).map((s) => s.args[0]), [
    { title: 'Roadmap de exemplo', objective: 'Objetivo de exemplo', start_date: '2030-03-04', end_auto: true },
  ])
  d.goals.col = { weekday: 120, saturday: 120, sunday: 120 }
  const steps = saveSteps(p, d)
  assert.deepEqual(steps.map((s) => s.op), ['savePlan', 'saveGoal', 'savePlan'])
  assert.deepEqual(steps.at(-1).args, [{ end_auto: true }])
  assert.equal(previewBody(p, d).end_date, null)
})

test('prévia manda só as metas alteradas e todos os períodos do rascunho', () => {
  const p = plan()
  const d = draftFromPlan(p)
  d.goals.vac = { ...d.goals.vac, sunday: 240 }
  const body = previewBody(p, d)
  assert.deepEqual(body.goals, { vac: { weekday: 360, saturday: 360, sunday: 240 } })
  assert.deepEqual(body.periods.map((x) => x.id), ['p1', 'p2'])
  assert.equal(body.end_date, '2030-05-26')
})

test('períodos do mesmo tipo não podem se cruzar; tipos diferentes podem', () => {
  const periods = [
    { key: 'a', day_type_id: 'off', start_date: '2030-03-18', end_date: '2030-03-24', label: 'Viagem' },
    { key: 'b', day_type_id: 'off', start_date: '2030-03-24', end_date: '2030-03-26', label: '' },
    { key: 'c', day_type_id: 'vac', start_date: '2030-03-20', end_date: '2030-03-22', label: '' },
  ]
  assert.equal(periodError(periods, 1, TYPES),
    'As datas se cruzam com o período "Viagem" (18/03/2030 a 24/03/2030), do mesmo tipo de dia')
  assert.equal(periodError(periods, 0, TYPES),
    'As datas se cruzam com o período "Off" (24/03/2030 a 26/03/2030), do mesmo tipo de dia')
  assert.equal(periodError(periods, 2, TYPES), '')
  periods[1].start_date = '2030-03-25' // encostar pode
  assert.equal(periodError(periods, 1, TYPES), '')
  periods[1].end_date = '2030-03-20'
  assert.equal(periodError(periods, 1, TYPES), 'O fim do período não pode ser antes do início')
})

test('validação do básico', () => {
  const d = draftFromPlan(plan())
  d.title = '   '
  d.end_date = '2030-03-01'
  assert.deepEqual(validateDraft(d, TYPES), {
    title: 'Dê um nome ao roadmap', end_date: 'O fim do plano não pode ser antes do início',
  })
  d.title = 'x'
  d.end_date = '2033-03-04' // 3 anos e 1 dia (2032 é bissexto)
  assert.deepEqual(validateDraft(d, TYPES), { end_date: 'O plano pode ter no máximo 3 anos' })
  d.end_date = '2033-03-03'
  assert.deepEqual(validateDraft(d, TYPES), {})
  d.end_date = ''
  assert.deepEqual(validateDraft(d, TYPES), {})
})

test('previsão: dentro do prazo, dias depois do fim e só a data quando o fim é automático', () => {
  const base = { projected_finish: '2030-05-20', end_auto: false, days_late: 0 }
  assert.deepEqual(forecast(base), { date: '20/05/2030', note: 'dentro do prazo' })
  assert.deepEqual(forecast({ ...base, days_late: 1 }), { date: '20/05/2030', note: '1 dia depois do fim' })
  assert.deepEqual(forecast({ ...base, days_late: 12 }), { date: '20/05/2030', note: '12 dias depois do fim' })
  assert.deepEqual(forecast({ ...base, end_auto: true, days_late: null }), { date: '20/05/2030', note: '' })
  assert.equal(forecast({ ...base, projected_finish: null }).date, '')
})

test('textos da prévia: horas, resumo, distribuição e horas por dia', () => {
  assert.equal(hoursText(12540), '209 h')
  assert.equal(hoursText(90), '1,5 h')
  assert.equal(hoursText(74070), '1.234,5 h') // mesmo formato pt-BR do fmtHours (#11)
  assert.equal(hoursText(null), '0 h')
  const preview = {
    start_date: '2030-03-04',
    end_date: '2030-05-26',
    totals: {
      days: 84, study_days: 77, off_days: 7, total_min: 12540,
      by_day_type: [
        { day_type_id: 'off', days: 7, minutes: 0 },
        { day_type_id: 'vac', days: 14, minutes: 4680 },
        { day_type_id: 'col', days: 63, minutes: 3780 },
        { day_type_id: 'only', days: 0, minutes: 0 },
      ],
    },
  }
  assert.equal(summaryLine(preview), '77 dias de estudo e 7 off, de 4 mar a 26 mai')
  assert.deepEqual(distribution(preview, TYPES).map((r) => [r.name, r.days]), [
    ['Trabalho e faculdade', 63], ['Férias do trabalho', 14], ['Off', 7],
  ])
  const d = draftFromPlan(plan())
  assert.deepEqual(hoursPerDay(TYPES, d).map((h) => [h.name, h.text, h.schedule]), [
    ['Trabalho e faculdade', 'seg a sex 1h · sáb 1h · dom 1h', ''],
    ['Trabalho, sem faculdade', 'seg a sex 3h · sáb 6h · dom 3h', '06:00 a 09:00'],
    ['Férias do trabalho', 'seg a sex 6h · sáb 6h · dom 3h', ''],
  ])
})

test('runSteps para no primeiro erro e diz quantos passos ficaram gravados', async () => {
  const calls = []
  const api = {
    savePlan: async (b) => calls.push(['savePlan', b]),
    saveGoal: async () => {
      throw new Error(JSON.stringify('Off não tem meta'))
    },
    saveDayType: async () => calls.push(['saveDayType']),
  }
  const steps = [
    { op: 'savePlan', args: [{ title: 'x' }] },
    { op: 'saveGoal', args: ['off', {}] },
    { op: 'saveDayType', args: ['vac', { schedule: '' }] },
  ]
  assert.deepEqual(await runSteps(steps, api), { done: 1, error: 'Off não tem meta' })
  assert.deepEqual(calls, [['savePlan', { title: 'x' }]])
  assert.deepEqual(await runSteps(steps.slice(0, 1), api), { done: 1, error: '' })
})

test('errorText: texto do backend, lista do pydantic e erro de rede', () => {
  assert.equal(errorText(new Error('"O plano pode ter no máximo 3 anos"')), 'O plano pode ter no máximo 3 anos')
  assert.equal(errorText(new Error('[{"loc":["body"]}]')), 'Algum campo tem um valor inválido')
  assert.equal(errorText(new Error('Erro 503')), 'Erro 503')
  assert.equal(errorText(null), 'Erro ao salvar')
})
