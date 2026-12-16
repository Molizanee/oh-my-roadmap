import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import { api } from '../api.js'
import { NAME_MAX, linkError, linkText, removeDialog, serverTrim } from '../content.js'
import { brDate } from '../roadmapForm.js'
import * as q from '../queue.js'
import * as o from '../order.js'
import { Chevron, Dot, ExternalIcon, useEscape } from './ContentBlocks.jsx'
import './ContentScreen.css'

// Tela "Conteúdo e ordem" (#51), aberta pelo "Editar roadmap": a fila de estudo com os itens de cada
// tópico. PR 1: criar, renomear, mudar horas e link e remover item. PR 2: a ordem. No desktop, arrastar
// pela alça (ou, pelo teclado, Espaço pega, setas movem, Espaço solta; Esc ou um clique fora cancela) e os menus "Mover
// para outro tópico", "Mover para outra trilha" e início ou fim da fila. No celular, botões de subir e
// descer de 44 px e folhas que sobem de baixo. Cada mudança é salva na hora; se falhar, a lista volta.

const NAME_TYPING_MAX = NAME_MAX + 200 // deixa passar do limite para o erro "Tire N." aparecer
const NEW_ITEM = { title: '', hours: q.hoursInput(q.NEW_ITEM_HOURS), url: '' }
const PHONE = '(max-width: 767px)'
const OPEN_ON_HOVER_MS = 500
const DRAG_START_PX = 5
const SCROLL_EDGE_PX = 60

// Perto da borda da janela, a página rola enquanto o item é arrastado.
function autoScroll(y) {
  if (y < SCROLL_EDGE_PX) window.scrollBy(0, -12)
  else if (y > window.innerHeight - SCROLL_EDGE_PX) window.scrollBy(0, 12)
}

function usePhone() {
  const [phone, setPhone] = useState(() => Boolean(globalThis.matchMedia?.(PHONE).matches))
  useEffect(() => {
    const media = globalThis.matchMedia?.(PHONE)
    if (!media) return undefined
    const on = () => setPhone(media.matches)
    media.addEventListener('change', on)
    return () => media.removeEventListener('change', on)
  }, [])
  return phone
}

function LockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  )
}

function GripIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" />
      <circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" />
      <circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" />
    </svg>
  )
}

function Arrow({ up }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <path d={up ? 'M12 19V5M5 12l7-7 7 7' : 'M12 5v14M5 12l7 7 7-7'} />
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
// No celular, a folha de um item que já existe tem a linha "Mover para outro tópico".
function ItemForm({
  id, heading, initial, item = null, submit, keepOpen = false, onSubmit, onCancel, onRemove = null, onMove = null,
  moveBlock = '',
}) {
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
        {onMove && (
          <div className="cq-phone-only cq-move-row-wrap">
            <button type="button" className="cq-move-row" disabled={Boolean(moveBlock)}
              aria-describedby={moveBlock ? `${id}-mover-motivo` : undefined} onClick={onMove}>
              Mover para outro tópico <span aria-hidden="true">›</span>
            </button>
            {moveBlock && !locked && <p className="caption muted" id={`${id}-mover-motivo`}>{moveBlock}</p>}
          </div>
        )}
        {locked && <p className="cq-locked-note" role="note" id={`${id}-mover-motivo`}>{q.LOCKED_SHEET_NOTE}</p>}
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

// Folha de escolha (celular): "Mover "Item 1"" (tópicos) ou "Mover "Tópico 2"" (trilhas). A opção
// atual fica apagada e o botão Mover só acende depois de escolher.
function ChoiceSheet({ id, title, text, options, onPick, onCancel }) {
  const [choice, setChoice] = useState('')
  const ref = useRef(null)
  useEffect(() => ref.current?.focus(), [])
  useEscape(onCancel)
  return (
    <div className="cq-sheet-wrap cq-choice">
      <button type="button" className="cq-sheet-bg" tabIndex={-1} aria-label="Fechar" onClick={onCancel} />
      <form className="cq-form" aria-labelledby={`${id}-titulo`} noValidate
        onSubmit={(e) => { e.preventDefault(); if (choice) onPick(choice) }}>
        <div className="cq-form-head">
          <p className="cq-form-title" id={`${id}-titulo`} ref={ref} tabIndex={-1}>{title}</p>
          <button type="button" className="btn-icon cq-close" aria-label="Fechar" onClick={onCancel}>×</button>
        </div>
        <p className="caption muted cq-choice-text">{text}</p>
        <fieldset className="cq-options">
          <legend className="cq-sr">{title}</legend>
          {options.map((opt) => (
            <label key={opt.id} className={`cq-option${opt.current ? ' current' : ''}`}>
              <input type="radio" name={id} value={opt.id} disabled={opt.current} checked={choice === opt.id}
                onChange={() => setChoice(opt.id)} />
              <span className="cq-option-text">
                {opt.dot !== undefined && <Dot index={opt.dot} />}
                <span>{opt.title}</span>
                {opt.current && <span className="caption muted"> · é o atual</span>}
              </span>
              {opt.hint && <span className="caption muted">{opt.hint}</span>}
            </label>
          ))}
        </fieldset>
        <div className="cq-form-actions">
          <button type="button" className="btn btn-outline" onClick={onCancel}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={!choice}>Mover</button>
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

// Subir e descer pelo menu: a alternativa de um clique ao arraste no computador (WCAG 2.5.7).
function StepButtons({ first, last, onStep }) {
  return (
    <>
      <button type="button" disabled={first} onClick={() => onStep(-1)}>Subir uma posição</button>
      <button type="button" disabled={last} onClick={() => onStep(1)}>Descer uma posição</button>
    </>
  )
}

function ItemMenu({ item, targets, moveBlock, canOrder, first, last, onEdit, onStep, onMoveTo, onRemove, onClose }) {
  const [moving, setMoving] = useState(false)
  useEscape(onClose)
  return (
    <div className="ct-menu" aria-label={`Ações de ${item.title}`}>
      <button type="button" onClick={onEdit}>{item.locked ? 'Editar nome e link' : 'Editar'}</button>
      {canOrder && !item.locked && <StepButtons first={first} last={last} onStep={onStep} />}
      <button type="button" aria-expanded={moving} disabled={Boolean(moveBlock)} onClick={() => setMoving(!moving)}>
        Mover para outro tópico <span aria-hidden="true">›</span>
      </button>
      {moving && targets.filter((t) => !t.current).map((t) => (
        <button key={t.id} type="button" className="sub" onClick={() => onMoveTo(t.id)}>
          <span className="cq-menu-place">{t.place}</span> {t.title}
        </button>
      ))}
      <button type="button" className="danger" disabled={item.locked} onClick={onRemove}>Remover item</button>
      {item.locked && <p className="caption muted cq-menu-note">{q.LOCKED_NOTE}</p>}
      {!item.locked && moveBlock && <p className="caption muted cq-menu-note">{moveBlock}</p>}
    </div>
  )
}

function TopicMenu({
  node, sections, first, last, phone, canOrder, onRename, onTrack, onPickTrack, onStep, onStart, onEnd, onRemove, onClose,
}) {
  const [moving, setMoving] = useState(false)
  useEscape(onClose)
  const others = sections.filter((s) => s.id !== node.section_id)
  const locked = o.nodeLocked(node)
  return (
    <div className="ct-menu" aria-label={`Ações do tópico ${node.title}`}>
      <button type="button" onClick={onRename}>Renomear</button>
      <button type="button" aria-expanded={phone ? undefined : moving} disabled={!others.length}
        onClick={() => (phone ? onPickTrack() : setMoving(!moving))}>
        Mover para outra trilha <span aria-hidden="true">›</span>
      </button>
      {moving && others.map((s) => (
        <button key={s.id} type="button" className="sub" onClick={() => onTrack(s.id)}>
          <Dot index={sections.indexOf(s)} /> {s.title}
        </button>
      ))}
      {canOrder && !phone && <StepButtons first={first} last={last} onStep={onStep} />}
      <button type="button" disabled={first} onClick={onStart}>Mover para o início da fila</button>
      <button type="button" disabled={last} onClick={onEnd}>Mover para o fim da fila</button>
      <button type="button" className="danger" disabled={locked} onClick={onRemove}>Remover tópico</button>
      {locked && <p className="caption muted cq-menu-note">Um item deste tópico está com uma sessão aberta no timer.</p>}
    </div>
  )
}

function RenameTopic({ node, onSave, onCancel }) {
  const [title, setTitle] = useState(node.title)
  const ref = useRef(null)
  useEffect(() => ref.current?.select(), [])
  useEscape(onCancel)
  const error = q.itemNameError(title, 'o tópico')
  return (
    <form className="cq-form cq-rename" aria-label={`Renomear ${node.title}`} noValidate
      onSubmit={(e) => { e.preventDefault(); if (!error) onSave(serverTrim(title)) }}>
      <NameField id={`cq-renomear-${node.id}`} label="Nome do tópico" value={title} inputRef={ref} error={error}
        onChange={setTitle} />
      <div className="cq-form-actions">
        <button type="button" className="btn btn-outline" onClick={onCancel}>Cancelar</button>
        <button type="submit" className="btn btn-primary" disabled={Boolean(error)}>Salvar</button>
      </div>
    </form>
  )
}

// Alça de arrastar (desktop). Enquanto salva, ela fica aria-disabled e não some do foco (um botão
// disabled perderia o foco do teclado no meio da mudança). O mouse arrasta com eventos de ponteiro (pointer events, sem o drag and
// drop do HTML5, que não arrasta botão no Firefox); o teclado usa o modo de Espaço e setas. Item com
// sessão aberta mostra o cadeado no lugar da alça.
function Handle({ label, picked, disabled, handleRef, pointer, onKeyDown }) {
  return (
    <button type="button" ref={handleRef} className={`btn-icon cq-handle${picked ? ' picked' : ''}`}
      aria-label={label} aria-describedby="cq-key-hint" aria-pressed={picked} aria-disabled={disabled || undefined}
      onKeyDown={onKeyDown} {...pointer}>
      <GripIcon />
    </button>
  )
}

function UpDown({ title, first, last, disabled, onMove }) {
  return (
    <span className="cq-updown">
      {first ? <span className="cq-updown-gap" /> : (
        <button type="button" className="btn-icon cq-arrow" aria-label={`Subir ${title}`} aria-disabled={disabled || undefined}
          onClick={() => !disabled && onMove(-1)}><Arrow up /></button>
      )}
      {last ? <span className="cq-updown-gap" /> : (
        <button type="button" className="btn-icon cq-arrow" aria-label={`Descer ${title}`} aria-disabled={disabled || undefined}
          onClick={() => !disabled && onMove(1)}><Arrow /></button>
      )}
    </span>
  )
}

function ItemRow({
  item, nodeId, index, size, busy, phone, canDrag, menuOpen, drop, picked, targets, moveBlock, focusBack, handleRef, onMenu, onEdit,
  onHours, onRemove, onMoveTo, onStep, pointer, onHandleKey,
}) {
  const dropClass = drop ? ` drop-${drop}` : ''
  return (
    <li className={`cq-item${item.locked ? ' locked' : ''}${picked ? ' picked' : ''}${dropClass}`} data-item={item.id}
      data-parent={nodeId}>
      {canDrag && !phone && (
        item.locked ? (
          <span className="cq-lock" title={o.ITEM_LOCKED_MOVE}><LockIcon /></span>
        ) : (
          <Handle label={`Mover ${item.title}`} picked={picked} disabled={busy} handleRef={handleRef} pointer={pointer}
            onKeyDown={onHandleKey} />
        )
      )}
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
        {item.locked && canDrag && <span className="caption muted cq-desk-only cq-lock-note">{o.ITEM_LOCKED_MOVE}</span>}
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
        {menuOpen && (
          <ItemMenu item={item} targets={targets} moveBlock={moveBlock} canOrder={canDrag} first={index === 0}
            last={index === size - 1} onEdit={onEdit} onStep={onStep} onMoveTo={onMoveTo}
            onRemove={onRemove} onClose={onMenu} />
        )}
      </div>
      {phone && (
        item.locked ? <span className="caption muted cq-no-move"><LockIcon /> Não move</span> : (
          <UpDown title={item.title} first={index === 0} last={index === size - 1} disabled={busy} onMove={onStep} />
        )
      )}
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

function Forecast({ summary, before, dragging, order, phone, failed, onRetry }) {
  if (failed) {
    return (
      <p className="caption cq-forecast-failed">
        Não deu para atualizar a previsão. <button type="button" className="btn-text" onClick={onRetry}>Tentar de novo</button>
      </p>
    )
  }
  if (!summary) return <p className="caption muted">Calculando…</p>
  const now = q.finishText(summary.today, summary.projected_finish)
  if (dragging) return <p className="caption cq-drag-hint">{o.DRAG_HINT}</p>
  if (order) {
    const view = o.orderSavedView(order.before, order.now, phone)
    return view.title ? (
      <>
        <p className="caption-upper cq-panel-label cq-order-saved">{view.title}</p>
        <p className="rf-finish-date">{view.change}</p>
        <p className="caption muted">{view.note}</p>
      </>
    ) : <p className="caption cq-order-saved cq-panel-label">{view.change}</p>
  }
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

// Chave do menu ⋯ de um tópico (o menu de item usa o id do item).
const topicKey = (id) => `t:${id}`

function TopicChevron({ phone, up }) {
  if (phone) return <span className="cq-chev" aria-hidden="true">›</span>
  return <Chevron up={up} />
}

// Filtros de trilha. Com um tópico arrastado, as outras trilhas viram alvo (soltar muda a trilha).
function TrackChips({ queue, filter, drag, onFilter }) {
  const draggingNode = drag?.kind === 'node'
  const from = draggingNode ? queue.nodes.find((n) => n.id === drag.id)?.section_id : null
  const all = ['ct-chip cq-chip', !filter && 'on', draggingNode && 'dim'].filter(Boolean).join(' ')
  return (
    <div className="cq-chips">
      <button type="button" className={all} aria-pressed={!filter} onClick={() => onFilter(null)}>Todas</button>
      {queue.sections.map((s, i) => {
        const over = drag?.track === s.id
        const pill = ['ct-chip cq-chip', filter === s.id && 'on', draggingNode && from !== s.id && 'target',
          draggingNode && from === s.id && 'dim', over && 'over'].filter(Boolean).join(' ')
        return (
          <button type="button" key={s.id} aria-pressed={filter === s.id} onClick={() => onFilter(s.id)}
            className={pill} data-track={s.id}>
            <Dot index={i} />{over ? `Soltar na ${s.title}` : s.title}
          </button>
        )
      })}
    </div>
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

function TopicRow({
  node, section, sectionIndex, place, size, expanded, drop, picked, phone, canDrag, busy, renaming, menuOpen,
  handleRef, pointer, onHandleKey, onRename, onCancelRename, onOpen, onStep, onMenu, renderMenu, renderItems,
}) {
  const index = node.place - 1
  const classes = ['cq-node', drop && `drop-${drop}`, picked && 'picked'].filter(Boolean).join(' ')
  return (
    <li className={classes} data-node={node.id}>
      <div className="cq-node-row">
        {canDrag && !phone && (
          <Handle label={`Mover ${node.title}`} picked={picked} disabled={busy} handleRef={handleRef} pointer={pointer}
            onKeyDown={onHandleKey} />
        )}
        {renaming && !phone ? (
          <RenameTopic node={node} onSave={onRename} onCancel={onCancelRename} />
        ) : (
          <button type="button" className="cq-node-head" aria-expanded={phone ? undefined : expanded} onClick={onOpen}>
            <span className="cq-place">{place}</span>
            <span className="cq-node-text">
              <span className="cq-node-title">{node.title}</span>
              <span className="caption muted cq-track"><Dot index={sectionIndex} />{section?.title}</span>
            </span>
            <span className="caption muted cq-size">{q.nodeSizeText(node)}</span>
            <TopicChevron phone={phone} up={expanded} />
          </button>
        )}
        {phone && canDrag && (
          <UpDown title={node.title} first={index === 0} last={index === size - 1} disabled={busy} onMove={onStep} />
        )}
        {!phone && (
          <div className="ct-menu-wrap">
            <button type="button" className={menuOpen ? 'btn-icon ct-icon on' : 'btn-icon ct-icon'}
              aria-label={`Ações do tópico ${node.title}`} aria-expanded={menuOpen} disabled={busy} onClick={onMenu}>⋯</button>
            {menuOpen && renderMenu()}
          </div>
        )}
      </div>
      {expanded && !phone && renderItems()}
    </li>
  )
}

// Página do tópico no celular: nome, lugar na fila, menu ⋯ e a lista de itens.
function TopicPage({ node, view, busy, renaming, menuOpen, onBack, onRename, onCancelRename, onMenu, renderMenu, renderItems }) {
  return (
    <div className="cq-page">
      <button type="button" className="btn-text cq-back" onClick={onBack}>‹ Fila de estudo</button>
      <div className="cq-page-head">
        {renaming ? (
          <RenameTopic node={node} onSave={onRename} onCancel={onCancelRename} />
        ) : (
          <div>
            <h2 className="cq-page-title">{node.title}</h2>
            <p className="caption muted">{o.placeText(view, node)}</p>
          </div>
        )}
        <div className="ct-menu-wrap">
          <button type="button" className="btn-icon cq-arrow" aria-label={`Ações do tópico ${node.title}`}
            aria-expanded={menuOpen} disabled={busy} onClick={onMenu}>⋯</button>
          {menuOpen && renderMenu()}
        </div>
      </div>
      <div className="rf-card">{renderItems()}</div>
    </div>
  )
}

const SAVE_TEXT = { saving: 'Salvando…', saved: '✓ Salvo' }

function LoadNote({ load, onRetry }) {
  if (load === 'ok') return null
  if (load === 'loading') return <p className="caption muted">Carregando a fila…</p>
  return (
    <p className="rf-error" role="alert">
      {load}{' '}
      <button type="button" className="btn-text" onClick={onRetry}>Tentar de novo</button>
    </p>
  )
}

function Failure({ status }) {
  if (status.kind !== 'error') return null
  return (
    <div className="ct-failure" role="alert">
      <span>{status.message}</span>
      {status.retry && <button type="button" className="btn-text" onClick={status.retry}>Tentar de novo</button>}
    </div>
  )
}

// Listas de escolha do celular: o tópico de destino de um item ou a trilha de um tópico.
function MoveSheet({ queue, sheet, onItem, onTrack, onCancel }) {
  if (!queue || !sheet) return null
  if (sheet.kind === 'item') {
    const found = q.findItem(queue, sheet.id)
    if (!found) return null
    return (
      <ChoiceSheet id="cq-mover-item" title={`Mover "${found.item.title}"`}
        text="Escolha o tópico. O item entra no fim dele e leva o progresso junto."
        options={o.itemTargets(queue, found.item.id).map((t) => ({
          id: t.id, title: `${t.place}. ${t.title}`, current: t.current, dot: q.sectionIndex(queue, t.section_id),
        }))}
        onPick={(nodeId) => onItem(found.item.id, nodeId)} onCancel={onCancel} />
    )
  }
  const node = queue.nodes.find((n) => n.id === sheet.id)
  if (!node) return null
  return (
    <ChoiceSheet id="cq-mover-topico" title={`Mover "${node.title}"`}
      text="Escolha a trilha. A posição do tópico na fila não muda."
      options={queue.sections.map((s, i) => ({ id: s.id, title: s.title, current: s.id === node.section_id, dot: i }))}
      onPick={(sid) => onTrack(node.id, sid)} onCancel={onCancel} />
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
  const [orderView, setOrderView] = useState(null) // previsão de antes e a de agora, depois de mudar a ordem
  const [forecastFailed, setForecastFailed] = useState(null) // { forOrder } do último pedido, se ele falhou
  const [filter, setFilter] = useState(null)
  const [open, setOpen] = useState(() => new Set())
  const [edit, setEdit] = useState(null) // { itemId } ou { nodeId } (item novo)
  const [menu, setMenu] = useState(null) // id do item ou `t:${id do tópico}`
  const [renaming, setRenaming] = useState(null)
  const [newTopic, setNewTopic] = useState(false)
  const [dialog, setDialog] = useState(null)
  const [sheet, setSheet] = useState(null) // { kind: 'item' | 'node', id } (celular)
  const [page, setPage] = useState(null) // tópico aberto no celular
  const [status, setStatus] = useState({ kind: 'idle' })
  const [save] = useState(() => q.saveLine(setStatus))
  const [stale] = useState(() => q.staleList(save)) // mudança salva que ainda não está na lista?
  const [drag, setDrag] = useState(null) // mouse: { kind, id, nodeId, over, at, track }
  const [kbd, setKbd] = useState(null) // teclado: { kind, id, nodeId, title, from, index }
  const [announce, setAnnounce] = useState('')
  const phone = usePhone()
  const titleRef = useRef(null)
  const changed = useRef(false)
  const asking = useRef(false) // há uma pergunta aberta
  const focusBack = useRef(null)
  const [leaving, setLeaving] = useState('')
  const [door] = useState(() => q.exitDoor(save, setLeaving))

  const handles = useRef(new Map())
  const hoverTimer = useRef(null)
  const dragRef = useRef(null)
  const saved = useRef(null) // a última fila que o servidor devolveu

  // A previsão é só informativa: sem ela a fila continua funcionando. Se o último pedido falha, a previsão
  // velha sai da tela e o painel diz que não atualizou; a última que chegou fica guardada para o "antes".
  // `forOrder`: a ordem mudou, e o painel mostra a previsão de antes e a de agora.
  const summaryRef = useRef(null)
  const [askForecast] = useState(() => q.latestForecast((s, { keepBefore, forOrder }) => {
    setForecastFailed(s ? null : { forOrder })
    setSummary(s)
    if (!s) return
    const old = summaryRef.current
    const was = old ? q.finishText(old.today, old.projected_finish) : ''
    if (keepBefore && old) setBefore(was)
    summaryRef.current = s
    if (forOrder) setOrderView({ before: was, now: q.finishText(s.today, s.projected_finish) })
  }))
  const refreshSummary = useCallback((keepBefore, forOrder = false) => {
    setForecastFailed(null)
    return askForecast(() => q.limited(api.summary, q.READ_LIMIT_MS), { keepBefore, forOrder })
  }, [askForecast])

  // Chegou uma fila do servidor: ela é a que vale, e a lista não está mais atrasada.
  const receive = useCallback((out) => {
    stale.clear()
    saved.current = out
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
      setOpen((s) => (s.size || !out.nodes.length ? s : new Set([out.nodes[0].id])))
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
  useEffect(() => () => clearTimeout(hoverTimer.current), [])
  // No modo de teclado a linha muda de lugar: o foco volta para a alça dela.
  useEffect(() => {
    if (kbd) handles.current.get(kbd.id)?.focus()
  }, [kbd])
  // Clicar ou tocar fora da alça do que está pego cancela o modo de teclado, como o Esc. O clique segue.
  useEffect(() => {
    if (!kbd) return undefined
    const onDown = (e) => {
      if (!o.outsideHandle(handles.current.get(kbd.id), e.target)) return
      setKbd(null)
      setAnnounce(o.cancelText(kbd.title, kbd.from + 1))
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [kbd])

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
  // `field`: campo de horas da linha, que não desliga o resto da tela. `apply`: mudança de ordem, que a
  // tela já mostra antes da resposta. Se havia horas sendo salvas, ela entra em cima da fila que voltou
  // desse salvamento; se falhar, a tela volta para a última fila do servidor. `readAfter`: mudança de
  // tópico, em que a rota não devolve a fila. A mudança está salva quando ela responde: a função refaz a
  // mudança na fila da tela, e a fila do servidor é lida depois.
  const run = (call, { retry = true, again = null, apply = null, field = false, readAfter = null } = {}) => save(async () => {
    if (apply) setQueue(apply(saved.current))
    try {
      const out = await q.limited(call, q.SAVE_LIMIT_MS)
      receive(readAfter ? readAfter(saved.current) : out)
      if (readAfter) stale.mark()
      changed.current = true
      setOrderView(null)
      return q.savedNow(() => refreshSummary(true, Boolean(apply)))
    } catch (e) {
      const view = q.failureView(e)
      if (view.kind === 'confirm') return { status: { kind: 'idle' }, result: view }
      if (apply) setQueue(saved.current)
      // Sem resposta ou com a fila mudada por outra aba, o que está no servidor pode ser diferente da tela.
      if (view.reload) changed.current = true
      const known = !view.reload || await reloadNow()
      const redo = view.retry && retry ? (again || (() => run(call, { field, readAfter }))) : null
      return { status: { kind: 'error', message: known || e?.status ? view.message : q.SAVE_UNKNOWN, retry: redo }, result: false }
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
  const addTopic = (sectionId, title) => run((signal) => api.addNode(sectionId, title, signal), {
    retry: false, readAfter: (list) => list, // o tópico novo só aparece quando a fila chega
  }).then((r) => r === true)

  // ---------------------------------------------------------------- ordem (PR 2)

  // `apply` recebe uma fila e devolve a fila na ordem nova.
  const saveOrder = (apply, call, readAfter = null) => {
    setQueue(apply)
    return run(call, { apply, readAfter, again: () => saveOrder(apply, call, readAfter) })
  }

  // Depois de mover pelo menu, a linha remonta (ou troca de tópico) e o foco se perderia: volta para a alça.
  const focusHandle = (id) => requestAnimationFrame(() => handles.current.get(id)?.focus())

  const moveNode = (nodeId, index) => {
    setMenu(null)
    if (o.nodeIndex(queue, nodeId) === index) return Promise.resolve(true)
    focusHandle(nodeId)
    return saveOrder((list) => o.moveNodeLocal(list, nodeId, index), (signal) => api.moveNode(nodeId, index, signal))
  }

  const moveItem = (itemId, nodeId, index = null) => {
    setMenu(null)
    setSheet(null)
    const apply = (list) => o.moveItemLocal(list, itemId, nodeId, index)
    if (apply(queue) === queue) return Promise.resolve(false)
    if (index === null) setOpen((s) => new Set(s).add(nodeId))
    focusHandle(itemId)
    return saveOrder(apply, (signal) => api.moveItem(itemId, nodeId, index, signal))
  }

  const moveTrack = (nodeId, sectionId) => {
    setMenu(null)
    setSheet(null)
    const apply = (list) => o.moveTrackLocal(list, nodeId, sectionId)
    return saveOrder(apply, (signal) => api.editNode(nodeId, { section_id: sectionId }, signal), apply)
  }

  const renameTopic = (node, title) => {
    setRenaming(null)
    if (title === node.title) return Promise.resolve(true)
    return run((signal) => api.editNode(node.id, { title }, signal), {
      readAfter: (list) => o.renameTopicLocal(list, node.id, title),
    })
  }

  const removeTopic = (node) => {
    setMenu(null)
    const view = { ...removeDialog({ node: o.topicRemoveShape(node) }), danger: true }
    return ask(view, (signal) => api.deleteNode(node.id, signal), {
      readAfter: (list) => o.removeTopicLocal(list, node.id),
    }).then((ok) => {
      if (ok && page === node.id) setPage(null)
      return ok
    })
  }

  // Mouse: eventos de ponteiro na alça (com captura). Depois de 5 px vira arraste; a cada movimento,
  // o elemento sob o ponteiro diz o alvo (linha de tópico, linha de item ou trilha). Soltar salva.
  const pointer = (what) => ({
    onPointerDown: (e) => {
      if (e.button !== 0 || busy || kbd) return
      e.currentTarget.setPointerCapture?.(e.pointerId)
      dragRef.current = { what, x: e.clientX, y: e.clientY, active: false, target: null }
    },
    onPointerMove: (e) => {
      const d = dragRef.current
      if (!d) return
      if (!d.active) {
        if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) < DRAG_START_PX) return
        d.active = true
        setMenu(null)
      }
      e.preventDefault()
      autoScroll(e.clientY)
      const target = o.dropTarget(queue, d.what, document.elementFromPoint(e.clientX, e.clientY), e.clientY)
      const into = target?.at === 'into' ? target.over : null
      if (into !== (d.target?.at === 'into' ? d.target.over : null)) {
        clearTimeout(hoverTimer.current)
        // Item sobre outro tópico: contorno escuro e, depois de meio segundo, o tópico abre.
        if (into) hoverTimer.current = setTimeout(() => setOpen((s) => new Set(s).add(into)), OPEN_ON_HOVER_MS)
      }
      d.target = target
      setDrag({ ...d.what, ...target })
    },
    onPointerUp: () => {
      const d = dragRef.current
      endDrag()
      if (d?.active && d.target) void drop(d.what, d.target)
    },
    onPointerCancel: endDrag,
    onLostPointerCapture: () => {
      if (dragRef.current?.active) endDrag()
    },
  })

  function endDrag() {
    clearTimeout(hoverTimer.current)
    dragRef.current = null
    setDrag(null)
  }

  const drop = (what, target) => {
    if (target.track) return moveTrack(what.id, target.track)
    if (what.kind === 'node') {
      const to = o.dropIndex(o.nodeIndex(queue, what.id), o.nodeIndex(queue, target.over), target.at === 'after')
      return moveNode(what.id, to)
    }
    if (target.at === 'into') return moveItem(what.id, target.over)
    const node = queue.nodes.find((n) => n.id === target.node)
    const over = node.items.findIndex((i) => i.id === target.over)
    if (target.node !== what.nodeId) return moveItem(what.id, target.node, over + (target.at === 'after' ? 1 : 0))
    const from = node.items.findIndex((i) => i.id === what.id)
    const to = o.dropIndex(from, over, target.at === 'after')
    return to === from ? Promise.resolve(true) : moveItem(what.id, target.node, to)
  }

  // Esc durante o arraste com o mouse cancela sem fechar a tela.
  const mouseDragging = Boolean(drag)
  useEffect(() => {
    if (!mouseDragging) return undefined
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      endDrag()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [mouseDragging])

  // Teclado: Espaço ou Enter pega; setas, Home e End movem; Espaço ou Enter solta; Esc ou Tab cancela.
  const keyDrag = (e, what, list) => {
    const size = list.length
    if (!kbd || kbd.id !== what.id) {
      if ((e.key !== ' ' && e.key !== 'Enter') || busy) return
      e.preventDefault()
      const from = list.findIndex((x) => x.id === what.id)
      setKbd({ ...what, from, index: from })
      setAnnounce(o.pickText(what.title, from + 1, size))
      return
    }
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
      }
      setKbd(null)
      setAnnounce(o.cancelText(what.title, kbd.from + 1))
      return
    }
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      const k = kbd
      setKbd(null)
      setAnnounce(o.dropText(what.title, k.index + 1, size))
      if (k.index === k.from) return
      if (k.kind === 'node') void moveNode(k.id, k.index)
      else void moveItem(k.id, k.nodeId, k.index)
      return
    }
    const to = o.keyTarget(kbd.index, e.key, size)
    if (to === null) return
    e.preventDefault()
    if (to !== kbd.index) {
      setKbd({ ...kbd, index: to })
      setAnnounce(o.overText(what.title, to + 1, size))
    }
  }

  const toggle = (id) => setOpen((s) => {
    const next = new Set(s)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const toggleMenu = (key) => setMenu(menu === key ? null : key)
  const busy = status.kind === 'saving' && !status.field
  const canDrag = !filter
  const dragging = Boolean(drag || kbd)

  // Teclado: a fila mostra a ordem que vai ficar. Mouse: a linha escura marca o lugar e os números
  // mostram a ordem nova; as linhas não andam debaixo do ponteiro.
  const { view, places } = o.preview(queue, kbd, drag)
  const nodes = view ? q.visibleNodes(view, filter) : []
  const editing = edit?.itemId ? q.findItem(queue, edit.itemId) : null
  const pageNode = phone && page ? view?.nodes.find((n) => n.id === page) : null

  const topicMenu = (n) => (
    <TopicMenu node={n} sections={queue.sections} phone={phone} canOrder={canDrag}
      first={o.nodeIndex(queue, n.id) === 0} last={o.nodeIndex(queue, n.id) === queue.nodes.length - 1}
      onStep={(dir) => moveNode(n.id, o.nodeIndex(queue, n.id) + dir)}
      onRename={() => { setMenu(null); setRenaming(n.id) }}
      onTrack={(sid) => moveTrack(n.id, sid)}
      onPickTrack={() => { setMenu(null); setSheet({ kind: 'node', id: n.id }) }}
      onStart={() => moveNode(n.id, 0)} onEnd={() => moveNode(n.id, queue.nodes.length - 1)}
      onRemove={() => removeTopic(n)} onClose={() => setMenu(null)} />
  )

  const itemList = (n) => (
    <ul className="cq-items">
      {n.items.map((it, index) => (
        edit?.itemId === it.id && editing ? (
          <li key={it.id} className="cq-item editing">
            <ItemForm id={`cq-item-${it.id}`} heading={it.locked ? 'Editar nome e link' : 'Editar item'}
              item={it} submit="Salvar"
              initial={{ title: it.title, hours: q.hoursInput(it.hours), url: it.url || '' }}
              onSubmit={(form) => saveItem(it, form)} onCancel={() => setEdit(null)}
              onRemove={() => removeItem(it)}
              onMove={() => { setEdit(null); setSheet({ kind: 'item', id: it.id }) }}
              moveBlock={o.itemMoveBlock(queue, it.id)} />
          </li>
        ) : (
          <ItemRow key={it.id} item={it} nodeId={n.id} index={index} size={n.items.length} busy={busy} phone={phone}
            canDrag={canDrag} menuOpen={menu === it.id}
            drop={o.itemDrop(drag, it.id)} picked={o.isPicked(kbd, drag, 'item', it.id)} focusBack={focusBack}
            targets={menu === it.id ? o.itemTargets(queue, it.id) : []} moveBlock={o.itemMoveBlock(queue, it.id)}
            handleRef={(el) => (el ? handles.current.set(it.id, el) : handles.current.delete(it.id))}
            onMenu={() => toggleMenu(it.id)}
            onEdit={() => { setMenu(null); setEdit({ itemId: it.id }) }}
            onHours={(h) => saveHours(it, h)} onRemove={() => removeItem(it)}
            onMoveTo={(nodeId) => moveItem(it.id, nodeId)}
            onStep={(dir) => moveItem(it.id, n.id, index + dir)}
            pointer={pointer({ kind: 'item', id: it.id, nodeId: n.id, title: it.title, single: n.items.length === 1 })}
            onHandleKey={(e) => keyDrag(e, { kind: 'item', id: it.id, nodeId: n.id, title: it.title }, n.items)} />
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
  )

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
              Os tópicos na ordem de estudo, com os itens de cada um. Arraste para mudar a ordem; mude nomes, horas e
              links. Cada mudança é salva na hora.
            </p>
          </div>
          <div className="cq-top-actions">
            <span className="caption cq-saved" aria-live="polite">{SAVE_TEXT[status.kind]}</span>
            <button type="button" className="btn btn-outline" disabled={leaving === 'waiting' || leaving === 'slow'} onClick={close}>Voltar para Editar roadmap</button>
          </div>
        </div>

        <p className="cq-sr" id="cq-key-hint">{o.KEY_HINT}</p>
        <p className="cq-sr" aria-live="assertive">{announce}</p>

        <LoadNote load={load} onRetry={reload} />

        {queue && (
          <div className="rf-grid cq-grid">
            <div className="rf-main">
              {leaving !== 'failed' && <Failure status={status} />}

              {pageNode ? (
                <TopicPage node={pageNode} view={view} busy={busy} renaming={renaming === pageNode.id}
                  menuOpen={menu === topicKey(pageNode.id)} onBack={() => setPage(null)}
                  onRename={(t) => renameTopic(pageNode, t)} onCancelRename={() => setRenaming(null)}
                  onMenu={() => toggleMenu(topicKey(pageNode.id))} renderMenu={() => topicMenu(pageNode)}
                  renderItems={() => itemList(pageNode)} />
              ) : (
                <>
                  <div className="cq-filters">
                    <TrackChips queue={queue} filter={filter} drag={drag} onFilter={setFilter} />
                    <span className="caption muted">{q.totalsText(nodes)}</span>
                  </div>
                  {filter && <p className="caption muted cq-filter-note">Com uma trilha escolhida, a ordem não muda por aqui. Volte para Todas para mudar a ordem.</p>}

                  <ol className="rf-card cq-list" aria-label="Fila de estudo">
                    {nodes.map((n) => (
                      <TopicRow key={n.id} node={n} section={queue.sections[q.sectionIndex(queue, n.section_id)]}
                        sectionIndex={q.sectionIndex(queue, n.section_id)} place={places?.get(n.id) ?? n.place}
                        size={queue.nodes.length} expanded={open.has(n.id)} drop={o.nodeDrop(drag, n.id)}
                        picked={o.isPicked(kbd, drag, 'node', n.id)} phone={phone} canDrag={canDrag} busy={busy}
                        renaming={renaming === n.id} menuOpen={menu === topicKey(n.id)}
                        handleRef={(el) => (el ? handles.current.set(n.id, el) : handles.current.delete(n.id))}
                        pointer={pointer({ kind: 'node', id: n.id, title: n.title })}
                        onHandleKey={(e) => keyDrag(e, { kind: 'node', id: n.id, title: n.title }, queue.nodes)}
                        onRename={(t) => renameTopic(n, t)} onCancelRename={() => setRenaming(null)}
                        onOpen={() => (phone ? setPage(n.id) : toggle(n.id))}
                        onStep={(dir) => moveNode(n.id, n.place - 1 + dir)}
                        onMenu={() => toggleMenu(topicKey(n.id))} renderMenu={() => topicMenu(n)}
                        renderItems={() => itemList(n)} />
                    ))}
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
                </>
              )}
              <p className="caption muted">
                Item novo nasce com 1 h e sem link. Horas de 0,5 a 99, de meia em meia hora. Item com sessão aberta no timer
                fica com as horas e o lugar travados até a sessão acabar; o resto da fila passa por ele.
              </p>
            </div>

            <aside className="card rf-preview cq-panel" aria-live="polite">
              <div className="cq-panel-head">
                <p className="caption-upper">Como vai ficar</p>
                {status.kind === 'saved' && !orderView && <span className="caption ct-saved">✓ Salvo</span>}
              </div>
              <Forecast summary={summary} before={before} dragging={dragging} phone={phone}
                order={status.kind === 'saved' ? orderView : null} failed={forecastFailed}
                onRetry={() => refreshSummary(true, forecastFailed.forOrder)} />
              <p className="caption muted cq-desk-only">No ritmo das metas diárias, com as horas de cada item.</p>
            </aside>
          </div>
        )}
      </div>
      <MoveSheet queue={queue} sheet={sheet} onItem={moveItem} onTrack={moveTrack} onCancel={() => setSheet(null)} />
      {dialog && <Dialog view={dialog.view} opener={dialog.opener} onConfirm={dialog.onConfirm} onCancel={dialog.onCancel} />}
    </section>
  )
  return <DraftContext value={door.draft}>{screen}</DraftContext>
}
