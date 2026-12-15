import { fmtMin } from '../api.js'
import {
  actionFor, capitalize, firstDayLabel, goalMetSummary, isClosed, itemLink, itemLinkLabel, itemMeta, longDate, needsMarkDone,
  nextDaySummary, notStartedSummary, notStartedTitle, studySummary, studyTitle, todayView,
} from '../today.js'
import { sessionsHint } from '../mobile.js'
import usePhone from '../usePhone.js'

// Card "Estudo de hoje" (MOL-86, Paper "Estudo de hoje: estados"): resumo do dia, itens da agenda e ação.
// O card só escolhe o item e os minutos e chama onStart; o timer da sessão (MOL-87) fica no SessionTimer.

function CheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true">
      <path d="M3 7.5l2.5 2.5L11 4.5" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function TimerIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7.6" r="5" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M7 5v2.8l1.8 1.1M5.5 1.4h3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}

function Shell({ dashed = false, eyebrow, title, text, middle = null, actions = null, actionsAtEnd = false }) {
  return (
    <div className={`card today-card${dashed ? ' dashed' : ''}`}>
      <div className="today-summary">
        {eyebrow}
        <h2 className="today-title">{title}</h2>
        <p className="today-text">{text}</p>
      </div>
      <div className="today-middle">{middle}</div>
      <div className={`today-actions${actionsAtEnd ? ' end' : ''}`}>{actions}</div>
    </div>
  )
}

function Eyebrow({ date }) {
  return <span className="today-eyebrow">Hoje · {capitalize(longDate(date))}</span>
}

function ItemRow({ item, onToggle, onMarkDone }) {
  const done = item.status === 'done'
  return (
    <li className="today-row">
      <button
        type="button"
        className={`today-check${done ? ' done' : ''}`}
        aria-pressed={done}
        aria-label={done ? `Desmarcar ${item.title}` : `Marcar ${item.title} como feito`}
        onClick={() => onToggle(item)}
      >
        {done && <CheckIcon />}
      </button>
      <span className={`today-item-title${isClosed(item) ? ' closed' : ''}`}>
        {item.title}
        {item.continued && !isClosed(item) && <span className="today-tag">continua</span>}
      </span>
      <ItemLink item={item} />
      {needsMarkDone(item) ? (
        <button type="button" className="btn-text today-mark" onClick={() => onMarkDone(item)}>
          Marcar como feito
        </button>
      ) : (
        <span className="today-item-meta">{itemMeta(item)}</span>
      )}
    </li>
  )
}

function ItemList({ items, onToggle, onMarkDone }) {
  return (
    <ul className="today-items">
      {items.map((it) => <ItemRow key={it.id} item={it} onToggle={onToggle} onMarkDone={onMarkDone} />)}
    </ul>
  )
}

// Atalho do item (MOL-93): fica na linha, entre o nome e o tempo. Sem link, nada aparece.
function ItemLink({ item }) {
  const href = itemLink(item)
  if (!href) return null
  return (
    <a className={`today-item-link${isClosed(item) ? ' closed' : ''}`} href={href} target="_blank"
      rel="noopener noreferrer" title={href}>
      {itemLinkLabel(href)}
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M4 2h6v6M10 2L3 9" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </a>
  )
}

/** Botão da sessão ou "Marcar como feito" (left_min 0: não abre o timer). */
function ActionButton({ action, label, outline, onStart, onMarkDone }) {
  const cls = `btn ${outline ? 'btn-outline' : 'btn-primary'}`
  if (action.kind === 'mark_done') {
    return <button type="button" className={cls} onClick={() => onMarkDone(action.item)}>Marcar como feito</button>
  }
  return <button type="button" className={cls} onClick={() => onStart(action.item, action.minutes)}>{label}</button>
}

// #49: no celular a dica embaixo de "Começar sessão" é "Sessões de 45 min, alarme no fim".
function sessionHint(action, next, phone) {
  if (phone) return <span className="today-hint">{sessionsHint(action.minutes)}</span>
  return <span className="today-hint with-icon"><TimerIcon />Sessão de {fmtMin(action.minutes)} em {next.title}</span>
}

function StudyActions({ next, phone, onStart, onMarkDone }) {
  const action = actionFor(next)
  if (!action) return null
  const hint = action.kind === 'session'
    ? sessionHint(action, next, phone)
    : <span className="today-hint">{next.title}: o tempo estimado já foi registrado.</span>
  return (
    <div className="today-cta">
      <ActionButton action={action} label="Começar sessão" onStart={onStart} onMarkDone={onMarkDone} />
      {hint}
    </div>
  )
}

function AheadActions({ ahead, onStart, onMarkDone }) {
  const action = actionFor(ahead)
  if (!action) {
    return <div className="today-cta"><span className="today-hint">Nada mais para adiantar.</span></div>
  }
  return (
    <div className="today-cta">
      <ActionButton action={action} label="Adiantar um item" outline onStart={onStart} onMarkDone={onMarkDone} />
      <span className="today-hint">Próximo: {ahead.title}. Soma minutos, a meta de hoje já está fechada.</span>
    </div>
  )
}

function Skeleton() {
  return (
    <div className="card today-card" aria-busy="true" aria-label="Carregando o estudo de hoje">
      <div className="today-summary">
        <span className="today-skel short" />
        <span className="today-skel title" />
        <span className="today-skel" />
      </div>
      <div className="today-middle">
        <span className="today-skel" />
        <span className="today-skel" />
        <span className="today-skel" />
      </div>
      <div className="today-actions" />
    </div>
  )
}

function ErrorCard({ onRetry }) {
  const eyebrow = (
    <span className="today-eyebrow error">
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path d="M7 3.8v3.8M7 9.9v.3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
      Hoje · Não carregou
    </span>
  )
  return (
    <Shell
      eyebrow={eyebrow}
      title="Não deu para carregar o estudo de hoje"
      text="Seu progresso continua salvo. Confira a conexão e tente de novo."
      actionsAtEnd
      actions={<button type="button" className="btn btn-outline" onClick={onRetry}>Tentar de novo</button>}
    />
  )
}

function TodayContent({ agenda, phone, onStart, onMarkDone, onToggle, onEdit, onImport }) {
  const view = todayView(agenda)
  const { today } = view
  const eyebrow = <Eyebrow date={today.date} />
  const list = <ItemList items={today.items} onToggle={onToggle} onMarkDone={onMarkDone} />

  switch (view.state) {
    case 'off':
      return (
        <Shell
          dashed
          eyebrow={eyebrow}
          title="Dia Off"
          text="Hoje não tem meta nem itens. Off não quebra a sequência, a contagem de dias fica como está."
          middle={view.next && (
            <div className="today-next">
              <span className="today-eyebrow">Próximo dia de estudo</span>
              <p className="today-next-date">{capitalize(longDate(view.next.date))}</p>
              <p className="today-text">{nextDaySummary(view.next)}</p>
            </div>
          )}
        />
      )
    case 'not_started':
      return (
        <Shell
          eyebrow={eyebrow}
          title={notStartedTitle(view.daysUntil)}
          text={notStartedSummary(view.first)}
          middle={(
            <>
              <span className="today-eyebrow list-label">{firstDayLabel(view.first, view.daysUntil)}</span>
              <ul className="today-items">
                {view.first.items.map((it) => (
                  <li key={it.id} className="today-row read-only">
                    <span className="today-item-title">{it.title}</span>
                    <ItemLink item={it} />
                    <span className="today-item-meta">{fmtMin(it.minutes)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        />
      )
    case 'outside':
      return (
        <Shell
          eyebrow={eyebrow}
          title="Fora do plano"
          text="Hoje está fora das datas do plano. Ajuste as datas em Editar roadmap para voltar a ter agenda."
        />
      )
    case 'goal_met':
      return (
        <Shell
          eyebrow={eyebrow}
          title="Meta batida"
          text={goalMetSummary(today)}
          middle={list}
          actions={<AheadActions ahead={view.ahead} onStart={onStart} onMarkDone={onMarkDone} />}
        />
      )
    case 'finished':
      return (
        <Shell
          eyebrow={eyebrow}
          title="Roadmap concluído"
          text="Você fechou todos os itens deste roadmap."
          middle={today.items.length > 0 && list}
        />
      )
    case 'empty':
      return (
        <Shell
          eyebrow={eyebrow}
          title="Nada na agenda de hoje"
          text={`A meta do dia é ${fmtMin(today.goal_min)}, mas este roadmap ainda não tem itens para preencher. Adicione tópicos ou importe um roadmap.`}
          actionsAtEnd
          actions={(
            <div className="today-cta">
              {/* #49: "Editar roadmap" abre a edição, como a engrenagem do topo. No celular fica só ele. */}
              <button type="button" className="btn btn-outline" onClick={onEdit}>Editar roadmap</button>
              {!phone && <button type="button" className="btn-text today-link" onClick={onImport}>Importar roadmap</button>}
            </div>
          )}
        />
      )
    default:
      return (
        <Shell
          eyebrow={eyebrow}
          title={studyTitle(today, view.next)}
          text={studySummary(today)}
          middle={list}
          actions={<StudyActions next={view.next} phone={phone} onStart={onStart} onMarkDone={onMarkDone} />}
        />
      )
  }
}

export default function TodayCard({ agenda, error, onRetry, onStart, onMarkDone, onToggle, onEdit, onImport }) {
  const phone = usePhone()
  let body
  if (error) body = <ErrorCard onRetry={onRetry} />
  else if (agenda) body = (
    <TodayContent agenda={agenda} phone={phone} onStart={onStart} onMarkDone={onMarkDone} onToggle={onToggle}
      onEdit={onEdit} onImport={onImport} />
  )
  else body = <Skeleton />
  return (
    <section id="hoje" className="today-section" aria-label="Estudo de hoje">
      <div className="container">{body}</div>
    </section>
  )
}
