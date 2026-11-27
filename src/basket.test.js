// Run with: node src/basket.test.js
import process from 'node:process'
import assert from 'node:assert/strict'
import { applyScan } from './basket.js'

const Catalog = [null,
  { name: 'Bread', price: 40, stock: 49 },
  { name: 'Milk', price: 30, stock: 49 },
  { name: 'Soap', price: 35, stock: 49 },
  { name: 'Detergent', price: 60, stock: 50 },
]

// Simulates Firebase: apply what the dashboard would write.
function scan(basket, Mode, RFID) {
  let next = { ...basket, Mode, RFID }
  const fields = applyScan(next)
  if (fields) next = { ...next, ...fields }
  return next
}

const tests = []
const test = (name, fn) => tests.push([name, fn])

test('DELETE removes that number from items (your real data: items "3,4")', () => {
  let b = { Catalog, Cart: { 3: 1, 4: 1 }, items: '3,4', Total: 95 }
  b = scan(b, 'DELETE', 3)
  assert.equal(b.items, '4'); assert.equal(b.Total, 60); assert.equal(b.item, 'Soap'); assert.equal(b.RFID, 0)
  b = scan(b, 'DELETE', 4)
  assert.equal(b.items, ''); assert.equal(b.Total, 0); assert.equal(b.item, 'Detergent')
})

test('ADD 1, 2, 3 builds items "1,2,3" with Total 105', () => {
  let b = { Catalog, items: '' }
  b = scan(b, 'ADD', 1); b = scan(b, 'ADD', 2); b = scan(b, 'ADD', 3)
  assert.equal(b.items, '1,2,3'); assert.equal(b.Total, 105); assert.equal(b.item, 'Soap')
})

test('Same tag repeated in ADD mode is added only once', () => {
  let b = { Catalog, items: '' }
  for (let i = 0; i < 5; i++) b = scan(b, 'ADD', 1)
  assert.equal(b.items, '1'); assert.equal(b.Total, 40)
})

test('Same tag repeated in DELETE mode deletes once, no error', () => {
  let b = { Catalog, Cart: { 1: 1, 2: 1 }, items: '1,2' }
  for (let i = 0; i < 5; i++) b = scan(b, 'DELETE', 2)
  assert.equal(b.items, '1'); assert.equal(b.Total, 40); assert.equal(b.LastScan.status, 'ok')
})

test('DELETE a product that is not in items changes nothing', () => {
  let b = { Catalog, Cart: { 3: 1, 4: 1 }, items: '3,4', Total: 95 }
  b = scan(b, 'DELETE', 1)
  assert.equal(b.items, '3,4'); assert.equal(b.Total, 95); assert.equal(b.item, 'Bread')
})

test('Tag as text "03" or with spaces still works; mode in lowercase works', () => {
  let b = { Catalog, Cart: { 3: 1, 4: 1 }, items: '3,4' }
  b = scan(b, 'delete', ' 03 ')
  assert.equal(b.items, '4')
})

test('Add, delete, then add the same product again', () => {
  let b = { Catalog, items: '' }
  b = scan(b, 'ADD', 2); b = scan(b, 'DELETE', 2); b = scan(b, 'ADD', 2)
  assert.equal(b.items, '2'); assert.equal(b.Total, 30)
})

test('ESP32 overwrites items with only its own tag: basket keeps all products', () => {
  // Real log 14:31:08 - basket had Detergent, ESP32 wrote items "3" with RFID 3.
  let b = { Catalog, Cart: { 4: 1 }, items: '4', Total: 60 }
  b = { ...b, items: '3' }
  b = scan(b, 'ADD', 3)
  assert.equal(b.items, '3,4'); assert.equal(b.Total, 95); assert.equal(b.item, 'Soap')
})

test('ESP32 overwrites items while idle: website puts the list back', () => {
  let b = { Catalog, Cart: { 1: 1, 2: 1, 3: 1 }, items: '1,2,3', Total: 105, RFID: 0 }
  const fields = applyScan({ ...b, items: '2', Total: 4 })
  assert.deepEqual(fields, { items: '1,2,3', Total: 105 })
})

test('Cart stored by Firebase as an array still works', () => {
  let b = { Catalog, Cart: [null, 1, null, 1, 1], items: '1,3,4' }
  b = scan(b, 'DELETE', 3)
  assert.equal(b.items, '1,4'); assert.equal(b.Total, 100)
})

let failed = 0
for (const [name, fn] of tests) {
  try { fn(); console.log('PASS', name) } catch (error) { failed++; console.log('FAIL', name, '\n    ', error.message) }
}
process.exit(failed ? 1 : 0)
