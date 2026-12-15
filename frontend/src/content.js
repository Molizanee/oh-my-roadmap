// Blocos "Trilhas e tópicos" e "Materiais que você já tem" (MOL-92 PR C). Funções puras, testadas em
// tests/content.test.js.
//
// O estado tem o formato do GET /api/sections: { sections: [{ id, title, materials, nodes: [{ id,
// title, items, hours, with_progress, studied_min }] }] }. No "Novo roadmap" ele vive só na tela (ids locais, cada
// tópico com 1 item de 1 h) e vai inteiro no "Gerar timeline". No "Editar roadmap" a tela aplica a
// mudança na hora, chama a rota e troca pelo estado que o servidor devolve; se a rota falhar, mostra o
// que está salvo no servidor (recoverFromFailure).

import { fmtHours, fmtMin } from './api.js'

export const NAME_MAX = 120
export const MATERIAL_TITLE_MAX = 200
export const URL_MAX = 2000
export const MAX_SECTIONS = 50
export const MAX_NODES = 300
export const MAX_ITEMS = 3000
export const MAX_MATERIALS = 50
export const NAME_RULE = 'Dê um nome de 1 a 120 caracteres.'
export const LINK_RULE = 'Use um link que comece com https://'
export const SAVE_FAILED = 'Não deu para salvar esta mudança. A lista abaixo mostra o que está salvo agora.'
export const SAVE_UNKNOWN =
  'Não deu para salvar esta mudança nem conferir o que ficou salvo. Feche e abra "Editar roadmap" de novo.'
export const MATERIALS_CONFLICT = 'Os materiais mudaram em outra aba. A lista foi atualizada: confira e faça a mudança de novo.'
export const SAVED_NO_REPLY = 'A mudança foi salva, mas a resposta do servidor não chegou. A lista abaixo mostra o que está salvo agora.'
// #57: o servidor recusa remover tópico (ou trilha) com sessão de estudo aberta; o texto dele vem no 409.
export const OPEN_SESSION_BLOCK = 'Este tópico tem uma sessão de estudo aberta. Termine a sessão para remover.'
export const CHANGED_ELSEWHERE =
  'A lista mudou em outra aba ou aparelho e não deu para confirmar esta mudança. A lista abaixo mostra o que está salvo agora: confira e, se precisar, faça a mudança de novo.'
export const KINDS = [
  ['course', 'Curso'],
  ['book', 'Livro'],
  ['other', 'Outro'],
]
// Cor do ponto de cada trilha, pela ordem (o desenho usa 3 tons e repete).
export const DOTS = ['dot-1', 'dot-2', 'dot-3', 'dot-4']

let nextId = 0
export function localId(prefix) {
  nextId += 1
  return `local-${prefix}-${nextId}`
}

export function emptyContent() {
  return { sections: [] }
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`
}

export function totals(content) {
  const nodes = content.sections.flatMap((s) => s.nodes)
  return {
    sections: content.sections.length,
    nodes: nodes.length,
    items: nodes.reduce((a, n) => a + n.items, 0),
    hours: nodes.reduce((a, n) => a + n.hours, 0),
    materials: content.sections.reduce((a, s) => a + s.materials.length, 0),
  }
}

// Cabeçalho do bloco: "3 trilhas · 7 tópicos · 7 h".
export function headerText(content) {
  const t = totals(content)
  return `${plural(t.sections, 'trilha', 'trilhas')} · ${plural(t.nodes, 'tópico', 'tópicos')} · ${fmtHours(t.hours)}`
}

// Linha da trilha: "3 tópicos · 3 h" ou "Sem tópicos".
export function sectionText(section) {
  if (!section.nodes.length) return 'Sem tópicos'
  const hours = section.nodes.reduce((a, n) => a + n.hours, 0)
  return `${plural(section.nodes.length, 'tópico', 'tópicos')} · ${fmtHours(hours)}`
}

// Linha do tópico na trilha aberta: "1 item · 1 h".
export function nodeText(node) {
  return `${plural(node.items, 'item', 'itens')} · ${fmtHours(node.hours)}`
}

// Os espaços que o str.strip() do backend tira das pontas (str.isspace do Python). O trim() do JS não
// é igual: tira também o U+FEFF e deixa U+001C a U+001F e U+0085. A tela monta o nome como o backend
// grava, para a conferência depois de uma resposta perdida não ver "mudou em outra aba" à toa.
const SERVER_SPACES = new Set(['\t', '\n', '\v', '\f', '\r', '\x1c', '\x1d', '\x1e', '\x1f', ' ', '\x85', '\xa0',
  '\u1680', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000',
  ...Array.from({ length: 11 }, (_, i) => String.fromCodePoint(0x2000 + i))])

export function serverTrim(text = '') {
  let start = 0
  let end = text.length
  while (start < end && SERVER_SPACES.has(text[start])) start += 1
  while (end > start && SERVER_SPACES.has(text[end - 1])) end -= 1
  return text.slice(start, end)
}

// Tira das pontas os espaços dos dois lados (trim() do JS e strip() do backend). O que sai daqui o
// backend grava igual, e um link com U+FEFF na frente continua passando como passava.
function trimBoth(text = '') {
  let s = text
  for (let t = serverTrim(s.trim()); t !== s; t = serverTrim(s.trim())) s = t
  return s
}

// Mesmas regras do backend: 1 a 120 caracteres depois de tirar os espaços das pontas.
export function nameError(title) {
  const t = (title || '').trim()
  return t && t.length <= NAME_MAX ? '' : NAME_RULE
}

function hasSpaceOrControl(text) {
  return [...text].some((ch) => ch.trim() === '' || ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127)
}

// Link opcional, só https, com site, sem espaço, até 2.000 caracteres.
export function linkError(url) {
  const u = (url || '').trim()
  if (!u) return ''
  if (u.length > URL_MAX || !u.startsWith('https://') || u.startsWith('https:///') || hasSpaceOrControl(u)) return LINK_RULE
  try {
    return new URL(u).hostname ? '' : LINK_RULE
  } catch {
    return LINK_RULE
  }
}

// O link como aparece na linha: site e caminho, sem "https://" e sem a barra do fim.
export function linkText(url) {
  try {
    const u = new URL(url)
    return `${u.hostname}${u.pathname === '/' ? '' : u.pathname}`
  } catch {
    return url
  }
}

export function materialError(m) {
  const title = (m.title || '').trim()
  if (!title || title.length > MATERIAL_TITLE_MAX) return 'Dê um título de 1 a 200 caracteres.'
  return linkError(m.url)
}

// Motivo de cada controle desligado no limite (texto ao lado do controle).
export function limits(content, section = null) {
  const t = totals(content)
  let topic = ''
  if (t.nodes >= MAX_NODES) topic = `Limite de ${MAX_NODES} tópicos por roadmap.`
  else if (t.items >= MAX_ITEMS) topic = 'Limite de 3.000 itens por roadmap.'
  return {
    section: t.sections >= MAX_SECTIONS ? `Limite de ${MAX_SECTIONS} trilhas por roadmap.` : '',
    topic,
    material: section && section.materials.length >= MAX_MATERIALS ? `Limite de ${MAX_MATERIALS} materiais por trilha.` : '',
  }
}

// ---------------------------------------------------------------- mudanças (puras)

function mapSection(content, id, fn) {
  return { ...content, sections: content.sections.map((s) => (s.id === id ? fn(s) : s)) }
}

function swap(list, index, dir) {
  const j = index + dir
  if (index < 0 || j < 0 || j >= list.length) return list
  const out = [...list]
  ;[out[index], out[j]] = [out[j], out[index]]
  return out
}

export function addSection(content, title, id = localId('s')) {
  return { ...content, sections: [...content.sections, { id, title: serverTrim(title), materials: [], nodes: [] }] }
}

export function renameSection(content, id, title) {
  return mapSection(content, id, (s) => ({ ...s, title: serverTrim(title) }))
}

export function removeSection(content, id) {
  return { ...content, sections: content.sections.filter((s) => s.id !== id) }
}

// dir: -1 sobe, +1 desce.
export function moveSection(content, id, dir) {
  return { ...content, sections: swap(content.sections, content.sections.findIndex((s) => s.id === id), dir) }
}

export function addTopic(content, sectionId, title, id = localId('n')) {
  const node = { id, title: serverTrim(title), items: 1, hours: 1, with_progress: 0 }
  return mapSection(content, sectionId, (s) => ({ ...s, nodes: [...s.nodes, node] }))
}

export function renameTopic(content, nodeId, title) {
  return {
    ...content,
    sections: content.sections.map((s) => ({
      ...s, nodes: s.nodes.map((n) => (n.id === nodeId ? { ...n, title: serverTrim(title) } : n)),
    })),
  }
}

export function removeTopic(content, nodeId) {
  return { ...content, sections: content.sections.map((s) => ({ ...s, nodes: s.nodes.filter((n) => n.id !== nodeId) })) }
}

export function moveTopic(content, sectionId, nodeId, dir) {
  return mapSection(content, sectionId, (s) => ({ ...s, nodes: swap(s.nodes, s.nodes.findIndex((n) => n.id === nodeId), dir) }))
}

// Mover para outra trilha: entra no fim da trilha de destino.
export function moveTopicTo(content, nodeId, toSectionId) {
  const node = content.sections.flatMap((s) => s.nodes).find((n) => n.id === nodeId)
  if (!node) return content
  return mapSection(removeTopic(content, nodeId), toSectionId, (s) => ({ ...s, nodes: [...s.nodes, node] }))
}

export function setMaterials(content, sectionId, materials) {
  return mapSection(content, sectionId, (s) => ({ ...s, materials }))
}

export function cleanMaterial(m) {
  return { kind: m.kind, title: trimBoth(m.title), url: trimBoth(m.url || '') }
}

// Materiais de todas as trilhas, na ordem das trilhas, com a trilha de cada um.
export function allMaterials(content) {
  return content.sections.flatMap((s, si) => s.materials.map((m, index) => ({ ...m, sectionId: s.id, sectionTitle: s.title, dot: DOTS[si % DOTS.length], index })))
}

// Salvar o material `m` (novo ou editado) na trilha `m.sectionId`. `from` é o material editado
// ({ sectionId, index }) ou null. Devolve as listas novas por trilha: { [sectionId]: materials }.
export function materialChanges(content, m, from) {
  const clean = cleanMaterial(m)
  const lists = Object.fromEntries(content.sections.map((s) => [s.id, s.materials]))
  const out = {}
  if (from && from.sectionId === m.sectionId) {
    out[m.sectionId] = lists[m.sectionId].map((x, i) => (i === from.index ? clean : x))
    return out
  }
  out[m.sectionId] = [...lists[m.sectionId], clean]
  if (from) out[from.sectionId] = lists[from.sectionId].filter((_, i) => i !== from.index)
  return out
}

export function removeMaterialChange(content, sectionId, index) {
  const s = content.sections.find((x) => x.id === sectionId)
  return { [sectionId]: s.materials.filter((_, i) => i !== index) }
}

export function applyMaterialChanges(content, changes) {
  return { ...content, sections: content.sections.map((s) => (s.id in changes ? { ...s, materials: changes[s.id] } : s)) }
}

const materialsOf = (content, sectionId) => content.sections.find((s) => s.id === sectionId).materials

// A chamada ao servidor de "Salvar material" no Editar roadmap. Uma gravação só: trocar de trilha usa a
// rota que move numa transação; as outras mandam a lista nova da trilha. As duas levam a lista que a
// tela tinha (`expected`), para o servidor recusar (409) uma lista velha.
export function saveMaterialCall(api, content, m, from) {
  if (from && from.sectionId !== m.sectionId) {
    return api.moveMaterial({
      from_section_id: from.sectionId,
      index: from.index,
      to_section_id: m.sectionId,
      material: cleanMaterial(m),
      from_expected: materialsOf(content, from.sectionId),
      to_expected: materialsOf(content, m.sectionId),
    })
  }
  const changes = materialChanges(content, m, from)
  return api.saveMaterials(m.sectionId, changes[m.sectionId], materialsOf(content, m.sectionId))
}

export function removeMaterialCall(api, content, sectionId, index) {
  const changes = removeMaterialChange(content, sectionId, index)
  return api.saveMaterials(sectionId, changes[sectionId], materialsOf(content, sectionId))
}

// Chave para comparar trilhas: ids, nomes, materiais e tópicos. Um id fora de `known` (o local da
// tela ou o que o servidor acabou de criar) vira ''. Com `ordered` false a ordem dos tópicos dentro da
// trilha não conta (mover para outra trilha guarda o lugar do tópico na ordem de estudo).
function contentKey(sections, known, ordered) {
  const id = (x) => (known.has(x) ? x : '')
  return JSON.stringify(sections.map((s) => {
    const nodes = s.nodes.map((n) => JSON.stringify([id(n.id), serverTrim(n.title)]))
    if (!ordered) nodes.sort((a, b) => a.localeCompare(b))
    return [id(s.id), serverTrim(s.title), s.materials.map((m) => [m.kind, serverTrim(m.title), serverTrim(m.url || '')]), nodes]
  }))
}

// Depois de uma resposta perdida (#61, #62): as trilhas do servidor já têm a mudança ('saved'), estão
// como antes dela ('unsaved') ou outra aba ou aparelho mudou a lista ('changed').
export function savedState(sections, before, wanted) {
  const known = new Set(before.sections.flatMap((s) => [s.id, ...s.nodes.map((n) => n.id)]))
  const key = (list, ordered) => contentKey(list, known, ordered)
  const now = key(sections, true)
  if (now === key(wanted.sections, true)) return 'saved'
  if (now === key(before.sections, true)) return 'unsaved'
  const loose = key(sections, false)
  if (loose === key(wanted.sections, false) && loose !== key(before.sections, false)) return 'saved'
  return 'changed'
}

const OUTCOMES = {
  saved: { message: SAVED_NO_REPLY, retry: false },
  unsaved: { message: SAVE_FAILED, retry: true },
  changed: { message: CHANGED_ELSEWHERE, retry: false },
}

// Recarrega as trilhas e compara com a tela antes (`before`) e com a mudança (`wanted`).
export async function checkSaved(reload, before, wanted) {
  const out = await reload()
  const state = savedState(out.sections, before, wanted)
  return { sections: out.sections, state, ...OUTCOMES[state] }
}

// Depois de uma falha no Editar roadmap, o que a tela mostra e diz. `sections` null: manter a tela.
// - 409 dos materiais: as trilhas do próprio 409 e o aviso de conflito, sem "Tentar de novo".
// - Outro 409 (o roadmap ativo mudou em outra aba): nada foi gravado; a tela fica e mostra o texto do
//   servidor, que pede para fechar e abrir de novo.
// - Qualquer outra falha: recarrega as trilhas e confere se a mudança ficou salva (checkSaved). Só o
//   que não foi gravado ganha "Tentar de novo". Se nem a recarga der certo, diz que não deu para conferir.
export async function recoverFromFailure(error, reload, before, wanted) {
  const detail = error?.detail
  // #57: nada mudou no servidor. A lista volta como estava e o diálogo de remover explica o motivo.
  if (error?.status === 409 && detail?.reason === 'open_session') {
    return { sections: null, message: '', blocked: detail.message || OPEN_SESSION_BLOCK, retry: false }
  }
  if (error?.status === 409 && Array.isArray(detail?.sections)) {
    return { sections: detail.sections, message: detail.message || MATERIALS_CONFLICT, retry: false }
  }
  if (error?.status === 409) {
    return { sections: null, message: typeof detail === 'string' ? detail : SAVE_UNKNOWN, retry: false }
  }
  try {
    return await checkSaved(reload, before, wanted)
  } catch {
    return { sections: null, message: SAVE_UNKNOWN, retry: true }
  }
}

// Uma mudança no Editar roadmap, do pedido ao que a tela mostra. `verify` é o "Tentar de novo": antes
// de gravar de novo confere o que está salvo, porque a tentativa anterior pode ter gravado sem a
// resposta chegar. Assim criar uma trilha ou um tópico nunca grava duas vezes.
export async function runChange({ before, wanted, remote, reload, verify = false }) {
  try {
    if (verify) {
      const seen = await checkSaved(reload, before, wanted)
      if (seen.state !== 'unsaved') return seen
    }
    const out = await remote()
    return { sections: out.sections, state: 'saved', message: '', retry: false }
  } catch (e) {
    return recoverFromFailure(e, reload, before, wanted)
  }
}

// ---------------------------------------------------------------- textos das confirmações

// #51: com tempo estudado nos itens, o diálogo diz quanto sai do progresso do roadmap ("4 h", "1h30").
function studiedNote(min, where) {
  if (!min) return ''
  const text = min % 60 === 0 ? fmtHours(min / 60) : fmtMin(min)
  return ` Você já estudou ${text} ${where}. Esse tempo sai do progresso do roadmap.`
}

export function removeTopicText(node) {
  const head = `Este tópico tem ${plural(node.items, 'item', 'itens')}`
  if (!node.with_progress) return `${head}. Nenhum item tem progresso. Os itens saem da timeline.`
  const which = node.with_progress === 1 ? '1 deles já tem progresso' : `${node.with_progress} deles já têm progresso`
  return `${head}, e ${which}. Os itens saem da timeline.${studiedNote(node.studied_min, 'nos itens deste tópico')} O que você já estudou continua contando no total e na sequência.`
}

export function removeSectionText(section) {
  const items = section.nodes.reduce((a, n) => a + n.items, 0)
  const progress = section.nodes.reduce((a, n) => a + n.with_progress, 0)
  const parts = [plural(section.nodes.length, 'tópico', 'tópicos'), plural(items, 'item', 'itens')]
  // #58: sem material, a parte some ("1 tópico e 1 item"); com 1, "e 1 material"; com mais, "e N materiais".
  if (section.materials.length) parts.push(plural(section.materials.length, 'material', 'materiais'))
  const head = `Saem junto ${parts.slice(0, -1).join(', ')} e ${parts.at(-1)}.`
  if (!progress) return `${head} Nenhum item tem progresso.`
  const which = progress === 1 ? '1 já tem progresso' : `${progress} já têm progresso`
  const studied = section.nodes.reduce((a, n) => a + (n.studied_min || 0), 0)
  return `${head} Dos ${plural(items, 'item', 'itens')}, ${which}.${studiedNote(studied, 'nos itens desta trilha')} O que você já estudou continua contando no total e na sequência.`
}

// Diálogo de remover tópico ou trilha. `blocked` (#57) é o motivo que o servidor deu para não remover:
// ele entra no lugar de "Não dá para desfazer." e os botões viram "Fechar" e "Tentar de novo".
export function removeDialog(what) {
  const view = {
    title: `Remover "${(what.node || what.section).title}"?`,
    text: what.node ? removeTopicText(what.node) : removeSectionText(what.section),
    note: 'Não dá para desfazer.',
    blocked: '',
    action: what.node ? 'Remover tópico' : 'Remover trilha',
    cancel: 'Cancelar',
  }
  if (!what.blocked) return view
  return { ...view, note: '', blocked: what.blocked, action: 'Tentar de novo', cancel: 'Fechar' }
}

// Trilha vazia e sem material sai sem confirmação; no "Novo roadmap", nada pede confirmação.
export function needsConfirm(section, creating) {
  return !creating && (section.nodes.length > 0 || section.materials.length > 0)
}

// ---------------------------------------------------------------- corpo do "Gerar timeline"

// Tópico vindo da importação (MOL-93) leva os itens dele; o resto vai só com o nome (1 item de 1 h).
export function sectionsBody(content) {
  return content.sections.map((s) => ({
    title: s.title,
    topics: s.nodes.map((n) => (n.importItems ? { title: n.title, items: n.importItems } : n.title)),
    materials: s.materials.map((m) => ({ kind: m.kind, title: m.title, url: m.url || '' })),
  }))
}

// "7 tópicos · 7 h" na previsão de término.
export function topicsText(topics, hours) {
  return `${plural(topics, 'tópico', 'tópicos')} · ${fmtHours(hours)}`
}

export function forecastTopics(content) {
  const t = totals(content)
  return topicsText(t.nodes, t.hours)
}
