import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, CreditCard, Gift, Mail, MailX, Plus, Search, Trash2, UserPlus, Wallet, X } from 'lucide-react';
import { useProducts } from '../lib/data';
import { usePeople, personText, type Person } from '../lib/customers';
import { hasWidths, widthsOf } from '../lib/variants';
import { adminApi } from '../lib/api';
import { aud } from '../lib/format';
import { useConfirm } from '../components/Confirm';
import { useToast } from '../components/Toast';
import type { Product } from '../types';

/**
 * A manual order: priced by the server exactly as checkout prices it (server/manual-orders.js),
 * so promotions, sets, the free gift and promo codes work the same as online.
 */

type Part = { width: string; length: string };
type Discount = { type: 'pct' | 'amount'; value: string };
type Line = { key: number; id: string; width: string; length: string; colour: string; engraving: string; q: number; parts: Part[]; price: string; discount: Discount };
type Address = { line1: string; line2: string; city: string; state: string; postal_code: string; country: string };
type Options = { shipping: { id: string; name: string; amountAUD: number }[]; paidVia: string[]; stripe: boolean };
type QuoteLine = { id: string; name: string; options?: string; qty: number; priceAUD: number; listPriceAUD?: number; promo?: { name: string; pct: number } | null; customPrice?: boolean; lineDiscount?: { type: string; value: number; amountAUD: number } };
type Quote = {
  lines: QuoteLine[]; gift: { id: string; name: string; length: string } | null; giftLengths: string[];
  promo: { code: string; percentOff: number } | null; promoError: string; promotions: string[];
  shipping: { id: string; name: string; amountAUD: number };
  subtotalAUD: number; discountAUD: number; promoDiscountAUD: number; shippingAUD: number; totalAUD: number;
  orderDiscount: { type: string; value: number; amountAUD: number } | null;
};
type Created = { id: string; orderNumber: string; emails: string[]; link?: { url: string; emailed: boolean; emailTo: string | null }; linkError?: string };

const EMPTY_ADDRESS: Address = { line1: '', line2: '', city: '', state: '', postal_code: '', country: 'AU' };
const STATES = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'];
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
let nextKey = 1;
const NO_DISCOUNT: Discount = { type: 'pct', value: '' };
const newLine = (): Line => ({ key: nextKey++, id: '', width: '', length: '', colour: '', engraving: '', q: 1, parts: [], price: '', discount: NO_DISCOUNT });
const discountBody = (d: Discount) => (Number(d.value) > 0 ? { type: d.type, value: Number(d.value) } : null);

/** "30% off", plus the promotion's name when it says more than the number. */
export function promoLabel(p: { name: string; pct: number }) {
  const name = (p.name || '').trim();
  return name && !/^[\d\s%]*(off)?$/i.test(name) && !name.includes(`${p.pct}%`) ? `${name} · ${p.pct}% off` : name.includes(`${p.pct}%`) ? name : `${p.pct}% off`;
}

/** An amount box with a % / A$ switch, for line and order discounts. */
function DiscountInput({ value, onChange, label }: { value: Discount; onChange: (d: Discount) => void; label: string }) {
  return (
    <div className="mo-disc">
      <input className="input" inputMode="decimal" aria-label={label} placeholder="0" value={value.value}
        onChange={e => onChange({ ...value, value: e.target.value.replace(/[^\d.]/g, '') })} />
      <div className="segmented" role="group" aria-label={`${label} type`}>
        <button type="button" className={value.type === 'pct' ? 'on' : ''} onClick={() => onChange({ ...value, type: 'pct' })}>%</button>
        <button type="button" className={value.type === 'amount' ? 'on' : ''} onClick={() => onChange({ ...value, type: 'amount' })}>A$</button>
      </div>
    </div>
  );
}

// Same rules as checkout (server/pricing.js isBuyable, canEngrave).
const isBuyable = (p: Product) => !p.archived && !p.hidden && !p.titan && !(p.coll || []).includes('titans') && !p.mergedInto && !p.linkTo;
const canEngrave = (p?: Product) => !!p && (p.art === 'cuban' || p.art === 'cubanBracelet');

/** Widths that can be bought, and each one's lengths. */
const sellWidths = (p?: Product, fixed?: string | null) => widthsOf(p).filter(w => !w.hidden || (fixed && w.width === fixed));
function lengthsOf(p: Product | undefined, width: string) {
  if (!p) return [];
  const w = hasWidths(p) ? widthsOf(p).find(x => x.width === width) : widthsOf(p)[0];
  const vs = (w?.variants || []).filter(v => v.priceAUD > 0);
  if (p.singlePrice || (vs.length === 1 && vs[0].length == null)) return [];
  return vs.filter(v => v.length).map(v => ({ length: v.length as string, priceAUD: v.priceAUD }));
}
function coloursOf(p: Product | undefined, width: string) {
  if (!p) return [];
  const w = hasWidths(p) ? widthsOf(p).find(x => x.width === width) : null;
  return w?.col?.length ? w.col : p.col?.length ? p.col : ['Silver'];
}

/** Fills in the first size, colour and so on for a freshly picked product, so the line prices straight away. */
function defaults(p: Product, products: Map<string, Product>): Partial<Line> {
  if (p.set) {
    const parts = p.set.components.map(c => {
      const cp = products.get(c.productId);
      const width = c.width || (hasWidths(cp) ? (sellWidths(cp)[0]?.width || '') : '');
      const length = c.length || (lengthsOf(cp, width)[0]?.length || '');
      return { width, length };
    });
    return { width: '', length: '', colour: '', engraving: '', parts };
  }
  const width = hasWidths(p) ? (p.defaultWidth && sellWidths(p).some(w => w.width === p.defaultWidth) ? p.defaultWidth : sellWidths(p)[0]?.width || '') : '';
  const ls = lengthsOf(p, width);
  const length = ls.find(l => l.length === p.defaultLength)?.length || ls[0]?.length || '';
  return { width, length, colour: coloursOf(p, width)[0], engraving: '', parts: [] };
}

function LineEditor({ line, products, byId, priced, onChange, onRemove }: {
  line: Line; products: Product[]; byId: Map<string, Product>; priced?: QuoteLine; onChange: (l: Partial<Line>) => void; onRemove: () => void;
}) {
  const p = byId.get(line.id);
  const widths = hasWidths(p) ? sellWidths(p) : [];
  const lengths = lengthsOf(p, line.width);
  const colours = coloursOf(p, line.width);
  return (
    <div className="mo-line">
      <div className="mo-line__main">
        <label className="field mo-line__product">Piece
          <select className="select" value={line.id} onChange={e => {
            const np = byId.get(e.target.value);
            onChange({ id: e.target.value, price: '', discount: NO_DISCOUNT, ...(np ? defaults(np, byId) : {}) });
          }}>
            <option value="">Choose a piece…</option>
            {products.map(x => <option key={x.id} value={x.id}>{x.name}{x.set ? ' (set)' : ''}</option>)}
          </select>
        </label>
        {p && !p.set && widths.length > 0 && (
          <label className="field">Width
            <select className="select" value={line.width} onChange={e => {
              const w = e.target.value;
              const ls = lengthsOf(p, w);
              const cs = coloursOf(p, w);
              onChange({ width: w, length: ls.some(l => l.length === line.length) ? line.length : ls[0]?.length || '', colour: cs.includes(line.colour) ? line.colour : cs[0] });
            }}>
              {widths.map(w => <option key={w.width} value={w.width}>{w.width}</option>)}
            </select>
          </label>
        )}
        {p && !p.set && lengths.length > 0 && (
          <label className="field">{p.cat === 'ring' ? 'Ring size' : 'Length'}
            <select className="select" value={line.length} onChange={e => onChange({ length: e.target.value })}>
              {lengths.map(l => <option key={l.length} value={l.length}>{l.length} · {aud(l.priceAUD)}</option>)}
            </select>
          </label>
        )}
        {p && !p.set && colours.length > 1 && (
          <label className="field">Colour
            <select className="select" value={line.colour} onChange={e => onChange({ colour: e.target.value })}>
              {colours.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        )}
        <label className="field mo-line__qty">Qty
          <input className="input" type="number" min={1} max={10} value={line.q} onChange={e => onChange({ q: Math.max(1, Math.min(10, Math.floor(Number(e.target.value) || 1))) })} />
        </label>
      </div>
      {p?.set && (
        <div className="mo-line__parts">
          {p.set.components.map((c, i) => {
            const cp = byId.get(c.productId);
            const shared = !!p.set!.sharedWidth;
            const pickW = !c.width && hasWidths(cp) && (!shared || p.set!.components.findIndex(x => !x.width && hasWidths(byId.get(x.productId))) === i);
            const part = line.parts[i] || { width: '', length: '' };
            // With a shared width, every piece that picks a width follows the first one's.
            const width = c.width || (shared && hasWidths(cp) ? (line.parts.find((x, k) => !p.set!.components[k].width && x.width)?.width || part.width) : part.width);
            const ls = c.length ? [] : lengthsOf(cp, width);
            const setPart = (patch: Partial<Part>) => onChange({ parts: p.set!.components.map((_, k) => {
              const cur = line.parts[k] || { width: '', length: '' };
              if (k === i) return { ...cur, ...patch };
              // the shared width moves the other pickers too
              if (shared && patch.width && !p.set!.components[k].width && hasWidths(byId.get(p.set!.components[k].productId))) {
                const kls = lengthsOf(byId.get(p.set!.components[k].productId), patch.width);
                return { width: patch.width, length: kls.some(l => l.length === cur.length) ? cur.length : kls[0]?.length || '' };
              }
              return cur;
            }) });
            return (
              <div className="mo-part" key={i}>
                <span className="mo-part__name">{cp?.name || c.productId}{c.width ? <small> · {c.width}</small> : null}{c.length ? <small> · {c.length}</small> : null}</span>
                {pickW && (
                  <select className="select" aria-label={`${cp?.name} width`} value={width} onChange={e => {
                    const kls = lengthsOf(cp, e.target.value);
                    setPart({ width: e.target.value, length: kls.some(l => l.length === part.length) ? part.length : kls[0]?.length || '' });
                  }}>
                    {sellWidths(cp).map(w => <option key={w.width} value={w.width}>{w.width}</option>)}
                  </select>
                )}
                {!pickW && !c.width && hasWidths(cp) && <small className="muted">{width}</small>}
                {ls.length > 0 && (
                  <select className="select" aria-label={`${cp?.name} length`} value={part.length} onChange={e => setPart({ length: e.target.value })}>
                    {ls.map(l => <option key={l.length} value={l.length}>{l.length}</option>)}
                  </select>
                )}
              </div>
            );
          })}
        </div>
      )}
      {canEngrave(p) && (
        <label className="field mo-line__engrave">Engraving (optional, up to 14 characters)
          <input className="input" maxLength={14} value={line.engraving} onChange={e => onChange({ engraving: e.target.value })} placeholder="Leave empty for none" />
        </label>
      )}
      {p && (
        <div className="mo-line__adjust">
          <label className="field">Price each (A$)
            <input className="input" inputMode="decimal" placeholder={priced && !priced.customPrice && !priced.lineDiscount ? String(priced.priceAUD) : 'Catalogue price'}
              value={line.price} onChange={e => onChange({ price: e.target.value.replace(/[^\d.]/g, '') })} />
          </label>
          <label className="field">Line discount<DiscountInput label="Line discount" value={line.discount} onChange={d => onChange({ discount: d })} /></label>
          {(line.price || line.discount.value) && <button className="btn btn--sm btn--ghost mo-line__reset" onClick={() => onChange({ price: '', discount: NO_DISCOUNT })}>Use catalogue price</button>}
        </div>
      )}
      <div className="mo-line__price">
        <button className="btn btn--sm btn--ghost" onClick={onRemove}><Trash2 size={14} /> Remove</button>
        {priced?.options && <small className="muted">{priced.options}</small>}
        <span className="spacer" />
        {priced?.promo && <span className="chip chip--ice chip--plain" title={priced.promo.name}>{promoLabel(priced.promo)}</span>}
        {priced?.customPrice && <span className="chip chip--muted chip--plain">Custom price</span>}
        {priced?.lineDiscount && <span className="chip chip--ice chip--plain">−{aud(priced.lineDiscount.amountAUD, 2)}{priced.lineDiscount.type === 'pct' ? ` (${priced.lineDiscount.value}%)` : ''}</span>}
        {priced && (priced.listPriceAUD || 0) > priced.priceAUD && <s className="muted">{aud(priced.listPriceAUD! * priced.qty, 2)}</s>}
        {priced && <b>{aud(priced.priceAUD * priced.qty, 2)}</b>}
      </div>
    </div>
  );
}

function CustomerPicker({ people, onPick }: { people: Person[]; onPick: (p: Person) => void }) {
  const [q, setQ] = useState('');
  const s = q.trim().toLowerCase();
  const found = s ? people.filter(p => personText(p).includes(s)).slice(0, 6) : [];
  return (
    <div className="mo-picker">
      <div className="search"><Search size={16} /><input aria-label="Find a customer" placeholder="Search by name, email or phone" value={q} onChange={e => setQ(e.target.value)} autoFocus /></div>
      {s && (
        <ul className="mo-picker__list">
          {found.map(p => (
            <li key={p.id}><button onClick={() => { onPick(p); setQ(''); }}>
              <b>{p.name || p.email}</b><small>{[p.email, p.phone, p.orders.length ? `${p.orders.length} order${p.orders.length === 1 ? '' : 's'}` : 'No orders yet'].filter(Boolean).join(' · ')}</small>
            </button></li>
          ))}
          {!found.length && <li className="muted mo-picker__none">Nobody matches. Add them as a new customer.</li>}
        </ul>
      )}
    </div>
  );
}

export default function NewOrder() {
  const nav = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const { data: allProducts, loading: productsLoading } = useProducts();
  const { people } = usePeople();
  const byId = useMemo(() => new Map(allProducts.map(p => [p.id, p])), [allProducts]);
  const products = useMemo(() => allProducts.filter(isBuyable).sort((a, b) => a.name.localeCompare(b.name)), [allProducts]);

  const [opts, setOpts] = useState<Options | null>(null);
  const [mode, setMode] = useState<'find' | 'new'>('find');
  const [picked, setPicked] = useState<Person | null>(null);
  const [customer, setCustomer] = useState({ name: '', email: '', phone: '' });
  const [address, setAddress] = useState<Address>(EMPTY_ADDRESS);
  const [lines, setLines] = useState<Line[]>([newLine()]);
  const [shipping, setShipping] = useState('standard');
  const [promoCode, setPromoCode] = useState('');
  const [orderDiscount, setOrderDiscount] = useState<Discount>(NO_DISCOUNT);
  const [giftLength, setGiftLength] = useState('');
  const [payMethod, setPayMethod] = useState<'stripe' | 'manual'>('stripe');
  const [paid, setPaid] = useState(true);
  const [via, setVia] = useState('Cash');
  const [reference, setReference] = useState('');
  const [sendEmails, setSendEmails] = useState(true);
  const [placedAt, setPlacedAt] = useState(today());
  const [note, setNote] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { adminApi<Options>('/manual-orders/options').then(o => { setOpts(o); if (!o.stripe) setPayMethod('manual'); }).catch(e => setError(e.message)); }, []);

  const items = lines.filter(l => l.id).map(l => ({ id: l.id, width: l.width, length: l.length, colour: l.colour, engraving: l.engraving, q: l.q, ...(l.parts.length ? { parts: l.parts } : {}),
    ...(l.price !== '' && Number.isFinite(Number(l.price)) ? { priceAUD: Number(l.price) } : {}), ...(discountBody(l.discount) ? { discount: discountBody(l.discount) } : {}) }));
  const quoteBody = JSON.stringify({ items, shipping: { method: shipping }, promoCode: promoCode.trim(), giftLength, discount: discountBody(orderDiscount) });
  const seq = useRef(0);
  useEffect(() => {
    if (!items.length) { setQuote(null); setQuoteError(''); return; }
    const n = ++seq.current;
    setQuoting(true);
    const t = setTimeout(() => {
      adminApi<Quote>('/manual-orders/quote', JSON.parse(quoteBody))
        .then(q => { if (n === seq.current) { setQuote(q); setQuoteError(''); if (q.gift && !giftLength && q.giftLengths[0]) setGiftLength(q.giftLengths[0]); } })
        .catch(e => { if (n === seq.current) { setQuote(null); setQuoteError(e.message); } })
        .finally(() => { if (n === seq.current) setQuoting(false); });
    }, 350);
    return () => clearTimeout(t);
  }, [quoteBody]); // eslint-disable-line react-hooks/exhaustive-deps

  function pick(p: Person) {
    setPicked(p);
    setCustomer({ name: p.name, email: p.email, phone: p.phone });
    const a = p.address;
    setAddress(a ? { line1: a.line1 || '', line2: a.line2 || '', city: a.city || '', state: a.state || '', postal_code: a.postal_code || '', country: a.country || 'AU' } : EMPTY_ADDRESS);
  }
  function clearCustomer() {
    setPicked(null);
    setCustomer({ name: '', email: '', phone: '' });
    setAddress(EMPTY_ADDRESS);
  }

  const email = customer.email.trim();
  const emailOk = !email || /^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/.test(email);
  const willEmail = sendEmails && !!email;
  const pickup = shipping === 'pickup';
  const needsAddress = !pickup && !address.line1.trim();
  const usingStripe = payMethod === 'stripe';
  const problems = [
    !customer.name.trim() && !email && 'Add the customer’s name or email.',
    !emailOk && 'That email address doesn’t look right.',
    !items.length && 'Add at least one piece.',
    lines.some(l => !l.id) && items.length > 0 && 'Choose a piece on every line, or remove the empty one.',
    quoteError,
    quote?.promoError,
    usingStripe && !opts?.stripe && 'Stripe isn’t set up, so record the payment manually.',
  ].filter(Boolean) as string[];
  const ready = !problems.length && !!quote && !quoting;

  // What will go out, in words, for the review step.
  const emailPlan = !email ? 'No email address, so nothing is emailed.'
    : !sendEmails ? 'No emails will be sent.'
    : usingStripe ? `${email} gets a link to pay ${quote ? aud(quote.totalAUD, 2) : ''} by card, then the order confirmation once they pay.`
    : paid ? `${email} gets the order confirmation now (and a link to claim an AXIA account if they don’t have one).`
    : `Nothing is emailed until you mark it paid, then ${email} gets the order confirmation.`;

  async function create() {
    if (!ready || !quote) return;
    const ok = await confirm({
      title: `Create this order for ${aud(quote.totalAUD, 2)}?`,
      body: (
        <div className="confirm-delete">
          <p><b>{customer.name || email}</b>{email && customer.name ? ` (${email})` : ''}: {quote.lines.map(l => `${l.name}${l.qty > 1 ? ` × ${l.qty}` : ''}`).join(', ')}{quote.gift ? `, plus a free ${quote.gift.name}` : ''}.</p>
          <p>{usingStripe ? 'Paid by card through a Stripe link. It shows as Awaiting payment until they pay.' : paid ? `Recorded as paid (${via.toLowerCase()}).` : 'Recorded as not paid yet. It shows as Awaiting payment.'}</p>
          <div className={`notice ${willEmail ? 'notice--warn' : 'notice--ok'}`}>{willEmail ? <Mail size={15} /> : <MailX size={15} />} {emailPlan}</div>
        </div>
      ),
      confirmLabel: willEmail ? (usingStripe ? 'Create and email link' : paid ? 'Create and email' : 'Create order') : 'Create order',
      tone: 'primary',
    });
    if (!ok) return;
    setBusy(true); setError('');
    try {
      const r = await adminApi<Created>('/manual-orders', {
        customer: { name: customer.name, email, phone: customer.phone },
        shipping: { method: shipping, name: customer.name, address: pickup ? null : address },
        items, giftLength, promoCode: promoCode.trim(), discount: discountBody(orderDiscount),
        payment: { method: payMethod, paid: payMethod === 'manual' && paid, via, reference },
        sendEmails, placedAt, note,
      });
      const bits = [`Order #${r.orderNumber} created`];
      if (r.link?.emailed) bits.push(`payment link emailed to ${r.link.emailTo}`);
      else if (r.link) bits.push('copy the payment link from the order');
      if (r.linkError) bits.push(`the payment link failed: ${r.linkError}`);
      if (r.emails.length) bits.push(`emailed the ${r.emails.join(' and ')}`);
      toast.show(bits.join(', '));
      nav(`/orders/${encodeURIComponent(r.id)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }

  return (
    <>
      <div className="page-head">
        <Link to="/orders" className="icon-btn" aria-label="Back"><ArrowLeft size={18} /></Link>
        <h1>New order</h1>
        <span className="chip chip--muted">Manual</span>
      </div>
      <p className="card__sub" style={{ marginTop: -8 }}>For someone buying in person, over the phone or by message. Priced exactly like the online checkout: promotions, sets, the free gift and promo codes all apply.</p>
      {error && <div className="notice notice--error">{error}</div>}

      <div className="editor">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 }}>
          <div className="card">
            <div className="card__head">
              <h2>Customer</h2>
              <span className="spacer" />
              {!picked && (
                <div className="segmented">
                  <button className={mode === 'find' ? 'on' : ''} onClick={() => setMode('find')}><Search size={14} /> Existing</button>
                  <button className={mode === 'new' ? 'on' : ''} onClick={() => { setMode('new'); clearCustomer(); }}><UserPlus size={14} /> New customer</button>
                </div>
              )}
            </div>
            {picked ? (
              <div className="mo-picked">
                <div><b>{picked.name || picked.email}</b><small>{[picked.email, picked.phone, `${picked.orders.length} order${picked.orders.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</small></div>
                <button className="btn btn--sm" onClick={() => { clearCustomer(); setMode('find'); }}><X size={14} /> Change</button>
              </div>
            ) : mode === 'find' ? <CustomerPicker people={people} onPick={pick} /> : null}
            {(picked || mode === 'new') && (
              <div className="form-grid" style={{ marginTop: 14 }}>
                <label className="field">Name<input className="input" value={customer.name} onChange={e => setCustomer(c => ({ ...c, name: e.target.value }))} /></label>
                <label className="field">Phone<input className="input" type="tel" value={customer.phone} onChange={e => setCustomer(c => ({ ...c, phone: e.target.value }))} /></label>
                <label className="field full">Email <small className="muted" style={{ fontWeight: 400 }}>Optional. Without one, nothing is emailed and they won’t get a customer record.</small>
                  <input className="input" type="email" value={customer.email} disabled={!!picked && !!picked.email} onChange={e => setCustomer(c => ({ ...c, email: e.target.value }))} />
                </label>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card__head"><h2>Pieces</h2></div>
            {productsLoading ? <div className="card__sub">Loading products…</div> : (
              <div className="mo-lines">
                {lines.map(l => (
                  <LineEditor key={l.key} line={l} products={products} byId={byId}
                    priced={quote && l.id ? quote.lines[lines.filter(x => x.id).indexOf(l)] : undefined}
                    onChange={patch => setLines(ls => ls.map(x => (x.key === l.key ? { ...x, ...patch } : x)))}
                    onRemove={() => setLines(ls => (ls.length > 1 ? ls.filter(x => x.key !== l.key) : [newLine()]))} />
                ))}
              </div>
            )}
            <button className="btn btn--sm" style={{ marginTop: 12 }} onClick={() => setLines(ls => [...ls, newLine()])}><Plus size={14} /> Add another piece</button>
            {quote?.gift && (
              <div className="mo-gift">
                <Gift size={16} /> <span>Free {quote.gift.name} with this order</span>
                {quote.giftLengths.length > 0 && (
                  <select className="select" aria-label="Gift length" value={giftLength} onChange={e => setGiftLength(e.target.value)}>
                    {quote.giftLengths.map(g => <option key={g} value={g}>{g}</option>)}
                  </select>
                )}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card__head"><h2>Delivery</h2></div>
            <div className="form-grid">
              <label className="field full">Shipping
                <select className="select" value={shipping} onChange={e => setShipping(e.target.value)}>
                  {(opts?.shipping || [{ id: 'standard', name: 'Free standard shipping', amountAUD: 0 }]).map(s => <option key={s.id} value={s.id}>{s.name}{s.amountAUD ? ` · ${aud(s.amountAUD)}` : ''}</option>)}
                </select>
              </label>
              {!pickup && <>
                <label className="field full">Address<input className="input" autoComplete="address-line1" value={address.line1} onChange={e => setAddress(a => ({ ...a, line1: e.target.value }))} /></label>
                <label className="field full">Apartment, unit (optional)<input className="input" value={address.line2} onChange={e => setAddress(a => ({ ...a, line2: e.target.value }))} /></label>
                <label className="field">Suburb<input className="input" value={address.city} onChange={e => setAddress(a => ({ ...a, city: e.target.value }))} /></label>
                <label className="field">State
                  <select className="select" value={address.state} onChange={e => setAddress(a => ({ ...a, state: e.target.value }))}>
                    <option value="">–</option>{STATES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
                <label className="field">Postcode<input className="input" inputMode="numeric" value={address.postal_code} onChange={e => setAddress(a => ({ ...a, postal_code: e.target.value }))} /></label>
              </>}
            </div>
            {needsAddress && <small className="muted" style={{ display: 'block', marginTop: 8 }}>No address yet. You can save the order without one and add it to the packing slip by hand.</small>}
          </div>

          <div className="card">
            <div className="card__head"><h2>Record keeping</h2></div>
            <div className="form-grid">
              <label className="field">Order date<input className="input" type="date" max={today()} value={placedAt} onChange={e => setPlacedAt(e.target.value || today())} /></label>
              <label className="field full">Internal note (optional)<textarea className="textarea" placeholder="Only you see this, e.g. “Sold at the Bondi pop-up”." value={note} onChange={e => setNote(e.target.value)} /></label>
            </div>
          </div>
        </div>

        <div className="editor__side">
          <div className="card">
            <div className="card__head"><h2>Payment</h2></div>
            <div className="status-pick">
              <label className={`status-opt${usingStripe ? ' on' : ''}`}>
                <input type="radio" name="pay" checked={usingStripe} disabled={opts ? !opts.stripe : false} onChange={() => setPayMethod('stripe')} />
                <span><b><CreditCard size={14} /> Stripe payment link</b><small>{opts && !opts.stripe ? 'Stripe isn’t set up.' : sendEmails && email ? 'Emails them a link to pay by card. Marked paid when they do.' : 'Makes a link to pay by card for you to send them.'}</small></span>
              </label>
              <label className={`status-opt${!usingStripe ? ' on' : ''}`}>
                <input type="radio" name="pay" checked={!usingStripe} onChange={() => setPayMethod('manual')} />
                <span><b><Wallet size={14} /> Manual payment</b><small>Cash, bank transfer, card in person. Record it as paid or not paid.</small></span>
              </label>
            </div>
            {!usingStripe && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
                <div className="segmented segmented--full">
                  <button className={paid ? 'on' : ''} onClick={() => setPaid(true)}>Paid</button>
                  <button className={!paid ? 'on' : ''} onClick={() => setPaid(false)}>Not paid yet</button>
                </div>
                {paid && <>
                  <label className="field">Paid by
                    <select className="select" value={via} onChange={e => setVia(e.target.value)}>
                      {(opts?.paidVia || ['Cash', 'Bank transfer', 'Card in person', 'Other']).filter(v => v !== 'Stripe').map(v => <option key={v}>{v}</option>)}
                    </select>
                  </label>
                  <label className="field">Reference (optional)<input className="input" placeholder="Receipt or transfer reference" value={reference} onChange={e => setReference(e.target.value)} /></label>
                </>}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card__head"><h2>Summary</h2>{quoting && <small className="muted">Pricing…</small>}</div>
            <label className="field">Promo code
              <input className="input" style={{ textTransform: 'uppercase' }} placeholder="e.g. FREE15" value={promoCode} onChange={e => setPromoCode(e.target.value)} />
            </label>
            {quote?.promoError && <small className="mo-error">{quote.promoError}</small>}
            <label className="field" style={{ marginTop: 12 }}>Order discount<DiscountInput label="Order discount" value={orderDiscount} onChange={setOrderDiscount} /></label>
            {quote ? (
              <dl className="kv" style={{ marginTop: 14 }}>
                <dt>Subtotal</dt><dd>{aud(quote.subtotalAUD, 2)}</dd>
                {quote.promotions.length > 0 && <><dt className="muted">Includes promotion: {[...new Set(quote.lines.filter(l => l.promo).map(l => promoLabel(l.promo!)))].join(', ')}</dt><dd /></>}
                {quote.promoDiscountAUD > 0 && <><dt>Promo code ({quote.promo?.code}, {quote.promo?.percentOff}%)</dt><dd>−{aud(quote.promoDiscountAUD, 2)}</dd></>}
                {quote.orderDiscount && <><dt>Order discount{quote.orderDiscount.type === 'pct' ? ` (${quote.orderDiscount.value}%)` : ''}</dt><dd>−{aud(quote.orderDiscount.amountAUD, 2)}</dd></>}
                <dt>{quote.shipping.name.replace(/,.*$/, '')}</dt><dd>{quote.shippingAUD ? aud(quote.shippingAUD, 2) : 'Free'}</dd>
                <dt><b>Total</b></dt><dd><b>{aud(quote.totalAUD, 2)}</b></dd>
              </dl>
            ) : <div className="card__sub" style={{ marginTop: 12 }}>Add a piece to see the total.</div>}
            <label className="check" style={{ marginTop: 16 }}>
              <input type="checkbox" checked={!sendEmails} onChange={e => setSendEmails(!e.target.checked)} />
              Don’t send any emails
            </label>
            <small className="muted" style={{ display: 'block', marginTop: 4 }}>For record keeping. No confirmation, payment link or account invite, and status changes default to no email.</small>
            <div className={`notice ${willEmail ? 'notice--warn' : 'notice--ok'}`} style={{ marginTop: 12 }}>{willEmail ? <Mail size={15} /> : <MailX size={15} />} {emailPlan}</div>
            {problems.length > 0 && items.length > 0 && <ul className="mo-problems">{problems.map(p => <li key={p}>{p}</li>)}</ul>}
            <button className="btn btn--primary" style={{ width: '100%', marginTop: 14 }} disabled={!ready || busy} onClick={create}>
              {busy ? 'Creating…' : quote ? `Review order · ${aud(quote.totalAUD, 2)}` : 'Review order'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
