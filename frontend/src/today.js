// Regras do card "Estudo de hoje" (MOL-86), sem React, para dar para testar com node --test.
// Entrada: a resposta de /api/agenda de hoje até alguns dias à frente (ver AGENDA_DAYS).
import { fmtMin } from './api.js'

// Dias pedidos à agenda depois de hoje: o card precisa achar o próximo dia de estudo (dia Off), o primeiro
// dia do plano (plano ainda não começou) e o próximo item (meta batida).
export const AGENDA_DAYS = 90

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']
const MONTHS = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
]
const DAY_MS = 86400000

function utc(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

/** "2026-12-19" -> "sábado, 19 de dezembro". */
export function longDate(iso) {
  const dt = utc(iso)
  return `${WEEKDAYS[dt.getUTCDay()]}, ${dt.getUTCDate()} de ${MONTHS[dt.getUTCMonth()]}`
}

export function capitalize(text) {
  return text ? text[0].toUpperCase() + text.slice(1) : text
}

export function addDays(iso, n) {
  return new Date(utc(iso).getTime() + n * DAY_MS).toISOString().slice(0, 10)
}

export function daysBetween(fromIso, toIso) {
  return Math.round((utc(toIso) - utc(fromIso)) / DAY_MS)
}

/** Data local do navegador em ISO. Só serve para o limite `to` da agenda; o servidor decide o que é hoje. */
export function localIso(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`
}

export function isClosed(item) {
  return item.status === 'done' || item.status === 'skipped'
}

/** Regra fechada do MOL-86: sem minutos faltando (ou sem sessão possível), o item pede
 * "marcar como feito" e não abre o timer. */
export function needsMarkDone(item) {
  return !isClosed(item) && (item.left_min === 0 || item.session_min === 0)
}

/** O que a ação principal faz com o item: sessão (até 45 min) ou marcar como feito. */
export function actionFor(item) {
  if (!item) return null
  if (needsMarkDone(item)) return { kind: 'mark_done', item }
  return { kind: 'session', item, minutes: item.session_min }
}

/** Texto da direita de cada item: o tempo de hoje e o que falta (ou se termina hoje). */
export function itemMeta(item) {
  if (item.status === 'done') return item.minutes ? `${fmtMin(item.minutes)} hoje · feito` : 'feito'
  if (item.status === 'skipped') return 'pulado'
  if (item.finishes) return `${fmtMin(item.minutes)} hoje · termina hoje`
  return `${fmtMin(item.minutes)} hoje · faltam ${fmtMin(item.left_min)}`
}

/** Link do item (o `source_url` da importação, MOL-93): só https. */
export function itemLink(item) {
  const url = item?.link
  return typeof url === 'string' && url.startsWith('https://') ? url : null
}

/** Nome do atalho do item: "Abrir no roadmap.sh" só quando o site é exatamente roadmap.sh. */
export function itemLinkLabel(url) {
  try {
    if (new URL(url).hostname === 'roadmap.sh') return 'Abrir no roadmap.sh'
  } catch {
    // Link que não dá para ler: rótulo genérico.
  }
  return 'Abrir link'
}

function firstOpen(days) {
  for (const day of days) {
    const item = day.items.find((it) => !isClosed(it))
    if (item) return item
  }
  return null
}

/**
 * Estado do card a partir da agenda:
 * - study: dia de estudo com itens; next é o próximo item pendente.
 * - goal_met: meta do dia batida; ahead é o item para adiantar (pode ser null).
 * - off: dia Off; next é o próximo dia de estudo (pode ser null).
 * - not_started: o plano começa depois de hoje; first é o primeiro dia do plano.
 * - outside: hoje está fora do plano e não há dia do plano à frente.
 * - finished: dia de estudo sem item pendente e nada faltando no roadmap ("Roadmap concluído").
 * - empty: dia de estudo sem item para agendar.
 */
export function todayView(agenda) {
  const days = agenda.days
  const today = days.find((d) => d.date === agenda.today) ?? days[0]
  const later = days.filter((d) => d.date > today.date)

  if (!today.in_plan) {
    const first = later.find((d) => d.in_plan)
    if (first) return { state: 'not_started', today, first, daysUntil: daysBetween(today.date, first.date) }
    return { state: 'outside', today }
  }
  if (today.kind === 'off' || !today.goal_min) {
    return { state: 'off', today, next: later.find((d) => d.in_plan && d.goal_min > 0) ?? null }
  }
  const next = today.items.find((it) => !isClosed(it)) ?? null
  if (today.studied_min >= today.goal_min) {
    return { state: 'goal_met', today, ahead: next ?? firstOpen(later) }
  }
  if (!next && agenda.left_min === 0 && agenda.topics_total > 0) return { state: 'finished', today }
  if (today.items.length === 0) return { state: 'empty', today }
  return { state: 'study', today, next }
}

/** Título do dia de estudo: o tópico do próximo item. */
export function studyTitle(day, next) {
  return next?.node_title ?? day.items[0]?.node_title ?? day.label
}

export function studySummary(day) {
  return `${day.label}. Meta do dia: ${fmtMin(day.goal_min)}, ${plural(day.items_count, 'item', 'itens')}. ` +
    `Feito: ${day.studied_min} de ${day.goal_min} min.`
}

export function goalMetSummary(day) {
  const done = day.items.filter((it) => it.status === 'done').length
  return `Feito: ${day.studied_min} de ${day.goal_min} min, ${done} de ${plural(day.items.length, 'item', 'itens')} concluídos.`
}

export function nextDaySummary(day) {
  return `${day.label}. Meta de ${fmtMin(day.goal_min)}, ${plural(day.items_count, 'item', 'itens')}.`
}

export function notStartedTitle(daysUntil) {
  return daysUntil === 1 ? 'O plano começa amanhã' : `O plano começa em ${daysUntil} dias`
}

export function notStartedSummary(first) {
  return `Primeiro dia: ${longDate(first.date)}. Meta de ${fmtMin(first.goal_min)}, ` +
    `${plural(first.items_count, 'item', 'itens')}. Hoje não conta para a sequência.`
}

export function firstDayLabel(first, daysUntil) {
  const when = daysUntil === 1 ? 'Amanhã' : capitalize(longDate(first.date))
  const topic = first.topics[0]?.title
  return topic ? `${when} · ${topic}` : when
}
