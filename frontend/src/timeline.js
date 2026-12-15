// Regras da timeline da tela principal (MOL-89), sem React, para dar para testar com node --test.
// Entrada: o plano de /api/plan e os dias de /api/days. As semanas contam a partir do início do plano.
import { fmtMin } from './api.js'
import { addDays, daysBetween } from './today.js'

export const WINDOW_WEEKS = 2
export const MAX_DAYS_PER_CALL = 400 // mesmo limite do /api/days

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']

function parts(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return { y, m, d }
}

/** "2026-12-13" -> "13 dez". */
export function shortDate(iso) {
  const { m, d } = parts(iso)
  return `${d} ${MONTHS[m - 1]}`
}

/** Intervalo curto: "13 a 19 dez", ou "29 dez a 4 jan" quando muda o mês. */
export function rangeLabel(fromIso, toIso) {
  const a = parts(fromIso)
  const b = parts(toIso)
  if (fromIso === toIso) return shortDate(fromIso)
  if (a.m === b.m && a.y === b.y) return `${a.d} a ${b.d} ${MONTHS[b.m - 1]}`
  return `${shortDate(fromIso)} a ${shortDate(toIso)}`
}

/** "seg", "ter"... a partir do weekday ISO do /api/days (1 = segunda, 7 = domingo). */
export function weekdayShort(isoWeekday) {
  return WEEKDAYS[isoWeekday % 7]
}

export function dayNumber(iso) {
  return parts(iso).d
}

/** Divide [from, to] em pedidos de no máximo `max` dias. */
export function chunkRanges(fromIso, toIso, max = MAX_DAYS_PER_CALL) {
  const out = []
  let start = fromIso
  while (daysBetween(start, toIso) >= 0) {
    const end = daysBetween(addDays(start, max - 1), toIso) >= 0 ? addDays(start, max - 1) : toIso
    out.push([start, end])
    start = addDays(end, 1)
  }
  return out
}

export function planLength(plan) {
  return daysBetween(plan.start_date, plan.end_date) + 1
}

export function weekCount(plan) {
  return Math.ceil(planLength(plan) / 7)
}

/** Semana (começando em 0) de uma data dentro do plano, limitada ao plano. */
export function weekIndex(plan, iso) {
  const last = weekCount(plan) - 1
  return Math.min(last, Math.max(0, Math.floor(daysBetween(plan.start_date, iso) / 7)))
}

/** Situação do plano hoje: antes de começar, em andamento (com a semana) ou já terminado. */
export function planStatus(plan) {
  const weeks = weekCount(plan)
  if (daysBetween(plan.start_date, plan.today) < 0) return { state: 'before', week: 0, weeks }
  if (daysBetween(plan.today, plan.end_date) < 0) return { state: 'after', week: weeks, weeks }
  return { state: 'active', week: weekIndex(plan, plan.today) + 1, weeks }
}

/** Linha pequena do cabeçalho: "Roadmap ativo · Semana 1 de 12". */
export function headerCaption(plan) {
  const st = planStatus(plan)
  if (st.state === 'before') return `Roadmap ativo · Começa em ${shortDate(plan.start_date)}`
  if (st.state === 'after') return `Roadmap ativo · Terminou em ${shortDate(plan.end_date)}`
  return `Roadmap ativo · Semana ${st.week} de ${st.weeks}`
}

/** "4/17 tópicos concluídos · 34 de 101 itens". Partes sem dado ficam de fora. */
export function progressLine(agenda, summary) {
  const out = []
  if (agenda?.topics_total != null) out.push(`${agenda.topics_done}/${agenda.topics_total} tópicos concluídos`)
  if (summary?.items_total != null) out.push(`${summary.items_done} de ${summary.items_total} itens`)
  return out.join(' · ')
}

/** Primeira semana mostrada ao abrir: a de hoje, sem passar do fim do plano. */
export function initialWeek(plan, size = WINDOW_WEEKS) {
  return clampWeek(plan, weekIndex(plan, plan.today), size)
}

/** `size`: semanas na janela (2 no computador, 1 no celular, #49). */
export function clampWeek(plan, week, size = WINDOW_WEEKS) {
  const last = Math.max(0, weekCount(plan) - size)
  return Math.min(last, Math.max(0, week))
}

/** Datas da janela visível (2 semanas, ou `size`), mesmo depois do fim do plano. */
export function windowDates(plan, week, size = WINDOW_WEEKS) {
  const first = addDays(plan.start_date, week * 7)
  return Array.from({ length: size * 7 }, (_, i) => addDays(first, i))
}

/** Semanas da janela: número, primeiro e último dia (o último não passa do fim do plano). */
export function windowWeeks(plan, week, size = WINDOW_WEEKS) {
  const total = weekCount(plan)
  const out = []
  for (let w = week; w < Math.min(week + size, total); w++) {
    const from = addDays(plan.start_date, w * 7)
    const to = daysBetween(addDays(from, 6), plan.end_date) < 0 ? plan.end_date : addDays(from, 6)
    out.push({ number: w + 1, from, to, days: daysBetween(from, to) + 1 })
  }
  return out
}

/** "Semanas 1 e 2", ou "Semana 12" quando só uma cabe. */
export function windowLabel(plan, week, size = WINDOW_WEEKS) {
  const nums = windowWeeks(plan, week, size).map((w) => w.number)
  return nums.length > 1 ? `Semanas ${nums.join(' e ')}` : `Semana ${nums[0]}`
}

/** Agrupa dias seguidos com o mesmo tipo e o mesmo rótulo. `index` é a posição do primeiro dia na lista. */
export function segments(days) {
  const out = []
  days.forEach((d, i) => {
    const prev = out.at(-1)
    if (prev && prev.day_type_id === d.day_type_id && prev.label === d.label && prev.kind === d.kind) {
      prev.to = d.date
      prev.days += 1
    } else {
      out.push({ from: d.date, to: d.date, days: 1, index: i, kind: d.kind, label: d.label, day_type_id: d.day_type_id })
    }
  })
  return out
}

/** Segmentos do "Tipo do dia" dentro da janela. `until` é o último dia do segmento no plano todo. */
export function windowSegments(allSegments, dates) {
  const first = dates[0]
  const last = dates.at(-1)
  return allSegments
    .filter((s) => daysBetween(s.from, last) >= 0 && daysBetween(first, s.to) >= 0)
    .map((s) => {
      const from = daysBetween(first, s.from) > 0 ? s.from : first
      const to = daysBetween(s.to, last) > 0 ? s.to : last
      return { ...s, start: daysBetween(first, from), span: daysBetween(from, to) + 1, until: s.to }
    })
}

/** Posição em % na faixa "Plano completo". */
export function pct(plan, iso) {
  return (daysBetween(plan.start_date, iso) / planLength(plan)) * 100
}

/** Posição em % do meio de um dia na faixa (marcador de hoje). */
export function dayCenterPct(plan, iso) {
  return ((daysBetween(plan.start_date, iso) + 0.5) / planLength(plan)) * 100
}

/** Rótulos de mês da faixa: o mês do início e cada dia 1 seguinte. */
export function monthMarks(plan) {
  const out = [{ date: plan.start_date, label: MONTHS[parts(plan.start_date).m - 1], left: 0 }]
  const { y, m } = parts(plan.start_date)
  // Meses contados a partir de janeiro do ano do início: 0 = jan desse ano, 12 = jan do seguinte.
  for (let n = m; ; n++) {
    const year = y + Math.floor(n / 12)
    const month = (n % 12) + 1
    const iso = `${year}-${String(month).padStart(2, '0')}-01`
    if (daysBetween(iso, plan.end_date) < 0) return out
    out.push({ date: iso, label: MONTHS[month - 1], left: pct(plan, iso) })
  }
}

/** "13 dez a 28 fev · 78 dias". */
export function planRangeLabel(plan) {
  return `${rangeLabel(plan.start_date, plan.end_date)} · ${planLength(plan)} dias`
}

/** Texto da linha "Meta do dia": horas da meta, "Off" ou "—" fora do plano. */
export function goalLabel(day) {
  if (!day?.in_plan) return '—'
  if (day.kind === 'off' || !day.goal_min) return 'Off'
  return fmtMin(day.goal_min)
}

/** Rótulo de um segmento Off na faixa: "Off, viagem 22 a 29 dez". */
export function offLabel(seg) {
  const name = seg.label && seg.label.toLowerCase() !== 'off' ? `Off, ${seg.label.toLowerCase()}` : 'Off'
  return `${name} ${rangeLabel(seg.from, seg.to)}`
}

// Espaço que um rótulo Off costuma ocupar na faixa, em % da largura.
export const OFF_LABEL_GAP_PCT = 25

/**
 * Rótulos Off da faixa "Plano completo" sem sobreposição. Um rótulo que começa a menos de
 * OFF_LABEL_GAP_PCT do anterior desce para a segunda linha. `maxWidth` (em %) vai até o próximo
 * rótulo da mesma linha ou até o fim da faixa: se o texto não couber, a tela corta com reticências
 * e o texto inteiro fica no `title`.
 */
export function offMarks(segs, total) {
  const lastLeft = [-Infinity, -Infinity]
  const marks = segs.filter((s) => s.kind === 'off').map((s) => {
    const left = (s.index / total) * 100
    let lane = lastLeft.findIndex((l) => left - l >= OFF_LABEL_GAP_PCT)
    if (lane < 0) lane = lastLeft[0] <= lastLeft[1] ? 0 : 1
    lastLeft[lane] = left
    return { key: s.from, left, lane, text: offLabel(s) }
  })
  return marks.map((m, i) => {
    const next = marks.slice(i + 1).find((n) => n.lane === m.lane)
    return { ...m, maxWidth: (next ? next.left : 100) - m.left }
  })
}
