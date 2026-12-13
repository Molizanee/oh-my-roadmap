import { useEffect } from 'react'
import { STATUS_LABEL, fmtDate, fmtHours } from '../api.js'

const STATUSES = ['pending', 'in_progress', 'done', 'skipped']

export default function NodeDrawer({ node, section, onClose, onStatus, onLog }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const hours = node.items.filter((it) => it.status !== 'skipped').reduce((a, it) => a + it.hours, 0)

  return (
    <div className="overlay" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={node.title}>
        <div className="drawer-head">
          <span className="badge">{section?.title}</span>
          <button className="btn-text" onClick={onClose} aria-label="Fechar">Fechar</button>
        </div>
        <h3 className="display-md">{node.title}</h3>
        <p className="body">{node.description}</p>
        <p className="caption muted">
          ~{fmtHours(hours)} estimadas · previsão de término {fmtDate(node.projected_end)}
        </p>

        {node.materials.length > 0 && (
          <>
            <h4 className="caption-upper drawer-sub">Materiais</h4>
            <ul className="materials">
              {node.materials.map((m) => <li key={m}>{m}</li>)}
            </ul>
          </>
        )}

        <h4 className="caption-upper drawer-sub">Subtópicos</h4>
        <ul className="item-rows">
          {node.items.map((it) => (
            <li key={it.id} className="item-row">
              <div>
                <p className={`item-row-title ${it.status === 'skipped' ? 'struck' : ''}`}>{it.title}</p>
                <p className="caption muted">~{fmtHours(it.hours)}</p>
              </div>
              <div className="segmented" role="group" aria-label={`Status de ${it.title}`}>
                {STATUSES.map((st) => (
                  <button
                    key={st}
                    className={it.status === st ? 'active' : ''}
                    onClick={() => onStatus(it.id, st)}
                  >
                    {STATUS_LABEL[st]}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>

        <button className="btn btn-primary block" onClick={onLog}>Registrar estudo neste tópico</button>
      </aside>
    </div>
  )
}
