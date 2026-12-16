import { useEffect, useId, useRef, useState } from 'react'
import { fmtMin } from '../api.js'
import {
  FREE_MAX, effectiveMinutes, footerText, loadChoice, parseMinutes, saveChoice, sessionOptions, triggerText,
} from '../sessionChoice.js'
import './DurationPicker.css'

// "Sessão de N min" antes de começar (#50, Paper "Duração da sessão: estados" e "#50 · Duração antes de
// começar: celular"). Muda só a próxima sessão; o padrão do roadmap continua o mesmo. No computador abre
// uma lista sob o botão; no celular, uma folha que sobe de baixo. "Usar N min" só confirma a escolha: a
// sessão começa no botão do card.

function storage() {
  return globalThis.localStorage
}

/** Escolha da próxima sessão de um item, guardada até a sessão começar (recarregar não perde). */
export function useSessionChoice(itemId) {
  const [state, setState] = useState(() => ({ itemId, minutes: loadChoice(storage(), itemId) }))
  const minutes = state.itemId === itemId ? state.minutes : loadChoice(storage(), itemId)
  const set = (m) => {
    saveChoice(storage(), itemId, m)
    setState({ itemId, minutes: m })
  }
  return [minutes, set]
}

function Chevron() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function Check() {
  return (
    <svg className="dur-check" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path d="M3 7.5l2.5 2.5L11 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const DRAG_CLOSE_PX = 60

function Sheet({ item, defaultMin, opts, minutes, onUse, onCancel }) {
  const name = useId()
  const inRows = opts.rows.some((r) => !r.disabled && r.minutes === minutes)
  const [pending, setPending] = useState(inRows ? minutes : 'other')
  const [other, setOther] = useState(inRows ? '' : String(minutes))
  const dragFrom = useRef(null)
  const pop = useRef(null)
  const otherInput = useRef(null)

  // Ao abrir: o foco vai para a opção marcada (ou para o campo de "Outro").
  useEffect(() => {
    const box = pop.current
    const target = box?.querySelector('input[type="radio"]:checked:not([value="other"])') || otherInput.current
    target?.focus()
  }, [])

  const parsed = pending === 'other' ? parseMinutes(other, opts.max) : { minutes: pending }
  const error = pending === 'other' && other.trim() !== '' ? parsed.error : ''
  const ok = parsed.minutes !== undefined
  const hint = opts.max < FREE_MAX ? `Neste item, de 5 a ${opts.max} min.` : 'De 5 a 180 min.'
  const left = Number.isFinite(item.left_min) ? item.left_min : null
  const facts = [item.estimate_min ? `item de ${fmtMin(item.estimate_min)}` : '', left === null ? '' : `faltam ${fmtMin(left)}`]
    .filter(Boolean).join(', ')
  const sub = facts ? `${item.title} · ${facts}.` : `${item.title}.`

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onCancel()
    }
    if (e.key === 'Enter' && ok && e.target.tagName === 'INPUT') {
      e.preventDefault()
      onUse(parsed.minutes)
    }
  }
  const onTouchStart = (e) => {
    dragFrom.current = e.touches[0]?.clientY ?? null
  }
  const onTouchEnd = (e) => {
    const end = e.changedTouches[0]?.clientY
    if (dragFrom.current !== null && end - dragFrom.current > DRAG_CLOSE_PX) onCancel()
    dragFrom.current = null
  }

  return (
    <>
      <div className="dur-backdrop" aria-hidden="true" onClick={onCancel} />
      <dialog className="dur-pop" open ref={pop} aria-label="Duração desta sessão" onKeyDown={onKeyDown}>
        <div className="dur-head" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <span className="dur-grab" aria-hidden="true" />
          <strong className="dur-title">Duração desta sessão</strong>
          <span className="dur-sub">{sub}</span>
        </div>
        <div className="dur-list" role="radiogroup" aria-label="Duração desta sessão">
          {opts.rows.map((r) => {
            const checked = pending === r.minutes
            return (
              <label key={r.minutes} className={`dur-row${checked ? ' checked' : ''}${r.disabled ? ' disabled' : ''}`}>
                <input type="radio" name={name} value={r.minutes} checked={checked} disabled={r.disabled}
                  onChange={() => setPending(r.minutes)} />
                <span className="dur-label">{r.label}</span>
                {r.isDefault && <span className="dur-tag">padrão</span>}
                {checked && <Check />}
              </label>
            )
          })}
          <label className={`dur-row dur-other${pending === 'other' ? ' checked' : ''}`}>
            <input type="radio" name={name} value="other" checked={pending === 'other'}
              onChange={() => {
                setPending('other')
                otherInput.current?.focus()
              }} />
            <span className="dur-label">Outro</span>
            <span className="dur-range">{`de 5 a ${opts.max} min`}</span>
            <span className={`dur-field${error ? ' invalid' : ''}`}>
              <input ref={otherInput} className="dur-input" type="text" inputMode="numeric" pattern="[0-9]*" maxLength={4}
                value={other} aria-label="Outro valor, em minutos" aria-invalid={Boolean(error)}
                onFocus={() => setPending('other')} onChange={(e) => setOther(e.target.value)} />
              <span className="dur-suffix" aria-hidden="true">min</span>
            </span>
          </label>
          {pending === 'other' && (
            <p className={`dur-hint${error ? ' error' : ''}`} role={error ? 'alert' : undefined}>{error || hint}</p>
          )}
        </div>
        <p className="dur-foot">{footerText(defaultMin)}</p>
        <div className="dur-actions">
          <button type="button" className="btn btn-outline dur-btn" onClick={onCancel}>Cancelar</button>
          <button type="button" className="btn btn-primary dur-btn" disabled={!ok} onClick={() => onUse(parsed.minutes)}>
            {ok ? `Usar ${parsed.minutes} min` : 'Usar'}
          </button>
        </div>
      </dialog>
    </>
  )
}

/**
 * Botão "Sessão de N min" e a escolha. `value`: a escolha salva (ou null, o padrão). `onChange(minutes)`.
 * Item com menos de 5 min por fazer: sem escolha, só o texto.
 */
export default function DurationPicker({ item, defaultMin, value, onChange }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef(null)
  const opts = sessionOptions(defaultMin, item.left_min)
  const minutes = effectiveMinutes(value, defaultMin, item.left_min)

  if (opts.fixed !== null) {
    return <span className="today-hint">Sessão de {opts.fixed} min. É o que falta no item.</span>
  }
  const capped = minutes === opts.max && opts.rows.some((r) => r.disabled)
  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }
  return (
    <div className="dur">
      <button type="button" ref={trigger} className="dur-trigger" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen((o) => !o)}>
        {triggerText(minutes)}
        <Chevron />
      </button>
      {capped && <span className="dur-note">É o que falta no item.</span>}
      {open && (
        <Sheet item={item} defaultMin={defaultMin} opts={opts} minutes={minutes}
          onCancel={close}
          onUse={(m) => {
            onChange(m)
            close()
          }} />
      )}
    </div>
  )
}
