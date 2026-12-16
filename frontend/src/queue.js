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
export const SAVE_UNKNOWN =
  'Sem resposta do servidor. Não deu para confirmar se esta mudança foi salva.'
export const LIST_FAILED = 'Não consegui carregar a fila:'
export const LIST_STALE = 'A lista abaixo pode estar desatualizada, mas o que já foi salvo continua salvo:'
export const SAVE_LIMIT_MS = 10000 // sem resposta depois disso, o pedido é abandonado e a tela avisa
export const READ_LIMIT_MS = 5000
export const LEAVE_SLOW_MS = 4000 // saindo da tela: depois disso aparece "Sair agora"
export const SETTLE_MS = 50 // tempo para o formulário que acabou de salvar sair da tela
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

// O campo mudou em relação ao que está salvo? Item antigo pode ter horas fora da regra (0,25, 0,75 ou
// 100 h): enquanto elas não mudam, a tela não valida nem manda de novo.
export function hoursChanged(item, text) {
  return String(text ?? '').trim() !== hoursInput(item.hours) && parseHours(text) !== item.hours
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

function linkChanged(item, url) {
  return (url || '').trim() !== (item.url || '').trim()
}

// O corpo do PUT /api/items/{id}: só o que mudou. Sem mudança, null (a tela não chama o servidor).
export function editBody(item, form) {
  const body = {}
  const title = serverTrim(form.title)
  if (title !== item.title) body.title = title
  const hours = parseHours(form.hours)
  if (!Number.isNaN(hours) && hoursChanged(item, form.hours)) body.hours = hours
  if (linkChanged(item, form.url)) body.url = (form.url || '').trim()
  return Object.keys(body).length ? body : null
}

// O formulário tem mudança que se perderia ao sair? Compara com o item salvo ou, no item novo, com o
// formulário vazio. Espaço nas pontas e o valor original de volta não contam.
export function formDirty(form, item = null) {
  const saved = item || { title: '', hours: NEW_ITEM_HOURS, url: '' }
  return serverTrim(form.title) !== serverTrim(saved.title) || hoursChanged(saved, form.hours) || linkChanged(saved, form.url)
}

// Erros do formulário de item, por campo. Com sessão aberta as horas não mudam (o campo fica travado).
// Na edição (`item`), horas e link iguais aos salvos não são validados: só o que muda segue a regra nova.
export function formErrors(form, linkError, item = null) {
  const out = {}
  const name = itemNameError(form.title)
  if (name) out.title = name
  const hours = !item || hoursChanged(item, form.hours) ? hoursError(form.hours) : ''
  if (hours) out.hours = hours
  const link = !item || linkChanged(item, form.url) ? linkError(form.url) : ''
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

// ---------------------------------------------------------------- salvar

// Um salvamento de cada vez, na ordem dos cliques: a resposta de um pedido antigo nunca cobre a de um
// novo. `job` devolve { status, result }. `show` recebe o estado da tela; `field: true` diz que só há
// campo de horas salvando, e aí os outros botões continuam ligados. Se um salvamento falha com outro na
// fila, o aviso da falha aparece no fim, mesmo que o outro dê certo.
//   busy()  há salvamento pendente?
//   idle()  espera a fila terminar; true se tudo o que estava pendente foi salvo
//   failed()  o último aviso na tela é de falha?
//   read()  busca a fila do servidor; null se um salvamento ou outra busca passou na frente, porque aí a
//           resposta pode ser de antes da mudança e traria o valor antigo de volta
export function saveLine(show) {
  const waiting = []
  let tail = Promise.resolve()
  let failure = null
  let allSaved = true
  let version = 0 // muda a cada salvamento que entra ou termina e a cada busca
  const saving = () => show({ kind: 'saving', field: waiting.every(Boolean) })
  const save = (job, field = false) => {
    if (!waiting.length) {
      failure = null
      allSaved = true
    }
    waiting.push(field)
    version += 1
    saving()
    const turn = tail.then(job).then(({ status, result }) => {
      waiting.shift()
      version += 1
      if (status.kind !== 'saved') allSaved = false
      if (status.kind === 'error') failure = status
      if (waiting.length) saving()
      else show(failure || status)
      return result
    })
    tail = turn.catch(() => {})
    return turn
  }
  const busy = () => waiting.length > 0
  const failed = () => !busy() && failure !== null
  const idle = async () => {
    while (waiting.length) await tail
    return allSaved
  }
  const read = async (fetchQueue) => {
    version += 1
    const mine = version
    const answer = await fetchQueue().then((out) => ({ out }), (error) => ({ error }))
    if (mine !== version || busy()) return null
    if (answer.error) throw answer.error
    return answer.out
  }
  return Object.assign(save, { busy, failed, idle, read })
}

// Chama a rota com tempo limite: sem resposta em `ms`, o pedido é cancelado e vira uma falha sem status,
// como a queda da rede.
export async function limited(call, ms) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  try {
    return await call(ctrl.signal)
  } finally {
    clearTimeout(timer)
  }
}

// Fim de um salvamento que deu certo. A previsão nova é pedida aqui, mas a fila e a saída não esperam por
// ela: com /api/summary travado, a mudança já está salva.
export function savedNow(refreshForecast) {
  void refreshForecast()
  return { status: { kind: 'saved' }, result: true }
}

// A previsão de término. Só o último pedido vale: `show(resumo, detail)` com a resposta dele, ou com null se
// ele falhou. Resposta ou falha de um pedido mais antigo não muda a tela.
export function latestForecast(show) {
  let last = 0
  return async (read, detail) => {
    last += 1
    const mine = last
    const summary = await read().catch(() => null)
    if (mine === last) show(summary, detail)
  }
}

// Mudança de tópico: a rota não devolve a fila, então ela é lida depois do salvamento, sem segurar a fila de
// salvamentos nem a saída. `mark`: salvou e falta ler; `clear`: chegou uma fila do servidor. `catchUp`, no
// fim de cada salvamento, lê se ainda falta: a leitura anterior pode ter sido descartada por ele.
export function staleList(line) {
  let stale = false
  return {
    mark: () => { stale = true },
    clear: () => { stale = false },
    pending: () => stale,
    catchUp: (reload) => { if (stale && !line.busy()) void reload() },
  }
}

// Sair da tela com salvamento pendente: espera a fila `line` terminar. Salvou tudo: chama `go`. Falhou
// (agora ou logo antes de sair): chama `stay` e a pessoa continua na tela com o aviso; pedir para sair de
// novo com o aviso na tela sai. Com mudança digitada e não salva (`draft`), só o "Sair sem salvar" sai.
// `show` recebe o estado do aviso: '' (nada), 'waiting' (salvando antes de sair), 'slow' (demorando: dá para
// sair agora), 'failed' ou 'draft'.
export function exitDoor(line, show, slowMs = LEAVE_SLOW_MS) {
  let now = null // a saída que está esperando
  let last = null
  let view = ''
  const drafts = new Map() // campo ou formulário -> função que leva a pessoa até ele
  const set = (next) => {
    view = next
    show(next)
  }
  const end = (next) => {
    clearTimeout(now?.timer)
    now = null
    set(next)
  }
  const keep = (exit) => {
    last = exit
    set('draft')
    drafts.values().next().value()
    exit.stay?.()
  }
  // Nada está salvando: sai, ou mostra uma vez o aviso do salvamento que acabou de falhar.
  const leaveIdle = (exit) => {
    if (line.failed() && view !== 'failed' && !exit.discard) {
      last = exit
      set('failed')
      exit.stay?.()
      return
    }
    set('')
    exit.go()
  }
  const leave = async (go, stay = null, { discard = false, resend = false } = {}) => {
    if (now) { // já está saindo: um link do topo muda o destino; Voltar e Esc repetidos não fazem nada
      if (stay) {
        now.go = go
        now.stay ??= stay // a primeira saída era o Voltar: sem isto o endereço do link ficaria na barra
      }
      return
    }
    if (drafts.size && !discard && !resend) {
      keep({ go, stay })
      return
    }
    if (!line.busy()) {
      leaveIdle({ go, stay, discard })
      return
    }
    const mine = { go, stay, discard, timer: setTimeout(() => set('slow'), slowMs) }
    now = mine
    last = mine
    set('waiting')
    const ok = await line.idle()
    // O formulário que acabou de salvar só deixa de contar quando a tela se redesenha.
    if (ok && drafts.size && !discard) await new Promise((done) => { setTimeout(done, SETTLE_MS) })
    if (now !== mine) return // saiu pelo "Sair agora"
    end(line.failed() ? 'failed' : '')
    if (!ok) mine.stay?.()
    else if (drafts.size && !discard) keep(mine) // digitadas durante a espera
    else mine.go()
  }
  return {
    leave,
    draft(field, showError) { // sem `showError`: salvo, corrigido, desfeito ou fechado
      if (showError) drafts.set(field, showError)
      else drafts.delete(field)
      if (view === 'draft' && !drafts.size) set('')
    },
    // "Sair sem salvar": ainda espera o que está salvando.
    discard: () => leave(last.go, last.stay, { discard: true }),
    force() { // "Sair agora" e "Sair assim mesmo"
      end('')
      last.go()
    },
    // "Tentar de novo": o que está digitado pode ser o que está sendo reenviado, então só conta depois do envio.
    again: () => leave(last.go, last.stay, { discard: last.discard, resend: true }),
    cancel() {
      clearTimeout(now?.timer)
      now = null
    },
  }
}

// Um envio por vez no formulário: clique duplo ou Enter repetido não manda de novo.
export function oneAtATime() {
  let sending = false
  return async (send) => {
    if (sending) return false
    sending = true
    try {
      return await send()
    } finally {
      sending = false
    }
  }
}

// ---------------------------------------------------------------- falhas

// O que a tela faz depois de uma falha. O servidor respondeu com erro: nada foi gravado (a transação
// volta), então "Tentar de novo" repete o pedido. Sem resposta: recarrega a fila e diz que não deu para
// confirmar. Repetir é seguro no que grava o mesmo valor; criar item ou tópico nunca repete (a tela passa
// `retry: false`), porque poderia criar duas vezes.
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
  return { kind: 'message', message: SAVE_LOST, reload: true, retry: true }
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

/** Teclas do campo de horas da lista: Enter salva e Esc volta o valor, os dois ao sair do campo. */
export function hoursKey(e, cancel) {
  if (e.key === 'Escape') {
    e.stopPropagation()
    cancel()
    e.currentTarget.blur()
  } else if (e.key === 'Enter') {
    // B19: sem isto, a mesma tecla aciona o "Cancelar" da pergunta, que recebe o foco ao abrir.
    e.preventDefault()
    if (!e.repeat) e.currentTarget.blur()
  }
}

/** B19: Enter segurado não escolhe nas perguntas nem envia de novo. Nos botões − e + ele continua repetindo. */
export function stopHeldEnter(e) {
  if (e.key === 'Enter' && e.repeat && !e.target.closest?.('.cq-step')) e.preventDefault()
}
