// Regras do layout de celular (#49, Paper "Celular"), sem React, para dar para testar com node --test.
// O arranjo de celular vale até 767 px. De 768 px para cima a tela fica como no computador.
export const PHONE_QUERY = '(max-width: 767px)'
export const SWIPE_MIN_PX = 48 // arrasto mínimo para trocar de semana (ou de dia)

export const PHONE_ALARM_TEXT = 'O alarme toca no fim. No celular, deixe esta tela aberta.'
export const TRACK_EMPTY_TEXT = 'Nada nesta semana'
export const MAX_PAGE_DOTS = 12 // mais semanas que isso: "Semana 3 de 20" em texto, sem os pontos

/** A tela é de celular? `win` sem matchMedia (testes, navegador antigo) conta como computador. */
export function isPhone(win) {
  return Boolean(win?.matchMedia?.(PHONE_QUERY).matches)
}

/**
 * Arrasto na timeline: 1 (próxima), -1 (anterior) ou 0. Só conta o arrasto para o lado, maior que
 * SWIPE_MIN_PX e bem mais largo que alto, para a rolagem da página não trocar de semana.
 */
export function swipeStep(dx, dy, min = SWIPE_MIN_PX) {
  if (Math.abs(dx) < min || Math.abs(dx) <= Math.abs(dy) * 1.5) return 0
  return dx < 0 ? 1 : -1
}

/** Dica embaixo de "Começar sessão": "Sessões de 45 min, alarme no fim". */
export function sessionsHint(minutes) {
  return `Sessões de ${Math.round(minutes || 0)} min, alarme no fim`
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`
}

/** Dado à direita de cada linha do menu: "3 roadmaps", "45 de 180 min", "2 de 7 tópicos". Vazio enquanto carrega. */
export function menuValues({ roadmaps, summary, agenda }) {
  let today = ''
  if (summary) {
    today = summary.today_goal_min
      ? `${summary.today_studied_min} de ${summary.today_goal_min} min`
      : 'Off'
  }
  return {
    roadmaps: roadmaps ? plural(roadmaps.length, 'roadmap', 'roadmaps') : '',
    today,
    progress: agenda?.topics_total == null ? '' : `${agenda.topics_done} de ${agenda.topics_total} tópicos`,
  }
}

/** "2/7" e a porcentagem da barra dos tópicos, no topo da tela principal. Null sem a contagem. */
export function topicsProgress(agenda) {
  if (agenda?.topics_total == null) return null
  const { topics_done: done, topics_total: total } = agenda
  return { text: `${done}/${total}`, pct: total ? Math.round((done / total) * 100) : 0 }
}

/** "tópicos concluídos · 9 de 28 itens", ao lado do "2/7". */
export function topicsCaption(summary) {
  if (summary?.items_total == null) return 'tópicos concluídos'
  return `tópicos concluídos · ${summary.items_done} de ${summary.items_total} itens`
}

/** Pontos de página da timeline: um por semana ({ week, on }), o atual ligado. Null com uma semana só ou com muitas. */
export function pageDots(count, current, max = MAX_PAGE_DOTS) {
  if (count < 2 || count > max) return null
  return Array.from({ length: count }, (_, i) => ({ week: i + 1, on: i === current }))
}

/** Texto do rodapé da timeline no celular. */
export function timelineFooter(isWeeks) {
  return isWeeks
    ? 'Tocar em uma pílula abre o tópico. Arrastar para o lado troca de semana, igual às setas.'
    : 'Tocar em um tópico abre o tópico. Arrastar para o lado troca de dia, igual às setas.'
}
