import { useCallback, useEffect, useState } from 'react'
import { api } from './api.js'
import Hero from './components/Hero.jsx'
import Roadmap from './components/Roadmap.jsx'
import NodeDrawer from './components/NodeDrawer.jsx'
import SessionModal from './components/SessionModal.jsx'
import CalendarStrip from './components/CalendarStrip.jsx'
import Settings from './components/Settings.jsx'

export default function App() {
  const [roadmap, setRoadmap] = useState(null)
  const [summary, setSummary] = useState(null)
  const [calendar, setCalendar] = useState(null)
  const [error, setError] = useState('')
  const [openNodeId, setOpenNodeId] = useState(null)
  const [session, setSession] = useState(null) // { day, nodeId } quando o modal está aberto

  const reload = useCallback(async () => {
    try {
      const [r, s, c] = await Promise.all([api.roadmap(), api.summary(), api.calendar()])
      setRoadmap(r)
      setSummary(s)
      setCalendar(c)
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }, [])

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
  const openNode = roadmap?.nodes.find((n) => n.id === openNodeId)

  return (
    <>
      <header className="top-nav">
        <div className="container nav-inner">
          <a className="wordmark" href="#top">my own roadmap.sh</a>
          <nav className="nav-links">
            <a href="#roadmap">Roadmap</a>
            <a href="#calendario">Calendário</a>
            <a href="#metas">Metas</a>
          </nav>
          <button className="btn btn-primary" onClick={() => openSession()} disabled={!summary}>
            Registrar estudo
          </button>
        </div>
      </header>

      <main id="top">
        {error && (
          <div className="container">
            <p className="error-banner">Não consegui falar com a API: {error}</p>
          </div>
        )}
        {summary && <Hero summary={summary} onLog={() => openSession()} />}
        {roadmap && (
          <Roadmap roadmap={roadmap} onOpenNode={setOpenNodeId} onToggleItem={setStatus} />
        )}
        {calendar && <CalendarStrip calendar={calendar} onPickDay={(day) => openSession({ day })} />}
        {summary && <Settings summary={summary} onSaved={reload} />}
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
          initialNodeId={session.nodeId}
          nodes={roadmap.nodes}
          onClose={() => setSession(null)}
          onChanged={reload}
        />
      )}
    </>
  )
}
