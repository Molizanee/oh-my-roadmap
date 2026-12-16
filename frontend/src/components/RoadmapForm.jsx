import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api.js'
import * as ops from '../content.js'
import ContentScreen from './ContentScreen.jsx'
import {
  CLASSES, LABEL_MAX, OBJECTIVE_MAX, SCHEDULE_MAX, TITLE_MAX, distribution, draftFromPlan, forecast, goalText,
  errorText, hoursPerDay, hoursText, newPeriod, previewBody, saveBody, sessionError, sortedTypes, summaryLine, validateDraft,
} from '../roadmapForm.js'
import { newPreviewBody, newRoadmapBody } from '../roadmaps.js'
import { MaterialsBlock, TracksBlock } from './ContentBlocks.jsx'
import SessionLengthField from './SessionLengthField.jsx'
import './RoadmapForm.css'

const PREVIEW_DELAY_MS = 400
const SAVED_FLASH_MS = 2000
const CLOSE_WAIT_MS = 3000 // espera os números novos da tela principal, no máximo isto

// "Editar roadmap" (o ativo) e "Novo roadmap" (MOL-92): o mesmo formulário, com textos e rotas próprios.
const MODES = {
  edit: {
    back: '‹ Roadmap',
    title: 'Editar roadmap',
    lead: 'Ajuste o roadmap ativo: nome, datas, metas e períodos. A prévia ao lado mostra como fica antes de salvar.',
    submit: 'Salvar',
    busy: 'Salvando…',
    failed: 'Não salvei',
    goalsNote: ' Mudar uma meta vale de hoje em diante.',
    previewNote: 'Dias off não geram atraso. Mudar uma meta vale de hoje em diante: os dias que já passaram não mudam.',
  },
  create: {
    back: '‹ Roadmaps',
    title: 'Novo roadmap',
    lead: 'Monte o roteiro do zero: nome, datas e quanto tempo você tem por dia. Ele fica salvo em Roadmaps, e você escolhe se vira o ativo.',
    submit: 'Gerar timeline',
    busy: 'Gerando…',
    failed: 'Não criei o roadmap',
    goalsNote: '',
    previewNote: 'Dias off não geram atraso.',
  },
}

function Field({ id, label, hint, error, children }) {
  return (
    <div className="rf-field">
      <label className="rf-label" htmlFor={id}>
        {label}
        {hint && <span className="muted"> {hint}</span>}
      </label>
      {children}
      {error && <p className="rf-error" id={`${id}-erro`}>{error}</p>}
    </div>
  )
}

function Swatch({ kind }) {
  return <span className={`rf-swatch rf-${kind}`} aria-hidden="true" />
}

function Preview({ preview, error, invalid, draft, dayTypes, creating, imported, note }) {
  const topics = creating ? preview?.topics_total : 0
  if (invalid === 'end') return <p className="caption muted">Escolha a data de fim para ver a prévia.</p>
  if (invalid) return <p className="caption muted">Corrija os campos marcados para ver a prévia.</p>
  if (error) return <p className="rf-error">Não consegui calcular a prévia: {error}</p>
  if (!preview) return <p className="caption muted">Calculando…</p>
  const total = preview.totals.days || 1
  const end = forecast(preview)
  return (
    <>
      <p className="rf-total">{hoursText(preview.totals.total_min)} de estudo</p>
      <p className="caption muted rf-sub">{summaryLine(preview)}</p>
      <div className="rf-strip" aria-hidden="true">
        {preview.segments.map((s) => (
          <span
            key={s.start_date}
            className={`rf-seg rf-${s.kind}`}
            style={{ flexGrow: s.days, flexBasis: `${(s.days / total) * 100}%` }}
            title={`${s.label || ''} ${s.start_date} a ${s.end_date}`.trim()}
          />
        ))}
      </div>
      <ul className="rf-dist">
        {distribution(preview, dayTypes).map((r) => (
          <li key={r.id}>
            <Swatch kind={r.kind} />
            <span className="rf-dist-name">{r.name}</span>
            <span className="muted">{r.days} {r.days === 1 ? 'dia' : 'dias'}</span>
            <strong>{hoursText(r.minutes)}</strong>
          </li>
        ))}
      </ul>
      <div className="rf-box">
        <p className="caption-upper">Horas por dia</p>
        <ul className="rf-hours">
          {hoursPerDay(dayTypes, draft).map((h) => (
            <li key={h.id}>
              <Swatch kind={h.kind} />
              <div>
                <p className="rf-hours-name">{h.name}</p>
                <p className="caption muted">{h.text}{h.schedule && `, ${h.schedule}`}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
      {creating && !topics && (
        <p className="rf-forecast">Sem itens ainda: a previsão de término aparece quando o roadmap tiver tópicos.</p>
      )}
      {creating && topics > 0 && (
        <div className="rf-box rf-finish">
          <div className="rf-finish-head">
            <p className="caption-upper">Previsão de término</p>
            <span className="caption muted">{ops.topicsText(topics, preview.hours_total)}</span>
          </div>
          <p className="rf-finish-date">{end.date || end.note}</p>
          {end.date && end.note && <p className={`caption ${preview.days_late ? 'rf-late' : 'muted'}`}>{end.note}</p>}
          <p className="caption muted">
            {imported ? 'No ritmo das metas diárias, com as horas de cada item.' : 'No ritmo das metas diárias, com 1 h por tópico.'}
          </p>
        </div>
      )}
      {!creating && (
        <p className="rf-forecast">
          {end.date ? <>Previsão de término: <strong>{end.date}</strong></> : end.note}
          {end.date && end.note && <span className={preview.days_late ? 'rf-late' : 'ok'}> · {end.note}</span>}
        </p>
      )}
      <p className="caption muted">{note}</p>
    </>
  )
}

export default function RoadmapForm({ plan, mode = 'edit', initialContent = null, onClose, onSaved, onCreated, leaveRef = null }) {
  const creating = mode === 'create'
  const text = MODES[mode]
  const [draft, setDraft] = useState(() => draftFromPlan(plan))
  const [preview, setPreview] = useState(null)
  const [previewError, setPreviewError] = useState('')
  const [msg, setMsg] = useState('')
  const [saving, setSaving] = useState(false)
  const [touched, setTouched] = useState(false)
  // Trilhas, tópicos e materiais (MOL-92 PR C). No Novo roadmap ficam só na tela até "Gerar timeline";
  // no Editar roadmap cada mudança é salva na hora (ver `change`).
  // `initialContent`: o Novo roadmap aberto pela importação (MOL-93) já vem com trilhas e tópicos.
  const [content, setContent] = useState(() => initialContent || ops.emptyContent())
  const [contentLoad, setContentLoad] = useState(creating ? 'ok' : 'loading')
  const [contentBusy, setContentBusy] = useState(false)
  const [failure, setFailure] = useState(null)
  const [savedId, setSavedId] = useState(null)
  const [contentVersion, setContentVersion] = useState(0)
  const contentChanged = useRef(false)
  const flashTimer = useRef(null)
  // #51: a tela "Conteúdo e ordem" abre no lugar do formulário; o rascunho daqui fica guardado.
  const [queueOpen, setQueueOpen] = useState(false)
  const queueOpenRef = useRef(false)

  const types = useMemo(() => sortedTypes(plan.day_types), [plan.day_types])
  const errors = useMemo(
    () => validateDraft(draft, plan.day_types, { requireEnd: creating }), [draft, plan.day_types, creating],
  )
  const invalid = Object.keys(errors).length > 0
  // A duração da sessão não muda a timeline: fora da validação da prévia, mas trava o salvar.
  const sessionErr = sessionError(draft)
  const body = useMemo(
    () => JSON.stringify(creating ? newPreviewBody(plan, draft, content) : previewBody(plan, draft)),
    [plan, draft, creating, content],
  )

  // Fechar depois de mudar trilhas no Editar roadmap: a tela principal recarrega (as mudanças já estão salvas).
  // Com a rede travada, a espera tem limite: a tela fecha e os números chegam depois.
  const close = useCallback(async () => {
    if (contentChanged.current) {
      contentChanged.current = false
      await Promise.race([onSaved(), new Promise((done) => { setTimeout(done, CLOSE_WAIT_MS) })])
    }
    onClose()
  }, [onSaved, onClose])
  // Fechou por fora (link do topo, botão voltar do navegador, sessão em outra aba): recarrega do mesmo jeito.
  const alive = useRef(true)
  const savedRef = useRef(onSaved)
  useEffect(() => {
    savedRef.current = onSaved
  }, [onSaved])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      if (contentChanged.current) void savedRef.current()
    }
  }, [])

  const loadContent = useCallback(async () => {
    setContentLoad('loading')
    try {
      const out = await api.sections()
      setContent({ sections: out.sections })
      setContentLoad('ok')
    } catch (e) {
      setContentLoad(errorText(e))
    }
  }, [])
  useEffect(() => {
    if (!creating) loadContent()
  }, [creating, loadContent])
  useEffect(() => () => clearTimeout(flashTimer.current), [])

  const flash = (id) => {
    clearTimeout(flashTimer.current)
    setSavedId(id)
    flashTimer.current = setTimeout(() => setSavedId(null), SAVED_FLASH_MS)
  }

  // Uma mudança nas trilhas: `local` muda o estado da tela; `remote` chama a rota e devolve o estado do
  // servidor. No Editar roadmap a tela mostra a mudança na hora e, se a rota falhar, mostra o que está
  // salvo no servidor (ops.runChange), com o aviso certo. `sectionId` é a trilha que mostra "Salvo"
  // (sem ele, a trilha nova). `verify`: "Tentar de novo", que confere o que está salvo antes de gravar.
  const change = async (local, remote, sectionId = null, verify = false) => {
    if (creating) {
      setContent((c) => local(c))
      return
    }
    const before = content
    const wanted = local(before)
    setContent(wanted)
    setContentBusy(true)
    setFailure(null)
    try {
      const out = await ops.runChange({ before, wanted, remote, reload: api.sections, verify })
      setContent(out.sections ? { sections: out.sections } : before)
      if (out.sections) {
        contentChanged.current = true
        setContentVersion((v) => v + 1)
      }
      if (out.state === 'saved') {
        const added = out.sections.find((x) => !before.sections.some((b) => b.id === x.id))
        const id = sectionId || added?.id
        if (id) flash(id)
      }
      if (out.message) {
        setFailure({ message: out.message, retry: out.retry ? () => change(local, remote, sectionId, true) : null })
      }
      return out // #57: o diálogo de remover lê `blocked`
    } finally {
      setContentBusy(false)
    }
  }

  const sectionOf = (nodeId) => content.sections.find((x) => x.nodes.some((n) => n.id === nodeId))?.id
  const actions = {
    addSection: (title) => change((c) => ops.addSection(c, title), () => api.addSection(title)),
    renameSection: (id, title) => change((c) => ops.renameSection(c, id, title), () => api.renameSection(id, title), id),
    removeSection: (id) => change((c) => ops.removeSection(c, id), () => api.deleteSection(id)),
    moveSection: (id, dir) => change(
      (c) => ops.moveSection(c, id, dir),
      () => api.orderSections(ops.moveSection(content, id, dir).sections.map((x) => x.id)),
      id,
    ),
    addTopic: (sectionId, title) =>
      change((c) => ops.addTopic(c, sectionId, title), () => api.addNode(sectionId, title), sectionId),
    renameTopic: (nodeId, title) =>
      change((c) => ops.renameTopic(c, nodeId, title), () => api.editNode(nodeId, { title }), sectionOf(nodeId)),
    removeTopic: (nodeId, sectionId) =>
      change((c) => ops.removeTopic(c, nodeId), () => api.deleteNode(nodeId), sectionId),
    moveTopic: (sectionId, nodeId, dir) => {
      const next = ops.moveTopic(content, sectionId, nodeId, dir)
      const ids = next.sections.find((x) => x.id === sectionId).nodes.map((n) => n.id)
      return change(() => next, () => api.orderNodes(sectionId, ids), sectionId)
    },
    moveTopicTo: (nodeId, toId) =>
      change((c) => ops.moveTopicTo(c, nodeId, toId), () => api.editNode(nodeId, { section_id: toId }), toId),
    saveMaterial: (m, from) => {
      const changes = ops.materialChanges(content, m, from)
      const call = () => ops.saveMaterialCall(api, content, m, from)
      return change((c) => ops.applyMaterialChanges(c, changes), call, m.sectionId)
    },
    removeMaterial: (sectionId, index) => {
      const changes = ops.removeMaterialChange(content, sectionId, index)
      const call = () => ops.removeMaterialCall(api, content, sectionId, index)
      return change((c) => ops.applyMaterialChanges(c, changes), call, sectionId)
    },
  }

  const titleRef = useRef(null)
  useEffect(() => {
    titleRef.current?.focus()
    const onKey = (e) => e.key === 'Escape' && !queueOpenRef.current && close()
    window.addEventListener('keydown', onKey)
    // A tela de edição cobre a página: só ela rola enquanto está aberta.
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [close])

  // Prévia "Como vai ficar": calculada no servidor sem gravar, um pouco depois da última mudança.
  useEffect(() => {
    if (invalid) return undefined
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const run = creating ? api.previewNewRoadmap : api.previewPlan
        setPreview(await run(JSON.parse(body), ctrl.signal))
        setPreviewError('')
      } catch (e) {
        if (e.name !== 'AbortError') setPreviewError(e.message)
      }
    }, PREVIEW_DELAY_MS)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [body, invalid, creating, contentVersion])

  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }))
  const setGoal = (typeId, cls, value) =>
    setDraft((d) => ({ ...d, goals: { ...d.goals, [typeId]: { ...d.goals[typeId], [cls]: Number(value) } } }))
  const setSchedule = (typeId, value) => setDraft((d) => ({ ...d, schedules: { ...d.schedules, [typeId]: value } }))
  const setPeriod = (key, field, value) =>
    setDraft((d) => ({ ...d, periods: d.periods.map((p) => (p.key === key ? { ...p, [field]: value } : p)) }))
  const removePeriod = (key) => setDraft((d) => ({ ...d, periods: d.periods.filter((p) => p.key !== key) }))
  const addPeriod = () =>
    setDraft((d) => ({ ...d, periods: [...d.periods, newPeriod(plan.today, plan.day_types)] }))

  const save = async (e) => {
    e.preventDefault()
    setTouched(true)
    if (invalid || sessionErr) {
      setMsg('Corrija os campos marcados antes de salvar.')
      return
    }
    setSaving(true)
    setMsg('')
    let created = null
    try {
      if (creating) created = await api.createRoadmap(newRoadmapBody(plan, draft, content))
      else await api.saveRoadmapEdit(saveBody(plan, draft))
    } catch (err) {
      setSaving(false)
      setMsg(`${text.failed}: ${errorText(err)}`)
      return
    }
    setSaving(false)
    if (creating) {
      await onCreated(created)
      return
    }
    await onSaved()
    contentChanged.current = false
    onClose()
  }

  const show = (key) => (touched || key.startsWith('period-') ? errors[key] : '')
  const endError = errors.end_date || show('end_required')
  // Só falta o fim (tela "Novo roadmap" recém-aberta): a prévia pede a data em vez de apontar erro.
  const onlyEnd = Object.keys(errors).length === 1 && errors.end_required
  let invalidKind = ''
  if (invalid) invalidKind = onlyEnd ? 'end' : 'fields'

  const openQueue = () => {
    queueOpenRef.current = true
    setQueueOpen(true)
  }
  const queueChanged = () => {
    if (!alive.current) { // o Editar roadmap também já fechou: recarrega a tela principal direto
      savedRef.current()
      return
    }
    contentChanged.current = true
    setContentVersion((v) => v + 1)
    loadContent()
  }
  const closeQueue = (changed) => {
    queueOpenRef.current = false
    setQueueOpen(false)
    if (changed) queueChanged()
  }
  if (queueOpen) {
    return <ContentScreen roadmapTitle={plan.title} onClose={closeQueue} onLateChange={queueChanged} leaveRef={leaveRef} />
  }

  return (
    <section className="rf" aria-labelledby="rf-title">
      <div className="container">
        <button type="button" className="btn-text rf-back" onClick={close}>{text.back}</button>
        <h1 className="display-xl rf-title" id="rf-title" ref={titleRef} tabIndex={-1}>{text.title}</h1>
        <p className="body-lead">{text.lead}</p>

        <form className="rf-grid" onSubmit={save} noValidate>
          <div className="rf-main">
            <Field id="rf-nome" label="Nome do roadmap" error={show('title')}>
              <input id="rf-nome" className="input rf-name" value={draft.title} maxLength={TITLE_MAX}
                aria-invalid={Boolean(show('title'))} onChange={(e) => set('title', e.target.value)} />
            </Field>
            <Field id="rf-objetivo" label="Objetivo">
              <input id="rf-objetivo" className="input" value={draft.objective} maxLength={OBJECTIVE_MAX}
                onChange={(e) => set('objective', e.target.value)} />
            </Field>
            <div className="rf-row">
              <Field id="rf-inicio" label="Começa em" error={show('start_date')}>
                <input id="rf-inicio" type="date" className="input" value={draft.start_date}
                  aria-invalid={Boolean(show('start_date'))} onChange={(e) => set('start_date', e.target.value)} />
              </Field>
              <Field id="rf-fim" label="Termina em" hint={creating ? '' : '(opcional)'} error={endError}>
                <input id="rf-fim" type="date" className="input" value={draft.end_date} min={draft.start_date}
                  aria-invalid={Boolean(endError)} aria-describedby={creating ? undefined : 'rf-fim-dica'}
                  onChange={(e) => set('end_date', e.target.value)} />
                {!creating && (
                  <p className="caption muted" id="rf-fim-dica">Vazio: o fim vira a previsão de término ao salvar.</p>
                )}
              </Field>
            </div>

            <div className="rf-section">
              <div className="rf-section-head">
                <h2 className="caption-upper">Meta diária por tipo de dia</h2>
                <span className="caption muted">Por tipo de dia e dia da semana</span>
              </div>
              <div className="rf-card">
                <table className="goal-grid rf-goals">
                  <thead>
                    <tr>
                      <th scope="col"><span className="caption muted">Tipo de dia</span></th>
                      {CLASSES.map(([c, label]) => (
                        <th scope="col" key={c}><span className="caption muted">{label}</span></th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {types.map((t) => (
                      <tr key={t.id}>
                        <th scope="row">
                          <div className="rf-type">
                            <Swatch kind={t.kind} />
                            <div>
                              <span>{t.name}</span>
                              {t.goals && (
                                <input className="input rf-schedule" value={draft.schedules[t.id]} maxLength={SCHEDULE_MAX}
                                  placeholder="Horário, ex.: 06:00 a 09:00" aria-label={`${t.name}, horário de estudo`}
                                  onChange={(e) => setSchedule(t.id, e.target.value)} />
                              )}
                            </div>
                          </div>
                        </th>
                        {t.goals ? (
                          CLASSES.map(([c, label]) => (
                            <td key={c}>
                              <select className="input" aria-label={`${t.name}, ${label}`} value={draft.goals[t.id][c]}
                                onChange={(e) => setGoal(t.id, c, e.target.value)}>
                                {plan.goal_options.map((m) => <option key={m} value={m}>{goalText(m)}</option>)}
                              </select>
                            </td>
                          ))
                        ) : (
                          <td colSpan={CLASSES.length} className="muted">Sem meta, em qualquer dia da semana</td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="caption muted">Cada célula aceita só 1h, 2h, 3h, 4h, 6h ou 8h. O horário é só informativo, sem lembrete.{text.goalsNote}</p>
            </div>

            <SessionLengthField choice={draft.session_choice} other={draft.session_other}
              error={touched || draft.session_other ? sessionErr : ''}
              onChoice={(value) => set('session_choice', value)} onOther={(value) => set('session_other', value)} />

            <div className="rf-section">
              <div className="rf-section-head">
                <h2 className="caption-upper">Períodos especiais</h2>
                <span className="caption muted">
                  Fora deles vale {plan.day_types.find((t) => t.id === plan.default_day_type_id)?.name || 'o tipo padrão'}
                </span>
              </div>
              <ul className="rf-card rf-periods">
                {draft.periods.map((p) => {
                  const err = errors[`period-${p.key}`]
                  return (
                    <li key={p.key} className="rf-period">
                      <div className="rf-period-fields">
                        <input type="date" className="input rf-p-start" value={p.start_date} aria-label="Início do período"
                          aria-invalid={Boolean(err)} onChange={(e) => setPeriod(p.key, 'start_date', e.target.value)} />
                        <input type="date" className="input rf-p-end" value={p.end_date} aria-label="Fim do período"
                          aria-invalid={Boolean(err)} onChange={(e) => setPeriod(p.key, 'end_date', e.target.value)} />
                        <input className="input rf-p-label" value={p.label} maxLength={LABEL_MAX} placeholder="Nome, ex.: Viagem"
                          aria-label="Nome do período" onChange={(e) => setPeriod(p.key, 'label', e.target.value)} />
                        <select className="input rf-p-type" value={p.day_type_id} aria-label="Tipo de dia do período"
                          onChange={(e) => setPeriod(p.key, 'day_type_id', e.target.value)}>
                          {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                        </select>
                        <button type="button" className="btn-icon rf-remove" aria-label={`Remover o período ${p.label || ''}`.trim()}
                          title="Remover" onClick={() => removePeriod(p.key)}>×</button>
                      </div>
                      {err && <p className="rf-error">{err}</p>}
                    </li>
                  )
                })}
                <li className="rf-period">
                  <button type="button" className="btn-text" onClick={addPeriod}>+ Adicionar período</button>
                </li>
              </ul>
              <p className="caption muted">Períodos do mesmo tipo não podem se cruzar. Quando os tipos são diferentes, vale o mais específico: Off, depois férias do trabalho, depois trabalho sem faculdade.</p>
            </div>

            {contentLoad === 'ok' ? (
              <>
                <TracksBlock content={content} creating={creating} busy={contentBusy} saved={savedId} failure={failure}
                  actions={actions} onOpenQueue={creating ? null : openQueue} />
                <MaterialsBlock content={content} busy={contentBusy} actions={actions} />
              </>
            ) : (
              <div className="rf-section">
                <div className="rf-section-head"><h2 className="caption-upper">Trilhas e tópicos</h2></div>
                {contentLoad === 'loading' ? (
                  <p className="caption muted">Carregando as trilhas…</p>
                ) : (
                  <p className="rf-error" role="alert">
                    Não consegui carregar as trilhas: {contentLoad}{' '}
                    <button type="button" className="btn-text" onClick={loadContent}>Tentar de novo</button>
                  </p>
                )}
              </div>
            )}

            <div className="rf-actions">
              {msg && <p className="rf-error" role="alert">{msg}</p>}
              <button type="button" className="btn btn-outline" onClick={close}>Cancelar</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? text.busy : text.submit}</button>
            </div>
          </div>

          <aside className="card rf-preview" aria-live="polite">
            <p className="caption-upper">Como vai ficar</p>
            <Preview preview={preview} error={previewError} invalid={invalidKind} draft={draft} dayTypes={plan.day_types}
              creating={creating} imported={Boolean(initialContent)} note={text.previewNote} />
          </aside>
        </form>
      </div>
    </section>
  )
}
