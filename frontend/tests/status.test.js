// Círculo do item: desfazer o "feito" volta ao status de antes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toggleStatus } from '../src/status.js'

test('desmarcar item que estava em andamento volta a em andamento', () => {
  const memory = new Map()
  assert.equal(toggleStatus({ id: 'a', status: 'in_progress' }, memory), 'done')
  assert.equal(toggleStatus({ id: 'a', status: 'done' }, memory), 'in_progress')
  // Depois de desfeito, o registro some: o próximo ciclo usa o status daquele momento.
  assert.equal(toggleStatus({ id: 'a', status: 'pending' }, memory), 'done')
  assert.equal(toggleStatus({ id: 'a', status: 'done' }, memory), 'pending')
})

test('item que já estava feito ao abrir a página volta a pendente', () => {
  assert.equal(toggleStatus({ id: 'b', status: 'done' }, new Map()), 'pending')
})
