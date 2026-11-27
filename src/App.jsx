import { useEffect, useRef, useState } from 'react'
import { getApps, initializeApp } from 'firebase/app'
import {
  createUserWithEmailAndPassword, getAuth, onAuthStateChanged,
  signInWithEmailAndPassword, signOut,
} from 'firebase/auth'
import {
  get, getDatabase, onValue, push, ref, serverTimestamp, set, update,
} from 'firebase/database'
import {
  IDS, PAIR, applyScan, basketFields, cartOf, cartRows, modeOf, toPaise, totals,
} from './basket.js'

/*
 * KS5828 setup
 * 1. npm install firebase. Replace src/App.jsx with this file.
 * 2. Enable Email/Password in Firebase Authentication. Create admin@gmail.com
 *    there with the requested demo password. Copy its UID and your existing
 *    ESP32 Firebase Auth account UID. Use distinct accounts.
 * 3. Paste the three node definitions from the RTDB rules example at the end
 *    into your existing "rules" object and replace the two UID placeholders.
 *    Preserve rules for other projects. Broader read/write grants override
 *    these restrictions, so scope any existing blanket grants first.
 * 4. Sign in as admin (the catalog is set up automatically). Register a customer and connect
 *    the basket from that customer's dashboard.
 *
 * Firmware: on every tag, write Mode ("ADD" or "DELETE") and the tag number
 * to RFID (1-4). The dashboard adds or removes one unit, rebuilds `items`
 * ("3,3,4") and `Total` (rupees), writes the product name to `item`, and sets
 * RFID back to 0. Reads of the same card within 4 s are treated as the card
 * still lying on the reader and ignored: lift it and place it again to add
 * one more. The ESP32 should only read items, item and Total (for the OLED).
 */

const config = {
  apiKey: 'AIzaSyAr4IYnykpwovqOJWzfBd7abVdAma_Ig3Q',
  authDomain: 'diet-planner-3bdf3.firebaseapp.com',
  databaseURL: 'https://diet-planner-3bdf3-default-rtdb.firebaseio.com',
  projectId: 'diet-planner-3bdf3',
  appId: '1:927878354911:web:2e616b171a267b9910566a',
}
const app = getApps().find((entry) => entry.name === 'KS5828') ?? initializeApp(config, 'KS5828')
const auth = getAuth(app)
const db = getDatabase(app)
const BASE = '5828'
const PROFILES = 'KS5828Profiles'
const ORDERS = 'KS5828Orders'
const ADMIN = 'admin@gmail.com'
const GROCERIES = 'Grocery Essentials'
const HOUSEHOLD = 'Household Essentials'
const photo = (id) => `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&w=500`
const DETERGENT_IMAGE = 'https://upload.wikimedia.org/wikipedia/commons/0/06/Liquid_detergent.JPG'
const DEFAULTS = {
  1: { name: 'Bread', category: GROCERIES, price: 40, stock: 50, imageUrl: photo(11337258) },
  2: { name: 'Milk', category: GROCERIES, price: 30, stock: 50, imageUrl: photo(3038) },
  3: { name: 'Soap', category: HOUSEHOLD, price: 35, stock: 50, imageUrl: photo(9475433) },
  4: { name: 'Detergent', category: HOUSEHOLD, price: 60, stock: 50, imageUrl: DETERGENT_IMAGE },
}
const ICONS = { 1: '🍞', 2: '🥛', 3: '🧼', 4: '🫧' }
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' })
const inr = (value) => money.format(value)
const listen = (path, callback, onError) => onValue(ref(db, path), (snap) => callback(snap.val()), onError)
const loadBasket = async () => (await get(ref(db, BASE))).val() ?? {}

function commit(basket, fields, extra = {}) {
  const changes = { [`${BASE}/Revision`]: (basket.Revision ?? 0) + 1, ...extra }
  for (const [key, value] of Object.entries(fields)) changes[`${BASE}/${key}`] = value
  return update(ref(db), changes)
}

function receiptList(value, admin = false) {
  const groups = admin ? Object.values(value ?? {}) : [value ?? {}]
  return groups.flatMap((group) => Object.entries(group).map(([id, data]) => ({ ...data, id })))
    .sort((a, b) => b.createdAt - a.createdAt)
}

function ProductImage({ product, id }) {
  const [failedUrl, setFailedUrl] = useState('')
  return <div className="product-image">
    {product.imageUrl && failedUrl !== product.imageUrl
      ? <img src={product.imageUrl} alt={product.name} loading="lazy" referrerPolicy="no-referrer"
          onError={() => setFailedUrl(product.imageUrl)} />
      : <span aria-label={product.name}>{ICONS[id]}</span>}
  </div>
}

function Account({ report, busy, act, user }) {
  const [register, setRegister] = useState(false)
  const collectProfile = register || !!user
  return <form className="card auth-card" onSubmit={(event) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    void act(async () => {
      const email = user?.email ?? String(data.get('email')).trim().toLowerCase()
      const password = data.get('password')
      if (!collectProfile) {
        await signInWithEmailAndPassword(auth, email, password)
        return
      }
      if (!user && email === ADMIN) throw new Error('Use the preconfigured admin account to sign in.')
      const username = String(data.get('username')).trim()
      const contact = String(data.get('contact')).replace(/[\s()-]/g, '')
      if (!username || !/^\+?\d{10,15}$/.test(contact)) throw new Error('Enter a name and a valid contact number.')
      const account = user ?? (await createUserWithEmailAndPassword(auth, email, password)).user
      await set(ref(db, `${PROFILES}/${account.uid}`), { username, contact, email })
      report('Your customer profile is ready.')
    })
  }}>
    <h2>{user ? 'Complete your profile' : register ? 'Create customer account' : 'Sign in'}</h2>
    {collectProfile && <><label>Username<input name="username" autoComplete="name" required maxLength={70} /></label>
      <label>Contact number<input name="contact" type="tel" autoComplete="tel" required maxLength={24} /></label></>}
    <label>Email<input name="email" type="email" autoComplete="email" value={user?.email} readOnly={!!user} required /></label>
    {!user && <label>Password<input name="password" type="password" minLength={6} required
      autoComplete={register ? 'new-password' : 'current-password'} /></label>}
    <button disabled={busy}>{collectProfile ? 'Save account' : 'Sign in'}</button>
    {!user && <button type="button" className="quiet" onClick={() => setRegister(!register)}>
      {register ? 'Back to sign in' : 'Create a customer account'}
    </button>}
  </form>
}

function ReceiptHistory({ orders, admin }) {
  return <section className="card">
    <h2>{admin ? 'Transaction history' : 'Your receipts'}</h2>
    {!orders.length && <p className="muted">Completed purchases will appear here.</p>}
    {orders.map((order) => <details key={order.id} className="receipt">
      <summary><span>{dateTime.format(order.createdAt)}</span><strong>{inr(order.total)}</strong></summary>
      <p className="muted receipt-id">{order.id} · Simulated payment completed</p>
      {Object.entries(order.lines ?? {}).map(([id, line]) => <div key={id} className="spread receipt-line">
        <span>{line.name} × {line.quantity} · {inr(line.price)} each</span><strong>{inr(line.subtotal)}</strong>
      </div>)}
    </details>)}
  </section>
}

function ProductEditor({ id, product, busy, sold, save }) {
  return <form className="card product-editor" key={JSON.stringify(product)} onSubmit={(event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void save(id, product, {
      name: String(form.get('name')).trim(),
      category: product.category,
      price: Number(form.get('price')),
      stock: Number(form.get('stock')),
      imageUrl: String(form.get('imageUrl')).trim(),
    })
  }}>
    <ProductImage product={product} id={id} />
    <div className="spread"><strong>RFID {id}</strong><span className="pill">{product.stock ? `${product.stock} in stock` : 'Out of stock'}</span></div>
    <p className="muted">{product.category} · {sold} sold today</p>
    <label>Product name<input name="name" defaultValue={product.name} required maxLength={60} /></label>
    <div className="fields">
      <label>Price (₹)<input name="price" type="number" min="0" max="100000" step="0.01" defaultValue={product.price} required /></label>
      <label>Stock<input name="stock" type="number" min="0" max="100000" step="1" defaultValue={product.stock} required /></label>
    </div>
    <label>Image URL<input name="imageUrl" type="url" defaultValue={product.imageUrl} required /></label>
    <button disabled={busy}>Save product</button>
  </form>
}

function CustomerView({ basket, uid, connected, busy, start, release, checkout }) {
  const [payment, setPayment] = useState(false)
  const products = basket.Catalog ?? {}
  const owned = basket.Owner === uid
  const quantities = cartOf(basket.Cart)
  const rows = owned ? cartRows(products, quantities) : []
  const overStock = rows.filter((row) => row.quantity > row.stock)
  const total = totals(rows)
  const inCart = new Set(rows.map((row) => row.id))
  const wanted = new Set(rows.map((row) => PAIR[row.id]))
  const recommendations = IDS.filter((id) => wanted.has(id) && !inCart.has(id) && products[id]?.stock > 0)
  // Pair of the product just scanned (Bread -> Milk), when it is being recommended.
  const scannedId = String(Number(basket.LastScan?.tag ?? 0))
  const scannedPair = inCart.has(scannedId) && recommendations.includes(PAIR[scannedId]) ? PAIR[scannedId] : null
  const units = rows.reduce((sum, row) => sum + row.quantity, 0)
  const hasAll = (ids) => ids.every((id) => inCart.has(id))
  const emptyMessage = !rows.length ? 'Add a product to see recommendations.'
    : hasAll(IDS) ? 'No additional recommendation'
    : hasAll(['1', '2']) && !inCart.has('3') && !inCart.has('4') ? 'No additional grocery recommendation'
    : hasAll(['3', '4']) && !inCart.has('1') && !inCart.has('2') ? 'No additional household recommendation'
    : 'No recommendation available right now.'

  useEffect(() => { if (!owned || !units) setPayment(false) }, [owned, units])

  return <>
    <div className="shopping-grid">
      <section className="card">
        <div className="spread"><h2>Live basket</h2><span className="pill">{units} {units === 1 ? 'item' : 'items'}</span></div>
        {!owned && <div className="empty">
          <h3>{basket.Owner ? 'Basket in use' : 'Connect the basket'}</h3>
          <p>{basket.Owner ? 'The current customer must finish checkout or release the basket.' : 'Connect before scanning. Use the physical ADD or DELETE button to choose a mode.'}</p>
          {!basket.Owner && <button disabled={busy || !connected || !Object.keys(products).length} onClick={start}>Connect basket</button>}
          {!Object.keys(products).length && <p>Waiting for the admin to initialize the catalog.</p>}
        </div>}
        {owned && <>
          <div className="spread scan"><span>Reader mode</span><strong>{modeOf(basket.Mode) || 'Waiting'}</strong></div>
          <p role="status" className={basket.LastScan?.status === 'error' ? 'notice error' : 'muted'}>
            {basket.LastScan?.message || (basket.item ? `Last scanned: ${basket.item}` : 'Select a mode on the basket and scan a product.')}
          </p>
          {overStock.map((row) => <p key={row.id} className="notice error">Only {row.stock} {row.name} in stock. Remove the extra units.</p>)}
          {!rows.length && <div className="empty">Your basket is empty.</div>}
          {rows.map((row) => <div className="cart-line" key={row.id}>
            <ProductImage product={row} id={row.id} />
            <div><strong>{row.name}</strong><small>{inr(row.price)} × {row.quantity} · RFID {row.id}</small></div>
            <strong>{inr(row.subtotal)}</strong>
          </div>)}
          {!units && <button className="quiet" disabled={busy || !connected} onClick={release}>Release basket</button>}
        </>}
      </section>
      <aside className="card totals">
        <h2>Order summary</h2>
        <div className="spread"><span>Items</span><strong>{units}</strong></div>
        <div className="spread total"><span>Total payable</span><strong>{inr(total)}</strong></div>
        {!payment ? <button disabled={!units || busy || !connected} onClick={() => setPayment(true)}>Review checkout</button>
          : <div className="payment">
            <p>Confirm the simulated payment for {inr(total)}.</p>
            <button disabled={!units || busy || !connected || overStock.length > 0}
              onClick={() => checkout(rows, total)}>Confirm demo payment</button>
            <button className="quiet" disabled={busy} onClick={() => setPayment(false)}>Cancel</button>
          </div>}
      </aside>
    </div>
    {owned && <section className="card"><h2>Recommended for your basket</h2>
      {scannedPair && <p className="muted">You scanned {products[scannedId].name}, so we recommend {products[scannedPair].name}.</p>}
      {recommendations.length > 0
        ? <div className="cards recommend">{recommendations.map((id) => <div key={id} className="suggestion">
          <ProductImage product={products[id]} id={id} /><strong>{products[id].name}</strong><span>{inr(products[id].price)}</span>
          <small>Scan RFID {id} in ADD mode</small>
        </div>)}</div>
        : <p className="muted">{emptyMessage}</p>}
    </section>}
    <section className="card"><h2>RFID catalog</h2><div className="cards catalog">
      {IDS.filter((id) => products[id]).map((id) => <div key={id} className="suggestion">
        <ProductImage product={products[id]} id={id} /><strong>{products[id].name}</strong>
        <span>{inr(products[id].price)}</span><small>RFID {id} · {products[id].stock ? 'Available' : 'Out of stock'}</small>
      </div>)}
    </div></section>
  </>
}

export default function App() {
  const [user, setUser] = useState(undefined)
  const [profile, setProfile] = useState(undefined)
  const [basket, setBasket] = useState(null)
  const [orders, setOrders] = useState([])
  const [connected, setConnected] = useState(false)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const syncAttempt = useRef(null)
  // Stock alerts the user clicked Ignore on. Kept in memory only, so they show again after a refresh.
  const [ignored, setIgnored] = useState(() => new Set())
  const admin = user?.email?.toLowerCase() === ADMIN
  const uid = user?.uid
  const report = (message, error = false) => setNotice({ message, error })

  useEffect(() => onAuthStateChanged(auth, (next) => {
    syncAttempt.current = null
    setProfile(undefined)
    setBasket(null)
    setOrders([])
    setNotice(null)
    setUser(next)
  }), [])
  useEffect(() => listen('.info/connected', (value) => setConnected(!!value)), [])
  useEffect(() => {
    if (!uid) return
    const error = (reason) => setNotice({ message: reason.message, error: true })
    const stops = [
      listen(BASE, (value) => setBasket(value ?? {}), error),
      listen(admin ? ORDERS : `${ORDERS}/${uid}`, (value) => setOrders(receiptList(value, admin)), error),
    ]
    if (!admin) stops.push(listen(`${PROFILES}/${uid}`, setProfile, error))
    return () => stops.forEach((stop) => stop())
  }, [uid, admin])

  // The ESP32 writes the tag number to `RFID` and the button mode to `Mode`.
  // applyScan (src/basket.js) adds it to `items` in ADD mode or finds and
  // removes it in DELETE mode, recalculates Total and sets RFID back to 0.
  // A revision check in the rules rejects concurrent dashboard writes.
  useEffect(() => {
    if (!uid || admin || !profile || !connected || busy || lock.current || basket?.Owner !== uid) return
    const fields = applyScan(basket)
    if (!fields) return

    const attempt = JSON.stringify([basket.Revision ?? 0, basket.RFID ?? 0, basket.Mode ?? '', basket.items ?? '', basket.Total ?? null])
    if (syncAttempt.current === attempt) return
    syncAttempt.current = attempt
    void commit(basket, fields).then(() => {
      if (syncAttempt.current === attempt) syncAttempt.current = null
    }).catch((reason) => setNotice({
      message: `Basket sync: ${reason.message}. Check the Firebase rules, then reload the dashboard.`,
      error: true,
    }))
  }, [uid, admin, profile, connected, busy, basket])

  async function act(work) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setNotice(null)
    try { await work() }
    catch (reason) {
      const message = {
        'auth/invalid-credential': 'Check your email and password.',
        'auth/email-already-in-use': 'This email already has an account. Sign in to continue.',
        'auth/operation-not-allowed': 'Enable Email/Password sign-in in Firebase Authentication.',
        PERMISSION_DENIED: 'Firebase rejected the update. Check the rules or retry if the basket just changed.',
      }[reason.code] ?? reason.message
      report(message, true)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function start() {
    await act(async () => {
      const current = await loadBasket()
      if (current.Owner) throw new Error('This basket already has an active customer.')
      // Start with an empty list so old scans don't land in the new customer's bill.
      const pending = !['', '0'].includes(String(current.RFID ?? '').trim())
      await commit(current, {
        Owner: uid, items: '', item: '', ...basketFields(current.Catalog, {}),
        // Drop a tag that was scanned before connecting.
        ...(pending
          ? { RFID: 0, LastScan: { tag: current.RFID, mode: current.Mode ?? '', message: 'Ready. Scan a product.', status: 'ok' } }
          : { LastScan: null }),
      })
      report('Basket connected.')
    })
  }

  async function release() {
    await act(async () => {
      const current = await loadBasket()
      if (current.Owner !== uid || Object.keys(cartOf(current.Cart)).length) {
        throw new Error('Remove all products from the basket before releasing.')
      }
      await commit(current, { Owner: '', LastScan: null, items: '', item: '', ...basketFields(current.Catalog, {}) })
      report('Basket released.')
    })
  }

  async function checkout(reviewed, reviewedTotal) {
    await act(async () => {
      const current = await loadBasket()
      const quantities = cartOf(current.Cart)
      if (current.Owner !== uid) throw new Error('This basket is not connected to your account.')
      const rows = cartRows(current.Catalog, quantities)
      const signature = (items) => JSON.stringify(items.map(({ id, name, price, quantity }) => [id, name, price, quantity]))
      if (!rows.length || signature(rows) !== signature(reviewed) || totals(rows) !== reviewedTotal) {
        throw new Error('Your basket or prices changed. Review the new total before confirming.')
      }
      const fields = { Owner: '', LastScan: null, items: '', item: '', ...basketFields(current.Catalog, {}) }
      const lines = {}
      for (const { id, name, price, quantity, subtotal, stock } of rows) {
        if (quantity > stock) throw new Error(`Only ${stock} units of ${name} are in stock.`)
        fields[`Catalog/${id}/stock`] = stock - quantity
        lines[id] = { name, price, quantity, subtotal }
      }
      const receipt = push(ref(db, `${ORDERS}/${uid}`))
      await commit(current, fields, {
        [`${ORDERS}/${uid}/${receipt.key}`]: {
          status: 'completed', method: 'demo', createdAt: serverTimestamp(), total: totals(rows), lines,
        },
      })
      report('Demo payment completed. Your receipt is available below.')
    })
  }

  async function save(id, previous, next) {
    await act(async () => {
      if (!next.name || !next.imageUrl.startsWith('https://')) throw new Error('Enter a product name and an HTTPS image URL.')
      const current = await loadBasket()
      const existing = current.Catalog?.[id]
      if (!existing || Object.keys(next).some((key) => previous[key] !== existing[key])) {
        throw new Error('Product details or stock changed. Review the current values and try again.')
      }
      const products = { ...current.Catalog, [id]: next }
      await commit(current, { [`Catalog/${id}`]: next, ...basketFields(products, current.Cart ?? {}) })
      report(`${next.name} saved.`)
    })
  }

  async function seed() {
    await act(async () => {
      const current = await loadBasket()
      const fields = {}
      for (const id of IDS) if (!current.Catalog?.[id]) fields[`Catalog/${id}`] = DEFAULTS[id]
      if (Object.keys(fields).length) await commit(current, fields)
    })
  }

  // Set up any missing catalog entries automatically for the admin.
  const seeded = useRef(false)
  useEffect(() => {
    if (!admin || !basket || !connected || seeded.current) return
    if (!IDS.some((id) => !basket.Catalog?.[id])) return
    seeded.current = true
    void seed()
  }, [admin, basket, connected])

  const today = day.format(Date.now())
  const todayOrders = orders.filter((order) => day.format(order.createdAt) === today)
  const revenue = (records) => records.reduce((sum, order) => sum + toPaise(order.total), 0) / 100
  const sold = (id) => todayOrders.reduce((sum, order) => sum + (order.lines?.[id]?.quantity ?? 0), 0)
  const catalog = basket?.Catalog ?? {}
  const myCart = uid && !admin && basket && basket.Owner === uid ? cartOf(basket.Cart) : {}
  const stockAlerts = user && basket ? IDS.filter((id) => catalog[id]).flatMap((id) => {
    const product = catalog[id]
    if (product.stock <= 0) return [{ key: `${id}:out`, text: `${product.name} is out of stock.` }]
    if (myCart[id] >= product.stock) return [{ key: `${id}:${product.stock}`, text: `${product.name}: stock finished. All ${product.stock} are in your basket.` }]
    return []
  }) : []
  const alerts = stockAlerts.filter((alert) => !ignored.has(alert.key))

  return <div className="ks5828">
    <style>{styles}</style>
    {alerts.length > 0 && <div className="modal-backdrop">
      <div className="card modal" role="alertdialog" aria-modal="true" aria-labelledby="stock-title">
        <h2 id="stock-title">Out of stock</h2>
        <ul>{alerts.map((alert) => <li key={alert.key}>{alert.text}</li>)}</ul>
        {admin && <p className="muted">Increase the stock in Products &amp; stock to sell it again.</p>}
        <button autoFocus onClick={() => setIgnored(new Set([...ignored, ...alerts.map((alert) => alert.key)]))}>Ignore</button>
      </div>
    </div>}
    <header className="mast">
      <div className="brand"><span className="brand-icon" aria-hidden="true">▦</span><strong>Smart Basket</strong></div>
      {user && <div className="top-actions"><span className="connection"><i className={connected ? 'online' : ''} />{connected ? 'Firebase online' : 'Firebase offline'}</span>
        <button className="quiet" disabled={busy} onClick={() => act(() => signOut(auth))}>Sign out</button></div>}
    </header>
    <main>
      <div className="hero">
        <span className="eyebrow">{admin ? 'Store management' : 'RFID shopping'}</span>
        <h1>{admin ? 'Inventory & sales' : profile ? `Welcome, ${profile.username}` : 'Your smart shopping basket'}</h1>
        <p>{admin ? 'Manage the four registered products and review completed payments.' : 'Scan products, review your live bill, and complete a demo checkout.'}</p>
      </div>
      {notice && <p className={`notice ${notice.error ? 'error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
      {user === undefined && <p role="status">Checking sign-in…</p>}
      {(user === null || (user && !admin && profile === null)) &&
        <Account key={uid ?? 'signed-out'} user={user} act={act} report={report} busy={busy} />}
      {user && ((!admin && profile === undefined) || !basket) && <p role="status">Loading dashboard…</p>}
      {user && basket && admin && <>
        <section className="metrics" aria-label="Sales totals">
          {[
            ['Revenue today', inr(revenue(todayOrders))], ['Items sold today', IDS.reduce((sum, id) => sum + sold(id), 0)],
            ['Completed transactions', orders.length], ['All-time revenue', inr(revenue(orders))],
          ].map(([label, value]) => <div className="card metric" key={label}><span>{label}</span><strong>{value}</strong></div>)}
        </section>
        <div className="spread inventory-heading"><h2>Products & stock</h2></div>
        <section className="cards inventory">
          {IDS.filter((id) => catalog[id]).map((id) => <ProductEditor key={id} id={id} product={catalog[id]} sold={sold(id)}
            busy={busy || !connected} save={save} />)}
        </section>
        <ReceiptHistory orders={orders} admin />
      </>}
      {user && profile && basket && !admin && <>
        <CustomerView basket={basket} uid={uid} connected={connected} busy={busy}
          start={start} release={release} checkout={checkout} />
        <ReceiptHistory orders={orders} />
      </>}
      {catalog[4]?.imageUrl === DETERGENT_IMAGE && <footer className="image-credit">
        Detergent photo by <a href="https://commons.wikimedia.org/wiki/File:Liquid_detergent.JPG">Mk2010</a>
        {' · '} <a href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA 3.0</a>
      </footer>}
    </main>
  </div>
}

const styles = `
  body{margin:0!important;display:block!important;min-width:0!important}
  #root{width:100%!important;max-width:none!important;margin:0!important;padding:0!important;text-align:left!important}
  .ks5828,.ks5828 *{box-sizing:border-box}
  .ks5828{min-height:100vh;color:#1a3029;background:#edf2ed;font:15px/1.5 "DM Sans",system-ui,sans-serif;text-align:left;color-scheme:light}
  .ks5828 .mast{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:15px max(18px,calc((100vw - 1180px)/2));background:#fbfdf9;border-bottom:1px solid #d8e5da}
  .ks5828 .brand,.ks5828 .top-actions,.ks5828 .connection,.ks5828 .spread{display:flex;align-items:center;gap:10px}
  .ks5828 .spread{justify-content:space-between}
  .ks5828 .brand-icon{display:grid;place-items:center;background:#17614b;color:white;width:35px;height:35px;border-radius:10px;font-size:24px}
  .ks5828 .connection{font-size:12px;color:#405d50}
  .ks5828 .connection i{width:9px;height:9px;background:#a36a38;border-radius:50%}
  .ks5828 .connection .online{background:#22845c}
  .ks5828 main{width:min(1180px,calc(100% - 36px));margin:auto;padding:28px 0 46px}
  .ks5828 .hero{background:#123c32;color:#f7fff7;border-radius:23px;padding:clamp(22px,5vw,52px);margin-bottom:22px;overflow-wrap:anywhere}
  .ks5828 .eyebrow{color:#d2ee9f;font-weight:750;font-size:.78rem;letter-spacing:.09em;text-transform:uppercase}
  .ks5828 h1{font-size:clamp(2rem,5vw,4rem);letter-spacing:-.05em;line-height:1.04;margin:.36em 0 .22em;color:inherit}
  .ks5828 h2,.ks5828 h3{margin:0 0 12px;color:inherit;line-height:1.2}
  .ks5828 h2{font-size:1.24rem}
  .ks5828 p{margin:8px 0 12px}
  .ks5828 .hero p{margin-bottom:0;color:#e1f1e9}
  .ks5828 .card{min-width:0;background:#fff;border:1px solid #dae6db;border-radius:18px;padding:20px}
  .ks5828 main>section,.ks5828 .shopping-grid{margin-bottom:16px}
  .ks5828 .auth-card{max-width:460px;margin:0 auto;display:grid;gap:12px}
  .ks5828 label{display:grid;gap:5px;min-width:0;font-weight:650;font-size:.86rem}
  .ks5828 input{width:100%;padding:10px 11px;border:1px solid #aabcb1;border-radius:8px;font:inherit;color:#1a3029;background:white}
  .ks5828 button{border:1px solid #17614b;border-radius:9px;padding:9px 13px;min-height:42px;background:#17614b;color:white;font:inherit;font-weight:700;cursor:pointer}
  .ks5828 button.quiet{background:#f2f7f2;color:#1c503e;border-color:#d2e2d6}
  .ks5828 button:disabled{opacity:.52;cursor:default}
  .ks5828 :focus-visible{outline:3px solid #b55e21;outline-offset:2px}
  .ks5828 .notice{padding:12px 16px;border:1px solid #afdcc5;background:#e2f6ea;border-radius:10px}
  .ks5828 .notice.error{background:#fff1e8;border-color:#e9b69c;color:#782e12}
  .ks5828 .shopping-grid{display:grid;grid-template-columns:1.75fr 1fr;gap:16px;align-items:start}
  .ks5828 .totals,.ks5828 .payment{display:grid;gap:12px}
  .ks5828 .total{border-top:1px solid #dae6db;padding-top:12px;font-size:1.13rem}
  .ks5828 .pill{border-radius:999px;background:#eaf4ea;color:#27543f;padding:5px 10px;font-size:.76rem;font-weight:700;white-space:nowrap}
  .ks5828 .empty{background:#f4f7f2;padding:22px;border-radius:11px;margin:8px 0}
  .ks5828 .scan{padding:9px 0;border-bottom:1px solid #e5eee6}
  .ks5828 .cart-line{display:grid;grid-template-columns:53px 1fr auto;align-items:center;gap:12px;padding:10px 0;border-top:1px solid #e5eee6}
  .ks5828 small,.ks5828 .muted{display:block;color:#4b6559}
  .ks5828 .cards,.ks5828 .metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
  .ks5828 .product-image{height:110px;display:grid;place-items:center;overflow:hidden;border-radius:10px;background:#edf4e9;font-size:36px}
  .ks5828 .product-image img{width:100%;height:100%;display:block;object-fit:cover;min-height:0}
  .ks5828 .product-image img[src*="Liquid_detergent.JPG"]{object-fit:contain}
  .ks5828 .image-credit{color:#4b6559;font-size:.76rem}
  .ks5828 .image-credit a{color:#27543f}
  .ks5828 .cart-line .product-image{height:53px;font-size:22px}
  .ks5828 .product-editor,.ks5828 .suggestion{display:grid;gap:9px;overflow-wrap:anywhere}
  .ks5828 .product-editor .muted{margin:0}
  .ks5828 .fields{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  .ks5828 .inventory-heading{margin:14px 0 8px}
  .ks5828 .metric{display:grid;gap:6px}
  .ks5828 .metric span{color:#4b6559}
  .ks5828 .metric strong{font-size:clamp(1.02rem,2.2vw,1.75rem);overflow-wrap:anywhere}
  .ks5828 .receipt{border-top:1px solid #e5eee6;padding:10px 0}
  .ks5828 .receipt summary{cursor:pointer}
  .ks5828 .receipt summary strong{float:right}
  .ks5828 .receipt-id{overflow-wrap:anywhere}
  .ks5828 .receipt-line{padding:4px 0}
  .ks5828 .modal-backdrop{position:fixed;inset:0;z-index:50;display:grid;place-items:center;padding:16px;background:rgba(10,30,24,.5)}
  .ks5828 .modal{width:min(420px,100%);display:grid;gap:10px;border-color:#e9b69c;box-shadow:0 18px 50px rgba(0,0,0,.25)}
  .ks5828 .modal h2{color:#782e12;margin:0}
  .ks5828 .modal ul{margin:0;padding-left:20px}
  @media(max-width:850px){.ks5828 .inventory,.ks5828 .metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
  @media(max-width:620px){.ks5828 .shopping-grid{grid-template-columns:1fr}.ks5828 .catalog,.ks5828 .recommend{grid-template-columns:repeat(2,minmax(0,1fr))}.ks5828 .card{padding:14px}}
  @media(max-width:370px){.ks5828 .inventory{grid-template-columns:1fr}}
`


/*
RTDB RULES EXAMPLE
Copy these node entries inside your existing rules object.
Replace REPLACE_ADMIN_UID and REPLACE_ESP32_UID with the actual UIDs.
The checkout is a client-operated academic prototype. The rules isolate
accounts, restrict catalog edits, and coordinate checkout. A production
checkout would validate prices and receipts in a trusted backend.

{
  "rules": {
    "5828": {
      ".read": "auth !== null",
      "Mode": {
        ".write": "auth !== null && (auth.uid === 'REPLACE_ESP32_UID') && newData.isString()"
      },
      "Button1": {
        ".write": "auth !== null && (auth.uid === 'REPLACE_ESP32_UID')"
      },
      "Button2": {
        ".write": "auth !== null && (auth.uid === 'REPLACE_ESP32_UID')"
      },
      "RFID": {
        ".write": "auth !== null && ((auth.uid === 'REPLACE_ESP32_UID' && (!root.child('5828/RFID').exists() || root.child('5828/RFID').val() === 0 || root.child('5828/RFID').val() === '0' || root.child('5828/RFID').val() === '') && (newData.isNumber() || newData.isString())) || (!(auth.uid === 'REPLACE_ADMIN_UID') && !(auth.uid === 'REPLACE_ESP32_UID') && root.child('KS5828Profiles').child(auth.uid).exists() && (root.child('5828/Owner').val() === auth.uid || newData.parent().child('Owner').val() === auth.uid) && newData.parent().child('Revision').val() === (root.child('5828/Revision').exists() ? root.child('5828/Revision').val() : 0) + 1 && newData.val() === 0 && newData.parent().child('LastScan').child('tag').val() === data.val() && newData.parent().child('LastScan').child('mode').val() === (root.child('5828/Mode').exists() ? root.child('5828/Mode').val() : '')))"
      },
      "Revision": {
        ".write": "auth !== null && (auth.uid === 'REPLACE_ADMIN_UID' || (!(auth.uid === 'REPLACE_ADMIN_UID') && !(auth.uid === 'REPLACE_ESP32_UID') && root.child('KS5828Profiles').child(auth.uid).exists() && (root.child('5828/Owner').val() === auth.uid || newData.parent().child('Owner').val() === auth.uid))) && newData.val() === (root.child('5828/Revision').exists() ? root.child('5828/Revision').val() : 0) + 1"
      },
      "Owner": {
        ".write": "auth !== null && !(auth.uid === 'REPLACE_ADMIN_UID') && !(auth.uid === 'REPLACE_ESP32_UID') && root.child('KS5828Profiles').child(auth.uid).exists() && newData.parent().child('Revision').val() === (root.child('5828/Revision').exists() ? root.child('5828/Revision').val() : 0) + 1 && (((!data.exists() || data.val() === '') && newData.val() === auth.uid) || (data.val() === auth.uid && (!root.child('5828/RFID').exists() || root.child('5828/RFID').val() === 0 || root.child('5828/RFID').val() === '0' || root.child('5828/RFID').val() === '') && newData.val() === '' && !newData.parent().child('Cart').exists()))"
      },
      "Cart": {
        ".write": "auth !== null && (auth.uid === 'REPLACE_ADMIN_UID' || (!(auth.uid === 'REPLACE_ADMIN_UID') && !(auth.uid === 'REPLACE_ESP32_UID') && root.child('KS5828Profiles').child(auth.uid).exists() && (root.child('5828/Owner').val() === auth.uid || newData.parent().child('Owner').val() === auth.uid))) && newData.parent().child('Revision').val() === (root.child('5828/Revision').exists() ? root.child('5828/Revision').val() : 0) + 1",
        "$id": {
          ".validate": "($id === '1' || $id === '2' || $id === '3' || $id === '4') && newData.isNumber() && newData.val() % 1 === 0 && newData.val() > 0"
        }
      },
      "items": {
        ".write": "auth !== null && (auth.uid === 'REPLACE_ESP32_UID' || ((auth.uid === 'REPLACE_ADMIN_UID' || (!(auth.uid === 'REPLACE_ESP32_UID') && root.child('KS5828Profiles').child(auth.uid).exists() && (root.child('5828/Owner').val() === auth.uid || newData.parent().child('Owner').val() === auth.uid))) && newData.parent().child('Revision').val() === (root.child('5828/Revision').exists() ? root.child('5828/Revision').val() : 0) + 1))",
        ".validate": "newData.isString()"
      },
      "item": {
        ".write": "auth !== null && (auth.uid === 'REPLACE_ADMIN_UID' || (!(auth.uid === 'REPLACE_ADMIN_UID') && !(auth.uid === 'REPLACE_ESP32_UID') && root.child('KS5828Profiles').child(auth.uid).exists() && (root.child('5828/Owner').val() === auth.uid || newData.parent().child('Owner').val() === auth.uid))) && newData.parent().child('Revision').val() === (root.child('5828/Revision').exists() ? root.child('5828/Revision').val() : 0) + 1",
        ".validate": "newData.isString()"
      },
      "Total": {
        ".write": "auth !== null && (auth.uid === 'REPLACE_ADMIN_UID' || (!(auth.uid === 'REPLACE_ADMIN_UID') && !(auth.uid === 'REPLACE_ESP32_UID') && root.child('KS5828Profiles').child(auth.uid).exists() && (root.child('5828/Owner').val() === auth.uid || newData.parent().child('Owner').val() === auth.uid))) && newData.parent().child('Revision').val() === (root.child('5828/Revision').exists() ? root.child('5828/Revision').val() : 0) + 1",
        ".validate": "newData.isNumber() && newData.val() >= 0"
      },
      "LastScan": {
        ".write": "auth !== null && (auth.uid === 'REPLACE_ADMIN_UID' || (!(auth.uid === 'REPLACE_ADMIN_UID') && !(auth.uid === 'REPLACE_ESP32_UID') && root.child('KS5828Profiles').child(auth.uid).exists() && (root.child('5828/Owner').val() === auth.uid || newData.parent().child('Owner').val() === auth.uid))) && newData.parent().child('Revision').val() === (root.child('5828/Revision').exists() ? root.child('5828/Revision').val() : 0) + 1"
      },
      "Catalog": {
        "$id": {
          ".write": "auth !== null && (auth.uid === 'REPLACE_ADMIN_UID') && newData.exists() && newData.parent().parent().child('Revision').val() === (root.child('5828/Revision').exists() ? root.child('5828/Revision').val() : 0) + 1",
          ".validate": "($id === '1' || $id === '2' || $id === '3' || $id === '4') && newData.hasChildren(['name', 'category', 'price', 'stock', 'imageUrl'])",
          "name": {
            ".validate": "newData.isString() && newData.val().length > 0 && newData.val().length <= 60"
          },
          "category": {
            ".validate": "newData.val() === 'Grocery Essentials' || newData.val() === 'Household Essentials'"
          },
          "price": {
            ".validate": "newData.isNumber() && newData.val() >= 0 && newData.val() <= 100000"
          },
          "imageUrl": {
            ".validate": "newData.isString() && newData.val().beginsWith('https://')"
          },
          "stock": {
            ".write": "auth !== null && !(auth.uid === 'REPLACE_ADMIN_UID') && !(auth.uid === 'REPLACE_ESP32_UID') && root.child('KS5828Profiles').child(auth.uid).exists() && root.child('5828/Owner').val() === auth.uid && newData.parent().parent().parent().child('Owner').val() === '' && newData.parent().parent().parent().child('Revision').val() === (root.child('5828/Revision').exists() ? root.child('5828/Revision').val() : 0) + 1 && root.child('5828/Cart').child($id).val() > 0 && newData.val() === data.val() - root.child('5828/Cart').child($id).val()",
            ".validate": "newData.isNumber() && newData.val() >= 0 && newData.val() <= 100000 && newData.val() % 1 === 0"
          },
          "$other": {
            ".validate": false
          }
        }
      }
    },
    "KS5828Profiles": {
      "$uid": {
        ".read": "auth !== null && auth.uid === $uid",
        ".write": "auth !== null && auth.uid === $uid && newData.exists()",
        ".validate": "newData.hasChildren(['username', 'contact', 'email'])",
        "username": {
          ".validate": "newData.isString() && newData.val().length > 0 && newData.val().length <= 70"
        },
        "contact": {
          ".validate": "newData.isString() && newData.val().matches(/^\\+?[0-9]{10,15}$/)"
        },
        "email": {
          ".validate": "newData.val() === auth.token.email"
        },
        "$other": {
          ".validate": false
        }
      }
    },
    "KS5828Orders": {
      ".read": "auth !== null && (auth.uid === 'REPLACE_ADMIN_UID')",
      "$uid": {
        ".read": "auth !== null && auth.uid === $uid",
        "$id": {
          ".write": "auth !== null && auth.uid === $uid && !(auth.uid === 'REPLACE_ADMIN_UID') && !(auth.uid === 'REPLACE_ESP32_UID') && root.child('KS5828Profiles').child(auth.uid).exists() && root.child('5828/Owner').val() === auth.uid && !data.exists() && newData.exists() && newData.parent().parent().parent().child('5828/Owner').val() === '' && newData.parent().parent().parent().child('5828/Revision').val() === (root.child('5828/Revision').exists() ? root.child('5828/Revision').val() : 0) + 1",
          ".validate": "newData.hasChildren(['status', 'method', 'createdAt', 'total', 'lines']) && newData.child('status').val() === 'completed' && newData.child('method').val() === 'demo' && newData.child('createdAt').val() === now && newData.child('total').isNumber() && newData.child('total').val() >= 0"
        }
      }
    }
  }
}
*/
