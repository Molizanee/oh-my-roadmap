// Regras do timer da sessão (MOL-87), sem React, para dar para testar com node --test.
// Um timer só, ligado a um item. O estado fica no localStorage: recarregar a página não perde o timer.
// Os tempos são em ms desde a época (Date.now()), então o timer não depende de o navegador rodar
// setInterval em dia: em aba de segundo plano o relógio atrasa, mas o tempo vem sempre de `now`.
import { fmtMin } from './api.js'

export const SESSION_MAX_MIN = 180 // maior duração escolhida no começo (valor livre de 5 a 180, #50)
export const EXTENSION_MIN = 10
export const ADJUST_MIN = 10 // botões "−10 min" e "+10 min" do timer (#50)
export const STORAGE_KEY = 'omr.session-timer.v1'
const MIN_MS = 60000

/**
 * Minutos da sessão: a duração escolhida em "Sessão de N min" (`minutes`) ou, sem escolha, a padrão do
 * roadmap que a agenda já manda no item (`session_min`). Nunca passa do que falta no item nem de 180 min.
 * 0 quando não há o que estudar.
 */
export function sessionLength(item, minutes) {
  const chosen = Number.isFinite(minutes) ? minutes : item?.session_min
  const candidates = [SESSION_MAX_MIN, chosen, item?.left_min].filter((v) => Number.isFinite(v))
  return Math.max(0, Math.floor(Math.min(...candidates)))
}

/**
 * Cria o timer já rodando.
 * day: dia em que a sessão começou (fica nele, mesmo se acabar depois da meia-noite).
 * legend: { section, position: { index, total } | null } para a legenda.
 */
export function createTimer({ item, minutes, day, section = '', position = null }, now) {
  const length = sessionLength(item, minutes)
  return {
    itemId: item.id,
    nodeId: item.node_id || null,
    title: item.title,
    section,
    position,
    day,
    startedAt: now, // identifica a sessão entre abas e recargas
    durationMs: length * MIN_MS,
    leftBeforeMin: Number.isFinite(item.left_min) ? item.left_min : null,
    itemMin: Number.isFinite(item.estimate_min) ? item.estimate_min : null, // horas do item, em min
    extension: false, // true na extensão de "+10 min"
    elapsedMs: 0, // tempo rodado até o último pause
    runningSince: now, // null quando pausado
    pausedAt: null,
    phase: 'running', // running | paused | finished
    savedMinutes: null, // minutos que o fim grava (0 não grava nada)
    saved: false, // true depois de gravar (ou de ver que não há o que gravar)
  }
}

/**
 * "+10 min" (MOL-88): abre uma extensão de 10 min no mesmo item, depois da sessão gravada.
 * A extensão é uma sessão nova, com o próprio início (`startedAt`): grava uma vez só, quando acaba ou quando
 * é encerrada, e 0 min não grava. `day` é o dia em que a extensão começa. Devolve null se a sessão ainda não
 * foi gravada (não dá para estender um fim que deu erro).
 */
export function extend(t, now, day = t.day) {
  if (t.phase !== 'finished' || !t.saved) return null
  return {
    ...t,
    day,
    startedAt: Math.max(now, t.startedAt + 1), // nunca o mesmo início da sessão que acabou
    durationMs: EXTENSION_MIN * MIN_MS,
    leftBeforeMin: t.leftBeforeMin === null ? null : Math.max(0, t.leftBeforeMin - (t.savedMinutes || 0)),
    extension: true,
    elapsedMs: 0,
    runningSince: now,
    pausedAt: null,
    phase: 'running',
    savedMinutes: null,
    saved: false,
  }
}

/**
 * Botões "−10 min" e "+10 min" do timer (#50), com a sessão rodando ou pausada. Mudam só a duração: o tempo
 * já feito não muda.
 * - "−10 min" fica desligado quando o relógio ficaria abaixo de 1 min (falta menos de 11 min);
 * - "+10 min" fica desligado quando a sessão já cobre o que falta no item; com menos de 10 min até esse
 *   limite, soma só o que falta ("+3 min").
 * Devolve { minus: { enabled, reason }, plus: { enabled, add, label, reason } }.
 */
export function adjustLimits(t, now) {
  const active = t.phase === 'running' || t.phase === 'paused'
  const minusOk = active && remaining(t, now) >= (ADJUST_MIN + 1) * MIN_MS
  const cap = t.leftBeforeMin ?? SESSION_MAX_MIN
  const add = active ? Math.min(ADJUST_MIN, Math.floor(cap - t.durationMs / MIN_MS)) : 0
  const plusOk = add > 0
  return {
    minus: { enabled: minusOk, reason: minusOk ? '' : 'O timer não fica abaixo de 1 min.' },
    plus: {
      enabled: plusOk,
      add: plusOk ? add : 0,
      label: `+${plusOk ? add : ADJUST_MIN} min`,
      reason: plusOk ? '' : 'A sessão já cobre o que falta no item.',
    },
  }
}

/** Aplica "−10 min" (delta < 0) ou "+10 min" (delta > 0), conferindo os limites na hora do clique. */
export function adjustTimer(t, now, delta) {
  const { minus, plus } = adjustLimits(t, now)
  if (delta < 0 && minus.enabled) return { ...t, durationMs: t.durationMs - ADJUST_MIN * MIN_MS }
  if (delta > 0 && plus.enabled) return { ...t, durationMs: t.durationMs + plus.add * MIN_MS }
  return t
}

export function elapsed(t, now) {
  const running = t.runningSince === null ? 0 : Math.max(0, now - t.runningSince)
  return Math.min(t.durationMs, t.elapsedMs + running)
}

export function remaining(t, now) {
  return Math.max(0, t.durationMs - elapsed(t, now))
}

export function isExpired(t, now) {
  return t.phase !== 'finished' && remaining(t, now) === 0
}

export function pause(t, now) {
  if (t.phase !== 'running') return t
  return { ...t, elapsedMs: elapsed(t, now), runningSince: null, pausedAt: now, phase: 'paused' }
}

export function resume(t, now) {
  if (t.phase !== 'paused') return t
  return { ...t, runningSince: now, pausedAt: null, phase: 'running' }
}

/** Minutos inteiros que a sessão soma se terminar agora (12:46 soma 12). */
export function wholeMinutes(t, now) {
  return Math.floor(elapsed(t, now) / MIN_MS)
}

/** Fecha o timer: congela o tempo e guarda os minutos que vão ser gravados. */
export function finish(t, now) {
  const done = elapsed(t, now)
  return { ...t, elapsedMs: done, runningSince: null, pausedAt: null, phase: 'finished', savedMinutes: Math.floor(done / MIN_MS) }
}

export function pausedFor(t, now) {
  return t.phase === 'paused' && t.pausedAt !== null ? Math.max(0, now - t.pausedAt) : 0
}

/** 1925000 -> "32:05". Restante arredonda para cima (mostra 45:00 no começo e 00:00 só no fim). */
export function clock(ms, roundUp = false) {
  const total = roundUp ? Math.ceil(ms / 1000) : Math.floor(ms / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

const HEADS = {
  session: { running: 'Sessão', paused: 'Sessão pausada', finished: 'Tempo esgotado' },
  extension: { running: 'Mais 10 min', paused: 'Mais 10 min, pausado', finished: 'Tempo esgotado' },
}

/** "Sessão · SWE · Item 2 de 8 do dia", "Sessão pausada · SWE · Adiantado", "Tempo esgotado · SWE · ...". */
export function legend(t) {
  let head = HEADS[t.extension ? 'extension' : 'session'][t.phase]
  if (t.phase === 'finished' && t.elapsedMs < t.durationMs) head = 'Sessão encerrada'
  const where = t.position ? `Item ${t.position.index} de ${t.position.total} do dia` : 'Adiantado'
  return [head, t.section, where].filter(Boolean).join(' · ')
}

/** Minutos que sobram no item depois desta sessão (no fim, conta os minutos gravados). null sem o dado. */
export function leftAfterMin(t) {
  if (t.leftBeforeMin === null) return null
  const used = t.phase === 'finished' ? t.savedMinutes || 0 : Math.round(t.durationMs / MIN_MS)
  return Math.max(0, t.leftBeforeMin - used)
}

/**
 * O que falta no item. Rodando: "faltam 2h15 no item" ou "esta sessão fecha o item".
 * Tempo esgotado (Paper): "Item de 4h · faltam 3h15 no item" ou "Item de 4h · o tempo do item acabou".
 */
export function leftAfterText(t) {
  const left = leftAfterMin(t)
  if (left === null) return ''
  if (t.phase !== 'finished') return left > 0 ? `faltam ${fmtMin(left)} no item` : 'esta sessão fecha o item'
  const rest = left > 0 ? `faltam ${fmtMin(left)} no item` : 'o tempo do item acabou'
  return t.itemMin ? `Item de ${fmtMin(t.itemMin)} · ${rest}` : rest
}

/** Linha do alarme no tempo esgotado: "Alarme tocando · 45 min concluídos" ou "45 min concluídos". */
export function doneText(t, ringing) {
  const done = `${t.savedMinutes || 0} min concluídos`
  return ringing ? `Alarme tocando · ${done}` : done
}

/** Explica "Marcar como feito" no tempo esgotado: conclui o item inteiro, mesmo com horas sobrando. */
export function markDoneText(t) {
  const left = leftAfterMin(t)
  if (left === null || left > 0) {
    const sobra = left ? `, mesmo com ${fmtMin(left)} sobrando` : ''
    return `conclui o item inteiro${sobra}. Sem marcar, a próxima sessão deste item começa no card Estudo de hoje.`
  }
  return 'conclui o item. Sem marcar, ele fica no card Estudo de hoje para você marcar depois.'
}

/** Rodapé no tempo esgotado (Paper): "Faltam 270 min para fechar a meta do dia", ou meta fechada. */
export function goalLeftText(today) {
  if (!today?.goal_min) return ''
  const left = today.goal_min - (today.studied_min || 0)
  return left > 0 ? `Faltam ${left} min para fechar a meta do dia` : 'Meta do dia fechada'
}

/**
 * O que fazer ao abrir a tela (ou recarregar a página) com um timer salvo. O alarme nunca toca aqui:
 * ele só toca quando o tempo acaba com a página aberta. Sessão que acabou com a página fechada, ou cujo
 * POST não terminou, é gravada em silêncio; sessão já gravada só mostra o tempo esgotado.
 */
export function onOpen(t, now) {
  const save = (t.phase === 'finished' && !t.saved) || isExpired(t, now)
  return { save, alarm: false }
}

// ------------------------------------------------------------------ persistência

// O timer salvo passa sempre por cleanTimer, na leitura e na escrita: só campos conhecidos, com tipo e formato
// conferidos. Dado de outra versão, editado à mão ou de outra aba com formato errado vira null.
const PHASES = { running: 'running', paused: 'paused', finished: 'finished' }
const ID_RE = /^[\w.:-]{1,200}$/
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const id = (v) => (typeof v === 'string' && ID_RE.test(v) ? v : null)
const text = (v) => (typeof v === 'string' ? v.slice(0, 300) : '')

function cleanDay(v) {
  const m = typeof v === 'string' ? DAY_RE.exec(v) : null
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}

function cleanPosition(p) {
  const index = num(p?.index)
  const total = num(p?.total)
  return index !== null && total !== null && index >= 1 && index <= total
    ? { index: Math.floor(index), total: Math.floor(total) }
    : null
}

/** Timer só com campos válidos, ou null. */
export function cleanTimer(t) {
  if (!t || typeof t !== 'object') return null
  const out = {
    itemId: id(t.itemId),
    nodeId: id(t.nodeId),
    title: text(t.title),
    section: text(t.section),
    position: cleanPosition(t.position),
    day: cleanDay(t.day),
    startedAt: num(t.startedAt),
    durationMs: num(t.durationMs),
    leftBeforeMin: num(t.leftBeforeMin),
    itemMin: num(t.itemMin),
    extension: t.extension === true,
    elapsedMs: num(t.elapsedMs),
    runningSince: num(t.runningSince),
    pausedAt: num(t.pausedAt),
    phase: Object.hasOwn(PHASES, t.phase) ? PHASES[t.phase] : null,
    savedMinutes: num(t.savedMinutes),
    saved: t.saved === true,
  }
  const ok = out.itemId && out.day && out.phase && out.startedAt !== null && out.elapsedMs !== null
    && out.durationMs > 0 && (out.phase !== 'running' || out.runningSince !== null)
  return ok ? out : null
}

/** Lê o timer salvo. Dado inválido ou de outra versão vira null (e não quebra a página). */
export function loadTimer(storage) {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    return raw ? cleanTimer(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

export function saveTimer(storage, t) {
  try {
    const clean = t ? cleanTimer(t) : null
    if (clean) storage.setItem(STORAGE_KEY, JSON.stringify(clean))
    else storage.removeItem(STORAGE_KEY)
  } catch {
    // Sem localStorage (modo privado cheio, bloqueio): o timer segue só na memória.
  }
}

function storageWorks(storage) {
  try {
    storage.setItem(`${STORAGE_KEY}.probe`, '1')
    storage.removeItem(`${STORAGE_KEY}.probe`)
    return true
  } catch {
    return false
  }
}

export const LOCK_NAME = 'omr-session-timer'

/**
 * Encerra a sessão e grava os minutos inteiros com o item (POST /api/sessions). Sessão de 0 min não é gravada.
 * Com o app aberto em duas abas, só uma grava: a gravação roda sob um Web Lock (quando o navegador tem) e
 * confere no localStorage se esta sessão ainda é a atual e se outra aba já gravou.
 * Sem Web Lock (http fora do localhost), duas abas podem mandar o POST juntas: o início da sessão vai como
 * `started_at`, a chave de idempotência, e o banco grava a sessão uma vez só.
 * Devolve o timer gravado, ou null quando a sessão já foi fechada em outra aba.
 * Se o POST falhar, o timer fica salvo como encerrado e não gravado: tentar de novo grava os mesmos minutos.
 */
export async function finishAndSave(t, now, { storage, post, locks }) {
  const run = async () => {
    const shared = storageWorks(storage)
    const stored = shared ? loadTimer(storage) : t
    if (!stored || stored.startedAt !== t.startedAt) return null
    if (stored.saved) return stored
    const closed = stored.phase === 'finished' ? stored : finish(stored, now)
    saveTimer(storage, closed)
    if (closed.savedMinutes > 0) {
      await post({
        day: closed.day,
        minutes: closed.savedMinutes,
        item_id: closed.itemId,
        note: '',
        started_at: new Date(closed.startedAt).toISOString(),
      })
    }
    const done = { ...closed, saved: true }
    saveTimer(storage, done)
    return done
  }
  return locks?.request ? locks.request(LOCK_NAME, run) : run()
}

/**
 * #57: o servidor sabe qual sessão está aberta, para não deixar remover o tópico dela. Compara o timer
 * de antes com o de agora e devolve os pedidos, em ordem:
 * - open (PUT /api/open-session): sessão nova, ou pausou ou retomou;
 * - close (DELETE /api/open-session): a sessão foi gravada, encerrada sem nada a gravar ou descartada.
 * Sessão encerrada e ainda não gravada (gravação falhou) continua aberta: o tempo ainda não está salvo.
 */
export function openSessionCalls(prev, next) {
  const key = (t) => (t && !t.saved ? t.startedAt : null)
  const paused = (t) => t?.phase === 'paused'
  const before = key(prev)
  const now = key(next)
  const calls = []
  if (before !== null && before !== now) calls.push({ method: 'close', startedAt: new Date(before).toISOString() })
  if (now !== null && next.phase !== 'finished' && (now !== before || paused(prev) !== paused(next))) {
    calls.push({
      method: 'open',
      body: { started_at: new Date(now).toISOString(), item_id: next.itemId, paused: paused(next) },
    })
  }
  return calls
}

/**
 * #57, plano B: a gravação deu 404 porque o tópico (e o item) saiu do roadmap enquanto o timer rodava
 * (outro aparelho, ou o registro da sessão falhou). Diz o que houve com o tempo, em vez de sumir com ele.
 */
export function removedText(t) {
  const min = t.savedMinutes || 0
  const time = min === 1 ? 'O 1 min desta sessão não foi salvo' : `Os ${min} min desta sessão não foram salvos`
  return `O tópico desta sessão foi removido do roadmap. ${time}, porque o item não existe mais.`
}

/**
 * "Marcar como feito" no tempo esgotado (MOL-88): conclui o item inteiro, mesmo com horas sobrando
 * (PUT /api/items/{id}/status com done). Só depois de a sessão estar gravada, para os minutos não se perderem.
 */
export async function markItemDone(t, setStatus) {
  if (t.phase !== 'finished' || !t.saved) throw new Error('A sessão ainda não foi salva')
  return setStatus(t.itemId, 'done')
}

// ------------------------------------------------------------------ notificação e data

/**
 * Estado da notificação do navegador:
 * - unsupported: o navegador não tem a API, ou o endereço não é seguro (http fora do localhost);
 * - default: ainda não perguntou; granted: liberada; denied: bloqueada nas configurações do site.
 */
export function notificationState(win) {
  if (!win || !('Notification' in win) || win.isSecureContext === false) return 'unsupported'
  const p = win.Notification.permission
  return ['default', 'granted', 'denied'].includes(p) ? p : 'unsupported'
}

/** Data de hoje (ISO) no fuso do roadmap. Sem fuso válido, usa a data local do navegador. */
export function zonedIso(now, timeZone) {
  const dt = new Date(now)
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(dt)
    const get = (type) => parts.find((p) => p.type === type).value
    return `${get('year')}-${get('month')}-${get('day')}`
  } catch {
    const p = (n) => String(n).padStart(2, '0')
    return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`
  }
}

/** Posição do item na agenda de hoje (Item x de y do dia), ou null quando é um item adiantado. */
export function positionInToday(agenda, itemId) {
  const today = agenda?.days?.find((d) => d.date === agenda.today)
  const items = today?.items || []
  const i = items.findIndex((it) => it.id === itemId)
  return i < 0 ? null : { index: i + 1, total: items.length }
}
