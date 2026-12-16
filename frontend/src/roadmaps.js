// Tela "Seus roadmaps", diálogo "Tornar ativo" e "Novo roadmap" (MOL-92). Funções puras,
// testadas em tests/roadmaps.test.js.

import { fmtHours } from './api.js'
import { emptyContent, sectionsBody } from './content.js'
import { CLASSES, KIND_ORDER, daysBetween } from './roadmapForm.js'
import { chosenDefault, DEFAULT_MIN } from './sessionChoice.js'
import { shortDate } from './timeline.js'

export function rangeText(r) {
  return `${shortDate(r.start_date)} a ${shortDate(r.end_date)}`
}

// O plano terminou antes de hoje.
export function isExpired(r, today) {
  return r.end_date < today
}

// "Semana 1 de 12 · 13 dez a 28 fev" enquanto hoje está dentro do plano; fora dele, só as datas.
export function periodLine(r, today) {
  const range = rangeText(r)
  if (today < r.start_date || today > r.end_date) return range
  const week = Math.floor(daysBetween(r.start_date, today) / 7) + 1
  const weeks = Math.ceil((daysBetween(r.start_date, r.end_date) + 1) / 7)
  return `Semana ${week} de ${weeks} · ${range}`
}

export function itemsText(r) {
  return r.items_total ? `${r.items_done} de ${r.items_total} itens` : 'Sem itens ainda'
}

export function percentDone(r) {
  return r.items_total ? Math.round((r.items_done / r.items_total) * 100) : 0
}

export function hoursLeftText(r) {
  return `faltam ${fmtHours(r.hours_left)}`
}

const PACE_TEXT = { no_ritmo: 'no ritmo do plano', atrasado: 'depois do fim do plano' }

// Linha de baixo do card: datas vencidas, previsão ou "Sem previsão de fim". O ritmo só aparece
// no ativo, que é o que recebe as sessões.
export function forecastLine(r, today) {
  if (isExpired(r, today)) {
    const base = `o plano terminava em ${shortDate(r.end_date)}`
    return { expired: true, text: base, hint: r.status === 'active' ? 'Ajuste as datas em Editar roadmap.' : '' }
  }
  if (!r.items_total || !r.projected_finish) return { expired: false, text: 'Sem previsão de fim', hint: '' }
  const pace = r.status === 'active' ? PACE_TEXT[r.pace] : ''
  const text = [`Previsão de fim: ${shortDate(r.projected_finish)}`, pace].filter(Boolean).join(' · ')
  return { expired: false, text, hint: '' }
}

// Texto do diálogo "Tornar ativo" sobre o roadmap que fica pausado.
export function pausedNote(current) {
  const kept = current.items_total ? `O progresso fica guardado, ${itemsText(current)}.` : 'O progresso fica guardado.'
  return `${kept} Você pode voltar a ele em Roadmaps.`
}

// ---------------------------------------------------------------- "Novo roadmap"

// Ids provisórios dos tipos de dia do roadmap novo: os mesmos que a prévia do servidor usa
// ("novo-<tipo>", POST /api/roadmaps/preview). Ao criar, o servidor gera os ids de verdade.
export function newTypeId(kind) {
  return `novo-${kind.replace('_', '-')}`
}

const DEFAULT_NAMES = {
  work_college: 'Trabalho e faculdade',
  work_only: 'Trabalho sem faculdade',
  work_vacation: 'Férias do trabalho',
  off: 'Off',
}
const DEFAULT_GOAL = { weekday: 60, saturday: 60, sunday: 60 }

// Plano de partida da tela "Novo roadmap": os 4 tipos de dia com as metas e os horários de hoje do
// roadmap ativo, sem períodos, sem nome e sem datas de fim. Começa hoje.
export function newRoadmapPlan(active) {
  const dayTypes = KIND_ORDER.map((kind) => {
    const src = active?.day_types?.find((t) => t.kind === kind)
    const goals = kind === 'off' ? null : { ...DEFAULT_GOAL, ...src?.goals }
    return { id: newTypeId(kind), kind, name: DEFAULT_NAMES[kind], goals, schedule: src?.schedule || '' }
  })
  return {
    title: '',
    objective: '',
    start_date: active.today,
    end_date: '',
    today: active.today,
    goal_options: active.goal_options,
    default_day_type_id: newTypeId('work_college'),
    day_types: dayTypes,
    periods: [],
    session_min: DEFAULT_MIN,
  }
}

function kindOf(plan) {
  return Object.fromEntries(plan.day_types.map((t) => [t.id, t.kind]))
}

// Corpo do POST /api/roadmaps/preview: metas, horários e períodos pelo tipo de dia, e as trilhas
// com tópicos e materiais (a previsão conta 1 h por tópico).
export function newPreviewBody(plan, draft, content = emptyContent()) {
  const kinds = kindOf(plan)
  return {
    start_date: draft.start_date,
    end_date: draft.end_date,
    goals: Object.fromEntries(plan.day_types.filter((t) => t.goals).map((t) => [
      t.kind, Object.fromEntries(CLASSES.map(([c]) => [c, draft.goals[t.id][c]])),
    ])),
    schedules: Object.fromEntries(plan.day_types.map((t) => [t.kind, draft.schedules[t.id].trim()])),
    periods: draft.periods.map((p) => ({
      kind: kinds[p.day_type_id], start_date: p.start_date, end_date: p.end_date, label: p.label.trim(),
    })),
    sections: sectionsBody(content),
  }
}

// Corpo do POST /api/roadmaps ("Gerar timeline"), com a duração da sessão do roadmap novo (#50).
export function newRoadmapBody(plan, draft, content = emptyContent()) {
  const { minutes } = chosenDefault({ choice: draft.session_choice, other: draft.session_other })
  return {
    ...newPreviewBody(plan, draft, content), title: draft.title.trim(), objective: draft.objective.trim(), session_min: minutes,
  }
}
