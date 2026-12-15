// Tela "Importar roadmap" (MOL-93, PR D): leitura do arquivo, seleção do passo 2 e corpos do passo 3.
// Funções puras, testadas em tests/importer.test.js. O texto importado só aparece como texto (nunca HTML).
//
// A seleção é uma lista de seções do arquivo: { key, title, include, open, target, prev, topics }.
// `target` é para onde a seção vai no roadmap ativo: { type: 'new_section' } (trilha nova com o nome
// da seção), { type: 'section', id } (tópico novo numa trilha que existe) ou { type: 'node', id, title,
// track } (os itens entram no fim de um tópico que existe, pelo "Juntar"). Cada seção do arquivo vira um
// tópico, e cada tópico do arquivo vira um item.

import { fmtHours } from './api.js'
import { localId } from './content.js'

export const FILE_MAX = 256 * 1024
export const TOO_BIG = 'O conteúdo passa de 256 KB.'
export const BODY_TOO_BIG = 'O conteúdo passa de 1 MB.'
export const NOT_UTF8 = 'O arquivo não está em UTF-8'
export const READ_FAILED = 'Não deu para ler o arquivo. Escolha de novo.'
export const BAD_TYPE = 'Use um arquivo .md, .markdown, .txt ou .json.'
export const NO_TOPICS = 'Não achei tópicos. Use # para seções e - para tópicos, ou cole um sumário com um item por linha.'
export const ACCEPT = '.md,.markdown,.txt,.json'
export const NEW_TRACK = { type: 'new_section', id: '' }

const KINDS = { md: 'md', markdown: 'md', txt: 'text', json: 'json' }
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`
}

// ---------------------------------------------------------------- passo 1: arquivo e texto colado

// O tipo vem da extensão; o servidor confere o conteúdo.
export function kindOf(name) {
  const dot = (name || '').lastIndexOf('.')
  if (dot < 0) return ''
  return KINDS[name.slice(dot + 1).toLowerCase()] || ''
}

// Conferido antes de ler: extensão e tamanho (o arquivo grande nem é carregado).
export function fileError(file) {
  if (!kindOf(file.name)) return BAD_TYPE
  return file.size > FILE_MAX ? TOO_BIG : ''
}

// Bytes em texto. `fatal`: byte inválido dá erro em vez de virar "�"; o BOM sai.
export function decode(buffer) {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), error: '' }
  } catch {
    return { text: '', error: NOT_UTF8 }
  }
}

// O limite é em bytes: o `length` do texto conta unidades UTF-16.
export function textBytes(text) {
  return new TextEncoder().encode(text).length
}

export function pasteError(text) {
  return textBytes(text || '') > FILE_MAX ? TOO_BIG : ''
}

export const EMPTY_PASTE = 'Cole o texto com os tópicos para continuar.'
export const EMPTY_LINK = 'Cole o link do roadmap.sh para continuar.'

// Por que o "Continuar" está desligado nas abas de texto (texto vazio, só com espaço ou NBSP, ou sem
// link). Na aba Arquivo a área de soltar já explica. Link inválido já mostra o próprio erro.
export function sourceHint(tab, paste, link) {
  if (tab === 'file') return ''
  if (!(paste || '').trim()) return EMPTY_PASTE
  if (tab === 'link' && !(link || '').trim()) return EMPTY_LINK
  return ''
}

// ---------------------------------------------------------------- passo 1: link do roadmap.sh (PR E)
// O app só guarda o link nos tópicos sem link próprio: nunca acessa, baixa nem lê o roadmap.sh.

export const ROADMAP_SH_PREFIX = 'https://roadmap.sh/'
export const ROADMAP_LINK_MAX = 2000
export const NOT_ROADMAP_SH =
  'Este link não é do roadmap.sh. Use um link como https://roadmap.sh/exemplo, ou cole o texto na aba "Colar texto".'

// Mesma regra do servidor: https://roadmap.sh/..., até 2000 caracteres, sem espaço nem caractere de
// controle. Vazio não é erro (o campo só pede o link); `roadmapLinkOk` diz se dá para continuar.
export function roadmapLinkError(value) {
  const link = (value || '').trim()
  if (!link) return ''
  const bad = !link.startsWith(ROADMAP_SH_PREFIX) || link.length > ROADMAP_LINK_MAX || /[\s\p{Cc}]/u.test(link)
  return bad ? NOT_ROADMAP_SH : ''
}

export function roadmapLinkOk(value) {
  return Boolean((value || '').trim()) && !roadmapLinkError(value)
}

export const APPLY_UNKNOWN =
  'Não deu para confirmar se a importação foi gravada. Veja o roadmap antes de importar de novo.'

// Falha do "Adicionar à timeline". Um 4xx é recusa do servidor: nada foi gravado (o apply é uma
// transação só) e dá para tentar de novo. Sem resposta ou com 5xx, o servidor pode ter gravado e a
// resposta se perdido: repetir importaria tudo em dobro, então a tela não oferece repetir.
export function applyFailure(e) {
  if (e?.status >= 400 && e?.status < 500) return { message: requestError(e), retry: true }
  return { message: APPLY_UNKNOWN, retry: false }
}

// Mensagem de uma chamada que falhou: o 413 vira uma frase clara; o resto usa o `detail` do servidor.
export function requestError(e) {
  if (e?.status === 413) return BODY_TOO_BIG
  if (typeof e?.detail === 'string') return e.detail
  if (Array.isArray(e?.detail)) return 'Algum campo tem um valor inválido'
  return e?.message || 'Não deu para importar. Tente de novo.'
}

export function topicCount(parsed) {
  return parsed.sections.reduce((a, s) => a + s.topics.length, 0)
}

// "Roadmap de exemplo lido: 6 seções, 18 tópicos."
export function parsedText(parsed) {
  const head = parsed.title ? `${parsed.title} lido` : 'Lido'
  return `${head}: ${plural(parsed.sections.length, 'seção', 'seções')}, ${plural(topicCount(parsed), 'tópico', 'tópicos')}.`
}

export function ignoredText(count) {
  if (!count) return ''
  const lines = count === 1 ? '1 linha ignorada' : `${count} linhas ignoradas`
  return `${lines}: texto sem # nem marcador de lista.`
}

// ---------------------------------------------------------------- passo 2: seleção

export function initialSelection(parsed) {
  return parsed.sections.map((s) => ({
    key: s.key,
    title: s.title,
    include: true,
    open: false,
    target: NEW_TRACK,
    prev: null,
    topics: s.topics.map((t) => ({ key: t.key, title: t.title, hours: t.hours, url: t.url || '', known: Boolean(t.known) })),
  }))
}

function mapSection(sel, key, fn) {
  return sel.map((s) => (s.key === key ? fn(s) : s))
}

function mapTopic(sel, key, topicKey, fn) {
  return mapSection(sel, key, (s) => ({ ...s, topics: s.topics.map((t) => (t.key === topicKey ? fn(t) : t)) }))
}

export function toggleInclude(sel, key) {
  return mapSection(sel, key, (s) => ({ ...s, include: !s.include }))
}

export function toggleOpen(sel, key) {
  return mapSection(sel, key, (s) => ({ ...s, open: !s.open }))
}

export function toggleKnown(sel, key, topicKey) {
  return mapTopic(sel, key, topicKey, (t) => ({ ...t, known: !t.known }))
}

// "Já sei" da seção: marca todos os tópicos; se todos já estão marcados, desmarca todos.
export function toggleSectionKnown(sel, key) {
  return mapSection(sel, key, (s) => {
    const known = !s.topics.every((t) => t.known)
    return { ...s, topics: s.topics.map((t) => ({ ...t, known })) }
  })
}

export function renameSection(sel, key, title) {
  return mapSection(sel, key, (s) => ({ ...s, title: title.trim() }))
}

export function renameTopic(sel, key, topicKey, title) {
  return mapTopic(sel, key, topicKey, (t) => ({ ...t, title: title.trim() }))
}

export function setTarget(sel, key, target) {
  return mapSection(sel, key, (s) => ({ ...s, target, prev: null }))
}

// "Juntar" guarda o destino anterior para o "Desfazer".
export function join(sel, key, target) {
  return mapSection(sel, key, (s) => ({ ...s, target, prev: s.target }))
}

export function undoJoin(sel, key) {
  return mapSection(sel, key, (s) => ({ ...s, target: s.prev || NEW_TRACK, prev: null }))
}

// Valor do <select> "Vai para a trilha" e o destino de volta.
export function targetValue(target) {
  return target.type === 'section' ? `section:${target.id}` : 'new_section'
}

export function targetFromValue(value) {
  return value.startsWith('section:') ? { type: 'section', id: value.slice('section:'.length) } : NEW_TRACK
}

// Tópicos que entram: os da seção marcada, menos os de "Já sei".
export function activeTopics(section) {
  return section.include ? section.topics.filter((t) => !t.known) : []
}

// "3 de 4" quando falta algum; "4" quando entram todos.
export function countText(section) {
  const n = activeTopics(section).length
  return n === section.topics.length ? `${n}` : `${n} de ${section.topics.length}`
}

export function selectionTotals(sel) {
  const out = { topics: 0, hours: 0, sections: 0, known: 0, later: 0, all: 0, allOneHour: true }
  for (const s of sel) {
    out.all += s.topics.length
    out.known += s.topics.filter((t) => t.known).length
    if (!s.include) out.later += s.topics.filter((t) => !t.known).length
    const active = activeTopics(s)
    if (active.length) out.sections += 1
    out.topics += active.length
    out.hours += active.reduce((a, t) => a + t.hours, 0)
    if (active.some((t) => t.hours !== 1)) out.allOneHour = false
  }
  out.hours = Math.round(out.hours * 100) / 100
  return out
}

// 'ficaram de fora por "Já sei"' e 'ficam para depois', com o sujeito no começo.
function leftOut(known, later) {
  const k = known === 1 ? '1 tópico ficou de fora por "Já sei"' : `${known} tópicos ficaram de fora por "Já sei"`
  const verb = later === 1 ? 'fica' : 'ficam'
  if (known && later) return `${k} e ${later} ${verb} para depois.`
  if (known) return `${k}.`
  if (later) return `${plural(later, 'tópico', 'tópicos')} ${verb} para depois.`
  return ''
}

// Painel do passo 2: "13 h de estudo, em 4 seções do arquivo. 3 tópicos ficaram de fora por "Já sei" e 2 ficam para depois."
export function selectionText(t) {
  const head = `${fmtHours(t.hours)} de estudo, em ${plural(t.sections, 'seção do arquivo', 'seções do arquivo')}.`
  const tail = leftOut(t.known, t.later)
  return tail ? `${head} ${tail}` : head
}

// Passo 3: "Ficaram de fora: 3 tópicos do arquivo por "Já sei" e 2 para depois."
export function outText(t) {
  const parts = []
  if (t.known) parts.push(`${plural(t.known, 'tópico do arquivo', 'tópicos do arquivo')} por "Já sei"`)
  if (t.later) parts.push(`${t.later} para depois`)
  return parts.length ? `Ficaram de fora: ${parts.join(' e ')}.` : ''
}

// Sugestão de "Juntar" mais forte da seção (nunca aplicada sozinha).
export function suggestionFor(suggestions, key) {
  return (suggestions || []).find((x) => x.section_key === key) || null
}

export function suggestionText(sug) {
  const t = sug.target
  if (t.type === 'node') return t.track ? `Parecida com o tópico ${t.title}, da ${t.track}.` : `Parecida com o tópico ${t.title}.`
  return `Parecida com a trilha ${t.title}.`
}

export function joinedText(section) {
  return `Junta com o tópico ${section.target.title}.`
}

// ---------------------------------------------------------------- passo 3: corpos e textos

function chosen(sel) {
  return sel
    .map((s) => ({ s, items: activeTopics(s).map((t) => ({ title: t.title, hours: t.hours, url: t.url })) }))
    .filter((x) => x.items.length)
}

// Corpo da prévia e do apply no roadmap ativo. Os ids de trilha e tópico são os do servidor.
export function importBody(roadmapId, sel) {
  return {
    roadmap_id: roadmapId,
    sections: chosen(sel).map(({ s, items }) => ({ title: s.title, target: { type: s.target.type, id: s.target.id || '' }, items })),
  }
}

function trackName(s, tracks) {
  if (s.target.type === 'node') return s.target.track || ''
  if (s.target.type === 'section') return tracks.find((t) => t.id === s.target.id)?.title || ''
  return 'Trilha nova'
}

// Linhas de "O que entra no plano".
export function planRows(sel, tracks) {
  return chosen(sel).map(({ s, items }) => ({
    key: s.key,
    title: s.title,
    what: s.target.type === 'node' ? `Junta com o tópico ${s.target.title}` : 'Tópico novo',
    track: trackName(s, tracks),
    items: plural(items.length, 'item', 'itens'),
  }))
}

// Painel do roadmap ativo: "3 tópicos novos e 13 itens a mais, de 1 h cada."
export function previewText(preview, allOneHour) {
  const items = `${plural(preview.items_new, 'item', 'itens')} a mais`
  const head = preview.topics_new ? `${plural(preview.topics_new, 'tópico novo', 'tópicos novos')} e ${items}` : items
  return `${head}${allOneHour ? ', de 1 h cada' : ''}.`
}

function dateText(iso, withYear) {
  const [y, m, d] = iso.split('-').map(Number)
  return withYear ? `${d} ${MONTHS[m - 1]} ${y}` : `${d} ${MONTHS[m - 1]}`
}

// "30 jun → 13 jul 2027": o antes só aparece quando a data muda; o ano dele, só quando é outro.
export function finishText(before, after) {
  if (!after) return { before: '', after: 'Sem previsão de término nos próximos 3 anos' }
  const changed = before && before !== after
  const sameYear = changed && before.slice(0, 4) === after.slice(0, 4)
  return { before: changed ? dateText(before, !sameYear) : '', after: dateText(after, true) }
}

// "Criar um roadmap novo": o conteúdo do Novo roadmap. As trilhas têm o nome da trilha de destino
// (a seção do arquivo, a trilha escolhida ou a trilha do tópico juntado). Seções juntadas ao mesmo
// tópico viram um tópico só.
export function newContent(sel, tracks) {
  const sections = []
  const byTrack = new Map()
  const byNode = new Map()
  for (const { s, items } of chosen(sel)) {
    const joined = s.target.type === 'node'
    const track = (joined ? s.target.track : trackName(s, tracks)) || s.title
    const trackTitle = s.target.type === 'new_section' ? s.title : track
    let section = byTrack.get(trackTitle)
    if (!section) {
      section = { id: localId('s'), title: trackTitle, materials: [], nodes: [] }
      byTrack.set(trackTitle, section)
      sections.push(section)
    }
    const old = joined ? byNode.get(s.target.id) : null
    if (old) {
      old.importItems = [...old.importItems, ...items]
      old.items = old.importItems.length
      old.hours = old.importItems.reduce((a, it) => a + it.hours, 0)
      continue
    }
    const node = {
      id: localId('n'),
      title: joined ? s.target.title : s.title,
      items: items.length,
      hours: items.reduce((a, it) => a + it.hours, 0),
      with_progress: 0,
      importItems: items,
    }
    if (joined) byNode.set(s.target.id, node)
    section.nodes.push(node)
  }
  return { sections }
}

// Painel do roadmap novo: "4 tópicos e 13 itens, de 1 h cada."
export function newText(content, allOneHour) {
  const nodes = content.sections.flatMap((s) => s.nodes)
  const items = nodes.reduce((a, n) => a + n.items, 0)
  return `${plural(nodes.length, 'tópico', 'tópicos')} e ${plural(items, 'item', 'itens')}${allOneHour ? ', de 1 h cada' : ''}.`
}
