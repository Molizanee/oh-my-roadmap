// Formatos de exibição (pt-BR).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fmtHours } from '../src/api.js'

test('horas decimais usam vírgula e espaço antes do h', () => {
  assert.equal(fmtHours(229.2), '229,2 h')
  assert.equal(fmtHours(237.5), '237,5 h')
  assert.equal(fmtHours(209), '209 h')
  assert.equal(fmtHours(1.25), '1,3 h')
  assert.equal(fmtHours(1234.5), '1.234,5 h')
})

test('horas vazias viram 0 h', () => {
  assert.equal(fmtHours(0), '0 h')
  assert.equal(fmtHours(null), '0 h')
  assert.equal(fmtHours(undefined), '0 h')
})
