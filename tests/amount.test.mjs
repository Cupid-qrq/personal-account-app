import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateAmount } from '../frontend/src/lib/money-math.ts'

test('cash arithmetic and precedence', () => {
  for (const [source, expected] of [
    ['0.1+0.2', '0.30'],
    [' 4.21 + 10.5 × 2 − 3.01 ', '22.20'],
    ['10-2*3+4/2', '6.00'],
    ['.75+.25', '1.00'],
    ['1 ÷ 8', '0.13'],
    ['100/3*3', '100.00'],
    ['36.09÷4', '9.02'],
    ['10000000', '10000000.00'],
    ['1-2+8', '7.00'],
    ['23×2+4÷4×2', '48.00'],
  ])
    assert.equal(evaluateAmount(source), expected, source)
})
test('invalid expressions and limits', () => {
  for (const source of [
    '',
    '3÷0',
    '1+',
    '0',
    '1.111',
    '1--1',
    '1 + ±2',
    '1 2',
    '1e7',
    'NaN',
    '3-3',
    '4-7',
    '1+10000000',
    '1'.repeat(100),
  ])
    assert.throws(() => evaluateAmount(source), Error, source)
})
