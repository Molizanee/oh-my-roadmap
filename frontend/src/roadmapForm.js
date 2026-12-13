// Tela "Editar roadmap" (MOL-91): rascunho, validação, prévia e a ordem de gravação.
// Funções puras, testadas em tests/roadmapForm.test.js.

import { fmtHours } from './api.js'

export const CLASSES = [
  ['weekday', 'Seg a sex'],
  ['saturday', 'Sábado'],
  ['sunday', 'Domingo'],
]
// Ordem da tela: do dia com menos estudo para o com mais. Off fica por último, sem meta.
export const KIND_ORDER = ['work_college', 'work_only', 'work_vacation', 'off']
export const MAX_PLAN_DAYS = 3 * 365 // mesmo teto do backend (engine.PROJECTION_DAYS)
export const TITLE_MAX = 120
export const OBJECTIVE_MAX = 500
export const SCHEDULE_MAX = 60
export const LABEL_MAX = 200

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const DAY_MS = 86400000

function toUtc(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

export function daysBetween(a, b) {
  return Math.round((toUtc(b) - toUtc(a)) / DAY_MS)
}

export function brDate(iso) {
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

function shortDate(iso) {
  const [, m, d] = iso.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]}`
}

// Minutos em horas no formato pt-BR do resto do app (fmtHours): 12540 -> "209 h"; 90 -> "1,5 h".
export function hoursText(min) {
  return fmtHours((min || 0) / 60)
}

// 180 -> "3h", 90 -> "1h30".
export function goalText(min) {
  const h = Math.floor(min / 60)
  const r = min % 60
  return r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`
}

export function sortedTypes(dayTypes) {
  return [...dayTypes].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))
}

let nextKey = 0
function newKey() {
  nextKey += 1
  return `novo-${nextKey}`
}

export function draftFromPlan(plan) {
  const goals = {}
  const schedules = {}
  for (const t of plan.day_types) {
    if (t.goals) goals[t.id] = { ...t.goals }
    schedules[t.id] = t.schedule || ''
  }
  return {
    title: plan.title || '',
    objective: plan.objective || '',
    start_date: plan.start_date,
    end_date: plan.end_date,
    goals,
    schedules,
    periods: plan.periods.map((p) => ({
      key: p.id, id: p.id, day_type_id: p.day_type_id, start_date: p.start_date, end_date: p.end_date, label: p.label || '',
    })),
  }
}

export function newPeriod(today, dayTypes) {
  const off = dayTypes.find((t) => t.kind === 'off') || dayTypes[0]
  return { key: newKey(), id: null, day_type_id: off.id, start_date: today, end_date: today, label: '' }
}

export function changedGoals(plan, draft) {
  return plan.day_types
    .filter((t) => t.goals && CLASSES.some(([c]) => draft.goals[t.id]?.[c] !== t.goals[c]))
    .map((t) => t.id)
}

export function changedSchedules(plan, draft) {
  return plan.day_types.filter((t) => draft.schedules[t.id].trim() !== (t.schedule || '')).map((t) => t.id)
}

function periodBody(p) {
  return { day_type_id: p.day_type_id, start_date: p.start_date, end_date: p.end_date, label: p.label.trim() }
}

function samePeriod(a, b) {
  return a.day_type_id === b.day_type_id && a.start_date === b.start_date && a.end_date === b.end_date
    && (a.label || '') === b.label.trim()
}

export function periodChanges(plan, draft) {
  const kept = new Set(draft.periods.filter((p) => p.id).map((p) => p.id))
  const saved = new Map(plan.periods.map((p) => [p.id, p]))
  return {
    removed: plan.periods.filter((p) => !kept.has(p.id)).map((p) => p.id),
    updated: draft.periods.filter((p) => p.id && saved.has(p.id) && !samePeriod(saved.get(p.id), p)),
    added: draft.periods.filter((p) => !p.id),
  }
}

// Mesma regra do backend: só períodos do mesmo tipo de dia não podem se cruzar.
export function periodError(periods, index, dayTypes) {
  const p = periods[index]
  if (!p.start_date || !p.end_date) return 'Preencha o início e o fim'
  if (p.end_date < p.start_date) return 'O fim do período não pode ser antes do início'
  const hit = periods.find((o, i) => i !== index && o.day_type_id === p.day_type_id
    && o.start_date && o.end_date && o.start_date <= p.end_date && p.start_date <= o.end_date)
  if (!hit) return ''
  const name = hit.label.trim() || dayTypes.find((t) => t.id === hit.day_type_id)?.name || 'sem nome'
  return `As datas se cruzam com o período "${name}" (${brDate(hit.start_date)} a ${brDate(hit.end_date)}), do mesmo tipo de dia`
}

export function validateDraft(draft, dayTypes) {
  const errors = {}
  if (!draft.title.trim()) errors.title = 'Dê um nome ao roadmap'
  if (!draft.start_date) errors.start_date = 'Escolha a data de início'
  if (draft.start_date && draft.end_date) {
    if (draft.end_date < draft.start_date) errors.end_date = 'O fim do plano não pode ser antes do início'
    else if (daysBetween(draft.start_date, draft.end_date) > MAX_PLAN_DAYS) errors.end_date = 'O plano pode ter no máximo 3 anos'
  }
  draft.periods.forEach((p, i) => {
    const msg = periodError(draft.periods, i, dayTypes)
    if (msg) errors[`period-${p.key}`] = msg
  })
  return errors
}

// Corpo do POST /api/plan/preview: só as metas alteradas, como no salvar.
export function previewBody(plan, draft) {
  return {
    start_date: draft.start_date,
    end_date: draft.end_date || null,
    goals: Object.fromEntries(changedGoals(plan, draft).map((id) => [id, draft.goals[id]])),
    periods: draft.periods.map((p) => ({ id: p.id, ...periodBody(p) })),
  }
}

// Passos do "Salvar", em ordem. O plano vai primeiro porque as metas valem a partir do início
// salvo. Com "Termina em" vazio, o fim é recalculado no fim, depois das metas e dos períodos.
export function saveSteps(plan, draft) {
  const auto = !draft.end_date
  const base = { title: draft.title.trim(), objective: draft.objective.trim(), start_date: draft.start_date }
  const steps = [{ op: 'savePlan', args: [auto ? { ...base, end_auto: true } : { ...base, end_date: draft.end_date }] }]
  const { removed, updated, added } = periodChanges(plan, draft)
  for (const id of removed) steps.push({ op: 'deletePeriod', args: [id] })
  for (const p of updated) steps.push({ op: 'updatePeriod', args: [p.id, periodBody(p)] })
  for (const p of added) steps.push({ op: 'addPeriod', args: [periodBody(p)] })
  for (const id of changedGoals(plan, draft)) steps.push({ op: 'saveGoal', args: [id, draft.goals[id]] })
  for (const id of changedSchedules(plan, draft)) {
    steps.push({ op: 'saveDayType', args: [id, { schedule: draft.schedules[id].trim() }] })
  }
  if (auto && steps.length > 1) steps.push({ op: 'savePlan', args: [{ end_auto: true }] })
  return steps
}

// Roda os passos um a um e para no primeiro erro: o que já foi gravado fica gravado.
export async function runSteps(steps, api) {
  for (let i = 0; i < steps.length; i++) {
    try {
      await api[steps[i].op](...steps[i].args)
    } catch (e) {
      return { done: i, error: errorText(e) }
    }
  }
  return { done: steps.length, error: '' }
}

// O api.js joga o `detail` do backend em JSON: texto vira texto, lista do pydantic vira genérico.
export function errorText(e) {
  const raw = e?.message || ''
  try {
    const parsed = JSON.parse(raw)
    return typeof parsed === 'string' ? parsed : 'Algum campo tem um valor inválido'
  } catch {
    return raw || 'Erro ao salvar'
  }
}

export function summaryLine(preview) {
  const t = preview.totals
  return `${t.study_days} dias de estudo e ${t.off_days} off, de ${shortDate(preview.start_date)} a ${shortDate(preview.end_date)}`
}

// Previsão de término. Com "Termina em" vazio, só a data: comparar com um fim que é a própria
// previsão não faria sentido.
export function forecast(preview) {
  if (!preview.projected_finish) return { date: '', note: 'Sem previsão de término nos próximos 3 anos' }
  const date = brDate(preview.projected_finish)
  if (preview.end_auto) return { date, note: '' }
  if (!preview.days_late) return { date, note: 'dentro do prazo' }
  return { date, note: `${preview.days_late} ${preview.days_late === 1 ? 'dia' : 'dias'} depois do fim` }
}

// "Horas por dia" da prévia: as metas do rascunho de cada tipo com meta, com o horário.
export function hoursPerDay(dayTypes, draft) {
  return sortedTypes(dayTypes)
    .filter((t) => t.kind !== 'off')
    .map((t) => {
      const g = draft.goals[t.id]
      return {
        id: t.id,
        kind: t.kind,
        name: t.name,
        text: `seg a sex ${goalText(g.weekday)} · sáb ${goalText(g.saturday)} · dom ${goalText(g.sunday)}`,
        schedule: draft.schedules[t.id].trim(),
      }
    })
}

export function distribution(preview, dayTypes) {
  const byId = new Map(preview.totals.by_day_type.map((r) => [r.day_type_id, r]))
  return sortedTypes(dayTypes)
    .map((t) => ({ id: t.id, kind: t.kind, name: t.name, days: byId.get(t.id)?.days || 0, minutes: byId.get(t.id)?.minutes || 0 }))
    .filter((r) => r.days > 0)
}
