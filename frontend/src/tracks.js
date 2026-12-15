// Trilhas da timeline (MOL-90), sem React, para dar para testar com node --test.
// Entrada: o plano de /api/plan, as seções e os tópicos de /api/roadmap e os dias de /api/agenda.
import { fmtMin } from './api.js'
import { rangeLabel, shortDate } from './timeline.js'
import { addDays, daysBetween } from './today.js'

// Visão "Dias": uma semana de colunas largas, andando um dia por vez. A visão "Semanas" (duas semanas,
// andando uma semana por vez) usa as regras do MOL-89 em timeline.js.
export const DAYS_WINDOW = 7
export const LABEL_PX = 176 // coluna dos rótulos, a mesma do Paper
export const DEFAULT_COL_PX = 80 // largura de um dia no Paper (1120 px / 14 dias), usada antes de medir a tela

/** Primeiro dia da visão Dias que mostra `iso`, sem sair do plano. */
export function clampDay(plan, iso) {
  const lastStart = addDays(plan.end_date, -(DAYS_WINDOW - 1))
  const max = daysBetween(plan.start_date, lastStart) > 0 ? lastStart : plan.start_date
  if (daysBetween(plan.start_date, iso) < 0) return plan.start_date
  if (daysBetween(iso, max) < 0) return max
  return iso
}

export function dayWindow(first) {
  return Array.from({ length: DAYS_WINDOW }, (_, i) => addDays(first, i))
}

/** Dia que segue visível ao trocar de visão: hoje, se está na janela; senão o primeiro dia da janela. */
export function anchorDay(dates, today) {
  return dates.includes(today) ? today : dates[0]
}

/** Semanas do plano que aparecem nas datas da visão Dias, com quantos dias de cada uma estão na janela. */
export function weeksInDates(plan, dates) {
  const out = []
  for (const iso of dates) {
    if (daysBetween(iso, plan.end_date) < 0 || daysBetween(plan.start_date, iso) < 0) continue
    const index = Math.floor(daysBetween(plan.start_date, iso) / 7)
    const prev = out.at(-1)
    if (prev?.number === index + 1) {
      prev.days += 1
      continue
    }
    const from = addDays(plan.start_date, index * 7)
    const to = daysBetween(addDays(from, 6), plan.end_date) < 0 ? plan.end_date : addDays(from, 6)
    out.push({ number: index + 1, from, to, days: 1 })
  }
  return out
}

/** "Janela visível" da visão Dias: "15 a 21 dez", sem passar do fim do plano. */
export function daysLabel(plan, dates) {
  const last = dates.findLast((iso) => daysBetween(iso, plan.end_date) >= 0) || dates[0]
  return rangeLabel(dates[0], last)
}

/** Itens que contam no tópico (pular não conta), como no servidor. */
function counted(node) {
  return (node?.items || []).filter((it) => it.status !== 'skipped')
}

/** Status do tópico, a mesma regra de agenda.node_status no servidor. */
export function nodeStatus(node) {
  const items = counted(node)
  if (items.length && items.every((it) => it.status === 'done')) return 'done'
  if (items.some((it) => it.status === 'done' || it.status === 'in_progress')) return 'in_progress'
  return 'pending'
}

/** Itens feitos e total do tópico. */
export function nodeProgress(node) {
  const items = counted(node)
  return { done: items.filter((it) => it.status === 'done').length, total: items.length }
}

/** Primeiro dia da agenda com um tópico da trilha. */
function firstDay(days, sectionId) {
  return (days || []).find((d) => d.topics?.some((t) => t.section_id === sectionId))?.date || null
}

/**
 * Rótulo da trilha: "4 de 6 tópicos" e a segunda linha com o tópico atual ("Agora: ..."). Sem tópico
 * em andamento: "Começa em 21 dez" se nada começou, "Próximo: ..." se já começou, "Concluída" no fim.
 * `days`: a agenda de hoje em diante, para achar o primeiro dia da trilha.
 */
export function trackSummary(section, nodes, days) {
  const mine = nodes.filter((n) => n.section_id === section.id)
  const status = mine.map(nodeStatus)
  const done = status.filter((s) => s === 'done').length
  const count = `${done} de ${mine.length} ${mine.length === 1 ? 'tópico' : 'tópicos'}`
  const current = mine[status.indexOf('in_progress')]
  if (current) return { count, now: `Agora: ${current.title}`, current: current.id }
  const next = mine[status.indexOf('pending')]
  if (!next) return { count, now: mine.length ? 'Concluída' : 'Sem tópicos', current: null }
  const first = firstDay(days, section.id)
  if (done === 0 && first) return { count, now: `Começa em ${shortDate(first)}`, current: null }
  return { count, now: `Próximo: ${next.title}`, current: null }
}

/**
 * Pílulas de uma trilha na janela: dias seguidos do mesmo tópico viram uma pílula só. `start` é a coluna
 * (0 = primeiro dia da janela), `span` o número de dias e `lane` a linha dentro da trilha, para dois
 * tópicos no mesmo dia não ficarem um em cima do outro. `day`: o "Dia x/y" do tópico, contado no dia
 * de hoje se a pílula passa por hoje, senão no primeiro dia da pílula.
 */
export function trackPills(agendaDays, dates, sectionId, today) {
  const col = new Map(dates.map((iso, i) => [iso, i]))
  const open = new Map() // tópico -> pílula que termina no dia anterior
  const pills = []
  for (const d of agendaDays || []) {
    const i = col.get(d.date)
    if (i === undefined) continue
    const topics = (d.topics || []).filter((t) => t.section_id === sectionId)
    for (const t of topics) addTopicDay(pills, open, t, d.date, i, today)
  }
  pills.sort((a, b) => a.start - b.start)
  assignLanes(pills)
  return pills
}

/** Estende a pílula do tópico que terminou no dia anterior, ou abre uma nova na coluna `i`. */
function addTopicDay(pills, open, t, date, i, today) {
  const day = { index: t.day_index, count: t.day_count }
  const prev = open.get(t.node_id)
  if (prev && prev.start + prev.span === i) {
    prev.span += 1
    prev.items += t.items
    if (date === today) prev.day = day
    return
  }
  const pill = {
    key: `${t.node_id}:${date}`, nodeId: t.node_id, title: t.title, status: t.status, start: i, span: 1,
    items: t.items, day,
  }
  open.set(t.node_id, pill)
  pills.push(pill)
}

/** Primeira linha livre da trilha para cada pílula (pílulas já ordenadas pela coluna inicial). */
function assignLanes(pills) {
  const ends = [] // última coluna ocupada em cada linha
  for (const p of pills) {
    let lane = ends.findIndex((end) => end < p.start)
    if (lane < 0) lane = ends.length
    ends[lane] = p.start + p.span - 1
    p.lane = lane
  }
}

const CHAR_PX = 7 // largura média de um caractere a 13 px
const PILL_PAD_PX = 28 // 14 px de cada lado
const CHECK_PX = 22 // ícone de concluído e o espaço até o nome
const PILL_GAP_PX = 4 // margem da pílula na coluna

function textPx(text) {
  return text.length * CHAR_PX
}

/** "Dia 2/5". */
export function dayText(day) {
  return `Dia ${day.index}/${day.count}`
}

/** Largura que a pílula com o nome inteiro precisa, em px. */
export function fullPx(pill) {
  let px = PILL_PAD_PX + textPx(pill.title)
  if (pill.status === 'done') px += CHECK_PX
  if (pill.status === 'in_progress') px += 8 + textPx(dayText(pill.day))
  return px
}

/** O nome cabe na pílula com `colPx` px por dia? */
export function fits(pill, colPx = DEFAULT_COL_PX) {
  return fullPx(pill) <= pill.span * colPx - PILL_GAP_PX
}

/**
 * Conteúdo da pílula. Com espaço: o nome (e "Dia x/y" no tópico em andamento). Sem espaço, a versão
 * curta do Paper: só o check (concluído), "x de y" itens feitos (atual) ou "n itens" (planejado).
 * `node`: o tópico de /api/roadmap, para contar os itens; sem ele, conta os itens da pílula.
 */
export function pillContent(pill, node, colPx = DEFAULT_COL_PX) {
  const statusText = { done: 'concluído', in_progress: `em andamento, ${dayText(pill.day).toLowerCase()}`, pending: 'planejado' }
  const label = `${pill.title}: ${statusText[pill.status] || 'planejado'}`
  if (fits(pill, colPx)) {
    return { short: false, text: pill.title, extra: pill.status === 'in_progress' ? dayText(pill.day) : '', label }
  }
  if (pill.status === 'done') return { short: true, text: '', extra: '', label }
  const progress = node ? nodeProgress(node) : { done: 0, total: pill.items }
  if (pill.status === 'in_progress') {
    return { short: true, text: `${progress.done} de ${progress.total}`, extra: '', label: `${label}, ${progress.done} de ${progress.total} itens feitos` }
  }
  const n = progress.total
  return { short: true, text: `${n} ${n === 1 ? 'item' : 'itens'}`, extra: '', label }
}

/** Largura de um dia na tela, a partir da largura da área das trilhas. */
export function colWidth(gridPx, cols, labelPx = LABEL_PX) {
  if (!gridPx || gridPx <= labelPx) return DEFAULT_COL_PX
  return (gridPx - labelPx) / cols
}

/** Segunda linha da "Meta do dia": "2 tópicos". Só em dias do plano com meta. */
export function goalTopics(day) {
  if (!day?.in_plan || day.kind === 'off' || !day.goal_min) return ''
  const n = day.topics_count || 0
  return `${n} ${n === 1 ? 'tópico' : 'tópicos'}`
}

/** Horas da meta, para o leitor de tela: "Meta 3h, 2 tópicos". */
export function goalAria(day) {
  if (!day?.in_plan) return 'Fora do plano'
  if (day.kind === 'off' || !day.goal_min) return 'Off'
  return `Meta ${fmtMin(day.goal_min)}, ${goalTopics(day)}`
}
