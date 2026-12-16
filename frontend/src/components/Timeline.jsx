import { useEffect, useMemo, useRef, useState } from 'react'
import {
  anchorDay, clampDay, colWidth, dayWindow, daysLabel, goalAria, goalTopics, LABEL_PX, pillContent, trackPills,
  trackSummary, weeksInDates,
} from '../tracks.js'
import { addDays } from '../today.js'
import { api, fmtDate } from '../api.js'
import {
  chunkRanges, clampWeek, dayCenterPct, dayNumber, goalLabel, initialWeek, monthMarks, offMarks, pct, planLength,
  planRangeLabel, planStatus, segments, shortDate, weekdayShort, windowDates, windowLabel, windowSegments,
  weekIndex, windowWeeks, WINDOW_WEEKS,
} from '../timeline.js'
import { pageDots, swipeStep, timelineFooter, TRACK_EMPTY_TEXT } from '../mobile.js'
import usePhone from '../usePhone.js'
import './Timeline.css'

const OFF_LANE_PX = 18 // altura de uma linha de rótulos Off, a mesma do .tl-under no CSS

// Timeline da tela principal (MOL-89, artboard "Roadmap horizontal, semanas"): faixa do plano completo,
// semanas, dias, tipo do dia e meta do dia. As trilhas com os itens entram no MOL-90.
// MOL-90: uma linha por trilha com as pílulas dos tópicos, a linha de hoje e o seletor Dias / Semanas.
// Visão Semanas: duas semanas, andando uma semana. Visão Dias: uma semana de colunas largas, andando um dia.
// #49, celular: uma semana por tela, sem a coluna de rótulos, arrastar para o lado troca de semana, e a
// visão Dias vira uma lista vertical dos 7 dias.
export default function Timeline({ plan, roadmap, agenda, onOpenNode }) {
  const phone = usePhone()
  const [days, setDays] = useState(null)
  const [error, setError] = useState('')
  const [windowAgenda, setWindowAgenda] = useState(null)
  const [agendaError, setAgendaError] = useState('')
  const [gridPx, setGridPx] = useState(0)
  const tracksRef = useRef(null)

  const { start_date: start, end_date: end } = plan
  useEffect(() => {
    let alive = true
    Promise.all(chunkRanges(start, end).map(([from, to]) => api.days(from, to)))
      .then((parts) => {
        if (!alive) return
        setDays(parts.flat())
        setError('')
      })
      .catch((e) => {
        if (alive) setError(e.message)
      })
    return () => {
      alive = false
    }
  }, [plan, start, end])

  const view = useWindow(plan, phone ? 1 : WINDOW_WEEKS)
  const swipe = useSwipe(phone, view.move)
  const { dates, isWeeks } = view
  const from = dates[0]
  const to = dates.at(-1)

  // Pílulas da janela: a agenda dos dias visíveis. Recarrega quando o roadmap muda (status de item, sessão).
  useEffect(() => {
    let alive = true
    api.agendaRange(from, to)
      .then((a) => {
        if (!alive) return
        setWindowAgenda(a)
        setAgendaError('')
      })
      .catch((e) => {
        if (alive) setAgendaError(e.message)
      })
    return () => {
      alive = false
    }
  }, [from, to, roadmap])

  // Largura de um dia na tela, para decidir se o nome cabe na pílula.
  useEffect(() => {
    const el = tracksRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(([entry]) => setGridPx(entry.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [roadmap])

  const segs = useMemo(() => (days ? segments(days) : []), [days])
  const byDate = useMemo(() => new Map((days || []).map((d) => [d.date, d])), [days])
  const agendaByDate = useMemo(() => new Map((windowAgenda?.days || []).map((d) => [d.date, d])), [windowAgenda])
  const nodesById = useMemo(() => new Map((roadmap?.nodes || []).map((n) => [n.id, n])), [roadmap])
  const status = planStatus(plan)
  const winSegs = windowSegments(segs, dates)
  const total = planLength(plan)
  const today = plan.today
  const todayIn = status.state === 'active'
  const todayCol = todayIn ? dates.indexOf(today) : -1
  const cols = dates.length
  const labelPx = phone ? 0 : LABEL_PX
  const colPx = colWidth(gridPx, cols, labelPx)
  const lastWeek = clampWeek(plan, Infinity, view.size)
  const offs = offMarks(segs, total)
  const offLanes = offs.some((m) => m.lane > 0) ? 2 : 1

  const atStart = isWeeks ? view.week === 0 : view.atStart
  const atEnd = isWeeks ? view.week >= lastWeek : view.atEnd

  return (
    <section className={`timeline${phone ? ' tl-phone' : ''}`} id="roadmap" aria-label="Timeline do plano">
      <div className="container">
        {status.state === 'before' && (
          <p className="tl-notice">
            O plano ainda não começou. A primeira semana começa em {fmtDate(plan.start_date, true)}.
          </p>
        )}
        {status.state === 'after' && (
          <p className="tl-notice">O plano terminou em {fmtDate(plan.end_date, true)}.</p>
        )}

        <div className="tl-head">
          <div className="tl-head-title">
            <span className="caption-upper">Plano completo</span>
            <span className="caption muted">{planRangeLabel(plan)}</span>
          </div>
          <div className="tl-controls">
            <fieldset className="tl-mode" aria-label="Escala da timeline">
              {MODES.map(([value, text]) => (
                <button key={value} type="button" className={view.mode === value ? 'active' : ''}
                  aria-pressed={view.mode === value} onClick={() => view.changeMode(value)}>{text}</button>
              ))}
            </fieldset>
            <button type="button" className="btn-icon" aria-label={isWeeks ? 'Semana anterior' : 'Dia anterior'}
              disabled={atStart} onClick={() => view.move(-1)}>‹</button>
            <button type="button" className="btn btn-outline tl-today" onClick={view.goToday}>Hoje</button>
            <button type="button" className="btn-icon" aria-label={isWeeks ? 'Próxima semana' : 'Próximo dia'}
              disabled={atEnd} onClick={() => view.move(1)}>›</button>
          </div>
        </div>

        {error && <p className="error-banner">Não consegui carregar os dias do plano: {error}</p>}

        <div className="tl-plan">
          <div className="tl-months" aria-hidden="true">
            {monthMarks(plan).map((m) => (
              <span key={m.date} style={{ left: `${m.left}%` }}>{m.label}</span>
            ))}
          </div>
          <div className="tl-bar">
            {segs.map((s) => (
              <span
                key={s.from}
                className={`tl-seg tl-${s.kind}`}
                style={{ left: `${(s.index / total) * 100}%`, width: `${(s.days / total) * 100}%` }}
                title={`${s.label}: ${shortDate(s.from)} a ${shortDate(s.to)}`}
              />
            ))}
            <span
              className="tl-window"
              style={{ left: `${pct(plan, from)}%`, width: `${Math.min(cols / total, 1) * 100}%` }}
              aria-hidden="true"
            />
            {todayIn && <span className="tl-now" style={{ left: `${dayCenterPct(plan, today)}%` }} aria-hidden="true" />}
          </div>
          <div className="tl-under caption muted" style={{ height: `${offLanes * OFF_LANE_PX}px` }}>
            {offs.map((m) => (
              <span key={m.key} title={m.text}
                style={{ left: `${m.left}%`, top: `${m.lane * OFF_LANE_PX}px`, maxWidth: `${m.maxWidth}%` }}>
                {m.text}
              </span>
            ))}
          </div>
          <p className="caption muted tl-window-label">
            Janela visível: {view.label}
          </p>
        </div>

        {phone && !isWeeks ? (
          <DayList dates={dates} byDate={byDate} agendaByDate={agendaByDate} today={todayIn ? today : null}
            agendaError={agendaError} swipe={swipe} onOpenNode={onOpenNode} />
        ) : (
        <div className="tl-grid" style={{ '--tl-cols': cols, '--tl-label': `${labelPx}px` }} {...swipe}>
          <div className="tl-row tl-weeks">
            <span className="tl-row-label caption-upper">Semana</span>
            {view.weeks.map((w) => (
              <span key={w.number} className="tl-week" style={{ gridColumn: `span ${w.days}` }}>
                <strong>Semana {w.number}</strong> <span className="muted">{w.from === w.to ? shortDate(w.from) : `${shortDate(w.from)} a ${shortDate(w.to)}`}</span>
              </span>
            ))}
          </div>

          <div className="tl-row">
            <span className="tl-row-label caption-upper">Dia</span>
            {dates.map((iso) => {
              const d = byDate.get(iso)
              const isToday = todayIn && iso === today
              return (
                <span key={iso} className={`tl-day ${d ? '' : 'tl-out'} ${isToday ? 'tl-is-today' : ''}`}>
                  <span className="tl-wd">{dayName(d, isToday && phone)}</span>
                  <span className="tl-num">{dayNumber(iso)}</span>
                  {isToday && !phone && <span className="tl-today-tag">Hoje</span>}
                </span>
              )
            })}
          </div>

          <div className="tl-row">
            <span className="tl-row-label caption-upper">Tipo do dia</span>
            {winSegs.map((s) => (
              <span
                key={s.from}
                className={`tl-type tl-${s.kind}`}
                style={{ gridColumn: `${s.start + 2} / span ${s.span}` }}
                title={`${s.label} até ${shortDate(s.until)}`}
              >
                <span className="tl-type-name">{s.label}</span>
                {s.span > 1 && <span className="tl-type-until">até {shortDate(s.until)}</span>}
              </span>
            ))}
          </div>

          <div className="tl-row">
            <span className="tl-row-label caption-upper">Meta do dia</span>
            {dates.map((iso) => {
              const ag = agendaByDate.get(iso)
              return (
                <span key={iso} className={`tl-goal ${todayIn && iso === today ? 'tl-is-today' : ''}`}
                  aria-label={ag ? goalAria(ag) : undefined}>
                  <span>{days ? goalLabel(byDate.get(iso)) : ''}</span>
                  {ag && goalTopics(ag) && <span className="tl-goal-topics">{goalTopics(ag)}</span>}
                </span>
              )
            })}
          </div>

          {agendaError && <p className="error-banner">Não consegui carregar as trilhas: {agendaError}</p>}

          {roadmap && (
            <div className="tl-tracks" ref={tracksRef}>
              <div className="tl-row tl-tracks-head">
                <span className="tl-row-label caption-upper">Trilhas</span>
              </div>
              {roadmap.sections.map((section) => (
                <Track
                  key={section.id}
                  section={section}
                  summary={trackSummary(section, roadmap.nodes, agenda?.days)}
                  pills={windowAgenda ? trackPills(windowAgenda.days, dates, section.id, today) : []}
                  nodesById={nodesById}
                  colPx={colPx}
                  phone={phone}
                  onOpenNode={onOpenNode}
                />
              ))}
              {todayCol >= 0 && (
                <span className="tl-today-line" style={{ '--tl-today': todayCol }} aria-hidden="true" />
              )}
            </div>
          )}

          {!phone && (
            <div className="tl-legend caption muted">
              <span>Quando o nome não cabe na pílula:</span>
              <span><span className="tl-pill tl-pill-done tl-pill-short tl-pill-sample"><CheckIcon /></span> Concluído</span>
              <span><span className="tl-pill tl-pill-in_progress tl-pill-short tl-pill-sample">1 de 7</span> Atual, itens feitos</span>
              <span><span className="tl-pill tl-pill-pending tl-pill-short tl-pill-sample">6 itens</span> Planejado</span>
            </div>
          )}
        </div>
        )}
        {phone && <PhoneFooter isWeeks={isWeeks} count={lastWeek + 1} current={view.week} />}
      </div>
    </section>
  )
}

const MODES = [['days', 'Dias'], ['weeks', 'Semanas']]

// Janela visível e navegação. Semanas: regras do MOL-89 (semana `week`). Dias: sete dias a partir de `dayStart`.
// Ao trocar de visão, hoje continua visível se estava na janela; senão, o primeiro dia da janela.
// `size`: semanas na janela da visão Semanas (2 no computador, 1 no celular).
function useWindow(plan, size) {
  const [mode, setMode] = useState('weeks')
  const [week, setWeek] = useState(() => initialWeek(plan, size))
  const [dayStart, setDayStart] = useState(() => clampDay(plan, plan.today))

  useEffect(() => {
    setWeek((w) => clampWeek(plan, w, size))
    setDayStart((d) => clampDay(plan, d))
  }, [plan, size])

  if (mode === 'weeks') {
    const dates = windowDates(plan, week, size)
    return {
      mode, isWeeks: true, week, size, dates, label: windowLabel(plan, week, size), weeks: windowWeeks(plan, week, size),
      move: (dir) => setWeek((w) => clampWeek(plan, w + dir, size)),
      goToday: () => setWeek(initialWeek(plan, size)),
      changeMode: (next) => {
        if (next === mode) return
        setDayStart(clampDay(plan, anchorDay(dates, plan.today)))
        setMode(next)
      },
    }
  }
  const dates = dayWindow(dayStart)
  return {
    mode, isWeeks: false, week: null, size, dates, label: daysLabel(plan, dates), weeks: weeksInDates(plan, dates),
    atStart: dayStart === plan.start_date,
    atEnd: dayStart === clampDay(plan, plan.end_date),
    move: (dir) => setDayStart((d) => clampDay(plan, addDays(d, dir))),
    goToday: () => setDayStart(clampDay(plan, plan.today)),
    changeMode: (next) => {
      if (next === mode) return
      setWeek(clampWeek(plan, weekIndex(plan, anchorDay(dates, plan.today)), size))
      setMode(next)
    },
  }
}

// Uma linha por trilha (seção do roadmap): rótulo com o tópico atual e as pílulas dos tópicos na janela.
// No celular o rótulo fica em cima das pílulas (linha 1 do grid) e as pílulas descem uma linha.
function Track({ section, summary, pills, nodesById, colPx, phone, onOpenNode }) {
  const firstRow = phone ? 2 : 1
  return (
    <div className="tl-row tl-track">
      <div className="tl-row-label tl-track-label">
        <span>
          <span className="tl-track-name">{section.title}</span>
          <span className="tl-track-count"> · {summary.count}</span>
        </span>
        <span className="tl-track-now" title={summary.now}>{summary.now}</span>
      </div>
      {phone && pills.length === 0 && <span className="tl-track-empty">{TRACK_EMPTY_TEXT}</span>}
      {pills.map((p) => {
        const c = pillContent(p, nodesById.get(p.nodeId), colPx)
        return (
          <button
            key={p.key}
            type="button"
            className={`tl-pill tl-pill-${p.status} ${c.short ? 'tl-pill-short' : ''}`}
            style={{ gridColumn: `${p.start + 2} / span ${p.span}`, gridRow: p.lane + firstRow }}
            title={phone ? undefined : c.label}
            aria-label={`${c.label}. Abrir tópico`}
            onClick={() => onOpenNode(p.nodeId)}
          >
            {p.status === 'done' && <CheckIcon />}
            {c.text && <span className="tl-pill-name">{c.text}</span>}
            {c.extra && <span className="tl-pill-day">{c.extra}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** Nome do dia na linha "Dia": "seg", ou "Hoje" no celular (lá não há a etiqueta embaixo do número). */
function dayName(day, todayLabel) {
  if (todayLabel) return 'Hoje'
  return day ? weekdayShort(day.weekday) : ''
}

// Arrastar para o lado troca de semana (ou de dia) no celular, igual às setas (#49). A página continua
// rolando na vertical (touch-action: pan-y no CSS). Depois de um arrasto, o clique que o navegador
// manda no fim do gesto não abre a pílula.
function useSwipe(phone, move) {
  const start = useRef(null)
  const swiped = useRef(false)
  if (!phone) return {}
  return {
    onPointerDown: (e) => {
      start.current = { x: e.clientX, y: e.clientY }
      swiped.current = false
    },
    onPointerUp: (e) => {
      if (!start.current) return
      const step = swipeStep(e.clientX - start.current.x, e.clientY - start.current.y)
      start.current = null
      if (!step) return
      swiped.current = true
      move(step)
    },
    onPointerCancel: () => {
      start.current = null
    },
    onClickCapture: (e) => {
      if (!swiped.current) return
      swiped.current = false
      e.preventDefault()
      e.stopPropagation()
    },
  }
}

// Visão Dias no celular: os 7 dias um embaixo do outro, com o tipo do dia, a meta e os tópicos do dia.
function DayList({ dates, byDate, agendaByDate, today, agendaError, swipe, onOpenNode }) {
  return (
    <div className="tl-daylist-wrap" {...swipe}>
      {agendaError && <p className="error-banner">Não consegui carregar os tópicos: {agendaError}</p>}
      <ol className="tl-daylist">
        {dates.map((iso) => {
          const d = byDate.get(iso)
          const topics = agendaByDate.get(iso)?.topics || []
          const isToday = iso === today
          return (
            <li key={iso} className={`tl-dl-row${isToday ? ' tl-is-today' : ''}${d ? '' : ' tl-out'}`}>
              <span className="tl-day">
                <span className="tl-wd">{dayName(d, isToday)}</span>
                <span className="tl-num">{dayNumber(iso)}</span>
              </span>
              <div className="tl-dl-body">
                <p className="tl-dl-meta">
                  {d?.in_plan ? <span className="tl-dl-type">{d.label}</span> : <span>Fora do plano</span>}
                  {d?.in_plan && <span className="muted"> · Meta {goalLabel(d)}</span>}
                </p>
                {topics.length > 0 && (
                  <ul className="tl-dl-topics">
                    {topics.map((t) => (
                      <li key={t.node_id}>
                        <button type="button" className={`tl-dl-topic tl-pill-${t.status}`}
                          aria-label={`${t.title}. Abrir tópico`} onClick={() => onOpenNode(t.node_id)}>
                          {t.status === 'done' && <CheckIcon />}
                          <span className="tl-pill-name">{t.title}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

// Rodapé da timeline no celular: como usar e os pontos de página (uma bolinha por semana).
function PhoneFooter({ isWeeks, count, current }) {
  const dots = isWeeks ? pageDots(count, current) : null
  return (
    <div className="tl-phone-foot">
      <p className="caption muted">{timelineFooter(isWeeks)}</p>
      {dots && (
        <span className="tl-dots" role="img" aria-label={`Semana ${current + 1} de ${count}`}>
          {dots.map((d) => <span key={d.week} className={d.on ? 'on' : ''} />)}
        </span>
      )}
    </div>
  )
}

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path d="M3 7.5l2.5 2.5L11 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
