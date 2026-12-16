import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import { api } from '../api.js'
import { NAME_MAX, linkError, linkText, serverTrim } from '../content.js'
import { brDate } from '../roadmapForm.js'
import * as q from '../queue.js'
import { Chevron, Dot, ExternalIcon, useEscape } from './ContentBlocks.jsx'
import './ContentScreen.css'

// Tela "Conteúdo e ordem" (#51, PR 1), aberta pelo "Editar roadmap": a fila de estudo com os itens de
// cada tópico. Criar, renomear, mudar horas e link e remover item; cada mudança é salva na hora. A ordem
// com arrastar fica para o PR 2. No celular o formulário do item vira uma folha que sobe de baixo.

const NAME_TYPING_MAX = NAME_MAX + 200 // deixa passar do limite para o erro "Tire N." aparecer
const NEW_ITEM = { title: '', hours: q.hoursInput(q.NEW_ITEM_HOURS), url: '' }

function LockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  )
}

// `opener`: quem abriu a pergunta. O foco volta para ele quando ela fecha.
function Dialog({ view, opener, onConfirm, onCancel }) {
  const ref = useRef(null)
  useEffect(() => {
    ref.current?.focus()
    return () => opener?.focus()
  }, [opener])
  useEscape(onCancel)
  return (
    <div className="overlay center ad-overlay cq-dialog-wrap">
      <dialog className="ad cq-dialog" open aria-modal="true" aria-labelledby="cq-dialog-title">
        <h2 className="ad-title" id="cq-dialog-title">{view.title}</h2>
        <p className="ad-text">{view.text}</p>
        {view.note && <p className="ct-confirm-note">{view.note}</p>}
        <div className="ad-actions">
          <button type="button" className="btn btn-outline" ref={ref} onClick={onCancel}>{view.cancel}</button>
          <button type="button" className={`btn ${view.danger ? 'ct-danger' : 'btn-primary'}`} onClick={onConfirm}>
            {view.action}
          </button>
        </div>
      </dialog>
    </div>
  )
}

// Mudança digitada e não salva (`held`) segura a saída da tela: `show` leva a pessoa até ela.
const DraftContext = createContext(() => {})
function useDraft(held, show) {
  const draft = useContext(DraftContext)
  const key = useId()
  useEffect(() => draft(key, held ? show : null))
  useEffect(() => () => draft(key, null), [draft, key])
}

function NameField({ id, label, value, error, inputRef, onChange }) {
  const counter = q.nameCounter(value)
  return (
    <div className="rf-field">
      <div className="cq-label-row">
        <label className="rf-label" htmlFor={id}>{label}</label>
        {counter && <span className={`caption ${counter.over ? 'cq-over' : 'muted'}`}>{counter.text}</span>}
      </div>
      <input id={id} ref={inputRef} className="input" value={value} maxLength={NAME_TYPING_MAX}
        aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-erro` : undefined}
        onChange={(e) => onChange(e.target.value)} />
      {error && <p className="rf-error" id={`${id}-erro`}>{error}</p>}
    </div>
  )
}

// Formulário do item, no lugar da linha (desktop) ou numa folha de baixo (celular). Enter salva, Esc
// cancela. Erro de nome aparece ao digitar; o de horas, ao sair do campo. O estado guarda só o que a
// pessoa mudou: se as horas do item ainda estão sendo salvas, o resto do formulário acompanha o salvo.
function ItemForm({ id, heading, initial, item = null, submit, keepOpen = false, onSubmit, onCancel, onRemove = null }) {
  const [edits, setEdits] = useState({})
  const form = { ...initial, ...edits }
  const [touched, setTouched] = useState({ title: false, hours: false })
  const [once] = useState(q.oneAtATime)
  const [sending, setSending] = useState(false)
  const nameRef = useRef(null)
  const hoursRef = useRef(null)
  useEffect(() => nameRef.current?.focus(), [])
  useEscape(onCancel)
  const locked = Boolean(item?.locked)
  const errors = q.formErrors(form, linkError, item)
  if (locked) delete errors.hours
  const invalid = Object.keys(errors).length > 0
  // Enquanto envia, quem segura a saída é o salvamento. Item travado não salva horas.
  const dirty = q.formDirty(locked ? { ...form, hours: initial.hours } : form, item)
  useDraft(dirty && !sending, () => {
    setTouched((t) => ({ ...t, hours: true }))
    const field = errors.hours ? hoursRef : nameRef
    field.current?.focus()
  })
  const set = (key, value) => {
    setEdits((f) => ({ ...f, [key]: value }))
    if (key === 'title') setTouched((t) => ({ ...t, title: true }))
  }
  const save = async () => {
    setTouched({ title: true, hours: true })
    if (invalid) return
    const ok = await once(async () => {
      setSending(true)
      try {
        return await onSubmit(form)
      } finally {
        setSending(false)
      }
    })
    if (ok && keepOpen) {
      setEdits({})
      setTouched({ title: false, hours: false })
      nameRef.current?.focus()
    }
  }
  // Enter num campo envia o formulário (botão de envio); o navegador não valida, quem valida é a tela.
  const onSubmitForm = (e) => {
    e.preventDefault()
    void save()
  }

  return (
    <div className="cq-sheet-wrap">
      <button type="button" className="cq-sheet-bg" tabIndex={-1} aria-label="Fechar" onClick={onCancel} />
      <form className="cq-form" aria-labelledby={`${id}-titulo`} noValidate onSubmit={onSubmitForm}>
        <div className="cq-form-head">
          <p className="cq-form-title" id={`${id}-titulo`}>{heading}</p>
          <button type="button" className="btn-icon cq-close" aria-label="Fechar" onClick={onCancel}>×</button>
        </div>
        <NameField id={`${id}-nome`} label="Nome" value={form.title} inputRef={nameRef}
          error={touched.title ? errors.title : ''} onChange={(v) => set('title', v)} />
        <div className="rf-field">
          <label className="rf-label" htmlFor={`${id}-horas`}>Horas estimadas</label>
          <div className="cq-hours-row">
            <button type="button" className="btn-icon cq-step" aria-label="Menos meia hora" disabled={locked}
              onClick={() => set('hours', q.stepHours(form.hours, -1))}>−</button>
            <span className="cq-suffix">
              <input id={`${id}-horas`} ref={hoursRef} className="input" inputMode="decimal" value={form.hours} disabled={locked}
                aria-invalid={Boolean(touched.hours && errors.hours)}
                aria-describedby={`${id}-horas-dica`}
                onChange={(e) => set('hours', e.target.value)} onBlur={() => setTouched((t) => ({ ...t, hours: true }))} />
              <span aria-hidden="true">h</span>
            </span>
            <button type="button" className="btn-icon cq-step" aria-label="Mais meia hora" disabled={locked}
              onClick={() => set('hours', q.stepHours(form.hours, 1))}>+</button>
          </div>
          <p className="caption muted" id={`${id}-horas-dica`}>
            {locked && 'Travado. '}
            {item?.studied_min > 0 ? `${q.studiedText(item.studied_min)} já feitos. ` : ''}
            De 0,5 a 99 h, de meia em meia hora.
          </p>
          {touched.hours && errors.hours && <p className="rf-error">{errors.hours}</p>}
        </div>
        <div className="rf-field">
          <label className="rf-label" htmlFor={`${id}-link`}>Link, opcional</label>
          <input id={`${id}-link`} className="input" type="url" inputMode="url" value={form.url} placeholder="https://"
            aria-invalid={Boolean(errors.url)} onChange={(e) => set('url', e.target.value)} />
          {errors.url && <p className="rf-error">{errors.url}</p>}
        </div>
        {locked && <p className="cq-locked-note" role="note">{q.LOCKED_SHEET_NOTE}</p>}
        <div className="cq-form-actions">
          {onRemove && (
            <button type="button" className="btn-text cq-remove-text" disabled={locked} onClick={onRemove}>Remover item</button>
          )}
          <button type="button" className="btn btn-outline" onClick={onCancel}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={invalid}>{submit}</button>
        </div>
      </form>
    </div>
  )
}

// Campo de horas direto na linha: salva ao sair do campo; com erro, mostra o motivo e o valor salvo
// continua o anterior. Esc volta o valor. Enquanto salva, só este campo fica desligado. `focusBack`: o item
// cujas horas abriram uma pergunta; depois da escolha o foco volta para o campo, que já pode ser outro (key).
function HoursField({ item, disabled, focusBack, onSave }) {
  const [text, setText] = useState(q.hoursInput(item.hours))
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const inputRef = useRef(null)
  const draftError = q.hoursChanged(item, text) ? q.hoursError(text) : ''
  useDraft(draftError, () => {
    setError(draftError)
    inputRef.current?.focus()
  })
  useEffect(() => {
    if (focusBack.current !== item.id || disabled || saving) return
    focusBack.current = null
    if (document.activeElement === document.body) inputRef.current?.focus()
  })
  const cancelled = useRef(false) // Esc: a saída do campo logo em seguida não salva
  const reset = () => {
    setText(q.hoursInput(item.hours))
    setError('')
  }
  const commit = async () => {
    const undo = cancelled.current
    cancelled.current = false
    if (undo || !q.hoursChanged(item, text)) return reset()
    const err = q.hoursError(text)
    if (err) return setError(err)
    setError('')
    setSaving(true)
    const ok = await onSave(q.parseHours(text))
    setSaving(false)
    if (!ok) reset()
    return undefined
  }
  const onKey = (e) => q.hoursKey(e, () => {
    cancelled.current = true
  })
  return (
    <div className="cq-hours">
      <span className="cq-suffix small">
        <input ref={inputRef} className="input" inputMode="decimal" value={text} disabled={disabled || saving || item.locked}
          aria-label={`Horas de ${item.title}`} aria-invalid={Boolean(error)}
          onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={onKey} />
        <span aria-hidden="true">h</span>
      </span>
      {error && <p className="rf-error" role="alert">{error}</p>}
    </div>
  )
}

function ItemMenu({ item, onEdit, onRemove, onClose }) {
  useEscape(onClose)
  return (
    <div className="ct-menu" aria-label={`Ações de ${item.title}`}>
      <button type="button" onClick={onEdit}>{item.locked ? 'Editar nome e link' : 'Editar'}</button>
      <button type="button" className="danger" disabled={item.locked} onClick={onRemove}>Remover item</button>
      {item.locked && <p className="caption muted cq-menu-note">{q.LOCKED_NOTE}</p>}
    </div>
  )
}

function ItemRow({ item, busy, menuOpen, focusBack, onMenu, onEdit, onHours, onRemove }) {
  return (
    <li className={`cq-item${item.locked ? ' locked' : ''}`}>
      <div className="cq-item-main">
        <p className="cq-item-title">{item.title}</p>
        {item.url ? (
          <a className="ct-link caption" href={item.url} target="_blank" rel="noreferrer">
            {linkText(item.url)} <ExternalIcon />
          </a>
        ) : <span className="caption muted">Sem link</span>}
        <span className="caption cq-phone-only cq-phone-text">
          {item.locked && <LockIcon />} {q.itemPhoneText(item)}
        </span>
      </div>
      <span className={`caption cq-status cq-desk-only${item.locked ? ' locked' : ''}`}>
        {item.locked && <LockIcon />} {q.itemStatusText(item)}
      </span>
      <div className="cq-desk-only">
        <HoursField key={`${item.id}-${item.hours}`} item={item} disabled={busy} focusBack={focusBack}
          onSave={onHours} />
      </div>
      <div className="ct-menu-wrap cq-desk-only">
        <button type="button" className={`btn-icon ct-icon${menuOpen ? ' on' : ''}`} aria-label={`Ações de ${item.title}`}
          aria-expanded={menuOpen} disabled={busy} onClick={onMenu}>⋯</button>
        {menuOpen && <ItemMenu item={item} onEdit={onEdit} onRemove={onRemove} onClose={onMenu} />}
      </div>
      <button type="button" className="btn-icon cq-open cq-phone-only" aria-label={`Editar ${item.title}`} disabled={busy}
        onClick={onEdit}>›</button>
    </li>
  )
}

function NewTopic({ sections, sectionId, onAdd, onCancel }) {
  const [title, setTitle] = useState('')
  const [section, setSection] = useState(sectionId || sections[0]?.id || '')
  const [touched, setTouched] = useState(false)
  const [once] = useState(q.oneAtATime)
  const ref = useRef(null)
  useEffect(() => ref.current?.focus(), [])
  useEscape(onCancel)
  const error = q.itemNameError(title, 'o tópico')
  const add = async () => {
    setTouched(true)
    if (error) return
    if (await once(() => onAdd(section, serverTrim(title)))) {
      setTitle('')
      setTouched(false)
      ref.current?.focus()
    }
  }
  return (
    <form className="cq-form cq-new-topic" aria-labelledby="cq-novo-topico" noValidate
      onSubmit={(e) => { e.preventDefault(); void add() }}>
      <p className="cq-form-title" id="cq-novo-topico">Novo tópico, no fim da fila</p>
      <NameField id="cq-topico-nome" label="Nome" value={title} inputRef={ref} error={touched ? error : ''}
        onChange={(v) => { setTitle(v); setTouched(true) }} />
      <div className="rf-field">
        <label className="rf-label" htmlFor="cq-topico-trilha">Trilha</label>
        <select id="cq-topico-trilha" className="input" value={section} onChange={(e) => setSection(e.target.value)}>
          {sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
      </div>
      <p className="caption muted">Tópico novo nasce com 1 item de 1 h, com o mesmo nome. Enter adiciona, Esc fecha.</p>
      <div className="cq-form-actions">
        <button type="button" className="btn btn-outline" onClick={onCancel}>Cancelar</button>
        <button type="submit" className="btn btn-primary" disabled={Boolean(error) || !section}>Adicionar</button>
      </div>
    </form>
  )
}

function Forecast({ summary, before, failed, onRetry }) {
  if (failed) {
    return (
      <p className="caption cq-forecast-failed">
        Não deu para atualizar a previsão. <button type="button" className="btn-text" onClick={onRetry}>Tentar de novo</button>
      </p>
    )
  }
  if (!summary) return <p className="caption muted">Calculando…</p>
  const now = q.finishText(summary.today, summary.projected_finish)
  return (
    <>
      <p className="caption-upper cq-panel-label">Previsão de término</p>
      <p className="rf-finish-date">{now}</p>
      {before && before !== now && <p className="caption muted">antes, {before.toLowerCase()}</p>}
      <p className="caption muted">
        {summary.projected_finish && `${brDate(summary.projected_finish)} · `}{q.leftText(summary)}
      </p>
    </>
  )
}

const LEAVE_TEXT = {
  waiting: 'Salvando sua mudança antes de sair…',
  slow: 'Está demorando para salvar. Espere mais um pouco ou saia agora: a última mudança pode não ficar salva.',
  draft: 'O que você digitou não foi salvo. Salve ou corrija antes de sair, ou saia sem salvar.',
}

// Aviso de quem está saindo com mudança pendente: salvando, demorando, não salvou ou digitada e não salva.
function LeaveNote({ leaving, status, onRetry, onForce, onDiscard }) {
  const failed = leaving === 'failed' && status.kind === 'error'
  if (!failed && !LEAVE_TEXT[leaving]) return null
  return (
    <div className={`ct-failure cq-leave${failed || leaving === 'draft' ? '' : ' waiting'}`} role="alert">
      <span>{failed ? status.message : LEAVE_TEXT[leaving]}</span>
      {failed && status.retry && <button type="button" className="btn-text" onClick={onRetry}>Tentar de novo</button>}
      {failed && <button type="button" className="btn-text" onClick={onForce}>Sair assim mesmo</button>}
      {leaving === 'slow' && <button type="button" className="btn-text" onClick={onForce}>Sair agora</button>}
      {leaving === 'draft' && <button type="button" className="btn-text" onClick={onDiscard}>Sair sem salvar</button>}
    </div>
  )
}

// `onClose(mudou)`: volta para o Editar roadmap. `onLateChange`: a tela já fechou e só então a última
// mudança terminou de salvar. `leaveRef`: o App chama antes de fechar a tela por um link do topo ou pelo
// botão voltar do navegador (exitDoor.leave).
export default function ContentScreen({ roadmapTitle, onClose, onLateChange, leaveRef }) {
  const [queue, setQueue] = useState(null)
  const [load, setLoad] = useState('loading')
  const [summary, setSummary] = useState(null)
  const [before, setBefore] = useState('')
  const [forecastFailed, setForecastFailed] = useState(false)
  const [filter, setFilter] = useState(null)
  const [open, setOpen] = useState(() => new Set())
  const [edit, setEdit] = useState(null) // { itemId } ou { nodeId } (item novo)
  const [menu, setMenu] = useState(null)
  const [newTopic, setNewTopic] = useState(false)
  const [dialog, setDialog] = useState(null)
  const [status, setStatus] = useState({ kind: 'idle' })
  const [save] = useState(() => q.saveLine(setStatus))
  const [stale] = useState(() => q.staleList(save)) // mudança salva que ainda não está na lista?
  const titleRef = useRef(null)
  const changed = useRef(false)
  const asking = useRef(false) // há uma pergunta aberta
  const focusBack = useRef(null)
  const [leaving, setLeaving] = useState('')
  const [door] = useState(() => q.exitDoor(save, setLeaving))

  // A previsão é só informativa: sem ela a fila continua funcionando. Se o último pedido falha, a previsão
  // velha sai da tela e o painel diz que não atualizou; a última que chegou fica guardada para o "antes".
  const summaryRef = useRef(null)
  const [askForecast] = useState(() => q.latestForecast((s, keepBefore) => {
    setForecastFailed(!s)
    setSummary(s)
    if (!s) return
    const old = summaryRef.current
    if (keepBefore && old) setBefore(q.finishText(old.today, old.projected_finish))
    summaryRef.current = s
  }))
  const refreshSummary = useCallback((keepBefore) => {
    setForecastFailed(false)
    return askForecast(() => q.limited(api.summary, q.READ_LIMIT_MS), keepBefore)
  }, [askForecast])

  // Chegou uma fila do servidor: ela é a que vale, e a lista não está mais atrasada.
  const receive = useCallback((out) => {
    stale.clear()
    setQueue(out)
    setLoad('ok')
  }, [stale])

  // Busca a fila e devolve true se conseguiu. `read` descarta a resposta que chega depois de um salvamento;
  // dentro de um salvamento (falha) a busca vale sempre, porque os próximos da fila ainda não saíram.
  const readQueue = useCallback(async (fetchQueue) => {
    try {
      const out = await fetchQueue()
      if (!out) return false
      receive(out)
      setOpen((o) => (o.size || !out.nodes.length ? o : new Set([out.nodes[0].id])))
      return true
    } catch (e) {
      const what = stale.pending() ? q.LIST_STALE : q.LIST_FAILED
      const why = e?.status ? `Erro ${e.status}` : 'sem resposta do servidor'
      setLoad(`${what} ${why}.`)
      return false
    }
  }, [receive, stale])
  // Com a lista atrasada a busca tem tempo limite: sem resposta, a tela avisa.
  const reload = useCallback(() => readQueue(() => save.read(
    stale.pending() ? () => q.limited(api.queue, q.READ_LIMIT_MS) : api.queue,
  )), [readQueue, save, stale])
  const reloadNow = useCallback(() => readQueue(() => q.limited(api.queue, q.READ_LIMIT_MS)), [readQueue])

  useEffect(() => {
    reload()
    refreshSummary(false)
  }, [reload, refreshSummary])
  useEffect(() => titleRef.current?.focus(), [])
  // A sessão aberta pode acabar em outra aba ou aparelho: ao voltar para a tela, a fila destrava sozinha.
  useEffect(() => {
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [reload])

  // Todo jeito de sair passa por aqui e espera o que falta salvar. Pelo teclado ou pelo botão voltar o campo
  // de horas ainda está em foco: sair dele manda o valor digitado. Com uma pergunta aberta ou algo digitado
  // e não salvo, a tela fica.
  const leave = useCallback((go, stay) => {
    if (document.activeElement?.closest('.cq-hours')) document.activeElement.blur()
    if (asking.current) stay?.()
    else void door.leave(go, stay)
  }, [door])
  const close = useCallback(() => leave(() => {
    const news = changed.current
    changed.current = false
    onClose(news)
  }), [leave, onClose])
  useEffect(() => {
    leaveRef.current = leave
    return () => {
      leaveRef.current = null
    }
  }, [leave, leaveRef])
  // A tela fechou por fora (link do topo, sessão em outra aba) ou com algo pendente ("Sair agora"): quando a
  // fila terminar, avisa que houve mudança.
  const late = useRef(onLateChange)
  useEffect(() => {
    late.current = onLateChange
  }, [onLateChange])
  useEffect(() => () => {
    door.cancel()
    void save.idle().then(() => changed.current && late.current())
  }, [door, save])
  // Fechar ou recarregar a aba com mudança pendente: o navegador pergunta antes.
  const pending = status.kind === 'saving'
  useEffect(() => {
    if (!pending) return undefined
    const onUnload = (e) => e.preventDefault()
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [pending])
  // Esc fecha a tela (o que está por cima, como menu e formulário, fecha antes: useEscape).
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !e.repeat && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])
  useEffect(() => {
    window.addEventListener('keydown', q.stopHeldEnter, true)
    return () => window.removeEventListener('keydown', q.stopHeldEnter, true)
  }, [])

  // Uma mudança: chama a rota e mostra a fila que o servidor devolveu. Devolve true se salvou. Um 409
  // "confirm" (o item tem tempo estudado que a tela não sabia) devolve a visão para abrir o diálogo.
  // `field`: campo de horas da linha, que não desliga o resto da tela. `readAfter`: a rota não devolve a
  // fila; a mudança está salva quando ela responde, e a fila é lida depois.
  const run = (call, { retry = true, field = false, readAfter = false } = {}) => save(async () => {
    try {
      const out = await q.limited(call, q.SAVE_LIMIT_MS)
      if (readAfter) stale.mark()
      else receive(out)
      changed.current = true
      refreshSummary(true)
      return { status: { kind: 'saved' }, result: true }
    } catch (e) {
      const view = q.failureView(e)
      if (view.kind === 'confirm') return { status: { kind: 'idle' }, result: view }
      // Sem resposta ou com a fila mudada por outra aba, o que está no servidor pode ser diferente da tela.
      if (view.reload) changed.current = true
      const known = !view.reload || await reloadNow()
      const again = view.retry && retry ? () => run(call, { field, readAfter }) : null
      return { status: { kind: 'error', message: known || e?.status ? view.message : q.SAVE_UNKNOWN, retry: again }, result: false }
    }
  }, field).then((result) => {
    stale.catchUp(reload)
    return result
  })

  // Pergunta antes e devolve a escolha (true: salvou; false: cancelou ou falhou).
  const ask = (view, call, options) => new Promise((resolve) => {
    asking.current = true
    const from = document.activeElement
    setDialog({
      view,
      opener: from?.closest('.ct-menu-wrap')?.querySelector('[aria-expanded]') ?? from, // o menu fecha, o botão ⋯ fica
      onConfirm: async () => {
        asking.current = false
        setDialog(null)
        resolve((await run(call, options)) === true)
      },
      onCancel: () => {
        asking.current = false
        setDialog(null)
        resolve(false)
      },
    })
  })

  const saveHours = (item, hours) => {
    const call = (signal) => api.editItem(item.id, { hours }, signal)
    if (q.finishesItem(item, hours)) {
      focusBack.current = item.id
      return ask(q.hoursDialog(item, hours), call, { field: true })
    }
    return run(call, { field: true }).then((r) => r === true)
  }

  const saveItem = async (item, form) => {
    const body = q.editBody(item, form)
    if (item.locked && body) delete body.hours
    if (!body || !Object.keys(body).length) {
      setEdit(null)
      return true
    }
    const call = (signal) => api.editItem(item.id, body, signal)
    const ok = body.hours !== undefined && q.finishesItem(item, body.hours)
      ? await ask(q.hoursDialog(item, body.hours), call)
      : (await run(call)) === true
    if (ok) setEdit(null)
    return ok
  }

  const removeItem = async (item) => {
    setMenu(null)
    setEdit(null)
    const confirmed = (signal) => api.deleteItem(item.id, true, signal)
    if (q.removeNeedsConfirm(item)) return ask(q.removeItemDialog(item), confirmed)
    const out = await run((signal) => api.deleteItem(item.id, false, signal))
    if (out?.kind === 'confirm') return ask(q.removeItemDialog(item, out.studiedMin), confirmed)
    return out === true
  }

  const addItem = (nodeId, form) => run((signal) => api.addItem({
    node_id: nodeId, title: serverTrim(form.title), hours: q.parseHours(form.hours), url: form.url.trim(),
  }, signal), { retry: false }).then((r) => r === true)

  // A rota de tópico devolve as trilhas; a fila vem depois. Sem "Tentar de novo": o tópico pode ter sido
  // criado antes da falha.
  const addTopic = (sectionId, title) => run((signal) => api.addNode(sectionId, title, signal), { retry: false, readAfter: true })
    .then((r) => r === true)

  const toggle = (id) => setOpen((o) => {
    const next = new Set(o)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const busy = status.kind === 'saving' && !status.field
  const nodes = queue ? q.visibleNodes(queue, filter) : []
  const editing = edit?.itemId ? q.findItem(queue, edit.itemId) : null

  const screen = (
    <section className="rf cq" aria-labelledby="cq-title">
      <LeaveNote leaving={leaving} status={status} onForce={door.force} onDiscard={door.discard}
        onRetry={() => { status.retry(); void door.again() }} />
      <div className="container">
        <div className="cq-top">
          <div>
            <p className="caption-upper muted cq-eyebrow">Editar roadmap · {roadmapTitle}</p>
            <h1 className="display-xl rf-title" id="cq-title" ref={titleRef} tabIndex={-1}>Conteúdo e ordem</h1>
            <p className="body-lead">
              Os tópicos na ordem de estudo, com os itens de cada um. Mude nomes, horas e links: cada mudança é salva na hora.
            </p>
          </div>
          <div className="cq-top-actions">
            <span className="caption cq-saved" aria-live="polite">
              {status.kind === 'saving' && 'Salvando…'}
              {status.kind === 'saved' && '✓ Salvo'}
            </span>
            <button type="button" className="btn btn-outline" disabled={leaving === 'waiting' || leaving === 'slow'} onClick={close}>Voltar para Editar roadmap</button>
          </div>
        </div>

        {load !== 'ok' && (
          load === 'loading' ? <p className="caption muted">Carregando a fila…</p> : (
            <p className="rf-error" role="alert">
              {load}{' '}
              <button type="button" className="btn-text" onClick={reload}>Tentar de novo</button>
            </p>
          )
        )}

        {queue && (
          <div className="rf-grid cq-grid">
            <div className="rf-main">
              <div className="cq-filters">
                <div className="cq-chips">
                  <button type="button" className={`ct-chip cq-chip${filter ? '' : ' on'}`} aria-pressed={!filter}
                    onClick={() => setFilter(null)}>Todas</button>
                  {queue.sections.map((s, i) => (
                    <button type="button" key={s.id} className={`ct-chip cq-chip${filter === s.id ? ' on' : ''}`}
                      aria-pressed={filter === s.id} onClick={() => setFilter(s.id)}>
                      <Dot index={i} />{s.title}
                    </button>
                  ))}
                </div>
                <span className="caption muted">{q.totalsText(nodes)}</span>
              </div>

              {status.kind === 'error' && leaving !== 'failed' && (
                <div className="ct-failure" role="alert">
                  <span>{status.message}</span>
                  {status.retry && <button type="button" className="btn-text" onClick={status.retry}>Tentar de novo</button>}
                </div>
              )}

              <ol className="rf-card cq-list" aria-label="Fila de estudo">
                {nodes.map((n) => {
                  const si = q.sectionIndex(queue, n.section_id)
                  const expanded = open.has(n.id)
                  return (
                    <li key={n.id} className="cq-node">
                      <button type="button" className="cq-node-head" aria-expanded={expanded} onClick={() => toggle(n.id)}>
                        <span className="cq-place">{n.place}</span>
                        <span className="cq-node-text">
                          <span className="cq-node-title">{n.title}</span>
                          <span className="caption muted cq-track"><Dot index={si} />{queue.sections[si]?.title}</span>
                        </span>
                        <span className="caption muted cq-size">{q.nodeSizeText(n)}</span>
                        <Chevron up={expanded} />
                      </button>
                      {expanded && (
                        <ul className="cq-items">
                          {n.items.map((it) => (
                            edit?.itemId === it.id && editing ? (
                              <li key={it.id} className="cq-item editing">
                                <ItemForm id={`cq-item-${it.id}`} heading={it.locked ? 'Editar nome e link' : 'Editar item'}
                                  item={it} submit="Salvar"
                                  initial={{ title: it.title, hours: q.hoursInput(it.hours), url: it.url || '' }}
                                  onSubmit={(form) => saveItem(it, form)} onCancel={() => setEdit(null)}
                                  onRemove={() => removeItem(it)} />
                              </li>
                            ) : (
                              <ItemRow key={it.id} item={it} busy={busy} menuOpen={menu === it.id} focusBack={focusBack}
                                onMenu={() => setMenu(menu === it.id ? null : it.id)}
                                onEdit={() => { setMenu(null); setEdit({ itemId: it.id }) }}
                                onHours={(h) => saveHours(it, h)} onRemove={() => removeItem(it)} />
                            )
                          ))}
                          <li className="cq-item cq-add">
                            {edit?.nodeId === n.id ? (
                              <ItemForm id={`cq-novo-${n.id}`} heading={`Novo item, no fim do "${n.title}"`} initial={NEW_ITEM}
                                submit="Adicionar" keepOpen onSubmit={(form) => addItem(n.id, form)} onCancel={() => setEdit(null)} />
                            ) : (
                              <button type="button" className="btn-text" disabled={busy}
                                onClick={() => { setMenu(null); setEdit({ nodeId: n.id }) }}>
                                + Adicionar item <span className="muted cq-phone-only">· entra no fim do tópico</span>
                              </button>
                            )}
                          </li>
                        </ul>
                      )}
                    </li>
                  )
                })}
                <li className="cq-node cq-add-topic">
                  {newTopic ? (
                    <NewTopic sections={queue.sections} sectionId={filter} onAdd={addTopic} onCancel={() => setNewTopic(false)} />
                  ) : (
                    <button type="button" className="btn-text" disabled={busy || !queue.sections.length}
                      onClick={() => setNewTopic(true)}>
                      + Adicionar tópico <span className="muted">· entra no fim da fila</span>
                    </button>
                  )}
                </li>
              </ol>
              <p className="caption muted">
                Item novo nasce com 1 h e sem link. Horas de 0,5 a 99, de meia em meia hora. Item com sessão aberta no timer
                fica com as horas travadas até a sessão acabar.
              </p>
            </div>

            <aside className="card rf-preview cq-panel" aria-live="polite">
              <div className="cq-panel-head">
                <p className="caption-upper">Como vai ficar</p>
                {status.kind === 'saved' && <span className="caption ct-saved">✓ Salvo</span>}
              </div>
              <Forecast summary={summary} before={before} failed={forecastFailed} onRetry={() => refreshSummary(true)} />
              <p className="caption muted cq-desk-only">No ritmo das metas diárias, com as horas de cada item.</p>
            </aside>
          </div>
        )}
      </div>
      {dialog && <Dialog view={dialog.view} opener={dialog.opener} onConfirm={dialog.onConfirm} onCancel={dialog.onCancel} />}
    </section>
  )
  return <DraftContext value={door.draft}>{screen}</DraftContext>
}
