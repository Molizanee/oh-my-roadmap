import { useEffect, useRef, useState } from 'react'
import {
  DOTS, KINDS, MATERIAL_TITLE_MAX, MAX_MATERIALS, NAME_MAX, NAME_RULE, SAVE_FAILED, URL_MAX, allMaterials, headerText,
  limits, linkError, linkText, materialError, needsConfirm, nodeText, removeDialog, sectionText,
} from '../content.js'
import { fmtHours } from '../api.js'
import { isPhone } from '../mobile.js'
import './RoadmapList.css'

// Blocos "Trilhas e tópicos" e "Materiais que você já tem" (MOL-92 PR C), no "Novo roadmap" e no
// "Editar roadmap". As mudanças passam por `actions` (RoadmapForm): no Novo roadmap ficam na tela;
// no Editar roadmap são salvas na hora.

export function Chevron({ up }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <path d={up ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} />
    </svg>
  )
}

function Arrow({ up }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <path d={up ? 'M12 19V5M5 12l7-7 7 7' : 'M12 5v14M5 12l7 7 7-7'} />
    </svg>
  )
}

export function ExternalIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </svg>
  )
}

// Esc fecha o que está por cima (menu, confirmação, formulário) sem fechar a tela inteira.
export function useEscape(fn) {
  const ref = useRef(fn)
  useEffect(() => {
    ref.current = fn
  }, [fn])
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      ref.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}

export function Dot({ index }) {
  return <span className={`ct-dot ${DOTS[index % DOTS.length]}`} aria-hidden="true" />
}

// Campo de nome no lugar (trilha, tópico): Enter salva, Esc cancela, contador "N / 120".
export function NameInput({ initial = '', placeholder, label, onSave, onCancel, className = '' }) {
  const [value, setValue] = useState(initial)
  const [error, setError] = useState('')
  const ref = useRef(null)
  useEffect(() => ref.current?.focus(), [])
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onCancel()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (!value.trim()) setError(NAME_RULE)
      else onSave(value.trim())
    }
  }
  return (
    <div className={`ct-name ${className}`}>
      <div className={`ct-name-box${error ? ' invalid' : ''}`}>
        <input ref={ref} value={value} maxLength={NAME_MAX} placeholder={placeholder} aria-label={label}
          aria-invalid={Boolean(error)} onChange={(e) => { setValue(e.target.value); setError('') }} onKeyDown={onKey}
          onBlur={() => !value.trim() && onCancel()} />
        <span className="caption muted">{value.length} / {NAME_MAX}</span>
      </div>
      {error && <p className="rf-error">{error}</p>}
    </div>
  )
}

function Menu({ label, children, onClose }) {
  useEscape(onClose)
  return <div className="ct-menu" aria-label={label}>{children}</div>
}

function MenuButton({ label, open, onClick }) {
  return (
    <button type="button" className={`btn-icon ct-icon${open ? ' on' : ''}`} aria-label={label} aria-expanded={open} onClick={onClick}>⋯</button>
  )
}

function Confirm({ view, onConfirm, onCancel }) {
  const ref = useRef(null)
  useEffect(() => ref.current?.focus(), [])
  useEscape(onCancel)
  return (
    <div className="overlay center ad-overlay">
      <dialog className="ad" open aria-modal="true" aria-labelledby="ct-confirm-title">
        <h2 className="ad-title" id="ct-confirm-title">{view.title}</h2>
        <p className="ad-text">{view.text}</p>
        {view.blocked
          ? <p className="ct-confirm-blocked" role="alert">{view.blocked}</p>
          : <p className="ct-confirm-note">{view.note}</p>}
        <div className="ad-actions">
          <button type="button" className="btn btn-outline" ref={ref} onClick={onCancel}>{view.cancel}</button>
          <button type="button" className="btn ct-danger" onClick={onConfirm}>{view.action}</button>
        </div>
      </dialog>
    </div>
  )
}

function AddTopic({ disabled, reason, adding, onOpen, onSave, onCancel }) {
  if (adding) {
    return (
      <span className="ct-adding">
        <NameInput placeholder="Nome do tópico" label="Nome do tópico novo" className="ct-chip-input" onSave={onSave}
          onCancel={onCancel} />
        <span className="caption muted">Enter adiciona, Esc cancela</span>
      </span>
    )
  }
  return (
    <span className="ct-adding">
      <button type="button" className="ct-chip ct-chip-add" disabled={disabled} onClick={onOpen}>+ tópico</button>
      {disabled && reason && <span className="caption muted">{reason}</span>}
    </span>
  )
}

function Section({ section, index, count, content, busy, saved, actions, ui, setUi, onAskRemove }) {
  const open = ui.open === section.id
  const lim = limits(content)
  const others = content.sections.filter((s) => s.id !== section.id)
  const menuFor = (id) => ui.menu === id
  const toggleMenu = (id) => setUi({ ...ui, menu: menuFor(id) ? null : id, moving: false })
  const closeMenu = () => setUi({ ...ui, menu: null, moving: false })
  const addingHere = ui.adding === section.id
  const addTopicProps = {
    disabled: busy || Boolean(lim.topic), reason: lim.topic, adding: addingHere,
    onOpen: () => setUi({ ...ui, adding: section.id }),
    onSave: (title) => { setUi({ ...ui, adding: null }); actions.addTopic(section.id, title) },
    onCancel: () => setUi({ ...ui, adding: null }),
  }

  return (
    <li className="ct-section">
      <div className="ct-head">
        <Dot index={index} />
        {ui.renaming === section.id ? (
          <NameInput initial={section.title} label="Nome da trilha" onCancel={() => setUi({ ...ui, renaming: null })}
            onSave={(title) => { setUi({ ...ui, renaming: null }); actions.renameSection(section.id, title) }} />
        ) : (
          <span className="ct-title">{section.title}</span>
        )}
        <span className="caption muted ct-count">{sectionText(section)}</span>
        {saved && <span className="caption ct-saved">✓ Salvo</span>}
        {open && (
          <>
            <button type="button" className="btn-icon ct-icon" aria-label={`Subir a trilha ${section.title}`}
              disabled={busy || index === 0} onClick={() => actions.moveSection(section.id, -1)}><Arrow up /></button>
            <button type="button" className="btn-icon ct-icon" aria-label={`Descer a trilha ${section.title}`}
              disabled={busy || index === count - 1} onClick={() => actions.moveSection(section.id, 1)}><Arrow /></button>
            <span className="ct-menu-wrap">
              <MenuButton label={`Ações da trilha ${section.title}`} open={menuFor(section.id)}
                onClick={() => toggleMenu(section.id)} />
              {menuFor(section.id) && (
                <Menu label={`Ações da trilha ${section.title}`} onClose={closeMenu}>
                  <button type="button" disabled={busy}
                    onClick={() => setUi({ ...ui, menu: null, renaming: section.id })}>Renomear</button>
                  <button type="button" className="danger" disabled={busy}
                    onClick={() => { closeMenu(); onAskRemove({ section }) }}>Remover trilha</button>
                </Menu>
              )}
            </span>
          </>
        )}
        <button type="button" className={`btn-icon ct-icon${open ? ' on' : ''}`} aria-expanded={open}
          aria-label={open ? `Fechar a trilha ${section.title}` : `Abrir a trilha ${section.title}`}
          onClick={() => setUi({ ...ui, open: open ? null : section.id, menu: null, moving: false })}>
          <Chevron up={open} />
        </button>
      </div>

      {open ? (
        <ul className="ct-nodes">
          {section.nodes.map((n, i) => (
            <li key={n.id} className="ct-node">
              {ui.renaming === n.id ? (
                <NameInput initial={n.title} label="Nome do tópico" onCancel={() => setUi({ ...ui, renaming: null })}
                  onSave={(title) => { setUi({ ...ui, renaming: null }); actions.renameTopic(n.id, title) }} />
              ) : (
                <span className="ct-node-title">{n.title}</span>
              )}
              <span className="caption muted ct-count">{nodeText(n)}</span>
              <button type="button" className="btn-icon ct-icon" aria-label={`Subir o tópico ${n.title}`}
                disabled={busy || i === 0} onClick={() => actions.moveTopic(section.id, n.id, -1)}><Arrow up /></button>
              <button type="button" className="btn-icon ct-icon" aria-label={`Descer o tópico ${n.title}`}
                disabled={busy || i === section.nodes.length - 1} onClick={() => actions.moveTopic(section.id, n.id, 1)}>
                <Arrow />
              </button>
              <span className="ct-menu-wrap">
                <MenuButton label={`Ações do tópico ${n.title}`} open={menuFor(n.id)} onClick={() => toggleMenu(n.id)} />
                {menuFor(n.id) && (
                  <Menu label={`Ações do tópico ${n.title}`} onClose={closeMenu}>
                    <button type="button" disabled={busy}
                      onClick={() => setUi({ ...ui, menu: null, renaming: n.id })}>Renomear</button>
                    <button type="button" aria-expanded={ui.moving} disabled={busy || !others.length}
                      onClick={() => setUi({ ...ui, moving: !ui.moving })}>
                      Mover para outra trilha <span aria-hidden="true">›</span>
                    </button>
                    {ui.moving && others.map((o) => (
                      <button key={o.id} type="button" className="sub"
                        onClick={() => { closeMenu(); actions.moveTopicTo(n.id, o.id) }}>
                        <Dot index={content.sections.indexOf(o)} /> {o.title}
                      </button>
                    ))}
                    <button type="button" className="danger" disabled={busy}
                      onClick={() => { closeMenu(); onAskRemove({ node: n, section }) }}>Remover tópico</button>
                  </Menu>
                )}
              </span>
            </li>
          ))}
          <li className="ct-node ct-node-add"><AddTopic {...addTopicProps} /></li>
        </ul>
      ) : (
        <div className="ct-chips">
          {section.nodes.map((n) => (
            // #58: espaço fixo antes do ponto. Num inline-flex, o espaço comum do começo do span sumia.
            <span key={n.id} className="ct-chip">{n.title}<span className="muted">&nbsp;· {fmtHours(n.hours)}</span></span>
          ))}
          <AddTopic {...addTopicProps} />
        </div>
      )}
    </li>
  )
}

export function TracksBlock({ content, creating, busy, saved, failure, actions, onOpenQueue = null }) {
  const [ui, setUi] = useState({ open: null, menu: null, moving: false, renaming: null, adding: null, newSection: false })
  const [removing, setRemoving] = useState(null) // { section } ou { node, section }
  const lim = limits(content)
  // #49 (B15): no celular o aviso de falha nascia fora da tela, abaixo da lista.
  const failureRef = useRef(null)
  useEffect(() => {
    if (failure && isPhone(window)) failureRef.current?.scrollIntoView({ block: 'nearest' })
  }, [failure])

  const askRemove = (what) => {
    if (what.node) {
      if (creating) actions.removeTopic(what.node.id, what.section.id)
      else setRemoving(what)
    } else if (needsConfirm(what.section, creating)) setRemoving(what)
    else actions.removeSection(what.section.id)
  }
  // #57: se o servidor recusar (sessão de estudo aberta), o diálogo volta com o motivo.
  const confirmRemove = async () => {
    const what = removing
    setRemoving(null)
    const out = what.node
      ? await actions.removeTopic(what.node.id, what.section.id)
      : await actions.removeSection(what.section.id)
    if (out?.blocked) setRemoving({ node: what.node, section: what.section, blocked: out.blocked })
  }

  return (
    <div className="rf-section">
      <div className="rf-section-head">
        <h2 className="caption-upper">Trilhas e tópicos</h2>
        <span className="caption muted">{headerText(content)}</span>
        {/* #51: itens e horas de cada tópico ficam na tela Conteúdo e ordem (só no Editar roadmap). */}
        {onOpenQueue && (
          <button type="button" className="btn-text ct-open-queue" disabled={busy} onClick={onOpenQueue}>
            Editar conteúdo e ordem ›
          </button>
        )}
      </div>
      <ul className="rf-card ct-list">
        {content.sections.map((s, i) => (
          <Section key={s.id} section={s} index={i} count={content.sections.length} content={content}
            busy={busy} saved={saved === s.id} actions={actions} ui={ui} setUi={setUi} onAskRemove={askRemove} />
        ))}
        <li className="ct-section ct-add-section">
          {ui.newSection ? (
            <div className="ct-head">
              <Dot index={content.sections.length} />
              <div className="ct-new-section">
                <NameInput placeholder="Nome da trilha" label="Nome da trilha nova" onCancel={() => setUi({ ...ui, newSection: false })}
                  onSave={(title) => { setUi({ ...ui, newSection: false }); actions.addSection(title) }} />
                <span className="caption muted">Enter adiciona, Esc cancela</span>
              </div>
            </div>
          ) : (
            <div className="ct-add-row">
              <button type="button" className="btn-text" disabled={busy || Boolean(lim.section)}
                onClick={() => setUi({ ...ui, newSection: true })}>+ Adicionar trilha</button>
              {lim.section && <span className="caption muted">{lim.section}</span>}
            </div>
          )}
        </li>
      </ul>
      {failure && (
        <div className="ct-failure" role="alert" ref={failureRef}>
          <span>{failure.message || SAVE_FAILED}</span>
          {failure.retry && <button type="button" className="btn-text" onClick={failure.retry}>Tentar de novo</button>}
        </div>
      )}
      <p className="caption muted">
        Tópico novo nasce com 1 item de 1 h, com o mesmo nome. Abra a trilha pela seta para renomear, reordenar, mover ou remover tópicos.
      </p>
      {removing && (
        <Confirm
          key={removing.blocked ? 'blocked' : 'ask'}
          view={removeDialog(removing)}
          onConfirm={confirmRemove}
          onCancel={() => setRemoving(null)}
        />
      )}
    </div>
  )
}

const EMPTY_MATERIAL = { kind: 'course', title: '', url: '', sectionId: '' }

function MaterialForm({ initial, sections, editing, busy, onSave, onCancel }) {
  const [m, setM] = useState(initial)
  const ref = useRef(null)
  useEffect(() => ref.current?.focus(), [])
  useEscape(onCancel)
  const urlError = linkError(m.url)
  // Trilha de destino cheia: não cabe material novo (editar na mesma trilha continua valendo).
  const target = sections.find((s) => s.id === m.sectionId)
  const full = target && (!editing || initial.sectionId !== m.sectionId) && target.materials.length >= MAX_MATERIALS
  const invalid = Boolean(materialError(m)) || !target || full
  const set = (k, v) => setM((x) => ({ ...x, [k]: v }))
  // Enter num campo do material não envia o formulário do roadmap inteiro.
  const noSubmit = (e) => e.key === 'Enter' && e.preventDefault()
  return (
    <div className="ct-mform">
      <fieldset className="rf-field ct-kind-field">
        <legend className="rf-label">Tipo</legend>
        <div className="ct-seg">
          {KINDS.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={m.kind === k} className={m.kind === k ? 'on' : ''}
              onClick={() => set('kind', k)}>{label}</button>
          ))}
        </div>
      </fieldset>
      <div className="rf-field">
        <label className="rf-label" htmlFor="ct-m-title">Título</label>
        <div className="ct-name-box">
          <input id="ct-m-title" ref={ref} value={m.title} maxLength={MATERIAL_TITLE_MAX} placeholder="Ex.: Curso de exemplo"
            onKeyDown={noSubmit} onChange={(e) => set('title', e.target.value)} />
          <span className="caption muted">{m.title.length} / {MATERIAL_TITLE_MAX}</span>
        </div>
      </div>
      <div className="rf-field">
        <label className="rf-label" htmlFor="ct-m-url">Link <span className="muted">opcional</span></label>
        <input id="ct-m-url" className="input" value={m.url} maxLength={URL_MAX} placeholder="https://"
          aria-invalid={Boolean(urlError)} onKeyDown={noSubmit} onChange={(e) => set('url', e.target.value)} />
        {urlError && <p className="rf-error">{urlError}</p>}
      </div>
      <div className="rf-field">
        <label className="rf-label" htmlFor="ct-m-section">Trilha</label>
        <select id="ct-m-section" className="input" value={m.sectionId} onChange={(e) => set('sectionId', e.target.value)}>
          {sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
        {full && <p className="caption muted">Limite de {MAX_MATERIALS} materiais por trilha.</p>}
      </div>
      <div className="ct-mform-actions">
        <button type="button" className="btn btn-outline" onClick={onCancel}>Cancelar</button>
        <button type="button" className="btn btn-primary" disabled={busy || invalid} onClick={() => onSave(m)}>
          {editing ? 'Salvar' : 'Adicionar'}
        </button>
      </div>
    </div>
  )
}

const KIND_LABEL = Object.fromEntries(KINDS)

export function MaterialsBlock({ content, busy, actions }) {
  const [form, setForm] = useState(null) // { initial, from }
  const [menu, setMenu] = useState(null)
  const rows = allMaterials(content)
  const full = content.sections.length > 0 && content.sections.every((s) => limits(content, s).material)
  const firstFree = content.sections.find((s) => !limits(content, s).material)

  const open = (row, key) => {
    setMenu(null)
    if (row) {
      const initial = { kind: row.kind, title: row.title, url: row.url || '', sectionId: row.sectionId }
      setForm({ initial, from: row, key })
    } else setForm({ initial: { ...EMPTY_MATERIAL, sectionId: firstFree.id }, from: null, key: null })
  }
  const cancel = () => setForm(null)
  const save = (m) => {
    const from = form.from && { sectionId: form.from.sectionId, index: form.from.index }
    setForm(null)
    actions.saveMaterial(m, from)
  }

  let addReason = ''
  if (!content.sections.length) addReason = 'Adicione uma trilha antes.'
  else if (full) addReason = `Limite de ${MAX_MATERIALS} materiais por trilha.`

  return (
    <div className="rf-section">
      <div className="rf-section-head">
        <h2 className="caption-upper">Materiais que você já tem</h2>
        <span className="caption muted">Cada material fica em uma trilha</span>
      </div>
      <ul className="rf-card ct-list">
        {rows.map((r) => {
          const key = `${r.sectionId}-${r.index}`
          if (form?.key === key) {
            return (
              <li key={key} className="ct-material">
                <MaterialForm initial={form.initial} sections={content.sections} editing busy={busy} onSave={save}
                  onCancel={cancel} />
              </li>
            )
          }
          return (
          <li key={key} className="ct-material">
            <span className="ct-kind">{KIND_LABEL[r.kind]}</span>
            <div className="ct-m-text">
              <span className="ct-title">{r.title}</span>
              {r.url ? (
                <a className="caption ct-link" href={r.url} target="_blank" rel="noopener noreferrer">
                  {linkText(r.url)} <ExternalIcon />
                </a>
              ) : (
                <span className="caption muted">Sem link</span>
              )}
            </div>
            <span className="ct-tag"><Dot index={content.sections.findIndex((s) => s.id === r.sectionId)} /> {r.sectionTitle}</span>
            <span className="ct-menu-wrap">
              <MenuButton label={`Ações do material ${r.title}`} open={menu === key} onClick={() => setMenu(menu === key ? null : key)} />
              {menu === key && (
                <Menu label={`Ações do material ${r.title}`} onClose={() => setMenu(null)}>
                  <button type="button" disabled={busy} onClick={() => open(r, key)}>Editar</button>
                  <button type="button" className="danger" disabled={busy}
                    onClick={() => { setMenu(null); actions.removeMaterial(r.sectionId, r.index) }}>Remover material</button>
                </Menu>
              )}
            </span>
          </li>
          )
        })}
        <li className="ct-material ct-material-add">
          {form && !form.key ? (
            <MaterialForm initial={form.initial} sections={content.sections} editing={false} busy={busy}
              onSave={save} onCancel={cancel} />
          ) : (
            <div className="ct-add-row">
              <button type="button" className="btn-text" disabled={busy || Boolean(addReason) || Boolean(form)}
                onClick={() => open(null)}>
                + Adicionar material
              </button>
              <span className="caption muted">{addReason || '· curso, livro ou outro, com link opcional'}</span>
            </div>
          )}
        </li>
      </ul>
    </div>
  )
}
