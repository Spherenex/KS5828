// Run with: node src/basket.test.js
import process from 'node:process'
import assert from 'node:assert/strict'
import { applyScan, REPEAT_MS } from './basket.js'

const catalog = (soapStock = 49) => [null,
  { name: 'Bread', price: 40, stock: 49 },
  { name: 'Milk', price: 30, stock: 49 },
  { name: 'Soap', price: 35, stock: soapStock },
  { name: 'Detergent', price: 60, stock: 50 },
]
const Catalog = catalog()

// Simulates Firebase: the ESP32 writes Mode + RFID, the dashboard applies its
// fields. Each call is a fresh card placement 10 s after the previous one,
// unless `at` is given.
let clock = 0
function scan(basket, Mode, RFID, at = (clock += 10_000)) {
  let next = { ...basket, Mode, RFID }
  const fields = applyScan(next, at)
  if (fields) next = { ...next, ...fields }
  return next
}

const tests = []
const test = (name, fn) => tests.push([name, fn])

test('Same Soap card placed 3 times adds 3 Soap', () => {
  let b = { Catalog }
  b = scan(b, 'ADD', 3); b = scan(b, 'ADD', 3); b = scan(b, 'ADD', 3)
  assert.equal(b.items, '3,3,3'); assert.equal(b.Total, 105); assert.deepEqual(b.Cart, { 3: 3 })
  assert.equal(b.LastScan.message, 'Added Soap (3 in basket).')
})

test('Card left on the reader (ESP32 repeats every 2 s) adds only once', () => {
  let b = { Catalog }
  const start = 1_000_000
  for (let i = 0; i < 10; i++) b = scan(b, 'ADD', 3, start + i * 2000)
  assert.equal(b.items, '3'); assert.equal(b.Total, 35)
  // Lifted, then placed again later: one more.
  b = scan(b, 'ADD', 3, start + 9 * 2000 + REPEAT_MS + 1000)
  assert.equal(b.items, '3,3')
})

test('Adding stops when stock is finished', () => {
  let b = { Catalog: catalog(2) }
  b = scan(b, 'ADD', 3); b = scan(b, 'ADD', 3); b = scan(b, 'ADD', 3)
  assert.equal(b.items, '3,3'); assert.equal(b.Total, 70)
  assert.equal(b.LastScan.status, 'error'); assert.match(b.LastScan.message, /stock finished/)
})

test('Out of stock product cannot be added', () => {
  let b = { Catalog: catalog(0) }
  b = scan(b, 'ADD', 3)
  assert.equal(b.items, ''); assert.equal(b.LastScan.message, 'Soap is out of stock.')
})

test('DELETE removes one unit at a time', () => {
  let b = { Catalog, Cart: { 3: 2, 4: 1 }, items: '3,3,4', Total: 130 }
  b = scan(b, 'DELETE', 3)
  assert.equal(b.items, '3,4'); assert.equal(b.Total, 95); assert.equal(b.item, 'Soap')
  b = scan(b, 'DELETE', 3)
  assert.equal(b.items, '4'); assert.equal(b.Total, 60)
  b = scan(b, 'DELETE', 4)
  assert.equal(b.items, ''); assert.equal(b.Total, 0); assert.equal(b.RFID, 0)
})

test('DELETE a product that is not in the basket changes nothing', () => {
  let b = { Catalog, Cart: { 3: 1, 4: 1 }, items: '3,4', Total: 95 }
  b = scan(b, 'DELETE', 1)
  assert.equal(b.items, '3,4'); assert.equal(b.Total, 95); assert.equal(b.item, 'Bread')
})

test('Mixed basket: ADD 1, 3, 3, 4 gives "1,3,3,4" and Total 170', () => {
  let b = { Catalog }
  b = scan(b, 'ADD', 1); b = scan(b, 'ADD', 3); b = scan(b, 'ADD', 3); b = scan(b, 'ADD', 4)
  assert.equal(b.items, '1,3,3,4'); assert.equal(b.Total, 170)
})

test('Tag "03" with spaces and lowercase mode still work', () => {
  let b = { Catalog, Cart: { 3: 1, 4: 1 } }
  b = scan(b, 'delete', ' 03 ')
  assert.equal(b.items, '4')
})

test('ESP32 overwrites items with its own tag: basket keeps all products', () => {
  let b = { Catalog, Cart: { 4: 1 }, items: '4', Total: 60 }
  b = { ...b, items: '3' }
  b = scan(b, 'ADD', 3)
  assert.equal(b.items, '3,4'); assert.equal(b.Total, 95)
})

test('ESP32 overwrites items while idle: website puts the list back', () => {
  const fields = applyScan({ Catalog, Cart: { 1: 1, 3: 2 }, items: '2', Total: 4, RFID: 0 }, 0)
  assert.deepEqual(fields, { items: '1,3,3', Total: 110 })
})

test('Cart stored by Firebase as an array still works', () => {
  let b = { Catalog, Cart: [null, 1, null, 2, 1] }
  b = scan(b, 'DELETE', 3)
  assert.equal(b.items, '1,3,4'); assert.equal(b.Total, 135)
})

let failed = 0
for (const [name, fn] of tests) {
  try { fn(); console.log('PASS', name) } catch (error) { failed++; console.log('FAIL', name, '\n    ', error.message) }
}
process.exit(failed ? 1 : 0)
