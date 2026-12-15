import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api.js'
import { toggleStatus } from './status.js'
import Hero from './components/Hero.jsx'
import Timeline from './components/Timeline.jsx'
import NodeDrawer from './components/NodeDrawer.jsx'
import SessionModal from './components/SessionModal.jsx'
import RoadmapForm from './components/RoadmapForm.jsx'
import ImportScreen from './components/ImportScreen.jsx'
import TodayCard from './components/TodayCard.jsx'
import SessionTimer from './components/SessionTimer.jsx'
import RoadmapList from './components/RoadmapList.jsx'
import ActivateDialog from './components/ActivateDialog.jsx'
import PhoneMenu, { MenuButton } from './components/PhoneMenu.jsx'
import usePhone from './usePhone.js'
import { menuValues } from './mobile.js'
import { newRoadmapPlan } from './roadmaps.js'
import { clearChoice } from './sessionChoice.js'
import { errorText, openWithFreshPlan } from './roadmapForm.js'
import { unlockAudio } from './alarm.js'
import { AGENDA_DAYS, addDays, localIso } from './today.js'
import { createReturnRefresh, refreshQuietly, returnGroups } from './refresh.js'
import {
  STORAGE_KEY, createTimer, extend, loadTimer, notificationState, openSessionCalls, positionInToday, saveTimer,
  sessionLength, zonedIso,
} from './timer.js'

const NOTIFY_ASKED_KEY = 'omr.notify-asked'
const LIST_HASH = '#roadmaps'

// Tela pelo endereço (MOL-92): "#roadmaps" é a lista; o resto é a tela principal e suas âncoras.
function viewFromHash() {
  return window.location.hash === LIST_HASH ? 'list' : 'main'
}

function go(hash) {
  window.location.hash = hash
}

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

  // #57: os pedidos ao servidor sobre a sessão aberta saem em fila, na ordem das mudanças. Falha não
  // para o timer: sem o registro, o fim da sessão cai no plano B (SessionTimer, removedText).
  const openSync = useRef(Promise.resolve())
  const changeTimer = useCallback((t) => {
    const calls = openSessionCalls(timerRef.current, t)
    timerRef.current = t
    saveTimer(localStorage, t)
    setTimer(t)
    for (const c of calls) {
      const send = c.method === 'open' ? () => api.openSession(c.body) : () => api.closeSession(c.startedAt)
      openSync.current = openSync.current.then(send).catch(() => {})
    }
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
      const [r, s, p, st] = await Promise.all([api.roadmap(), api.summary(), api.plan(), api.streak()])
      setRoadmap(r)
      setSummary(s)
      setStreak(st)
      setPlan(p)
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }, [])

  const reload = useCallback(() => Promise.all([loadMain(), loadAgenda()]), [loadMain, loadAgenda])

  // #56: voltar para a aba busca de novo o card Hoje, o streak e os números do topo. Falha mantém o que
  // está na tela, sem erro novo. Com "Editar roadmap" ou "Novo roadmap" aberto, o plano fica como está:
  // a tela de edição confere com ele se o plano mudou em outra aba.
  const overlayOpen = useRef(false)
  useEffect(() => {
    const groups = returnGroups({
      api,
      set: {
        roadmap: setRoadmap, summary: setSummary, streak: setStreak, plan: setPlan, error: setError,
        agenda: setAgenda, agendaError: setAgendaError,
      },
      overlayOpen: () => overlayOpen.current,
      agendaTo: () => addDays(localIso(), AGENDA_DAYS),
    })
    const refresh = () => refreshQuietly(groups)
    const onReturn = createReturnRefresh({ refresh, isHidden: () => document.visibilityState === 'hidden' })
    window.addEventListener('focus', onReturn)
    document.addEventListener('visibilitychange', onReturn)
    return () => {
      window.removeEventListener('focus', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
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
  // Dia da sessão: a data de agora no fuso do roadmap.
  const sessionDay = () => (plan?.timezone ? zonedIso(Date.now(), plan.timezone) : agenda?.today || localIso())
  // "Começar sessão" e "Adiantar um item" do card abrem o timer. Com um timer aberto, não começa outro.
  const startSession = async (item, minutes) => {
    if (timerRef.current || sessionLength(item, minutes) === 0) return
    unlockAudio() // o som do alarme precisa de um clique do usuário para ser liberado
    const day = sessionDay()
    const section = roadmap?.sections.find((s) => s.id === item.section_id)?.title || ''
    changeTimer(createTimer({ item, minutes, day, section, position: positionInToday(agenda, item.id) }, Date.now()))
    clearChoice(localStorage) // a escolha "Sessão de N min" vale só para esta sessão (#50)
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
  // Tela "Editar roadmap" (MOL-91), aberta pela engrenagem ou pelo "Editar" da lista.
  const [editing, setEditing] = useState(false)
  const closeEditing = useCallback(() => setEditing(false), [])
  const leaveRef = useRef(null) // saída da tela "Conteúdo e ordem", quando ela está aberta
  // Lista de roadmaps, "Novo roadmap" e o diálogo "Tornar ativo" (MOL-92).
  const [view, setView] = useState(viewFromHash)
  const [roadmaps, setRoadmaps] = useState(null)
  const [listError, setListError] = useState('')
  const [creating, setCreating] = useState(false)
  // "Importar roadmap" (MOL-93) e o Novo roadmap aberto por ela, com trilhas e tópicos: { content, title }.
  const [importing, setImporting] = useState(false)
  const [imported, setImported] = useState(null)
  const [activating, setActivating] = useState(null) // { target, source: 'list' | 'created' }
  const [switching, setSwitching] = useState(false)
  const [switchError, setSwitchError] = useState('')
  // Com o timer aberto (nesta aba ou em outra), as telas por cima fecham e os botões ficam
  // desativados: nada reabre sozinho quando a sessão acaba.
  if (timer && (editing || creating || activating || importing)) {
    setEditing(false)
    setCreating(false)
    setActivating(null)
    setImporting(false)
  }
  useEffect(() => {
    overlayOpen.current = editing || creating
  }, [editing, creating])

  const loadRoadmaps = useCallback(async () => {
    try {
      setRoadmaps(await api.roadmaps())
      setListError('')
    } catch (e) {
      setListError(errorText(e))
    }
  }, [])

  useEffect(() => {
    // Um link do topo fecha as telas por cima ("Editar" e "Novo roadmap").
    const onHash = (e) => {
      const apply = () => {
        setView(viewFromHash())
        setEditing(false)
        setCreating(false)
        setImporting(false)
      }
      if (!leaveRef.current) return apply()
      // "Conteúdo e ordem" aberta: antes de fechar, ela espera o que falta salvar. Se não salvou, a tela
      // fica e o endereço volta a ser o dela.
      return leaveRef.current(() => {
        if (window.location.href !== e.newURL) window.history.pushState(null, '', e.newURL)
        apply()
      }, () => window.history.pushState(null, '', e.oldURL))
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    if (view === 'list') {
      loadRoadmaps()
      window.scrollTo(0, 0)
      return
    }
    // Voltando da lista por "Hoje" ou "Progresso": a âncora só existe depois que a tela principal volta.
    const id = window.location.hash.slice(1)
    if (id) document.getElementById(id)?.scrollIntoView()
  }, [view, loadRoadmaps])

  const openCreate = () => {
    setImported(null)
    setCreating(true)
  }
  const closeCreate = useCallback(() => {
    setCreating(false)
    setImported(null)
    go(LIST_HASH)
  }, [])
  const openImport = () => openWithFreshPlan(loadMain, () => setImporting(true))
  const closeImport = useCallback(() => setImporting(false), [])
  // "Adicionar à timeline": a tela principal recarrega com os tópicos novos.
  const importApplied = async () => {
    await Promise.all([reload(), loadRoadmaps()])
    setImporting(false)
  }
  const importAsNew = (content, title) => {
    setImporting(false)
    setImported({ content, title: (title || '').slice(0, 120) })
    setCreating(true)
  }
  const importAdjustGoals = () => {
    setImporting(false)
    return openWithFreshPlan(loadMain, () => setEditing(true))
  }
  const created = async (roadmap) => {
    await loadRoadmaps()
    setSwitchError('')
    setActivating({ target: roadmap, source: 'created' })
  }
  const askActivate = (roadmap) => {
    setSwitchError('')
    setActivating({ target: roadmap, source: 'list' })
  }
  // "Cancelar" e "Agora não": nada muda. Depois de "Gerar timeline", as duas saídas vão para a lista.
  const closeDialog = useCallback(() => {
    setActivating(null)
    setCreating(false)
    setImported(null)
    go(LIST_HASH)
  }, [])
  const confirmActivate = async () => {
    setSwitching(true)
    try {
      setRoadmaps(await api.setActiveRoadmap(activating.target.id))
    } catch (e) {
      setSwitching(false)
      setSwitchError(errorText(e))
      return
    }
    setSwitching(false)
    closeDialog()
    reload()
  }
  const saved = useCallback(() => Promise.all([reload(), loadRoadmaps()]), [reload, loadRoadmaps])
  const newPlan = useMemo(() => {
    if (!creating || !plan) return null
    const fresh = newRoadmapPlan(plan)
    return imported?.title ? { ...fresh, title: imported.title } : fresh
  }, [creating, plan, imported])
  const activeRoadmap = roadmaps?.find((r) => r.status === 'active') || null
  const onList = view === 'list' && !timer
  const listToday = plan?.today || localIso()
  const openEditing = () => openWithFreshPlan(loadMain, () => setEditing(true))

  // #49: no celular o topo tem só o logo e o botão de menu. O menu carrega a lista para mostrar "N roadmaps".
  const phone = usePhone()
  const [menuOpen, setMenuOpen] = useState(false)
  if (menuOpen && (!phone || timer)) setMenuOpen(false)
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  const toggleMenu = () => {
    if (!menuOpen) loadRoadmaps()
    setMenuOpen(!menuOpen)
  }
  const busyTop = !plan || Boolean(timer)
  const timeline = plan && <Timeline plan={plan} roadmap={roadmap} agenda={agenda} onOpenNode={setOpenNodeId} />
  const todayCard = (
    <TodayCard
      agenda={agenda}
      error={agendaError}
      onRetry={retryAgenda}
      onStart={startSession}
      onMarkDone={(item) => setStatus(item.id, toggleStatus(item))}
      onToggle={(item) => setStatus(item.id, toggleStatus(item))}
      onEdit={openEditing}
      onImport={openImport}
    />
  )

  return (
    <>
      <header className={`top-nav${phone && menuOpen ? ' menu-open' : ''}`}>
        <div className="container nav-inner">
          <a className="wordmark" href="#top">
            Oh My <em>Roadmap</em>
          </a>
          {phone && !timer && <MenuButton open={menuOpen} onToggle={toggleMenu} />}
          {!phone && (<>
          <nav className="nav-links" aria-label="Principal">
            {/* "Roadmaps" abre a lista e fica marcado só nela; "Hoje" e "Progresso" são atalhos da tela principal. */}
            <a href="#roadmaps" aria-current={onList && !editing && !creating && !importing ? 'page' : undefined}>Roadmaps</a>
            <a href="#hoje">Hoje</a>
            <a href="#top">Progresso</a>
          </nav>
          <div className="nav-actions">
            <button className="btn btn-outline" type="button" onClick={openImport} disabled={busyTop}>
              Importar roadmap
            </button>
            <button className="btn btn-primary" type="button" onClick={openCreate} disabled={busyTop}>
              Novo roadmap
            </button>
            <button className="btn-icon" type="button" aria-label="Editar roadmap" title="Editar roadmap"
              aria-expanded={editing} onClick={openEditing} disabled={busyTop}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
          </div>
          </>)}
        </div>
      </header>
      {phone && menuOpen && (
        <PhoneMenu
          values={menuValues({ roadmaps, summary, agenda })}
          onList={onList && !editing && !creating && !importing}
          disabled={busyTop}
          onClose={closeMenu}
          onEdit={openEditing}
          onImport={openImport}
          onCreate={openCreate}
        />
      )}

      {timer && (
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
      )}
      {onList && (
        <main id="top">
          <RoadmapList
            roadmaps={roadmaps}
            today={listToday}
            error={listError}
            onEdit={openEditing}
            onOpen={() => go('#top')}
            onActivate={askActivate}
            onNew={openCreate}
            onImport={openImport}
            busy={!plan}
          />
        </main>
      )}
      {!timer && !onList && (
      <main id="top">
        {error && (
          <div className="container">
            <p className="error-banner">Não consegui falar com a API: {error}</p>
          </div>
        )}
        {summary && <Hero summary={summary} plan={plan} agenda={agenda} streak={streak} onLog={() => openSession()} />}
        {/* #49: no celular o "Estudo de hoje" vem antes da timeline. */}
        {phone ? <>{todayCard}{timeline}</> : <>{timeline}{todayCard}</>}
        <footer className="footer">
          <div className="container">Objetivo: {summary?.objective}</div>
        </footer>
      </main>
      )}

      {editing && plan && !timer && <RoadmapForm plan={plan} onClose={closeEditing} onSaved={saved} leaveRef={leaveRef} />}
      {newPlan && !timer && (
        <RoadmapForm key={imported ? 'importado' : 'novo'} mode="create" plan={newPlan} initialContent={imported?.content}
          onClose={closeCreate} onCreated={created} />
      )}
      {importing && plan && !timer && (
        <ImportScreen activeTitle={plan.title} onClose={closeImport} onApplied={importApplied} onCreateNew={importAsNew}
          onAdjustGoals={importAdjustGoals} />
      )}
      {activating && !timer && (
        <ActivateDialog
          target={activating.target}
          current={activeRoadmap?.id === activating.target.id ? null : activeRoadmap}
          source={activating.source}
          busy={switching}
          error={switchError}
          onConfirm={confirmActivate}
          onCancel={closeDialog}
        />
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
