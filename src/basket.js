// Basket logic with no Firebase or React, so it can be tested on its own:
//   node src/basket.test.js

// RFID number = product number: 1 Bread, 2 Milk, 3 Soap, 4 Detergent.
export const IDS = ['1', '2', '3', '4']
// Fixed recommendation pairs: Bread <-> Milk, Soap <-> Detergent.
export const PAIR = { 1: '2', 2: '1', 3: '4', 4: '3' }

export const toPaise = (value) => Math.round(value * 100)
export const modeOf = (value) => String(value ?? '').trim().toUpperCase()

// The ESP32 repeats the same tag every ~2 s while a card stays on the reader.
// A read of the same tag in the same mode within this time of the previous
// read is treated as the same card still sitting there and is ignored. Lift
// the card and place it again to add one more.
export const REPEAT_MS = 4000

// The items string, one number per unit in RFID order: { 3: 2, 4: 1 } -> "3,3,4".
export const itemsOf = (quantities) => IDS.flatMap((id) => Array(quantities[id] ?? 0).fill(id)).join(',')

// The basket kept by the dashboard in `Cart` ({ 3: 2, 4: 1 } or the array
// Firebase turns it into). This is the real basket: the ESP32 may overwrite
// `items`, so `items` is always rebuilt from Cart.
export function cartOf(value) {
  const quantities = {}
  for (const id of IDS) {
    const count = Math.floor(Number(value?.[id]) || 0)
    if (count > 0) quantities[id] = count
  }
  return quantities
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
// Returns null when nothing needs to change. `now` is the time in ms.
//
// RFID set (not 0): ADD adds one unit of that product (up to its stock),
// DELETE removes one unit. Then items ("3,3,4") and Total are rebuilt, `item`
// is set to the scanned product's name, and RFID goes back to 0 for the next
// tag. A held card's automatic repeats are ignored (see REPEAT_MS).
//
// RFID 0: if the ESP32 overwrote `items` or `Total`, put them back from Cart.
export function applyScan(basket, now = Date.now()) {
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
  const last = basket.LastScan
  // Same card still on the reader: keep everything, just note that it was seen.
  if (String(last?.tag ?? '') === tag && modeOf(last?.mode) === mode && now - (Number(last?.seenAt) || 0) < REPEAT_MS) {
    return { RFID: 0, LastScan: { ...last, seenAt: now } }
  }

  const product = IDS.includes(id) ? products[id] : null
  const count = quantities[id] ?? 0
  let scan
  if (!product) scan = { message: `Unknown RFID ${tag}. Use tags 1 to 4.`, status: 'error' }
  else if (mode !== 'ADD' && mode !== 'DELETE') scan = { message: `Scanned ${product.name}. Press ADD or DELETE first.`, status: 'error' }
  else if (mode === 'ADD' && count >= product.stock) {
    scan = { message: product.stock > 0
      ? `${product.name} stock finished: all ${product.stock} are in your basket.`
      : `${product.name} is out of stock.`, status: 'error' }
  } else if (mode === 'DELETE' && !count) scan = { message: `DELETE mode: ${product.name} is not in your basket. Press ADD to add it.`, status: 'error' }
  else {
    const next = count + (mode === 'ADD' ? 1 : -1)
    if (next) quantities[id] = next
    else delete quantities[id]
    scan = { message: `${mode === 'ADD' ? 'Added' : 'Removed'} ${product.name} (${next} in basket).`, status: 'ok' }
  }
  return {
    RFID: 0,
    items: itemsOf(quantities),
    ...basketFields(products, quantities),
    LastScan: { tag: basket.RFID, mode: basket.Mode ?? '', ...scan, seenAt: now },
    // Always the product of the tag just scanned, e.g. RFID 1 -> "Bread".
    ...(product ? { item: product.name } : {}),
  }
}
