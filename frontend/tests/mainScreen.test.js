// Tela principal (MOL-90): menu, timeline no lugar da linha antiga e da tira de calendário, gaveta pela pílula.
// Os testes rodam sem navegador (node --test), então conferem o código-fonte dos componentes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const src = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const app = src('App.jsx')
const timeline = src('components/Timeline.jsx')

test('o menu tem Roadmaps, Hoje e Progresso, sem Explorar', () => {
  const nav = app.slice(app.indexOf('<nav className="nav-links"'), app.indexOf('</nav>'))
  const links = [...nav.matchAll(/<a href="(#[a-z]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[2], m[1]])
  assert.deepEqual(links, [['Roadmaps', '#roadmaps'], ['Hoje', '#hoje'], ['Progresso', '#top']])
  assert.doesNotMatch(nav, /Explorar/)
  // "Roadmaps" abre a lista (MOL-92) e fica marcado só nela (não na tela de importar, MOL-93).
  assert.match(nav, /href="#roadmaps" aria-current=\{onList && !editing && !creating && !importing \? 'page' : undefined\}/)
  assert.match(app, /const LIST_HASH = '#roadmaps'/)
  // "Hoje" e "Progresso" levam a partes da tela principal: o card "Estudo de hoje" e o topo.
  assert.match(timeline, /<section className=\{`timeline\$\{phone \? ' tl-phone' : ''\}`\} id="roadmap"/)
  assert.match(src('components/TodayCard.jsx'), /id="hoje"/)
  assert.match(app, /<main id="top">/)
  // A engrenagem continua levando à edição do roadmap (fatia 9).
  assert.match(app, /aria-label="Editar roadmap"/)
})

test('sai a linha antiga de 19 nós e a tira de calendário', () => {
  assert.doesNotMatch(app, /components\/Roadmap\.jsx|components\/CalendarStrip\.jsx|<Roadmap |<CalendarStrip /)
  assert.doesNotMatch(app, /api\.calendar\(/)
  assert.equal(existsSync(new URL('../src/components/Roadmap.jsx', import.meta.url)), false)
  assert.equal(existsSync(new URL('../src/components/CalendarStrip.jsx', import.meta.url)), false)
})

test('a gaveta do tópico abre ao clicar numa pílula', () => {
  assert.match(app, /<Timeline plan=\{plan\} roadmap=\{roadmap\} agenda=\{agenda\} onOpenNode=\{setOpenNodeId\} \/>/)
  assert.match(timeline, /onClick=\{\(\) => onOpenNode\(p\.nodeId\)\}/)
  assert.match(app, /<NodeDrawer/)
})

test('seletor Dias / Semanas e os botões Anterior, Hoje e Próximo', () => {
  assert.match(timeline, /\['days', 'Dias'\], \['weeks', 'Semanas'\]/)
  assert.match(timeline, /'Semana anterior' : 'Dia anterior'/)
  assert.match(timeline, />Hoje<\/button>/)
  assert.match(timeline, /'Próxima semana' : 'Próximo dia'/)
})

test('linha de hoje cruzando as trilhas', () => {
  assert.match(timeline, /className="tl-today-line"/)
  assert.match(src('components/Timeline.css'), /\.tl-today-line \{[^}]*position: absolute; top: 0; bottom: 0;/)
})
