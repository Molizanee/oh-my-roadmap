import { useRef } from 'react'
import { fmtDate } from '../api.js'
import { toggleStatus } from '../status.js'

function StatusDot({ status }) {
  return <span className={`dot dot-${status}`} aria-hidden />
}

function ItemStack({ node, position, onToggleItem }) {
  return (
    <div className={`stack stack-${position}`}>
      <ul>
        {node.items.map((it) => (
          <li key={it.id}>
            <button
              className={`item item-${it.status}`}
              title={`${it.title} · clique para ${it.status === 'done' ? 'desmarcar' : 'marcar como concluído'}`}
              onClick={() => onToggleItem(it.id, toggleStatus(it))}
            >
              <StatusDot status={it.status} />
              <span>{it.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function Roadmap({ roadmap, onOpenNode, onToggleItem }) {
  const { sections, nodes } = roadmap
  const scrollRef = useRef(null)
  const drag = useRef(null)

  const scrollBy = (dx) => scrollRef.current?.scrollBy({ left: dx, behavior: 'smooth' })

  // Arrastar com o mouse para navegar na horizontal (no touch, o scroll nativo já resolve).
  const onPointerDown = (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return
    drag.current = { x: e.clientX, left: scrollRef.current.scrollLeft, moved: false }
  }
  const onPointerMove = (e) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    if (Math.abs(dx) > 5) {
      d.moved = true
      scrollRef.current.classList.add('dragging')
    }
    if (d.moved) scrollRef.current.scrollLeft = d.left - dx
  }
  const endDrag = () => {
    scrollRef.current?.classList.remove('dragging')
    setTimeout(() => (drag.current = null), 0)
  }
  const onClickCapture = (e) => {
    if (drag.current?.moved) {
      e.stopPropagation()
      e.preventDefault()
    }
  }

  // Cada seção ocupa as colunas dos seus nós, em ordem.
  let col = 1
  const sectionCols = sections.map((s) => {
    const count = nodes.filter((n) => n.section_id === s.id).length
    const start = col
    col += count
    return { ...s, start, count }
  })

  return (
    <section className="band" id="roadmap">
      <div className="container roadmap-head">
        <div>
          <span className="caption-upper">Roadmap</span>
          <h2 className="display-lg">Uma linha, do Python sênior aos evals</h2>
          <p className="body muted">
            Arraste ou use as setas para andar na linha. Clique em um tópico para ver detalhes e materiais; clique em um subtópico para marcar como concluído.
          </p>
        </div>
        <div className="scroll-btns">
          <button className="btn btn-outline" onClick={() => scrollBy(-640)} aria-label="Voltar">‹</button>
          <button className="btn btn-outline" onClick={() => scrollBy(640)} aria-label="Avançar">›</button>
        </div>
      </div>

      <div
        className="roadmap-scroll"
        ref={scrollRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
        onClickCapture={onClickCapture}
      >
        <div className="roadmap-grid" style={{ gridTemplateColumns: `repeat(${nodes.length}, 232px)` }}>
          {sectionCols.map((s, i) => (
            <div
              key={s.id}
              className={`section-label section-${i}`}
              style={{ gridColumn: `${s.start} / span ${s.count}`, gridRow: 1 }}
            >
              <span className="caption-upper">{s.title}</span>
              <span className="section-sub">{s.subtitle}</span>
            </div>
          ))}

          {nodes.map((n, i) => {
            const done = n.items.filter((it) => it.status === 'done').length
            const counted = n.items.filter((it) => it.status !== 'skipped').length
            const pct = counted ? (done / counted) * 100 : 0
            const position = i % 2 === 0 ? 'top' : 'bottom'
            const complete = counted > 0 && done === counted
            const started = n.items.some((it) => it.status === 'done' || it.status === 'in_progress')
            return [
              <div key={`${n.id}-stack`} style={{ gridColumn: i + 1, gridRow: position === 'top' ? 2 : 4 }}>
                <ItemStack node={n} position={position} onToggleItem={onToggleItem} />
              </div>,
              <div
                key={n.id}
                className={`node-cell ${i === 0 ? 'first' : ''} ${i === nodes.length - 1 ? 'last' : ''}`}
                style={{ gridColumn: i + 1, gridRow: 3 }}
              >
                <button
                  className={`node ${complete ? 'node-done' : started ? 'node-started' : ''}`}
                  onClick={() => onOpenNode(n.id)}
                >
                  <span className="node-step">{String(i + 1).padStart(2, '0')}</span>
                  <span className="node-title">{n.title}</span>
                  <span className="node-meta">
                    {done}/{counted} · {complete ? 'concluído' : `prev. ${fmtDate(n.projected_end)}`}
                  </span>
                  <span className="bar thin"><span style={{ width: `${pct}%` }} /></span>
                </button>
              </div>,
            ]
          })}
        </div>
      </div>
    </section>
  )
}
