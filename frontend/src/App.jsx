import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import { toggleStatus } from './status.js'
import Hero from './components/Hero.jsx'
import Roadmap from './components/Roadmap.jsx'
import Timeline from './components/Timeline.jsx'
import NodeDrawer from './components/NodeDrawer.jsx'
import SessionModal from './components/SessionModal.jsx'
import CalendarStrip from './components/CalendarStrip.jsx'
import RoadmapForm from './components/RoadmapForm.jsx'
import TodayCard from './components/TodayCard.jsx'
import SessionTimer from './components/SessionTimer.jsx'
import { unlockAudio } from './alarm.js'
import { AGENDA_DAYS, addDays, localIso } from './today.js'
import {
  STORAGE_KEY, createTimer, extend, loadTimer, notificationState, positionInToday, saveTimer, sessionLength, zonedIso,
} from './timer.js'

const NOTIFY_ASKED_KEY = 'omr.notify-asked'

// O pedido de permissão de notificação sai uma vez só, no primeiro "Começar sessão" (MOL-87).
function askedBefore() {
  try {
    return localStorage.getItem(NOTIFY_ASKED_KEY) === '1'
  } catch {
    return false
  }
}

function markAsked() {
  try {
    localStorage.setItem(NOTIFY_ASKED_KEY, '1')
  } catch {
    // Sem localStorage: o navegador pode perguntar de novo na próxima sessão, sem outro efeito.
  }
}

async function requestNotify() {
  try {
    await window.Notification.requestPermission()
  } catch {
    // Navegador antigo ou pedido recusado pelo navegador: o estado abaixo mostra o aviso certo.
  }
  return notificationState(window)
}

export default function App() {
  const [roadmap, setRoadmap] = useState(null)
  const [summary, setSummary] = useState(null)
  const [streak, setStreak] = useState(null)
  const [calendar, setCalendar] = useState(null)
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState('')
  const [openNodeId, setOpenNodeId] = useState(null)
  const [session, setSession] = useState(null) // { day, nodeId } quando o modal de registro manual está aberto
  const [agenda, setAgenda] = useState(null)
  const [agendaError, setAgendaError] = useState('')
  // Timer da sessão (MOL-87): um só, ligado a um item, guardado no localStorage para sobreviver à recarga.
  const [timer, setTimer] = useState(() => loadTimer(localStorage))
  const timerRef = useRef(timer)
  const [notify, setNotify] = useState(() => notificationState(window))

  const changeTimer = useCallback((t) => {
    timerRef.current = t
    saveTimer(localStorage, t)
    setTimer(t)
  }, [])
  // Fechar a sessão (Voltar para hoje, Marcar como feito, Encerrar sessão) leva ao card "Estudo de hoje".
  const backToToday = useRef(false)
  const closeTimer = useCallback(() => {
    backToToday.current = true
    changeTimer(null)
  }, [changeTimer])
  useEffect(() => {
    if (timer || !backToToday.current) return
    backToToday.current = false
    document.getElementById('hoje')?.scrollIntoView({ block: 'start' })
  }, [timer])

  // Outra aba começou, pausou ou fechou a sessão: esta aba acompanha.
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== STORAGE_KEY && e.key !== null) return
      const t = loadTimer(localStorage)
      timerRef.current = t
      setTimer(t)
    }
    const onFocus = () => setNotify(notificationState(window))
    window.addEventListener('storage', onStorage)
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  // A agenda tem carga e erro próprios: se ela falhar, só o card "Estudo de hoje" mostra o erro.
  const loadAgenda = useCallback(async () => {
    try {
      setAgenda(await api.agenda(addDays(localIso(), AGENDA_DAYS)))
      setAgendaError('')
    } catch (e) {
      setAgendaError(e.message)
    }
  }, [])

  const retryAgenda = () => {
    setAgenda(null)
    setAgendaError('')
    return loadAgenda()
  }

  const loadMain = useCallback(async () => {
    try {
      const [r, s, c, p, st] = await Promise.all([
        api.roadmap(), api.summary(), api.calendar(), api.plan(), api.streak(),
      ])
      setRoadmap(r)
      setSummary(s)
      setStreak(st)
      setCalendar(c)
      setPlan(p)
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }, [])

  const reload = useCallback(() => Promise.all([loadMain(), loadAgenda()]), [loadMain, loadAgenda])

  useEffect(() => {
    reload()
  }, [reload])

  const setStatus = async (itemId, status) => {
    // Atualização otimista: o mapa responde na hora e depois sincroniza.
    setRoadmap((r) => ({
      ...r,
      nodes: r.nodes.map((n) => ({
        ...n,
        items: n.items.map((it) => (it.id === itemId ? { ...it, status } : it)),
      })),
    }))
    try {
      await api.setStatus(itemId, status)
    } catch (e) {
      setError(e.message)
    }
    reload()
  }

  const openSession = (opts = {}) => setSession({ day: opts.day || summary?.today, nodeId: opts.nodeId || '' })
  // Dia da sessão: a data de agora no fuso do roadmap.
  const sessionDay = () => (plan?.timezone ? zonedIso(Date.now(), plan.timezone) : agenda?.today || localIso())
  // "Começar sessão" e "Adiantar um item" do card abrem o timer. Com um timer aberto, não começa outro.
  const startSession = async (item, minutes) => {
    if (timerRef.current || sessionLength(item, minutes) === 0) return
    unlockAudio() // o som do alarme precisa de um clique do usuário para ser liberado
    const day = sessionDay()
    const section = roadmap?.sections.find((s) => s.id === item.section_id)?.title || ''
    changeTimer(createTimer({ item, minutes, day, section, position: positionInToday(agenda, item.id) }, Date.now()))
    window.scrollTo(0, 0)
    if (notify === 'default' && !askedBefore()) {
      markAsked()
      setNotify(await requestNotify())
    }
  }
  const allowNotify = async () => setNotify(await requestNotify())
  // "+10 min" (MOL-88): extensão no mesmo item. Se outra aba já estendeu ou fechou esta sessão, segue a outra aba.
  const extendSession = (t) => {
    const stored = loadTimer(localStorage)
    if (stored && stored.startedAt !== t.startedAt) {
      timerRef.current = stored
      setTimer(stored)
      return
    }
    const next = extend(stored || t, Date.now(), sessionDay())
    if (next) changeTimer(next)
  }
  const todayDay = agenda?.days.find((d) => d.date === agenda.today) || null
  const openNode = roadmap?.nodes.find((n) => n.id === openNodeId)
  // Tela "Editar roadmap" (MOL-91), aberta pela engrenagem.
  const [editing, setEditing] = useState(false)
  const closeEditing = useCallback(() => setEditing(false), [])
  // Com o timer aberto (nesta aba ou em outra), a edição fecha e a engrenagem fica desativada:
  // o formulário não reabre sozinho quando a sessão acaba.
  if (timer && editing) setEditing(false)

  return (
    <>
      <header className="top-nav">
        <div className="container nav-inner">
          <a className="wordmark" href="#top">
            Oh My <em>Roadmap</em>
          </a>
          <nav className="nav-links" aria-label="Principal">
            <a href="#roadmap" aria-current="page">Roadmaps</a>
            <a href="#calendario">Hoje</a>
            <a href="#top">Progresso</a>
            <button type="button" aria-disabled="true" title="Em breve">Explorar</button>
          </nav>
          <div className="nav-actions">
            {/* Importar (MOL-81) ainda não tem fluxo: fica visível, sem ação. "Novo roadmap" volta com o MOL-92. */}
            <button className="btn btn-outline" type="button" aria-disabled="true" title="Em breve">
              Importar do roadmap.sh
            </button>
            <button className="btn-icon" type="button" aria-label="Editar roadmap" title="Editar roadmap"
              aria-expanded={editing} onClick={() => setEditing(true)} disabled={!plan || Boolean(timer)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
          </div>
        </div>
      </header>

      {timer ? (
        <main id="top" className="session-main">
          <SessionTimer
            key={timer.startedAt}
            timer={timer}
            onChange={changeTimer}
            onClose={closeTimer}
            onSaved={reload}
            onExtend={extendSession}
            today={todayDay}
            streak={streak}
            notifyState={notify}
            onAllowNotify={allowNotify}
          />
        </main>
      ) : (
      <main id="top">
        {error && (
          <div className="container">
            <p className="error-banner">Não consegui falar com a API: {error}</p>
          </div>
        )}
        {summary && <Hero summary={summary} plan={plan} agenda={agenda} streak={streak} onLog={() => openSession()} />}
        {plan && <Timeline plan={plan} />}
        {roadmap && (
          <Roadmap roadmap={roadmap} onOpenNode={setOpenNodeId} onToggleItem={setStatus} />
        )}
        <TodayCard
          agenda={agenda}
          error={agendaError}
          onRetry={retryAgenda}
          onStart={startSession}
          onMarkDone={(item) => setStatus(item.id, toggleStatus(item))}
          onToggle={(item) => setStatus(item.id, toggleStatus(item))}
        />
        {calendar && <CalendarStrip calendar={calendar} onPickDay={(day) => openSession({ day })} />}
        {editing && plan && <RoadmapForm plan={plan} onClose={closeEditing} onSaved={reload} />}
        <footer className="footer">
          <div className="container">Objetivo: {summary?.objective}</div>
        </footer>
      </main>
      )}

      {openNode && !timer && (
        <NodeDrawer
          node={openNode}
          section={roadmap.sections.find((s) => s.id === openNode.section_id)}
          onClose={() => setOpenNodeId(null)}
          onStatus={setStatus}
          onLog={() => openSession({ nodeId: openNode.id })}
        />
      )}
      {session && roadmap && !timer && (
        <SessionModal
          initialDay={session.day}
          today={summary?.today}
          initialNodeId={session.nodeId}
          nodes={roadmap.nodes}
          onClose={() => setSession(null)}
          onChanged={reload}
        />
      )}
    </>
  )
}
