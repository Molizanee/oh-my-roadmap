import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, fmtHours } from '../api.js'
import { linkText } from '../content.js'
import * as imp from '../importer.js'
import { Chevron, Dot, ExternalIcon, NameInput } from './ContentBlocks.jsx'
import './RoadmapForm.css'
import './ImportScreen.css'

// Tela "Importar roadmap" (MOL-93, PR D e E): Fonte, Escolher tópicos e Encaixar no plano. Nada é
// gravado antes do "Adicionar à timeline" (roadmap ativo) ou do "Gerar timeline" do Novo roadmap. O texto
// do arquivo aparece só como texto, nunca como HTML. Na aba "Link do roadmap.sh" o app só guarda o link:
// o botão abre o site numa aba nova, e o app nunca acessa, baixa nem lê o roadmap.sh.

const STEPS = ['Fonte', 'Escolher tópicos', 'Encaixar no plano']
const LEAD = 'Traga um roadmap de um arquivo, de um texto colado ou de um link do roadmap.sh. Você revisa os tópicos, marca o que já sabe e vê a nova previsão antes de gravar.'
const LEAD_PLACE = 'Confira para onde os tópicos vão e o que muda na previsão antes de adicionar à timeline.'
const PREVIEW_DELAY_MS = 300

function CheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

function PencilIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z" />
    </svg>
  )
}

function UploadIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <path d="M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
    </svg>
  )
}

function Footnote({ children }) {
  return <p className="caption muted im-foot">{children}</p>
}

function Steps({ step }) {
  return (
    <ol className="im-steps">
      {STEPS.map((label, i) => {
        const n = i + 1
        let state = ''
        if (n < step) state = 'done'
        else if (n === step) state = 'now'
        return (
          <li key={label} className={`im-step ${state}`} aria-current={n === step ? 'step' : undefined}>
            <span className="im-step-n">{n < step ? <CheckIcon /> : n}</span>
            {label}
          </li>
        )
      })}
    </ol>
  )
}

function Tabs({ tab, onTab }) {
  const item = (id, label) => (
    <button type="button" role="tab" aria-selected={tab === id} className={`im-tab${tab === id ? ' on' : ''}`}
      onClick={() => onTab(id)}>
      {label}
    </button>
  )
  return (
    <div className="im-tabs" role="tablist" aria-label="De onde vem o roadmap">
      {item('file', 'Arquivo')}
      {item('paste', 'Colar texto')}
      {item('link', 'Link do roadmap.sh')}
    </div>
  )
}

// ---------------------------------------------------------------- passo 1

function FileCard({ file, parsed, onChange }) {
  return (
    <div className="im-file">
      <span className="im-file-ok" aria-hidden="true"><CheckIcon /></span>
      <div className="im-file-text">
        <p className="im-file-name">{file}</p>
        <p className="caption muted">{imp.parsedText(parsed)}</p>
      </div>
      <button type="button" className="btn-text im-link" onClick={onChange}>Trocar arquivo</button>
    </div>
  )
}

function PasteField({ id, paste, error, onPaste, describedBy }) {
  const ids = [describedBy, error ? 'im-erro' : ''].filter(Boolean).join(' ')
  return (
    <>
      <textarea id={id} className="input im-textarea" value={paste} rows={12} spellCheck={false}
        placeholder={'# Seção A\n- Tópico 1\n- Tópico 2'} aria-invalid={Boolean(error)}
        aria-describedby={ids || undefined} onChange={(e) => onPaste(e.target.value)} />
      {error && <p className="rf-error" id="im-erro" role="alert">{error}</p>}
    </>
  )
}

// Aba "Link do roadmap.sh": o link é só guardado. O botão é um link comum para uma aba nova; com o
// link vazio ou inválido ele fica desligado. Nenhuma prévia é buscada do site.
function LinkStep({ link, paste, error, onLink, onPaste }) {
  const linkError = imp.roadmapLinkError(link)
  const ok = imp.roadmapLinkOk(link)
  return (
    <div className="im-paste">
      <label className="rf-label" htmlFor="im-link">Link do roadmap</label>
      <div className="im-link-row">
        <input id="im-link" className="input im-link-input" type="url" inputMode="url" autoComplete="off" spellCheck={false}
          value={link} placeholder="https://roadmap.sh/exemplo" maxLength={imp.ROADMAP_LINK_MAX + 100}
          aria-invalid={Boolean(linkError)} aria-describedby={linkError ? 'im-link-erro' : 'im-link-ajuda'}
          onChange={(e) => onLink(e.target.value)} />
        {ok ? (
          <a className="btn btn-outline im-open" href={link.trim()} target="_blank" rel="noopener noreferrer">
            Abrir no roadmap.sh <ExternalIcon />
          </a>
        ) : (
          <span className="btn btn-outline im-open off" aria-disabled="true">Abrir no roadmap.sh <ExternalIcon /></span>
        )}
      </div>
      {linkError
        ? <p className="rf-error" id="im-link-erro" role="alert">{linkError}</p>
        : <p className="caption muted" id="im-link-ajuda">O app guarda só este link. O botão abre o site em uma aba nova, e o app não lê nada de lá.</p>}
      <label className="rf-label im-topics-label" htmlFor="im-topicos">Tópicos</label>
      <p className="caption muted" id="im-topicos-ajuda">Copie do site os tópicos que você quer estudar e cole aqui.</p>
      <PasteField id="im-topicos" paste={paste} error={error} onPaste={onPaste} describedBy="im-topicos-ajuda" />
    </div>
  )
}

function SourceStep({ tab, file, paste, link, busy, error, onFile, onPaste, onLink }) {
  const input = useRef(null)
  const [over, setOver] = useState(false)
  const pick = () => input.current?.click()
  const drop = (e) => {
    e.preventDefault()
    setOver(false)
    const f = e.dataTransfer.files?.[0]
    if (f) onFile(f)
  }
  if (tab === 'link') return <LinkStep link={link} paste={paste} error={error} onLink={onLink} onPaste={onPaste} />
  if (tab === 'paste') {
    return (
      <div className="im-paste">
        <label className="rf-label" htmlFor="im-texto">Texto</label>
        <PasteField id="im-texto" paste={paste} error={error} onPaste={onPaste} />
      </div>
    )
  }
  return (
    <>
      <section className={`im-drop${over ? ' over' : ''}`} aria-label="Solte o arquivo aqui"
        onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop}>
        <UploadIcon />
        <p className="im-drop-title">Solte o arquivo aqui</p>
        <p className="caption muted">Aceita .md, .markdown, .txt e .json, até 256 KB. Um arquivo por vez.</p>
        <button type="button" className="btn btn-outline" onClick={pick} disabled={busy}>Escolher arquivo</button>
        <input ref={input} type="file" accept={imp.ACCEPT} hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f) }} />
      </section>
      {busy && <p className="caption muted">Lendo o arquivo…</p>}
      {error && <p className="rf-error" role="alert">{error}</p>}
      {!error && file.parsed && <FileCard file={file.name} parsed={file.parsed} onChange={pick} />}
    </>
  )
}

function SourcePanel({ canGo, hint, busy, onNext, onCancel }) {
  return (
    <>
      <p className="caption-upper">O que o importador entende</p>
      <dl className="im-rules">
        <div><dt>.md, .markdown e .txt</dt><dd>Cada título (#) vira uma seção e cada linha de lista (-) vira um tópico.</dd></div>
        <div><dt>.json</dt><dd>Formato próprio do Oh My Roadmap, com seções, tópicos, horas e links.</dd></div>
        <div><dt>Texto colado</dt><dd>Mesma regra do .md. Um sumário com um item por linha também serve.</dd></div>
        <div><dt>roadmap.sh</dt><dd>O app guarda só o link. Você abre o site e cola os tópicos aqui.</dd></div>
      </dl>
      <div className="im-buttons">
        <button type="button" className="btn btn-primary" disabled={!canGo || busy} onClick={onNext}
          aria-describedby={hint ? 'im-go-hint' : undefined}>
          {busy ? 'Lendo…' : 'Continuar'}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>Cancelar</button>
      </div>
      {hint && <p className="caption muted" id="im-go-hint">{hint}</p>}
      <Footnote>O app lê só o que você enviar aqui. Ele não acessa nenhum site.</Footnote>
    </>
  )
}

// ---------------------------------------------------------------- passo 2

function KnownButton({ on, label, onClick }) {
  return (
    <button type="button" className={`im-known${on ? ' on' : ''}`} aria-pressed={on} aria-label={label} onClick={onClick}>
      {on && <CheckIcon />}Já sei
    </button>
  )
}

function Title({ text, editing, label, onEdit, onSave, onCancel, strike }) {
  if (editing) return <NameInput initial={text} label={label} onSave={onSave} onCancel={onCancel} />
  return (
    <span className="im-title">
      <span className={strike ? 'im-strike' : ''}>{text}</span>
      <button type="button" className="btn-icon im-pencil" aria-label={`Renomear ${text}`} title="Renomear" onClick={onEdit}>
        <PencilIcon />
      </button>
    </span>
  )
}

function TargetCell({ section, tracks, onTarget }) {
  if (!imp.activeTopics(section).length) return <span className="muted">Fora</span>
  if (section.target.type === 'node') return <span className="im-track">{section.target.track || 'Tópico existente'}</span>
  const index = tracks.findIndex((t) => t.id === section.target.id)
  return (
    <span className="im-track">
      {index >= 0 && <Dot index={index} />}
      <select className="input im-select" aria-label={`Trilha de destino de ${section.title}`}
        value={imp.targetValue(section.target)} onChange={(e) => onTarget(imp.targetFromValue(e.target.value))}>
        <option value="new_section">Trilha nova</option>
        {tracks.map((t) => <option key={t.id} value={`section:${t.id}`}>{t.title}</option>)}
      </select>
    </span>
  )
}

function Hint({ section, suggestion, on }) {
  if (section.target.type === 'node' && section.prev) {
    return (
      <p className="caption muted im-hint">
        {imp.joinedText(section)}{' '}
        <button type="button" className="btn-text im-link" onClick={on.undo}>Desfazer</button>
      </p>
    )
  }
  if (!suggestion || !imp.activeTopics(section).length) return null
  const same = suggestion.target.type === 'section' && section.target.type === 'section' && section.target.id === suggestion.target.id
  if (same) return null
  return (
    <p className="caption muted im-hint">
      {imp.suggestionText(suggestion)}{' '}
      <button type="button" className="btn-text im-link" onClick={() => on.join(suggestion.target)}>
        {suggestion.target.type === 'node' ? 'Juntar' : 'Usar esta trilha'}
      </button>
    </p>
  )
}

function TopicRow({ section, topic, editing, on }) {
  return (
    <li className="im-topic">
      <span className="im-cell-title">
        <Title text={topic.title} editing={editing} label={`Nome do tópico ${topic.title}`} strike={topic.known}
          onEdit={() => on.edit(topic.key)} onSave={(v) => on.renameTopic(topic.key, v)} onCancel={on.stopEdit} />
        {topic.url && <span className="im-chip" title={topic.url}>{linkText(topic.url)}</span>}
      </span>
      <span className="caption muted">{fmtHours(topic.hours)}</span>
      <KnownButton on={topic.known} label={`Já sei ${topic.title}`} onClick={() => on.known(topic.key)} />
      <span className="caption muted">{topic.known || !section.include ? 'Fora' : ''}</span>
    </li>
  )
}

function SectionRow({ section, tracks, suggestion, editing, on }) {
  const allKnown = section.topics.every((t) => t.known)
  const out = !imp.activeTopics(section).length
  return (
    <li className="im-sec">
      <div className="im-sec-row">
        <label className="im-check-hit">
          <input type="checkbox" className="im-check" checked={section.include} aria-label={`Incluir ${section.title}`}
            onChange={on.include} />
        </label>
        <div className="im-cell-title">
          <span className="im-title-line">
            <button type="button" className="btn-icon im-open" aria-expanded={section.open}
              aria-label={`${section.open ? 'Fechar' : 'Abrir'} os tópicos de ${section.title}`} onClick={on.open}>
              <Chevron up={section.open} />
            </button>
            <Title text={section.title} editing={editing === ''} label={`Nome da seção ${section.title}`} strike={allKnown}
              onEdit={() => on.edit('')} onSave={on.rename} onCancel={on.stopEdit} />
            {!section.include && !allKnown && <span className="caption muted"> · deixar para depois</span>}
          </span>
          <Hint section={section} suggestion={suggestion} on={on} />
        </div>
        <span className="im-count">{imp.countText(section)}</span>
        <KnownButton on={allKnown} label={`Já sei toda a seção ${section.title}`} onClick={on.sectionKnown} />
        <span className={out ? 'muted' : ''}>
          <TargetCell section={section} tracks={tracks} onTarget={on.target} />
        </span>
      </div>
      {section.open && (
        <ul className="im-topics">
          {section.topics.map((t) => (
            <TopicRow key={t.key} section={section} topic={t} editing={editing === t.key} on={on} />
          ))}
        </ul>
      )}
    </li>
  )
}

function ChooseStep({ parsed, source, sel, setSel, tracks, tracksError, onSource }) {
  const [editing, setEditing] = useState(null) // { key, topic: '' (a seção) ou a chave do tópico }
  const totals = imp.selectionTotals(sel)
  const ignored = imp.ignoredText(parsed.ignored_lines)
  const handlers = (key) => ({
    include: () => setSel((s) => imp.toggleInclude(s, key)),
    open: () => setSel((s) => imp.toggleOpen(s, key)),
    sectionKnown: () => setSel((s) => imp.toggleSectionKnown(s, key)),
    known: (topicKey) => setSel((s) => imp.toggleKnown(s, key, topicKey)),
    target: (target) => setSel((s) => imp.setTarget(s, key, target)),
    join: (target) => setSel((s) => imp.join(s, key, target)),
    undo: () => setSel((s) => imp.undoJoin(s, key)),
    edit: (topic) => setEditing({ key, topic }),
    stopEdit: () => setEditing(null),
    rename: (title) => { setSel((s) => imp.renameSection(s, key, title)); setEditing(null) },
    renameTopic: (topicKey, title) => { setSel((s) => imp.renameTopic(s, key, topicKey, title)); setEditing(null) },
  })
  return (
    <>
      <p className="caption-upper">Fonte</p>
      <div className="im-file">
        <span className="im-file-ok" aria-hidden="true"><CheckIcon /></span>
        <div className="im-file-text">
          <p className="im-file-name">{source}</p>
          <p className="caption muted">{imp.parsedText(parsed)}</p>
        </div>
        <button type="button" className="btn-text im-link" onClick={onSource}>Trocar</button>
      </div>

      <div className="rf-section">
        <div className="rf-section-head">
          <h2 className="caption-upper">O que entra no seu roadmap</h2>
          <span className="caption muted">{totals.topics} de {totals.all} tópicos</span>
        </div>
        {ignored && <p className="im-notice">{ignored}</p>}
        {parsed.warnings.map((w) => <p key={w} className="im-notice">{w}</p>)}
        {tracksError && <p className="rf-error">Não consegui carregar as trilhas do roadmap ativo: {tracksError}</p>}
        <div className="rf-card im-table">
          <div className="im-head caption muted" aria-hidden="true">
            <span />
            <span>Seção do arquivo</span>
            <span>Tópicos</span>
            <span />
            <span>Vai para a trilha</span>
          </div>
          <ul className="im-secs">
            {sel.map((s) => (
              <SectionRow key={s.key} section={s} tracks={tracks} suggestion={imp.suggestionFor(parsed.suggestions, s.key)}
                editing={editing?.key === s.key ? editing.topic : null} on={handlers(s.key)} />
            ))}
          </ul>
        </div>
        <p className="caption muted">
          &quot;Já sei&quot; deixa o tópico de fora: ele não entra no roadmap nem soma horas. Seção desmarcada também fica
          de fora, sem contar como &quot;Já sei&quot;.
        </p>
      </div>
    </>
  )
}

function ChoosePanel({ sel, onNext, onBack }) {
  const totals = imp.selectionTotals(sel)
  return (
    <>
      <p className="caption-upper">Sua seleção</p>
      <p className="rf-total">{totals.topics} {totals.topics === 1 ? 'tópico' : 'tópicos'}</p>
      <p className="im-text">{imp.selectionText(totals)}</p>
      <p className="caption muted">
        No próximo passo você escolhe para onde vão, o roadmap ativo ou um novo, e vê a nova previsão de término.
      </p>
      {!totals.topics && <p className="rf-error">Escolha ao menos um tópico para continuar.</p>}
      <div className="im-buttons">
        <button type="button" className="btn btn-primary" disabled={!totals.topics} onClick={onNext}>Continuar</button>
        <button type="button" className="btn btn-outline" onClick={onBack}>Voltar</button>
      </div>
      <Footnote>O app lê só o que você enviou. Ele não acessa nenhum site.</Footnote>
    </>
  )
}

// ---------------------------------------------------------------- passo 3

function PlaceStep({ dest, setDest, activeTitle, sel, tracks }) {
  const rows = imp.planRows(sel, tracks)
  const totals = imp.selectionTotals(sel)
  const topics = rows.filter((r) => r.what === 'Tópico novo').length
  const option = (id, title, text) => (
    <label className={`im-option${dest === id ? ' on' : ''}`}>
      <input type="radio" name="im-destino" checked={dest === id} onChange={() => setDest(id)} />
      <span className="im-option-title">
        {title}
        <small className="caption muted">{text}</small>
      </span>
    </label>
  )
  return (
    <>
      <p className="caption-upper">Para onde vai</p>
      <div className="im-options" role="radiogroup" aria-label="Para onde vai">
        {option('active', `Adicionar ao roadmap ativo, ${activeTitle}`, 'Usa as metas diárias e os períodos que você já definiu.')}
        {option('new', 'Criar um roadmap novo',
          'Abre Novo roadmap com estes tópicos, para definir datas e metas. No fim, você escolhe se ele vira o ativo.')}
      </div>
      <div className="rf-section">
        <div className="rf-section-head">
          <h2 className="caption-upper">O que entra no plano</h2>
          <span className="caption muted">
            {topics} {topics === 1 ? 'tópico novo' : 'tópicos novos'} · {totals.topics} {totals.topics === 1 ? 'item' : 'itens'}
          </span>
        </div>
        <ul className="rf-card im-plan">
          {rows.map((r) => {
            const index = tracks.findIndex((t) => t.title === r.track)
            return (
              <li key={r.key}>
                <span className="im-plan-title"><Dot index={index >= 0 ? index : 3} />{r.title}</span>
                <span className="caption muted">{r.what}</span>
                <span className="caption muted">{r.track}</span>
                <strong className="caption">{r.items}</strong>
              </li>
            )
          })}
        </ul>
        <p className="caption muted">
          Cada seção do arquivo vira um tópico e cada tópico do arquivo vira um item, com as horas do arquivo (1 h quando
          não tem). Item com link guarda o link.
        </p>
      </div>
    </>
  )
}

function ActivePanel({ preview, error, totals, applying, applyError, unknown, onApply, onSeeRoadmap, onBack, onAdjust }) {
  const out = imp.outText(totals)
  let body = <p className="caption muted">Calculando…</p>
  if (error) body = <p className="rf-error" role="alert">{error}</p>
  else if (preview) {
    const finish = imp.finishText(preview.finish_before, preview.projected_finish)
    body = (
      <>
        <p className="rf-total">+{fmtHours(preview.hours_new)}</p>
        <p className="im-text">{imp.previewText(preview, totals.allOneHour)}</p>
        {out && <p className="caption muted">{out}</p>}
        <div className="rf-box im-finish">
          <div>
            <p className="caption muted">Previsão de término</p>
            <p className="im-finish-date">
              {finish.before && <><s>{finish.before}</s> → </>}
              <strong>{finish.after}</strong>
            </p>
          </div>
          <button type="button" className="btn-text im-link" onClick={onAdjust}>Ajustar metas</button>
        </div>
        <p className="caption muted">
          Os novos itens entram depois dos que você já tem, no ritmo das suas metas diárias. Com metas maiores, o término
          vem antes.
        </p>
        {preview.limit && <p className="rf-error">{preview.limit}</p>}
      </>
    )
  }
  return (
    <>
      <p className="caption-upper">O que muda no plano</p>
      {body}
      {applyError && <p className="rf-error" role="alert">{applyError}</p>}
      <div className="im-buttons">
        {unknown
          ? <button type="button" className="btn btn-primary" onClick={onSeeRoadmap}>Ver o roadmap</button>
          : (
            <button type="button" className="btn btn-primary" disabled={!preview || Boolean(preview.limit) || applying}
              onClick={onApply}>
              {applying ? 'Adicionando…' : 'Adicionar à timeline'}
            </button>
          )}
        <button type="button" className="btn btn-outline" onClick={onBack}>Voltar</button>
      </div>
      <Footnote>Nada é gravado antes de você confirmar.</Footnote>
    </>
  )
}

function NewPanel({ content, totals, onCreate, onBack }) {
  const hours = content.sections.flatMap((s) => s.nodes).reduce((a, n) => a + n.hours, 0)
  const out = imp.outText(totals)
  return (
    <>
      <p className="caption-upper">O que vai para o roadmap novo</p>
      <p className="rf-total">{fmtHours(hours)}</p>
      <p className="im-text">{imp.newText(content, totals.allOneHour)}</p>
      {out && <p className="caption muted">{out}</p>}
      <div className="rf-box">
        <p className="caption muted">Previsão de término</p>
        <p className="im-text">Aparece em Novo roadmap, depois que você definir datas e metas.</p>
      </div>
      <div className="im-buttons">
        <button type="button" className="btn btn-primary" onClick={onCreate}>Criar um roadmap novo</button>
        <button type="button" className="btn btn-outline" onClick={onBack}>Voltar</button>
      </div>
      <Footnote>Nada é gravado antes de você salvar o Novo roadmap.</Footnote>
    </>
  )
}

// ---------------------------------------------------------------- tela

function useImportPreview(enabled, body) {
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!enabled) return undefined
    setPreview(null)
    setError('')
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      try {
        setPreview(await api.importPreview(JSON.parse(body)))
      } catch (e) {
        if (!ctrl.signal.aborted) setError(imp.requestError(e))
      }
    }, PREVIEW_DELAY_MS)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [enabled, body])
  return [preview, error]
}

export default function ImportScreen({ activeTitle, onClose, onApplied, onCreateNew, onAdjustGoals }) {
  const [step, setStep] = useState(1)
  const [tab, setTab] = useState('file')
  const [file, setFile] = useState({ name: '', parsed: null, error: '' })
  const [paste, setPaste] = useState('')
  const [link, setLink] = useState('')
  const [pasteErr, setPasteErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [parsed, setParsed] = useState(null)
  const [source, setSource] = useState('')
  const [sel, setSel] = useState([])
  const [tracks, setTracks] = useState([])
  const [tracksError, setTracksError] = useState('')
  const [dest, setDest] = useState('active')
  const [applying, setApplying] = useState(false)
  const [applyError, setApplyError] = useState('')
  // A importação pode ter sido gravada sem a resposta chegar: não oferece "Adicionar" de novo.
  const [applyUnknown, setApplyUnknown] = useState(false)
  const titleRef = useRef(null)

  useEffect(() => {
    titleRef.current?.focus()
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [onClose])

  useEffect(() => {
    api.sections().then((out) => setTracks(out.sections)).catch((e) => setTracksError(imp.requestError(e)))
  }, [])

  const parse = useCallback(async (kind, content, filename, sourceUrl = '') => {
    setBusy(true)
    try {
      const payload = { kind, filename, content }
      if (sourceUrl) payload.source_url = sourceUrl
      return { out: await api.importParse(payload), error: '' }
    } catch (e) {
      return { out: null, error: imp.requestError(e) }
    } finally {
      setBusy(false)
    }
  }, [])

  const readFile = async (f) => {
    const bad = imp.fileError(f)
    if (bad) {
      setFile({ name: f.name, parsed: null, error: bad })
      return
    }
    let buffer
    try {
      buffer = await f.arrayBuffer()
    } catch {
      setFile({ name: f.name, parsed: null, error: imp.READ_FAILED })
      return
    }
    const { text, error } = imp.decode(buffer)
    if (error) {
      setFile({ name: f.name, parsed: null, error })
      return
    }
    const { out, error: parseError } = await parse(imp.kindOf(f.name), text, f.name.slice(0, 255))
    setFile({ name: f.name, parsed: out, error: parseError })
  }

  const start = (out, label) => {
    if (out !== parsed) {
      setParsed(out)
      setSel(imp.initialSelection(out))
    }
    setSource(label)
    setStep(2)
  }

  const next = async () => {
    if (tab === 'file') {
      start(file.parsed, file.name)
      return
    }
    const tooBig = imp.pasteError(paste)
    if (tooBig) {
      setPasteErr(tooBig)
      return
    }
    const fromLink = tab === 'link'
    if (fromLink && !imp.roadmapLinkOk(link)) return
    const { out, error } = await parse('text', paste, '', fromLink ? link.trim() : '')
    setPasteErr(error)
    if (out) start(out, fromLink ? 'Link do roadmap.sh' : 'Texto colado')
  }

  const body = useMemo(() => (parsed ? JSON.stringify(imp.importBody(parsed.roadmap_id, sel)) : ''), [parsed, sel])
  const [preview, previewError] = useImportPreview(step === 3 && dest === 'active' && Boolean(parsed), body)
  const totals = imp.selectionTotals(sel)
  const fresh = useMemo(() => imp.newContent(sel, tracks), [sel, tracks])

  const apply = async () => {
    setApplying(true)
    setApplyError('')
    try {
      await api.importApply(JSON.parse(body))
    } catch (e) {
      const { message, retry } = imp.applyFailure(e)
      setApplying(false)
      setApplyError(message)
      if (!retry) {
        setApplyUnknown(true)
        api.sections().then((out) => setTracks(out.sections)).catch(() => {})
      }
      return
    }
    await onApplied()
  }

  let canGo = paste.trim().length > 0
  if (tab === 'file') canGo = Boolean(file.parsed)
  else if (tab === 'link') canGo = canGo && imp.roadmapLinkOk(link)
  let main
  let panel
  if (step === 1) {
    main = (
      <>
        <p className="caption-upper">De onde vem o roadmap</p>
        <Tabs tab={tab} onTab={setTab} />
        <SourceStep tab={tab} file={file} paste={paste} link={link} busy={busy} error={tab === 'file' ? file.error : pasteErr}
          onFile={readFile} onPaste={(v) => { setPaste(v); setPasteErr('') }} onLink={(v) => { setLink(v); setPasteErr('') }} />
      </>
    )
    panel = <SourcePanel canGo={canGo} hint={imp.sourceHint(tab, paste, link)} busy={busy} onNext={next} onCancel={onClose} />
  } else if (step === 2) {
    main = <ChooseStep parsed={parsed} source={source} sel={sel} setSel={setSel} tracks={tracks} tracksError={tracksError}
      onSource={() => setStep(1)} />
    panel = <ChoosePanel sel={sel} onNext={() => setStep(3)} onBack={() => setStep(1)} />
  } else {
    main = <PlaceStep dest={dest} setDest={setDest} activeTitle={activeTitle} sel={sel} tracks={tracks} />
    panel = dest === 'active'
      ? <ActivePanel preview={preview} error={previewError} totals={totals} applying={applying} applyError={applyError}
        unknown={applyUnknown} onApply={apply} onSeeRoadmap={onApplied} onBack={() => setStep(2)} onAdjust={onAdjustGoals} />
      : <NewPanel content={fresh} totals={totals} onCreate={() => onCreateNew(fresh, parsed.title)} onBack={() => setStep(2)} />
  }

  return (
    <section className="rf im" aria-labelledby="im-title">
      <div className="container">
        <button type="button" className="btn-text rf-back" onClick={onClose}>‹ Roadmaps</button>
        <h1 className="display-xl rf-title" id="im-title" ref={titleRef} tabIndex={-1}>Importar roadmap</h1>
        <p className="body-lead">{step === 3 ? LEAD_PLACE : LEAD}</p>
        <Steps step={step} />
        <div className="rf-grid">
          <div className="rf-main">{main}</div>
          <aside className="card rf-preview" aria-live="polite">{panel}</aside>
        </div>
      </div>
    </section>
  )
}
