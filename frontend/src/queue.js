// Tela "Conteúdo e ordem" (#51, PR 1): itens e horas. Funções puras, testadas em tests/queue.test.js.
//
// O estado tem o formato do GET /api/queue: { sections: [{ id, title }], nodes: [{ id, section_id, title,
// items: [{ id, title, hours, url, status, studied_min, sessions, locked }] }], totals }. Cada mudança é
// salva na hora e o servidor devolve a fila como ficou.

import { fmtHours, fmtMin } from './api.js'
import { NAME_MAX, serverTrim } from './content.js'

export const HOURS_MIN = 0.5
export const HOURS_MAX = 99
export const NEW_ITEM_HOURS = 1
export const NAME_COUNTER_FROM = 100
export const HOURS_RULE = 'Use um valor entre 0,5 e 99 h.'
export const SAVE_FAILED_NOTHING = 'Não deu para salvar esta mudança. Nada foi alterado.'
export const SAVE_LOST =
  'Não deu para salvar esta mudança nem confirmar o que ficou salvo. A lista abaixo mostra o que está salvo agora.'
export const LOCKED_NOTE = 'Sessão aberta no timer. Termine a sessão para remover ou mudar as horas.'
export const LOCKED_SHEET_NOTE =
  'Este item está com uma sessão aberta no timer. Termine ou cancele a sessão para mudar as horas ou remover o item.'

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`
}

// ---------------------------------------------------------------- nomes

// "Escreva um nome para o item." / "O nome pode ter até 120 caracteres. Tire 6." Mesmas regras do
// backend: 1 a 120 caracteres depois de tirar os espaços das pontas.
export function itemNameError(title, what = 'o item') {
  const t = serverTrim(title || '')
  if (!t) return `Escreva um nome para ${what}.`
  if (t.length > NAME_MAX) return `O nome pode ter até ${NAME_MAX} caracteres. Tire ${t.length - NAME_MAX}.`
  return ''
}

// Contador "126 / 120": aparece a partir de 100 caracteres e fica vermelho acima de 120.
export function nameCounter(title) {
  const n = (title || '').length
  if (n < NAME_COUNTER_FROM) return null
  return { text: `${n} / ${NAME_MAX}`, over: serverTrim(title).length > NAME_MAX }
}

// ---------------------------------------------------------------- horas

// "1,5", "1.5", " 2 " -> número; vazio, letras ou formato estranho -> NaN.
export function parseHours(text) {
  const t = String(text ?? '').trim().replace(',', '.')
  if (t.length > 12 || !/^\d+(\.\d+)?$/.test(t)) return Number.NaN
  return Number(t)
}

export function hoursError(text) {
  const h = parseHours(text)
  if (Number.isNaN(h)) return HOURS_RULE
  if (h < HOURS_MIN) return 'O mínimo é 0,5 h.'
  if (h > HOURS_MAX) return 'O máximo é 99 h.'
  if (h * 2 !== Math.trunc(h * 2)) return 'Use horas de meia em meia: 1 ou 1,5.'
  return ''
}

// O valor no campo: 1.5 -> "1,5".
export function hoursInput(hours) {
  return String(hours).replace('.', ',')
}

// Botões − e + do celular: meia hora por toque, dentro de 0,5 a 99.
export function stepHours(text, dir) {
  const h = parseHours(text)
  const base = Number.isNaN(h) ? NEW_ITEM_HOURS : Math.round(h * 2) / 2
  return hoursInput(Math.min(HOURS_MAX, Math.max(HOURS_MIN, base + dir * 0.5)))
}

// Tempo estudado: "4 h" em hora cheia, "1h30" ou "45min" no resto.
export function studiedText(min) {
  return min % 60 === 0 ? fmtHours(min / 60) : fmtMin(min)
}

// ---------------------------------------------------------------- linhas

// Linha do item na fila (desktop).
export function itemStatusText(item) {
  if (item.locked) return 'Sessão aberta no timer'
  if (item.status === 'done') return 'Concluído'
  if (item.status === 'skipped') return 'Pulado'
  if (item.studied_min > 0) return `${studiedText(item.studied_min)} de ${fmtHours(item.hours)} feitos`
  if (item.status === 'in_progress') return 'Em andamento'
  return 'Não começou'
}

// Linha do item no celular: "2 h · 1h30 feitos".
export function itemPhoneText(item) {
  if (item.locked) return `${fmtHours(item.hours)} · Sessão aberta`
  if (item.status === 'done') return `${fmtHours(item.hours)} · Concluído`
  if (item.studied_min > 0) return `${fmtHours(item.hours)} · ${studiedText(item.studied_min)} feitos`
  return fmtHours(item.hours)
}

export function nodeHours(node) {
  return node.items.reduce((a, i) => a + i.hours, 0)
}

// "3 itens · 8 h".
export function nodeSizeText(node) {
  return `${plural(node.items.length, 'item', 'itens')} · ${fmtHours(nodeHours(node))}`
}

// Tópicos da trilha escolhida no filtro (null: todas), na ordem de estudo, com a posição na fila.
export function visibleNodes(queue, sectionId = null) {
  return queue.nodes
    .map((n, i) => ({ ...n, place: i + 1 }))
    .filter((n) => !sectionId || n.section_id === sectionId)
}

// "5 tópicos · 12 itens · 30 h".
export function totalsText(nodes) {
  const items = nodes.reduce((a, n) => a + n.items.length, 0)
  const hours = nodes.reduce((a, n) => a + nodeHours(n), 0)
  return `${plural(nodes.length, 'tópico', 'tópicos')} · ${plural(items, 'item', 'itens')} · ${fmtHours(hours)}`
}

export function sectionIndex(queue, sectionId) {
  return queue.sections.findIndex((s) => s.id === sectionId)
}

export function findItem(queue, itemId) {
  for (const n of queue.nodes) {
    const it = n.items.find((i) => i.id === itemId)
    if (it) return { node: n, item: it }
  }
  return null
}

// ---------------------------------------------------------------- mudanças

// O corpo do PUT /api/items/{id}: só o que mudou. Sem mudança, null (a tela não chama o servidor).
export function editBody(item, form) {
  const body = {}
  const title = serverTrim(form.title)
  if (title !== item.title) body.title = title
  const hours = parseHours(form.hours)
  if (!Number.isNaN(hours) && hours !== item.hours) body.hours = hours
  const url = (form.url || '').trim()
  if (url !== (item.url || '')) body.url = url
  return Object.keys(body).length ? body : null
}

// Erros do formulário de item, por campo. Com sessão aberta as horas não mudam (o campo fica travado).
export function formErrors(form, linkError) {
  const out = {}
  const name = itemNameError(form.title)
  if (name) out.title = name
  const hours = hoursError(form.hours)
  if (hours) out.hours = hours
  const link = linkError(form.url)
  if (link) out.url = link
  return out
}

// Abaixar as horas até o que já foi estudado conclui o item: a tela pergunta antes. Mesma conta do
// backend (hours_status).
export function finishesItem(item, hours) {
  return item.studied_min > 0 && Math.round(hours * 60) <= item.studied_min
    && item.status !== 'done' && item.status !== 'skipped'
}

export function hoursDialog(item, hours) {
  return {
    title: `Mudar "${item.title}" para ${fmtHours(hours)}?`,
    text: `Você já estudou ${studiedText(item.studied_min)} neste item. Com ${fmtHours(hours)}, ele fica concluído. Os minutos estudados continuam contando.`,
    note: '',
    action: 'Salvar e concluir',
    cancel: 'Cancelar',
    danger: false,
  }
}

// Remover sem tempo estudado não pergunta; com tempo estudado, o diálogo diz quanto sai do progresso.
export function removeNeedsConfirm(item) {
  return item.studied_min > 0
}

export function removeItemDialog(item, studiedMin = item.studied_min) {
  const sessions = item.sessions ? `, em ${plural(item.sessions, 'sessão', 'sessões')}` : ''
  return {
    title: `Remover "${item.title}"?`,
    text: `Você já estudou ${studiedText(studiedMin)} neste item${sessions}. Esse tempo sai do progresso do roadmap junto com o item. O que já contou em dias passados para a meta do dia, a sequência e os shields continua valendo.`,
    note: 'Não dá para desfazer.',
    action: 'Remover item',
    cancel: 'Cancelar',
    danger: true,
  }
}

// ---------------------------------------------------------------- falhas

// O que a tela faz depois de uma falha. O servidor respondeu com erro: nada foi gravado (a transação
// volta), então "Tentar de novo" repete o pedido. Sem resposta: recarrega a fila e diz que não deu para
// confirmar (repetir poderia criar o item duas vezes).
export function failureView(error) {
  const detail = error?.detail
  if (error?.status === 409 && detail?.reason === 'confirm') {
    return { kind: 'confirm', studiedMin: detail.studied_min || 0 }
  }
  if (error?.status === 409 && detail?.reason === 'open_session') {
    return { kind: 'message', message: detail.message, reload: true, retry: false }
  }
  if (error?.status === 409 || error?.status === 404) {
    return { kind: 'message', message: typeof detail === 'string' ? detail : SAVE_FAILED_NOTHING, reload: true, retry: false }
  }
  if (error?.status === 422) {
    const message = Array.isArray(detail) ? detail.map((e) => e.msg).join(' ') : detail
    return { kind: 'message', message: message || SAVE_FAILED_NOTHING, reload: false, retry: false }
  }
  if (error?.status) return { kind: 'message', message: SAVE_FAILED_NOTHING, reload: false, retry: true }
  return { kind: 'message', message: SAVE_LOST, reload: true, retry: false }
}

// ---------------------------------------------------------------- previsão

function daysBetween(fromIso, toIso) {
  const [a, b] = [fromIso, toIso].map((iso) => {
    const [y, m, d] = iso.split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  })
  return Math.round((b - a) / 86400000)
}

// "Em 3 semanas", "Em 4 dias", "Hoje". Sem previsão: texto do resumo.
export function finishText(today, finish) {
  if (!finish) return 'Sem previsão nos próximos 3 anos'
  const days = daysBetween(today, finish)
  if (days <= 0) return 'Hoje'
  if (days === 1) return 'Amanhã'
  if (days < 14) return `Em ${days} dias`
  return `Em ${Math.round(days / 7)} semanas`
}

// "Faltam 24h30 de 30 h."
export function leftText(summary) {
  return `Faltam ${studiedText(Math.round(summary.hours_left * 60))} de ${fmtHours(summary.hours_total)}.`
}
