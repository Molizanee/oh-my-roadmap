import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  changedGoals, changedSchedules, distribution, draftFromPlan, errorText, forecast, hoursPerDay, hoursText,
  newPeriod, openWithFreshPlan, periodError, previewBody, saveBody, sessionError, summaryLine, validateDraft,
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
    periods_version: 'v1',
    session_min: 60,
    ...over,
  }
}

test('rascunho inicial é igual ao salvo: o salvar manda o plano sem mudanças', () => {
  const p = plan()
  const d = draftFromPlan(p)
  assert.equal(d.title, 'Roadmap de exemplo')
  assert.deepEqual(d.goals.only, { weekday: 180, saturday: 360, sunday: 180 })
  assert.equal(d.goals.off, undefined)
  assert.equal(d.schedules.only, '06:00 a 09:00')
  assert.deepEqual(changedGoals(p, d), [])
  assert.deepEqual(changedSchedules(p, d), [])
  assert.deepEqual(validateDraft(d, TYPES), {})
  assert.deepEqual(saveBody(p, d), {
    title: 'Roadmap de exemplo',
    objective: 'Objetivo de exemplo',
    start_date: '2030-03-04',
    end_date: '2030-05-26',
    goals: {},
    schedules: {},
    periods: [
      { id: 'p1', day_type_id: 'off', start_date: '2030-03-18', end_date: '2030-03-24', label: 'Viagem' },
      { id: 'p2', day_type_id: 'vac', start_date: '2030-04-01', end_date: '2030-04-14', label: '' },
    ],
    base_ids: ['p1', 'p2'],
    base_version: 'v1',
    session_min: 60,
  })
})

test('duração da sessão (#50): o padrão salvo abre marcado e o salvar manda a escolha', () => {
  const d = draftFromPlan(plan())
  assert.deepEqual([d.session_choice, d.session_other], ['60', ''])
  assert.equal(sessionError(d), '')
  assert.equal(saveBody(plan(), { ...d, session_choice: '25' }).session_min, 25)
  assert.equal(saveBody(plan(), { ...d, session_choice: 'other', session_other: '120' }).session_min, 120)
  // Valor livre salvo abre em "Outro" com o número.
  const free = draftFromPlan(plan({ session_min: 50 }))
  assert.deepEqual([free.session_choice, free.session_other], ['other', '50'])
  assert.equal(saveBody(plan({ session_min: 50 }), free).session_min, 50)
  // Plano sem o campo (servidor antigo): 45.
  assert.equal(draftFromPlan(plan({ session_min: undefined })).session_choice, '45')
})

test('duração da sessão (#50): "Outro" fora de 5 a 180 min dá erro em português e não vai no corpo', () => {
  const d = draftFromPlan(plan())
  for (const other of ['', '4', '181', '45,5', '45.5', 'abc', '-10']) {
    const bad = { ...d, session_choice: 'other', session_other: other }
    assert.equal(sessionError(bad), 'Use um valor de 5 a 180 min.', other)
    assert.equal('session_min' in JSON.parse(JSON.stringify(saveBody(plan(), bad))), false, other)
    assert.deepEqual(validateDraft(bad, TYPES), {}) // a prévia não trava
  }
})

test('o salvar manda tudo de uma vez: a lista final de períodos e só as metas e horários alterados', () => {
  const p = plan()
  const d = draftFromPlan(p)
  d.title = '  Outro nome '
  d.goals.only = { ...d.goals.only, weekday: 120 }
  d.schedules.vac = ' 08:00 a 12:00 '
  d.periods = [
    { ...d.periods[0], label: ' Viagem longa ', end_date: '2030-03-25' },
    newPeriod('2030-05-01', TYPES),
  ]
  d.periods[1].end_date = '2030-05-03'
  const body = saveBody(p, d)
  assert.equal(body.title, 'Outro nome')
  assert.deepEqual(body.goals, { only: { weekday: 120, saturday: 360, sunday: 180 } })
  assert.deepEqual(body.schedules, { vac: '08:00 a 12:00' })
  // p2 saiu da lista: o servidor apaga. Sem id: novo.
  assert.deepEqual(body.periods, [
    { id: 'p1', day_type_id: 'off', start_date: '2030-03-18', end_date: '2030-03-25', label: 'Viagem longa' },
    { id: null, day_type_id: 'off', start_date: '2030-05-01', end_date: '2030-05-03', label: '' },
  ])
  // os períodos que a tela carregou, com o p2 que saiu: o servidor confere que ninguém mexeu neles
  assert.deepEqual(body.base_ids, ['p1', 'p2'])
})

test('o salvar manda a versão dos períodos que a tela carregou: datas mudadas em outra aba dão 409', () => {
  const p = plan({ periods_version: 'abc123' })
  const d = draftFromPlan(p)
  d.periods = [{ ...d.periods[0], end_date: '2030-03-25' }, d.periods[1]]
  assert.equal(saveBody(p, d).base_version, 'abc123')
})

test('a engrenagem recarrega o plano e só depois abre "Editar roadmap"', async () => {
  const calls = []
  let release
  const load = () => new Promise((resolve) => {
    calls.push('load')
    release = resolve
  })
  const opened = openWithFreshPlan(load, () => calls.push('open'))
  await Promise.resolve()
  assert.deepEqual(calls, ['load']) // a tela não abre com o plano antigo
  release()
  await opened
  assert.deepEqual(calls, ['load', 'open'])
})

test('salvar e prévia mandam o mesmo rascunho de datas, metas e períodos', () => {
  const p = plan()
  const d = draftFromPlan(p)
  // dois períodos vizinhos do mesmo tipo mudam juntos (datas fictícias): vão juntos, num pedido só
  d.periods = [
    { ...d.periods[0], start_date: '2030-03-18', end_date: '2030-03-31' },
    { ...d.periods[1], day_type_id: 'off', start_date: '2030-04-01', end_date: '2030-04-14' },
  ]
  const { title, objective, schedules, base_ids: _base, base_version: _version, session_min: _session, ...rest } = saveBody(p, d)
  assert.deepEqual(rest, previewBody(p, d))
  assert.deepEqual([title, objective, schedules], ['Roadmap de exemplo', 'Objetivo de exemplo', {}])
})

test('"Termina em" vazio vai como null: o servidor calcula o fim depois de metas e períodos', () => {
  const p = plan()
  const d = draftFromPlan(p)
  d.end_date = ''
  assert.equal(saveBody(p, d).end_date, null)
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

test('errorText: texto do backend, lista do pydantic e erro de rede', () => {
  assert.equal(errorText(new Error('"O plano pode ter no máximo 3 anos"')), 'O plano pode ter no máximo 3 anos')
  assert.equal(errorText(new Error('[{"loc":["body"]}]')), 'Algum campo tem um valor inválido')
  const session = '[{"type":"invalid_session_min","loc":["body","session_min"],"msg":"Use um valor de 5 a 180 min."}]'
  assert.equal(errorText(new Error(session)), 'Use um valor de 5 a 180 min.')
  assert.equal(errorText(new Error('Erro 503')), 'Erro 503')
  assert.equal(errorText(null), 'Erro ao salvar')
})
