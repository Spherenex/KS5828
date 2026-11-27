// Basket logic with no Firebase or React, so it can be tested on its own:
//   node src/basket.test.js

// RFID number = product number: 1 Bread, 2 Milk, 3 Soap, 4 Detergent.
export const IDS = ['1', '2', '3', '4']
// Fixed recommendation pairs: Bread <-> Milk, Soap <-> Detergent.
export const PAIR = { 1: '2', 2: '1', 3: '4', 4: '3' }

export const toPaise = (value) => Math.round(value * 100)
export const modeOf = (value) => String(value ?? '').trim().toUpperCase()

// Each product is in the basket at most once: "1,3,4" -> { 1: 1, 3: 1, 4: 1 }.
// Repeated numbers count once. Unknown numbers are kept aside.
export function parseItems(value) {
  const quantities = {}
  const unknown = []
  for (const part of String(value ?? '').split(',')) {
    const id = part.trim()
    if (!id || id === '0') continue
    if (IDS.includes(id)) quantities[id] = 1
    else unknown.push(id)
  }
  return { quantities, unknown }
}

// The items string for a set of products, in RFID order: "1,3,4".
export const itemsOf = (quantities) => IDS.filter((id) => quantities[id]).join(',')

// The basket kept by the dashboard in `Cart` ({ 3: 1, 4: 1 } or the array
// Firebase turns it into). This is the real basket: the ESP32 may overwrite
// `items`, so `items` is always rebuilt from Cart.
export function cartOf(value) {
  const quantities = {}
  for (const id of IDS) if (value?.[id] > 0) quantities[id] = 1
  return quantities
}

export const sameCart = (a, b) => IDS.every((id) => (a?.[id] ?? 0) === (b?.[id] ?? 0))

// Name of the product whose quantity went up (or else down) between two carts.
export function changedName(products, before, after) {
  const up = IDS.find((id) => (after?.[id] ?? 0) > (before?.[id] ?? 0))
  const down = IDS.find((id) => (after?.[id] ?? 0) < (before?.[id] ?? 0))
  return products?.[up ?? down]?.name ?? null
}

export function cartRows(products, quantities) {
  return IDS.filter((id) => quantities?.[id] > 0 && products?.[id]).map((id) => {
    const product = products[id]
    const quantity = quantities[id]
    return { ...product, id, quantity, subtotal: toPaise(product.price) * quantity / 100 }
  })
}

export function totals(rows) {
  return rows.reduce((sum, row) => sum + toPaise(row.subtotal), 0) / 100
}

export function basketFields(products, quantities) {
  return {
    Cart: Object.keys(quantities).length ? quantities : null,
    Total: totals(cartRows(products, quantities)),
  }
}

// Work out what to write to Firebase for the current basket snapshot.
// Returns null when nothing needs to change.
//
// RFID set (not 0): ADD puts that product in the basket, DELETE finds that
// number and removes it. Then items ("3,4") and Total are rebuilt, `item` is
// set to the scanned product's name, and RFID goes back to 0 for the next tag.
// The ESP32 repeats the same tag while the card stays on the reader, so a
// repeated ADD or DELETE of the same product changes nothing.
//
// RFID 0: if the ESP32 overwrote `items` or `Total`, put them back from Cart.
export function applyScan(basket) {
  const products = basket.Catalog ?? {}
  const tag = String(basket.RFID ?? '').trim()
  const quantities = cartOf(basket.Cart)

  if (!tag || tag === '0') {
    const synced = basketFields(products, quantities)
    const items = itemsOf(quantities)
    if (basket.Total === synced.Total && String(basket.items ?? '') === items) return null
    return { items, Total: synced.Total }
  }

  const id = /^\d+$/.test(tag) ? String(Number(tag)) : tag
  const mode = modeOf(basket.Mode)
  const product = IDS.includes(id) ? products[id] : null
  const present = !!quantities[id]
  const last = basket.LastScan
  const repeat = String(last?.tag ?? '') === tag && modeOf(last?.mode) === mode
  let scan
  if (!product) scan = { message: `Unknown RFID ${tag}. Use tags 1 to 4.`, status: 'error' }
  else if (mode !== 'ADD' && mode !== 'DELETE') scan = { message: `Scanned ${product.name}. Press ADD or DELETE first.`, status: 'error' }
  else if (mode === 'ADD' && present) scan = repeat ? null : { message: `${product.name} is already in your basket.`, status: 'ok' }
  else if (mode === 'DELETE' && !present) scan = repeat ? null : { message: `DELETE mode: ${product.name} is not in your basket. Press ADD to add it.`, status: 'error' }
  else if (mode === 'ADD' && product.stock < 1) scan = { message: `${product.name} is out of stock.`, status: 'error' }
  else {
    if (mode === 'ADD') quantities[id] = 1
    else delete quantities[id]
    scan = { message: `${mode === 'ADD' ? 'Added' : 'Removed'} ${product.name}.`, status: 'ok' }
  }
  return {
    RFID: 0,
    items: itemsOf(quantities),
    ...basketFields(products, quantities),
    ...(scan ? { LastScan: { tag: basket.RFID, mode: basket.Mode ?? '', ...scan } } : {}),
    // Always the product of the tag just scanned, e.g. RFID 1 -> "Bread".
    ...(product ? { item: product.name } : {}),
  }
}
