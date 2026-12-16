import { test } from 'node:test'
import assert from 'node:assert/strict'
import { draftFromPlan, validateDraft } from '../src/roadmapForm.js'
import {
  forecastLine, hoursLeftText, isExpired, itemsText, newPreviewBody, newRoadmapBody, newRoadmapPlan, newTypeId,
  pausedNote, percentDone, periodLine, rangeText,
} from '../src/roadmaps.js'

// Dados de exemplo, com datas fictícias.
function roadmap(over = {}) {
  return {
    id: 'r1',
    title: 'Roadmap de exemplo',
    status: 'active',
    start_date: '2030-03-04',
    end_date: '2030-05-26',
    items_done: 3,
    items_total: 12,
    hours_left: 12.5,
    projected_finish: '2030-05-20',
    pace: 'no_ritmo',
    ...over,
  }
}

const ACTIVE = {
  today: '2030-03-10',
  goal_options: [0, 30, 60, 90],
  day_types: [
    { id: 'off', kind: 'off', name: 'Off', schedule: '', goals: null },
    { id: 'col', kind: 'work_college', name: 'Trabalho e faculdade', schedule: '19:00 a 22:00', goals: { weekday: 90, saturday: 30, sunday: 0 } },
    { id: 'only', kind: 'work_only', name: 'Trabalho', schedule: '', goals: { weekday: 120 } },
  ],
}

test('datas e semana do plano', () => {
  const r = roadmap()
  assert.equal(rangeText(r), '4 mar a 26 mai')
  assert.equal(periodLine(r, '2030-03-10'), 'Semana 1 de 12 · 4 mar a 26 mai')
  assert.equal(periodLine(r, '2030-03-11'), 'Semana 2 de 12 · 4 mar a 26 mai')
  assert.equal(periodLine(r, '2030-05-26'), 'Semana 12 de 12 · 4 mar a 26 mai')
  assert.equal(periodLine(r, '2030-03-03'), '4 mar a 26 mai')
  assert.equal(periodLine(r, '2030-05-27'), '4 mar a 26 mai')
  assert.equal(isExpired(r, '2030-05-26'), false)
  assert.equal(isExpired(r, '2030-05-27'), true)
})

test('itens, porcentagem e horas', () => {
  assert.equal(itemsText(roadmap()), '3 de 12 itens')
  assert.equal(percentDone(roadmap()), 25)
  assert.equal(hoursLeftText(roadmap()), 'faltam 12,5 h')
  const empty = roadmap({ items_done: 0, items_total: 0, hours_left: 0 })
  assert.equal(itemsText(empty), 'Sem itens ainda')
  assert.equal(percentDone(empty), 0)
  assert.equal(hoursLeftText(empty), 'faltam 0 h')
})

test('previsão: ritmo só no ativo', () => {
  assert.deepEqual(forecastLine(roadmap(), '2030-03-10'),
    { expired: false, text: 'Previsão de fim: 20 mai · no ritmo do plano', hint: '' })
  assert.deepEqual(forecastLine(roadmap({ pace: 'atrasado', projected_finish: '2030-06-02' }), '2030-03-10'),
    { expired: false, text: 'Previsão de fim: 2 jun · depois do fim do plano', hint: '' })
  assert.deepEqual(forecastLine(roadmap({ status: 'paused', pace: 'atrasado' }), '2030-03-10'),
    { expired: false, text: 'Previsão de fim: 20 mai', hint: '' })
})

test('sem itens ou sem previsão: "Sem previsão de fim"', () => {
  const none = { expired: false, text: 'Sem previsão de fim', hint: '' }
  assert.deepEqual(forecastLine(roadmap({ items_total: 0, items_done: 0 }), '2030-03-10'), none)
  assert.deepEqual(forecastLine(roadmap({ projected_finish: null, pace: 'sem_previsao' }), '2030-03-10'), none)
})

test('datas vencidas: só o ativo sugere "Editar roadmap"', () => {
  assert.deepEqual(forecastLine(roadmap(), '2030-06-01'),
    { expired: true, text: 'o plano terminava em 26 mai', hint: 'Ajuste as datas em Editar roadmap.' })
  assert.deepEqual(forecastLine(roadmap({ status: 'paused' }), '2030-06-01'),
    { expired: true, text: 'o plano terminava em 26 mai', hint: '' })
})

test('nota do diálogo "Tornar ativo"', () => {
  assert.equal(pausedNote(roadmap()), 'O progresso fica guardado, 3 de 12 itens. Você pode voltar a ele em Roadmaps.')
  assert.equal(pausedNote(roadmap({ items_total: 0, items_done: 0 })), 'O progresso fica guardado. Você pode voltar a ele em Roadmaps.')
})

test('"Novo roadmap": 4 tipos com as metas e horários do ativo, sem fim e sem períodos', () => {
  const plan = newRoadmapPlan(ACTIVE)
  assert.equal(newTypeId('work_vacation'), 'novo-work-vacation')
  assert.deepEqual(plan.day_types, [
    { id: 'novo-work-college', kind: 'work_college', name: 'Trabalho e faculdade', schedule: '19:00 a 22:00', goals: { weekday: 90, saturday: 30, sunday: 0 } },
    { id: 'novo-work-only', kind: 'work_only', name: 'Trabalho sem faculdade', schedule: '', goals: { weekday: 120, saturday: 60, sunday: 60 } },
    { id: 'novo-work-vacation', kind: 'work_vacation', name: 'Férias do trabalho', schedule: '', goals: { weekday: 60, saturday: 60, sunday: 60 } },
    { id: 'novo-off', kind: 'off', name: 'Off', schedule: '', goals: null },
  ])
  assert.equal(plan.title, '')
  assert.equal(plan.objective, '')
  assert.equal(plan.start_date, '2030-03-10')
  assert.equal(plan.end_date, '')
  assert.equal(plan.default_day_type_id, 'novo-work-college')
  assert.deepEqual(plan.periods, [])
  assert.deepEqual(plan.goal_options, ACTIVE.goal_options)
  assert.equal(plan.session_min, 45) // #50: roadmap novo começa com sessões de 45 min
})

test('"Novo roadmap": corpo da prévia e do POST pelo tipo de dia', () => {
  const plan = newRoadmapPlan(ACTIVE)
  const draft = draftFromPlan(plan)
  draft.title = '  Roadmap novo  '
  draft.objective = ' Objetivo '
  draft.end_date = '2030-06-30'
  draft.schedules['novo-work-only'] = ' 06:00 a 08:00 '
  draft.periods = [{ key: 'k1', day_type_id: 'novo-off', start_date: '2030-04-01', end_date: '2030-04-07', label: ' Folga ' }]
  const preview = {
    start_date: '2030-03-10',
    end_date: '2030-06-30',
    goals: {
      work_college: { weekday: 90, saturday: 30, sunday: 0 },
      work_only: { weekday: 120, saturday: 60, sunday: 60 },
      work_vacation: { weekday: 60, saturday: 60, sunday: 60 },
    },
    schedules: { work_college: '19:00 a 22:00', work_only: '06:00 a 08:00', work_vacation: '', off: '' },
    periods: [{ kind: 'off', start_date: '2030-04-01', end_date: '2030-04-07', label: 'Folga' }],
    sections: [],
  }
  assert.deepEqual(newPreviewBody(plan, draft), preview)
  assert.deepEqual(newRoadmapBody(plan, draft), { ...preview, title: 'Roadmap novo', objective: 'Objetivo', session_min: 45 })
  // #50: a duração escolhida vai no POST, não na prévia.
  const chosen = { ...draft, session_choice: 'other', session_other: '120' }
  assert.equal(newRoadmapBody(plan, chosen).session_min, 120)
  assert.equal('session_min' in newPreviewBody(plan, chosen), false)
})

test('"Novo roadmap": a data de fim é obrigatória', () => {
  const plan = newRoadmapPlan(ACTIVE)
  const draft = { ...draftFromPlan(plan), title: 'Roadmap novo' }
  assert.equal(validateDraft(draft, plan.day_types, { requireEnd: true }).end_required, 'Escolha a data de fim')
  assert.equal(validateDraft(draft, plan.day_types).end_required, undefined)
  assert.equal(validateDraft({ ...draft, end_date: '2030-06-30' }, plan.day_types, { requireEnd: true }).end_required, undefined)
})
