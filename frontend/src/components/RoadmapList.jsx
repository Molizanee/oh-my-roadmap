import { forecastLine, hoursLeftText, itemsText, isExpired, percentDone, periodLine, rangeText } from '../roadmaps.js'
import './RoadmapList.css'

function AlertIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v4M12 16h.01" />
    </svg>
  )
}

function Progress({ r, today }) {
  const line = forecastLine(r, today)
  return (
    <div className="rl-progress">
      <div className="rl-progress-head">
        <span className="rl-items">{itemsText(r)}</span>
        {r.items_total > 0 && <span className="rl-left">{hoursLeftText(r)}</span>}
      </div>
      {r.items_total > 0 && (
        <span className="bar rl-bar" role="img" aria-label={`${percentDone(r)}% concluído`}>
          <span style={{ width: `${percentDone(r)}%` }} />
        </span>
      )}
      {line.expired ? (
        <p className="rl-note rl-expired">
          <AlertIcon />
          <span>
            {r.status === 'active' ? <strong>Datas vencidas:</strong> : 'Datas vencidas:'} {line.text}
            {line.hint && `. ${line.hint}`}
          </span>
        </p>
      ) : (
        <p className="rl-note">{line.text}</p>
      )}
    </div>
  )
}

function ActiveCard({ r, today, onEdit, onOpen }) {
  const expired = isExpired(r, today)
  return (
    <li className="rl-card active">
      <div className="rl-identity">
        <p className="rl-eyebrow">
          <span className="rl-badge">Ativo</span>
          <span className="caption-upper">{periodLine(r, today)}</span>
        </p>
        <h2 className="rl-name">{r.title}</h2>
      </div>
      <Progress r={r} today={today} />
      <div className="rl-actions">
        {expired ? (
          <>
            <button type="button" className="btn btn-outline" onClick={onOpen}>Abrir</button>
            <button type="button" className="btn btn-primary" onClick={onEdit}>Editar roadmap</button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-outline" onClick={onEdit}>Editar</button>
            <button type="button" className="btn btn-primary" onClick={onOpen}>Abrir</button>
          </>
        )}
      </div>
    </li>
  )
}

function PausedCard({ r, today, onActivate }) {
  return (
    <li className="rl-card">
      <div className="rl-identity">
        <h2 className="rl-name small">{r.title}</h2>
        <p className="rl-sub">Pausado · {rangeText(r)}</p>
      </div>
      <Progress r={r} today={today} />
      <div className="rl-actions">
        <button type="button" className="btn btn-outline" onClick={() => onActivate(r)}>Tornar ativo</button>
      </div>
    </li>
  )
}

// Tela "Seus roadmaps" (MOL-92): o ativo primeiro, depois os pausados. Sem excluir nem arquivar.
export default function RoadmapList({ roadmaps, today, error, onEdit, onOpen, onActivate, onNew, onImport, busy }) {
  return (
    <section className="rl container" aria-labelledby="rl-title">
      <p className="caption-upper rl-count">Roadmaps · {roadmaps ? roadmaps.length : '…'} no total</p>
      <h1 className="rl-title" id="rl-title">Seus roadmaps</h1>
      <p className="body-lead rl-lead">
        Só um fica ativo por vez. O ativo abre na tela principal, preenche o Estudo de hoje e recebe os minutos das sessões.
      </p>
      {error && <p className="error-banner">Não consegui carregar os roadmaps: {error}</p>}
      {roadmaps && (
        <ul className="rl-list">
          {roadmaps.map((r) => (r.status === 'active' ? (
            <ActiveCard key={r.id} r={r} today={today} onOpen={onOpen} onEdit={onEdit} />
          ) : (
            <PausedCard key={r.id} r={r} today={today} onActivate={onActivate} />
          )))}
          <li className="rl-card rl-new">
            <div>
              <p className="rl-new-title">Criar outro roadmap</p>
              <p className="rl-sub">Ao gerar a timeline, você escolhe se ele vira o ativo.</p>
            </div>
            <div className="rl-actions">
              <button type="button" className="btn-text rl-link" onClick={onImport} disabled={busy}>Importar roadmap</button>
              <button type="button" className="btn btn-outline" onClick={onNew}>+ Novo roadmap</button>
            </div>
          </li>
        </ul>
      )}
    </section>
  )
}
