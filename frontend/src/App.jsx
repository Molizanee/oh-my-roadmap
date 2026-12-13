import { useCallback, useEffect, useState } from 'react'
import { api } from './api.js'
import { toggleStatus } from './status.js'
import Hero from './components/Hero.jsx'
import Roadmap from './components/Roadmap.jsx'
import NodeDrawer from './components/NodeDrawer.jsx'
import SessionModal from './components/SessionModal.jsx'
import CalendarStrip from './components/CalendarStrip.jsx'
import RoadmapForm from './components/RoadmapForm.jsx'
import TodayCard from './components/TodayCard.jsx'
import { AGENDA_DAYS, addDays, localIso } from './today.js'

export default function App() {
  const [roadmap, setRoadmap] = useState(null)
  const [summary, setSummary] = useState(null)
  const [streak, setStreak] = useState(null)
  const [calendar, setCalendar] = useState(null)
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState('')
  const [openNodeId, setOpenNodeId] = useState(null)
  const [session, setSession] = useState(null) // { day, nodeId, item, minutes } quando o modal está aberto
  const [agenda, setAgenda] = useState(null)
  const [agendaError, setAgendaError] = useState('')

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
  // "Começar sessão" do card: o timer é do MOL-87. Até lá, abre o registro manual já com o item e os minutos.
  const startSession = (item, minutes) =>
    setSession({ day: agenda?.today || summary?.today, nodeId: item.node_id, item, minutes })
  const openNode = roadmap?.nodes.find((n) => n.id === openNodeId)
  // Tela "Editar roadmap" (MOL-91), aberta pela engrenagem.
  const [editing, setEditing] = useState(false)
  const closeEditing = useCallback(() => setEditing(false), [])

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
              aria-expanded={editing} onClick={() => setEditing(true)} disabled={!plan}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {error && (
          <div className="container">
            <p className="error-banner">Não consegui falar com a API: {error}</p>
          </div>
        )}
        {summary && <Hero summary={summary} streak={streak} onLog={() => openSession()} />}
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

      {openNode && (
        <NodeDrawer
          node={openNode}
          section={roadmap.sections.find((s) => s.id === openNode.section_id)}
          onClose={() => setOpenNodeId(null)}
          onStatus={setStatus}
          onLog={() => openSession({ nodeId: openNode.id })}
        />
      )}
      {session && roadmap && (
        <SessionModal
          initialDay={session.day}
          today={summary?.today}
          initialNodeId={session.nodeId}
          item={session.item}
          initialMinutes={session.minutes}
          nodes={roadmap.nodes}
          onClose={() => setSession(null)}
          onChanged={reload}
        />
      )}
    </>
  )
}
