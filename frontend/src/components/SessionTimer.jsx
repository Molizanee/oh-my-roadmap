import { useCallback, useEffect, useRef, useState } from 'react'
import { api, fmtMin } from '../api.js'
import { notify, startAlarm, unlockAudio } from '../alarm.js'
import {
  clock, elapsed, finish, finishAndSave, isExpired, leftAfterText, legend, pause, pausedFor, remaining, resume, wholeMinutes,
} from '../timer.js'

// Tela da sessão com timer (MOL-87, Paper "Sessão: timer rodando", "pausada" e "sem permissão de notificação").
// O fim do tempo grava a sessão e toca o alarme. A tela completa de "tempo esgotado" (+10 min, Marcar como
// feito, brilho) é do MOL-88: aqui o fim mostra 00:00, os minutos salvos, "Parar alarme" e "Voltar para hoje".

const RING_MS = 60000

function PauseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="3.5" y="2.5" width="3" height="11" rx="1" fill="#FFFFFF" />
      <rect x="9.5" y="2.5" width="3" height="11" rx="1" fill="#FFFFFF" />
    </svg>
  )
}

function PlayIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.5 2.8v10.4a.6.6 0 0 0 .9.5l8.4-5.2a.6.6 0 0 0 0-1L5.4 2.3a.6.6 0 0 0-.9.5Z" fill="#FFFFFF" />
    </svg>
  )
}

function BellIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 2.5c-2.2 0-4 1.8-4 4v2.8L2.8 11.5h10.4L12 9.3V6.5c0-2.2-1.8-4-4-4Z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M6.5 13.2c.3.6.9 1 1.5 1s1.2-.4 1.5-1" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}

function BellOffIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 9.3V6.5c0-.6.1-1.2.4-1.7M5.6 3.3A4 4 0 0 1 12 6.5v2.8l.6 1.1M11.2 11.5H2.8L4 9.3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6.5 13.2c.3.6.9 1 1.5 1s1.2-.4 1.5-1" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M2.5 2.5l11 11" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}

function PausedIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M6.5 5.6v4.8M9.5 5.6v4.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}

const NOTIFY_TEXT = {
  denied: 'As notificações deste site estão bloqueadas. Para liberar, clique no cadeado ao lado do endereço e permita Notificações.',
  unsupported: 'Este navegador não mostra notificações neste endereço.',
  default: 'Sem permissão de notificação, o navegador não avisa em segundo plano.',
}

/** Aviso do alarme enquanto a sessão roda: depende da permissão de notificação. */
function AlarmNotice({ state, onAllow }) {
  if (state === 'granted') {
    return <p className="session-hint"><BellIcon />O alarme toca no fim, mesmo com a aba em segundo plano</p>
  }
  return (
    <div className="session-notice" role="status">
      <BellOffIcon />
      <div className="session-notice-text">
        <strong>O alarme só toca com esta aba aberta</strong>
        <span>{NOTIFY_TEXT[state]}</span>
      </div>
      {state === 'default' && (
        <button type="button" className="btn-text session-notice-link" onClick={onAllow}>Permitir notificações</button>
      )}
    </div>
  )
}

function Flame() {
  return (
    <svg width="14" height="18" viewBox="0 0 50 60" aria-hidden="true">
      <path d="M25 3C27 15 40 22 40 37C40 49 33 57 25 57C17 57 10 49 10 38C10 30 14 25 18 21C18 28 21 32 24 33C21 22 23 12 25 3Z" fill="var(--color-orb-peach)" stroke="var(--color-ink)" strokeWidth="3" strokeLinejoin="round" />
    </svg>
  )
}

function ShieldIcon() {
  return (
    <svg width="12" height="14" viewBox="0 0 10 12" aria-hidden="true">
      <path d="M5 0.8L9 2.4V5.6C9 8.3 7.3 10.2 5 11.2C2.7 10.2 1 8.3 1 5.6V2.4L5 0.8Z" fill="var(--color-orb-peach)" stroke="var(--color-ink)" strokeWidth="0.9" strokeLinejoin="round" />
    </svg>
  )
}

function goalText(today) {
  if (!today) return null
  if (!today.goal_min) return <>Hoje: <strong>{today.studied_min} min</strong> · {today.label || 'sem meta'}</>
  const items = today.items_count ?? today.items?.length ?? 0
  return (
    <>
      Hoje: <strong>{today.studied_min} de {today.goal_min} min</strong>
      {today.label ? ` · ${today.label}` : ''} · Meta {fmtMin(today.goal_min)}, {items} {items === 1 ? 'item' : 'itens'}
    </>
  )
}

/** Rodapé: meta de hoje, dias seguidos e shields (dados reais de /api/agenda e /api/streak). */
function SessionFooter({ today, streak }) {
  const pct = today?.goal_min ? Math.min(1, today.studied_min / today.goal_min) : 0
  const every = streak?.shield_every || 3
  return (
    <footer className="session-footer">
      <div className="session-footer-goal">
        <span>{goalText(today)}</span>
        {today?.goal_min > 0 && (
          <span className="session-footer-bar" aria-hidden="true"><span style={{ width: `${pct * 100}%` }} /></span>
        )}
      </div>
      {streak && (
        <div className="session-footer-streak">
          <Flame />
          <strong>{streak.current} {streak.current === 1 ? 'dia seguido' : 'dias seguidos'}</strong>
          <ShieldIcon />
          <span>
            {streak.shields} {streak.shields === 1 ? 'shield' : 'shields'} · {streak.progress_to_next} de {every} metas para o próximo
          </span>
        </div>
      )}
    </footer>
  )
}

export default function SessionTimer({ timer, onChange, onClose, onSaved, today, streak, notifyState, onAllowNotify }) {
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ringing, setRinging] = useState(false)
  const timerRef = useRef(timer)
  const handlers = useRef({ onChange, onClose, onSaved })
  const closing = useRef(false)
  const stopAlarm = useRef(null)
  timerRef.current = timer
  handlers.current = { onChange, onClose, onSaved }

  const silence = useCallback(() => {
    stopAlarm.current?.()
    stopAlarm.current = null
    setRinging(false)
  }, [])

  // Encerra e grava. alarm: o tempo acabou com a página aberta (toca o alarme e mostra a notificação).
  // early: "Encerrar sessão" antes do fim (volta para o card depois de gravar).
  const complete = useCallback(async ({ alarm = false, early = false } = {}) => {
    if (closing.current) return
    closing.current = true
    const t = timerRef.current
    const at = Date.now()
    const h = handlers.current
    if (alarm) {
      stopAlarm.current = startAlarm()
      setRinging(true)
      setTimeout(() => setRinging(false), RING_MS)
      // Com a aba visível, a tela já avisa: a notificação do sistema é só para a aba em segundo plano.
      if (document.hidden) notify('Tempo esgotado', `${t.title} · ${wholeMinutes(t, at)} min salvos`)
    }
    setBusy(true)
    setError('')
    try {
      const done = await finishAndSave(t, at, {
        storage: globalThis.localStorage, post: api.addSession, locks: globalThis.navigator?.locks,
      })
      if (!done) {
        h.onClose() // outra aba já fechou esta sessão
        return
      }
      h.onSaved()
      if (early) h.onClose()
      else h.onChange(done)
    } catch (e) {
      // O timer fica encerrado e não gravado: a tela mostra o erro, "Tentar de novo" grava os mesmos minutos.
      setError(e.message || 'Erro ao salvar')
      closing.current = false
      h.onChange(t.phase === 'finished' ? t : finish(t, at))
    } finally {
      setBusy(false)
    }
  }, [])

  // Ao abrir (ou recarregar): sessão que acabou com a página fechada é gravada sem alarme.
  useEffect(() => {
    const t = timerRef.current
    if ((t.phase === 'finished' && !t.saved) || isExpired(t, Date.now())) complete()
  }, [complete])

  // Relógio da tela. Em aba de segundo plano o navegador atrasa este intervalo, mas o tempo vem de Date.now().
  useEffect(() => {
    if (timer.phase === 'finished') return undefined
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [timer.phase])

  // Fim do tempo: um setTimeout só, criado ao começar ou continuar (não fica em cadeia, então o navegador
  // não o empurra para a fila de 1 min das abas em segundo plano).
  useEffect(() => {
    if (timer.phase !== 'running') return undefined
    const id = setTimeout(() => complete({ alarm: true }), remaining(timer, Date.now()))
    return () => clearTimeout(id)
  }, [timer, complete])

  // Voltar para a aba: atualiza o relógio e fecha a sessão se o tempo já acabou.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      setNow(Date.now())
      if (isExpired(timerRef.current, Date.now())) complete({ alarm: true })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [complete])

  useEffect(() => () => stopAlarm.current?.(), [])

  const finished = timer.phase === 'finished'
  const paused = timer.phase === 'paused'
  const done = elapsed(timer, now)
  const pct = timer.durationMs ? done / timer.durationMs : 0
  const leftAfter = leftAfterText(timer)

  // Voltar para hoje (sessão gravada) e Descartar sessão (gravação falhou) fecham o timer do mesmo jeito.
  const close = () => {
    silence()
    onClose()
  }

  let hint
  if (finished && busy) hint = <p className="session-hint">Salvando a sessão…</p>
  else if (error) {
    hint = (
      <div className="session-notice error" role="alert">
        <div className="session-notice-text">
          <strong>Não deu para salvar a sessão</strong>
          <span>{error}</span>
        </div>
        <button type="button" className="btn-text session-notice-link" onClick={() => complete()}>Tentar de novo</button>
        <button type="button" className="btn-text session-notice-link" onClick={close}>Descartar sessão</button>
      </div>
    )
  } else if (finished) {
    const saved = `${timer.savedMinutes} min salvos`
    hint = <p className="session-hint" role="status"><BellIcon />{ringing ? `Alarme tocando · ${saved}` : saved}</p>
  } else if (paused) {
    hint = (
      <p className="session-hint">
        <PausedIcon />
        Pausada há {clock(pausedFor(timer, now))}. O tempo pausado não conta. Encerrar agora soma {wholeMinutes(timer, now)} min.
      </p>
    )
  } else {
    hint = <AlarmNotice state={notifyState} onAllow={onAllowNotify} />
  }

  let buttons
  if (finished) {
    buttons = (
      <>
        {ringing && (
          <button type="button" className="btn btn-primary session-btn" onClick={silence}><BellOffIcon size={16} />Parar alarme</button>
        )}
        <button type="button" className={`btn ${ringing ? 'btn-outline' : 'btn-primary'} session-btn`} onClick={close} disabled={busy || !!error}>
          Voltar para hoje
        </button>
      </>
    )
  } else {
    buttons = (
      <>
        {paused ? (
          <button type="button" className="btn btn-primary session-btn" onClick={() => onChange(resume(timer, Date.now()))} disabled={busy}>
            <PlayIcon />Continuar
          </button>
        ) : (
          <button type="button" className="btn btn-primary session-btn" onClick={() => onChange(pause(timer, Date.now()))} disabled={busy}>
            <PauseIcon />Pausar
          </button>
        )}
        <button type="button" className="btn btn-outline session-btn" onClick={() => complete({ early: true })} disabled={busy}>
          Encerrar sessão
        </button>
      </>
    )
  }

  return (
    <div className={`session-screen${paused ? ' paused' : ''}`} onPointerDown={unlockAudio}>
      <section className="session-body" aria-label="Sessão de estudo">
        <div className="session-head">
          <span className="session-legend">{legend(timer)}</span>
          <h1 className="session-title">{timer.title}</h1>
          {leftAfter && <span className="session-left">{leftAfter}</span>}
        </div>
        <div className="session-timer">
          <p className="session-clock" aria-live="off">{clock(remaining(timer, now), true)}</p>
          <div className="session-bar" role="progressbar" aria-label="Tempo da sessão"
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)}>
            <span style={{ width: `${pct * 100}%` }} />
          </div>
          <div className="session-caption">
            <span>{clock(done)} feitos</span>
            <span className="muted">de {clock(timer.durationMs)} desta sessão</span>
          </div>
        </div>
        <div className="session-actions">
          <div className="session-buttons">{buttons}</div>
          {hint}
        </div>
      </section>
      <SessionFooter today={today} streak={streak} />
    </div>
  )
}
