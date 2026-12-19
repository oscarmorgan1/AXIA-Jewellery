import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, ChevronDown, Copy, CreditCard, ExternalLink, FileText, Gem, Gift, Mail, Package, PenLine, Plus, Receipt, Send, StickyNote, Trash2, Truck, Undo2, Wallet } from 'lucide-react';
import { siteUrl } from '../firebase';
import { useOrders, usePieces, useReturns } from '../lib/data';
import { OUTCOME_LABEL, RETURNABLE, isOpen, outcomeOf, returnChip, statusText, stepIndex, trackerSteps } from '../lib/returns';
import ReturnDrawer from '../components/ReturnDrawer';
import ReturnTracker from '../components/ReturnTracker';
import { isMaking, orderPieceStage, orderSlots, shortDate, stageLabel } from '../lib/pieces';
import { AssignPieceDrawer, PieceDrawer } from '../components/PieceDrawer';
import { adminApi } from '../lib/api';
import { aud } from '../lib/format';
import { PAYMENT_LABEL, STATUS_LABEL, STATUS_OPTIONS, itemCount, orderNo, paymentOf, sourceOf } from '../lib/orders';
import { useConfirm } from '../components/Confirm';
import Drawer from '../components/Drawer';
import ConfirmDelete from '../components/ConfirmDelete';
import { useToast } from '../components/Toast';
import ComposeEmail from '../components/ComposeEmail';
import OrderMargin from '../components/OrderMargin';
import { statusChip } from './Orders';
import type { Order, Piece, Return, Tracking } from '../types';
import { SkeletonPage } from '../components/Skeleton';
import { openBlank, packingSlipHtml, taxInvoiceHtml, writeDocument } from '../lib/documents';

type Receipt = { url: string; card: { brand: string; last4: string } | null };
const BLOCKED = 'Your browser blocked the new tab. Allow pop-ups for the admin portal and try again.';

/** Paperwork and Stripe links for one order, behind a single Actions button. */
function OrderActions({ order, pieces, stripeUrl, onMessage, onReturn, onDelete }: { order: Order; pieces: Piece[]; stripeUrl: string; onMessage: (m: string) => void; onReturn: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const stripePaid = !!order.stripe?.paymentIntent && order.status !== 'pending';
  const paid = paymentOf(order).status !== 'unpaid' && order.status !== 'pending';

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); wrap.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);

  const receipt = () => adminApi<Receipt>(`/orders/${encodeURIComponent(order.id)}/receipt`);

  function packingSlip() {
    setOpen(false);
    const w = openBlank('Preparing packing slip…');
    if (!w) return onMessage(BLOCKED);
    writeDocument(w, packingSlipHtml(order, pieces));
  }

  async function invoice() {
    setOpen(false);
    const w = openBlank('Preparing tax invoice…');
    if (!w) return onMessage(BLOCKED);
    let o = order;
    // The card used is on the Stripe charge; fetch it once so the invoice can name it.
    if (stripePaid && !order.stripe?.card) {
      try { const r = await receipt(); o = { ...order, stripe: { ...order.stripe, card: r.card } }; } catch { /* the invoice still works without it */ }
    }
    writeDocument(w, taxInvoiceHtml(o));
  }

  async function stripeReceipt() {
    setOpen(false);
    if (order.stripe?.receiptUrl) { window.open(order.stripe.receiptUrl, '_blank', 'noopener'); return; }
    const w = openBlank('Opening the Stripe receipt…');
    if (!w) return onMessage(BLOCKED);
    try {
      const r = await receipt();
      w.opener = null;
      w.location.replace(r.url);
    } catch (e) {
      w.close();
      onMessage((e as Error).message);
    }
  }

  const keys = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };

  return (
    <div className="menu" ref={wrap}>
      <button className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(v => !v)}>Actions <ChevronDown size={16} /></button>
      {open && (
        <div className="menu__list" role="menu" aria-label="Order actions" onKeyDown={keys}>
          <button role="menuitem" onClick={packingSlip}><Package size={16} /><span>Print packing slip<small>Items and address, no prices</small></span></button>
          <button role="menuitem" onClick={invoice} disabled={!paid}><FileText size={16} /><span>Print tax invoice<small>{paid ? 'GST invoice for the customer' : 'Once the order is paid'}</small></span></button>
          <button role="menuitem" onClick={() => { setOpen(false); onReturn(); }} disabled={!RETURNABLE.includes(order.status || '')}><Undo2 size={16} /><span>Start a return<small>{RETURNABLE.includes(order.status || '') ? 'Pieces coming back, with a return slip' : order.status === 'in_return' ? 'A return is already open' : 'Once the order has shipped'}</small></span></button>
          <div className="menu__rule" role="separator" />
          <button role="menuitem" onClick={stripeReceipt} disabled={!stripePaid}><Receipt size={16} /><span>Stripe receipt<small>{stripePaid ? 'The receipt Stripe emailed' : paid ? 'Paid outside Stripe' : 'No payment yet'}</small></span></button>
          {stripeUrl && <a role="menuitem" href={stripeUrl} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}><ExternalLink size={16} /><span>Open in Stripe<small>Payment, refunds and disputes</small></span></a>}
          <div className="menu__rule" role="separator" />
          <button role="menuitem" className="menu__danger" onClick={() => { setOpen(false); onDelete(); }}><Trash2 size={16} /><span>Delete order<small>For test orders. Removes it everywhere</small></span></button>
        </div>
      )}
    </div>
  );
}

const when = (d?: { toDate(): Date }) => d ? d.toDate().toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '–';
const img = (src?: string) => !src ? '' : /^https?:/.test(src) ? src : siteUrl('/' + src.replace(/^\//, ''));

const EMAIL_LABEL: Record<string, string> = {
  confirmation: 'Order confirmation', 'status:in_progress': 'In progress', 'status:shipped': 'Shipped',
  'status:fulfilled': 'Delivered', 'status:cancelled': 'Cancelled', message: 'Message from you', reply: 'Reply to inquiry',
  'payment-link': 'Payment link', 'account-invite': 'Account invite',
};

/** Pick a new status, then confirm exactly what (if anything) gets emailed before it's saved. */
function StatusDrawer({ order, pieces, initial, onClose, onDone, onAssign, onReturn }: { order: Order; pieces: Piece[]; initial?: string; onClose: () => void; onDone: (msg: string) => void; onAssign: (line: number) => void; onReturn: () => void }) {
  const current = order.status || 'pending';
  const [status, setStatus] = useState(initial || STATUS_OPTIONS.find(o => o.key !== current && o.key !== 'paid')?.key || 'in_progress');
  // "Don't send emails" on a manual order: status changes start with the email off too.
  const [notify, setNotify] = useState(!order.emailsOff);
  const [tracking, setTracking] = useState<Tracking>({ carrier: order.tracking?.carrier || (/hand delivered/i.test(order.shipping?.method || '') ? 'Hand delivered by CEO' : 'Australia Post'), number: order.tracking?.number || '', url: order.tracking?.url || '' });
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const opt = STATUS_OPTIONS.find(o => o.key === status)!;
  const email = order.customer?.email || '';
  const willEmail = notify && !!opt.email && !!email;
  const already = (order.emails || []).some(e => e.type === `status:${status}` && e.status === 'sent');
  // Shipping: every unit on the packing slip should have its registry piece assigned first.
  const slots = orderSlots(order, pieces);
  const missing = slots.reduce((a, s) => a + s.missing, 0);
  const withMaker = slots.reduce((a, s) => a + s.assigned.filter(isMaking).length, 0);
  const [packed, setPacked] = useState(false);
  const shipBlocked = status === 'shipped' && !packed;
  // Once it has shipped, cancelling means bringing the pieces back: a return.
  const viaReturn = status === 'cancelled' && RETURNABLE.includes(current);

  async function save() {
    setBusy(true); setError('');
    try {
      const r = await adminApi<{ pieces?: number; email: { resendId: string | null; status: string } | null }>(`/orders/${encodeURIComponent(order.id)}/status`, {
        status, notify: willEmail, note, ...(status === 'shipped' ? { tracking } : {}),
      });
      onDone(`Marked ${opt.label.toLowerCase()}${r.pieces ? `, ${r.pieces} piece${r.pieces === 1 ? '' : 's'} dated shipped` : ''}${r.email ? (r.email.resendId ? `, emailed ${email}` : ', email not sent (Resend isn’t set up)') : ''}`);
    } catch (e) {
      setError((e as Error).message); setConfirming(false);
    } finally { setBusy(false); }
  }

  const footer = confirming ? (
    <>
      <button className="btn" onClick={() => setConfirming(false)} disabled={busy}>Back</button>
      <span className="spacer" style={{ flex: 1 }} />
      <button className="btn btn--primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : willEmail ? 'Change status and email' : 'Change status'}</button>
    </>
  ) : (
    <>
      <button className="btn" onClick={onClose}>Cancel</button>
      <span className="spacer" style={{ flex: 1 }} />
      {viaReturn
        ? <button className="btn btn--primary" onClick={onReturn}><Undo2 size={16} /> Start a return</button>
        : <button className="btn btn--primary" onClick={() => setConfirming(true)} disabled={status === current || shipBlocked}>Review change</button>}
    </>
  );

  return (
    <Drawer title={`Order #${orderNo(order)} status`} onClose={onClose} footer={footer}>
      {error && <div className="notice notice--error">{error}</div>}
      {!confirming ? (
        <>
          <div className="status-pick">
            {STATUS_OPTIONS.map(o => (
              <label key={o.key} className={`status-opt${status === o.key ? ' on' : ''}${o.key === current ? ' current' : ''}`}>
                <input type="radio" name="status" checked={status === o.key} disabled={o.key === current} onChange={() => setStatus(o.key)} />
                <span><b>{o.label}</b>{o.key === current && <em> (current)</em>}<small>{o.hint}</small></span>
              </label>
            ))}
          </div>
          {status === 'shipped' && (
            <div className="ship-check">
              <h3>What’s in the box</h3>
              <ul>
                {slots.map(s => (
                  <li key={s.line}>
                    <span>{s.item.name} <small>× {s.item.qty || 1}{s.parts.length ? `, ${s.parts.length} pieces each` : ''}</small><br />
                      {s.assigned.length ? <small className="mono">{s.assigned.map(p => p.serial).join(', ')}</small> : null}</span>
                    {s.missing
                      ? <button className="btn btn--sm" onClick={() => onAssign(s.line)}><span className="no">{s.missing} without a serial</span></button>
                      : <span className="ok"><Check size={15} /> In registry</span>}
                  </li>
                ))}
              </ul>
              {withMaker > 0 && <div className="notice notice--warn">{withMaker} {withMaker === 1 ? 'piece is' : 'pieces are'} still marked as with the maker. Shipping marks {withMaker === 1 ? 'it' : 'them'} received.</div>}
              {missing > 0 && <div className="notice notice--warn">{missing} {missing === 1 ? 'piece has' : 'pieces have'} no serial assigned.</div>}
              <label className="check"><input type="checkbox" checked={packed} onChange={e => setPacked(e.target.checked)} />
                {missing ? 'Ship anyway: I’ve checked the box against the packing slip' : 'I’ve checked these serials against the packing slip'}</label>
              <small className="muted">Each assigned piece gets today as its shipped date.</small>
            </div>
          )}
          {status === 'shipped' && (
            <div className="form-grid">
              <label className="field">Carrier<input className="input" value={tracking.carrier} onChange={e => setTracking(t => ({ ...t, carrier: e.target.value }))} /></label>
              <label className="field">Tracking number<input className="input" value={tracking.number} onChange={e => setTracking(t => ({ ...t, number: e.target.value }))} /></label>
              <label className="field full">Tracking link<input className="input" placeholder="https://auspost.com.au/mypost/track/details/…" value={tracking.url} onChange={e => setTracking(t => ({ ...t, url: e.target.value }))} /></label>
            </div>
          )}
          {viaReturn && <div className="notice notice--warn"><Undo2 size={15} /> This order has shipped, so cancelling it starts a return. The order shows <b>In return</b> while you track the label, the parcel coming back and the refund, then becomes Cancelled.</div>}
          {!viaReturn && <>
          <label className="field">Note for the customer (optional)
            <textarea className="textarea" value={note} placeholder={opt.email ? 'Added to the email, e.g. “Thanks for your patience.”' : 'Kept on the order history'} onChange={e => setNote(e.target.value)} />
          </label>
          {opt.email ? (
            <label className="check"><input type="checkbox" checked={notify} onChange={e => setNotify(e.target.checked)} disabled={!email} />
              Email the customer {email ? `(${email})` : '(no email on this order)'}
            </label>
          ) : <div className="card__sub">No email is sent for this status.</div>}
          </>}
        </>
      ) : (
        <div className="confirm">
          <p>You’re changing order <b>#{orderNo(order)}</b> from <b>{STATUS_LABEL[current] || current}</b> to <b>{opt.label}</b>.</p>
          {willEmail ? (
            <div className="notice notice--warn"><Mail size={15} /> This will email <b>{email}</b> straight away: {opt.email}.
              {status === 'shipped' && !tracking.number && ' No tracking number is included.'}
              {already && ' They have already had this email once.'}</div>
          ) : (
            <div className="notice notice--ok">No email will be sent to the customer.</div>
          )}
          {status === 'shipped' && <div className={`notice ${missing ? 'notice--warn' : 'notice--ok'}`}><Gem size={15} /> {missing
            ? `${slots.reduce((a, s) => a + s.assigned.length, 0)} pieces marked shipped today. ${missing} still without a serial.`
            : `All ${slots.reduce((a, s) => a + s.assigned.length, 0)} pieces in the registry get today as their shipped date.`}</div>}
          {status === 'cancelled' && <div className="notice notice--error">Cancelling doesn’t refund the payment. Refund it in Stripe too.</div>}
          {note && <p className="card__sub">Note: “{note}”</p>}
        </div>
      )}
    </Drawer>
  );
}

/** A return on this order: where it's at, and a link to manage it. */
function ReturnCard({ ret }: { ret: Return }) {
  const day = (d: Date | null) => (d ? d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : '');
  const steps = trackerSteps(ret, day);
  return (
    <div className="card return-card">
      <div className="return-card__head">
        <Undo2 size={16} />
        <b>Return {ret.number}</b>
        <span className="chip chip--muted">{OUTCOME_LABEL[outcomeOf(ret)]}{ret.exchange?.wanted ? `: ${ret.exchange.wanted}` : ''}</span>
        <span className={`chip ${returnChip(ret.status)}`}>{statusText(ret)}</span>
        <small className="muted mono">{ret.items.map(i => i.serial).filter(Boolean).join(', ')}</small>
        <span className="spacer" />
        <Link className={`btn btn--sm${isOpen(ret) ? ' btn--primary' : ''}`} to={`/returns/${encodeURIComponent(ret.id)}`}>{isOpen(ret) ? 'Manage return' : 'View return'}</Link>
      </div>
      {(isOpen(ret) || ret.status === 'closed') && <ReturnTracker steps={steps} at={stepIndex(ret)} />}
    </div>
  );
}

const PAID_VIA = ['Cash', 'Bank transfer', 'Card in person', 'Other'];

/** Records a payment made outside Stripe on a manual order. */
function MarkPaidDrawer({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: (m: string) => void }) {
  const [via, setVia] = useState('Cash');
  const [reference, setReference] = useState('');
  const email = order.customer?.email || '';
  const canEmail = !!email && !order.emailsOff && !(order.emails || []).some(e => e.type === 'confirmation' && e.status === 'sent');
  const [notify, setNotify] = useState(canEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    setBusy(true); setError('');
    try {
      const r = await adminApi<{ emails?: string[] }>(`/orders/${encodeURIComponent(order.id)}/payment`, { status: 'paid', via, reference, notify: notify && canEmail });
      onDone(`Marked paid (${via.toLowerCase()})${r.emails?.length ? `, emailed the ${r.emails.join(' and ')} to ${email}` : ''}`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Drawer title={`Mark #${orderNo(order)} paid`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
      <span className="spacer" style={{ flex: 1 }} />
      <button className="btn btn--primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : notify && canEmail ? 'Mark paid and email' : 'Mark paid'}</button>
    </>}>
      {error && <div className="notice notice--error">{error}</div>}
      <p className="card__sub">{aud(order.totalAUD, 2)} received outside Stripe.{order.payment?.link ? ' The open Stripe link is closed so it can’t be paid twice.' : ''}</p>
      <label className="field">Paid by
        <select className="select" value={via} onChange={e => setVia(e.target.value)}>{PAID_VIA.map(v => <option key={v}>{v}</option>)}</select>
      </label>
      <label className="field">Reference (optional)<input className="input" placeholder="Receipt or transfer reference" value={reference} onChange={e => setReference(e.target.value)} /></label>
      <label className="check"><input type="checkbox" checked={notify && canEmail} disabled={!canEmail} onChange={e => setNotify(e.target.checked)} />
        {canEmail ? `Email the order confirmation to ${email}` : !email ? 'No email on this order' : order.emailsOff ? 'Emails are off for this order' : 'They’ve already had the confirmation'}</label>
      {order.status === 'pending' && <div className="notice notice--ok">The order moves from Awaiting payment to New.</div>}
    </Drawer>
  );
}

/** How the order is paid: Stripe at checkout, a Stripe link, or recorded by hand. */
function PaymentCard({ order, stripeUrl, test, onMessage }: { order: Order; stripeUrl: string; test: boolean; onMessage: (m: string) => void }) {
  const confirm = useConfirm();
  const [marking, setMarking] = useState(false);
  const [busy, setBusy] = useState(false);
  const manual = sourceOf(order) === 'manual';
  const pay = paymentOf(order);
  const link = order.payment?.link;
  const linkExpired = !!link?.expiresAt && link.expiresAt.toDate().getTime() < Date.now();
  const email = order.customer?.email || '';
  const closed = ['cancelled', 'refunded'].includes(order.status || '');
  const canEmail = !!email && !order.emailsOff;

  async function sendLink() {
    const ok = await confirm({
      title: link ? 'Make a new payment link?' : 'Make a Stripe payment link?',
      body: <>
        <p>A Stripe page to pay {aud(order.totalAUD, 2)} by card, open for about 24 hours.{link && !linkExpired ? ' The current link stops working.' : ''}</p>
        <div className={`notice ${canEmail ? 'notice--warn' : 'notice--ok'}`}>{canEmail ? <>It’s emailed to <b>{email}</b> straight away.</> : 'Nothing is emailed: copy the link and send it yourself.'}</div>
      </>,
      confirmLabel: canEmail ? 'Make and email link' : 'Make link', tone: 'primary',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await adminApi<{ url: string; emailed: boolean; emailTo: string | null }>(`/orders/${encodeURIComponent(order.id)}/payment-link`, { notify: canEmail });
      onMessage(r.emailed ? `Payment link emailed to ${r.emailTo}` : 'Payment link ready to copy');
    } catch (e) { onMessage((e as Error).message); } finally { setBusy(false); }
  }

  async function markUnpaid() {
    const ok = await confirm({ title: 'Mark as not paid?', body: <p>Takes the recorded payment off.{order.status === 'paid' ? ' The order goes back to Awaiting payment.' : ''} Nothing is emailed.</p>, confirmLabel: 'Mark not paid', tone: 'warn' });
    if (!ok) return;
    setBusy(true);
    try { await adminApi(`/orders/${encodeURIComponent(order.id)}/payment`, { status: 'unpaid' }); onMessage('Marked not paid'); }
    catch (e) { onMessage((e as Error).message); } finally { setBusy(false); }
  }

  const copy = (url: string) => navigator.clipboard.writeText(url).then(() => onMessage('Payment link copied'), () => onMessage('Couldn’t copy. Select the link and copy it.'));

  return (
    <div className="card">
      <div className="card__head"><h2>Payment</h2><span className="spacer" />
        <span className={`chip ${pay.status === 'paid' ? 'chip--good' : pay.status === 'refunded' ? 'chip--bad' : 'chip--warn'}`}>{PAYMENT_LABEL[pay.status]}</span>
      </div>
      <dl className="kv">
        <dt>Source</dt><dd>{manual ? 'Manual order' : 'Online checkout'}</dd>
        <dt>Method</dt><dd>{pay.method === 'stripe' ? (manual ? 'Stripe payment link' : 'Stripe checkout') : 'Manual payment'}</dd>
        {pay.status === 'paid' && pay.via && <><dt>Paid by</dt><dd>{pay.via}</dd></>}
        {order.payment?.reference && <><dt>Reference</dt><dd>{order.payment.reference}</dd></>}
        {order.payment?.paidAt && <><dt>Paid</dt><dd>{when(order.payment.paidAt)}</dd></>}
        <dt>Promo code</dt><dd>{order.promotionCode || '–'}</dd>
        {order.promotions && <><dt>Promotion</dt><dd>{order.promotions}{order.storeDiscountPct ? ` (up to ${order.storeDiscountPct}% off)` : ''}</dd></>}
        {(!manual || order.stripe?.paymentIntent) && <><dt>Mode</dt><dd>{test ? 'Test' : 'Live'}</dd></>}
        {stripeUrl && <><dt>Stripe</dt><dd><a href={stripeUrl} target="_blank" rel="noreferrer">{order.stripe!.paymentIntent!.slice(0, 14)}…</a></dd></>}
      </dl>
      {order.payment?.paidTwice && <div className="notice notice--error" style={{ marginTop: 12 }}>Paid twice: once recorded by hand and once through the Stripe link. Refund one of them in Stripe.</div>}
      {manual && pay.status === 'unpaid' && link && (
        <div style={{ marginTop: 12 }}>
          <small className="muted">{linkExpired ? 'The last payment link has run out.' : `Payment link${link.emailedTo ? ` emailed to ${link.emailedTo}` : ''}, works until ${when(link.expiresAt)}.`}</small>
          {!linkExpired && <div className="mo-link"><input className="input" readOnly value={link.url} onFocus={e => e.currentTarget.select()} aria-label="Payment link" /><button className="btn btn--sm" onClick={() => copy(link.url)}><Copy size={14} /> Copy</button></div>}
        </div>
      )}
      {manual && !closed && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
          {pay.status === 'unpaid' && <button className="btn btn--sm btn--primary" disabled={busy} onClick={() => setMarking(true)}><Wallet size={14} /> Mark paid</button>}
          {pay.status === 'unpaid' && <button className="btn btn--sm" disabled={busy} onClick={sendLink}><CreditCard size={14} /> {link ? 'New payment link' : 'Send payment link'}</button>}
          {pay.status === 'paid' && pay.method === 'manual' && <button className="btn btn--sm" disabled={busy} onClick={markUnpaid}>Mark not paid</button>}
        </div>
      )}
      {marking && <MarkPaidDrawer order={order} onClose={() => setMarking(false)} onDone={m => { setMarking(false); onMessage(m); }} />}
    </div>
  );
}

export default function OrderDetail() {
  const { id = '' } = useParams();
  const { data, loading, error } = useOrders();
  const [changing, setChanging] = useState(false);
  const [composing, setComposing] = useState(false);
  const [assigning, setAssigning] = useState<number | null>(null);
  const [viewing, setViewing] = useState<Piece | null>(null);
  const [fromShip, setFromShip] = useState(false); // reopen the status drawer on Shipped after assigning
  const [returning, setReturning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { data: pieces } = usePieces();
  const { data: returns } = useReturns();
  const nav = useNavigate();
  const toast = useToast();
  const order = data.find(o => o.id === id);

  if (loading) return <SkeletonPage />;
  if (error) return <div className="notice notice--error">{error.message}</div>;
  if (!order) return <div className="card empty"><b>Order not found</b><Link className="btn" to="/orders">Back to orders</Link></div>;

  const test = order.stripe?.livemode === false;
  const stripeUrl = order.stripe?.paymentIntent ? `https://dashboard.stripe.com/${test ? 'test/' : ''}payments/${order.stripe.paymentIntent}` : '';
  const a = order.shipping?.address;
  const history = [...(order.statusHistory || [])].reverse();
  const emails = [...(order.emails || [])].reverse();
  const engraved = (order.items || []).filter(i => i.engraving);
  const slots = orderSlots(order, pieces);
  const stage = ['paid', 'in_progress'].includes(order.status || '') ? stageLabel(orderPieceStage(order, pieces)) : null;
  const orderReturns = returns.filter(r => r.orderId === order.id && r.status !== 'withdrawn');
  const openReturn = orderReturns.find(isOpen);

  return (
    <>
      <div className="page-head">
        <Link to="/orders" className="icon-btn" aria-label="Back"><ArrowLeft size={18} /></Link>
        <h1>Order #{orderNo(order)}</h1>
        {statusChip(order.status)}
        {engraved.length > 0 && <span className="chip chip--ice" title={engraved.map(i => `${i.name}: ${i.engraving}`).join('\n')}><PenLine size={12} /> Custom engraving</span>}
        {stage && <span className={`chip ${stage.chip} chip--plain`}><Gem size={12} /> {stage.text}</span>}
        {test && <span className="chip chip--muted">Test</span>}
        {sourceOf(order) === 'manual' && <span className="chip chip--muted">Manual</span>}
        {sourceOf(order) === 'manual' && paymentOf(order).status === 'unpaid' && order.status !== 'pending' && <span className="chip chip--warn">Not paid</span>}
        {order.emailsOff && <span className="chip chip--muted chip--plain" title="Made with “Don’t send emails”: no automatic emails">Emails off</span>}
        <span className="spacer" />
        <OrderActions order={order} pieces={pieces} stripeUrl={stripeUrl} onMessage={toast.show} onReturn={() => setReturning(true)} onDelete={() => setDeleting(true)} />
        {order.customer?.email && <button className="btn" onClick={() => setComposing(true)}><Send size={16} /> Message customer</button>}
        {order.status === 'in_return'
          ? openReturn && <Link className="btn btn--primary" to={`/returns/${encodeURIComponent(openReturn.id)}`}><Undo2 size={16} /> Manage return</Link>
          : (sourceOf(order) === 'manual' ? order.status !== 'refunded' : !['pending', 'refunded'].includes(order.status || 'pending')) && <button className="btn btn--primary" onClick={() => setChanging(true)}>Change status</button>}
      </div>
      <p className="card__sub" style={{ marginTop: -8 }}>{sourceOf(order) === 'manual' ? `Manual order${order.createdBy ? ` by ${order.createdBy}` : ''}, dated` : 'Placed online'} {when(order.createdAt)} · {itemCount(order)} items · {aud(order.totalAUD, 2)}</p>


      <div className="editor">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 }}>
          {orderReturns.map(r => <ReturnCard key={r.id} ret={r} />)}
          <div className="card">
            <div className="card__head"><h2>Items</h2></div>
            <div className="order-items">
              {(order.items || []).map((i, n) => (
                <div className="order-item" key={n}>
                  <div className="order-item__img">{i.image ? <img src={img(i.image)} alt="" /> : null}</div>
                  <div className="order-item__body">
                    <b>{i.id ? <Link to={`/products/${encodeURIComponent(i.id)}`}>{i.name}</Link> : i.name}</b>
                    <small>{i.components?.length ? 'Set' : [i.width, i.length, i.colour].filter(Boolean).join(' · ') || i.options}</small>
                    {!!i.components?.length && (
                      <ul className="set-lines">
                        {i.components.map((c, k) => <li key={k}><Link to={`/products/${encodeURIComponent(c.id)}`}>{c.name}</Link> <small>{[c.width, c.length].filter(Boolean).join(' · ')} · {aud(c.priceAUD)} on its own</small></li>)}
                      </ul>
                    )}
                    {(i.listPriceAUD || 0) > i.priceAUD && i.promotion && <small className="muted">{i.promotion}</small>}
                    {(i.customPrice || i.lineDiscount) && <small className="muted">{[i.customPrice && 'Custom price', i.lineDiscount && `Line discount −${aud(i.lineDiscount.amountAUD, 2)}${i.lineDiscount.type === 'pct' ? ` (${i.lineDiscount.value}%)` : ''}`].filter(Boolean).join(' · ')}</small>}
                    {i.engraving && <div className="engrave-line"><PenLine size={13} /> Engraving: <span className="engrave-text">{i.engraving}</span></div>}
                    <div className="piece-slots">
                      {slots[n]?.assigned.map(p => (
                        <button key={p.key} className={`piece-tag${isMaking(p) ? ' piece-tag--making' : ''}${p.returnId ? ' piece-tag--return' : ''}`} onClick={() => setViewing(p)}
                          title={p.shippedOn ? `Shipped ${shortDate(p.shippedOn)}` : isMaking(p) ? `With the maker since ${shortDate(p.purchasedOn)}` : 'In hand, not shipped yet'}>
                          <Gem size={12} /> <span className="mono">{p.serial}</span>{isMaking(p) ? <small>With maker</small> : null}{p.returnId ? <small>In return</small> : p.shippedOn ? <Check size={12} /> : null}
                        </button>
                      ))}
                      {!!slots[n]?.missing && <button className="piece-tag piece-tag--missing" onClick={() => setAssigning(n)}><Plus size={12} /> Assign {slots[n].next != null ? slots[n].parts[slots[n].next].name : 'piece'}{slots[n].missing > 1 ? ` (${slots[n].missing} left)` : ''}</button>}
                    </div>
                  </div>
                  <div className="order-item__qty">× {i.qty}</div>
                  <div className="order-item__price">
                    {aud(i.priceAUD * i.qty, 2)}
                    {(i.listPriceAUD || 0) > i.priceAUD && <small className="order-item__was"><s>{aud(i.listPriceAUD! * i.qty, 2)}</s></small>}
                  </div>
                </div>
              ))}
              {order.gift && (
                <div className="order-item">
                  <div className="order-item__img order-item__img--icon"><Gift size={20} /></div>
                  <div className="order-item__body"><b>{order.gift.name}</b><small>Free gift{order.gift.length ? ` · ${order.gift.length}` : ''}</small></div>
                  <div className="order-item__qty">× 1</div>
                  <div className="order-item__price">Free</div>
                </div>
              )}
            </div>
            <dl className="kv" style={{ marginTop: 16 }}>
              <dt>Subtotal</dt><dd>{aud(order.subtotalAUD, 2)}</dd>
              {order.orderDiscount ? <>
                {(order.promoDiscountAUD || 0) > 0 && <><dt>Promo code ({order.promotionCode})</dt><dd>−{aud(order.promoDiscountAUD, 2)}</dd></>}
                <dt>Order discount{order.orderDiscount.type === 'pct' ? ` (${order.orderDiscount.value}%)` : ''}</dt><dd>−{aud(order.orderDiscount.amountAUD, 2)}</dd>
              </> : (order.discountAUD || 0) > 0 && <><dt>Discount{order.promotionCode ? ` (${order.promotionCode})` : ''}</dt><dd>−{aud(order.discountAUD, 2)}</dd></>}
              <dt>Shipping{order.shipping?.method ? ` (${order.shipping.method})` : ''}</dt><dd>{order.shipping?.amountAUD ? aud(order.shipping.amountAUD, 2) : 'Free'}</dd>
              <dt><b>{paymentOf(order).status === 'unpaid' ? 'Total to pay' : 'Total paid'}</b></dt><dd>{aud(order.totalAUD, 2)}</dd>
            </dl>
          </div>

          <div className="card">
            <div className="card__head"><h2>History</h2></div>
            {history.length ? (
              <ol className="timeline">
                {history.map((h, n) => (
                  <li key={n}>
                    <b>{h.status === 'piece_swapped' ? 'Piece exchanged' : STATUS_LABEL[h.status] || h.status}</b>
                    {h.swaps?.map((x, i) => <small key={i}>Serial <span className="mono">{x.fromSerial || 'without a serial'}</span> replaced by <span className="mono">{x.toSerial}</span> ({x.productName}){h.returnId ? <> · <Link to={`/returns/${encodeURIComponent(h.returnId)}`}>{h.returnNumber || 'return'}</Link></> : null}</small>)}
                    <small>{when(h.at)} · {h.by === 'stripe' ? 'Stripe' : h.by}{h.emailed ? ' · customer emailed' : ''}</small>
                    {h.tracking?.number && <small>Tracking: {h.tracking.carrier} {h.tracking.number}</small>}
                    {h.note && <p>“{h.note}”</p>}
                  </li>
                ))}
              </ol>
            ) : <div className="card__sub">No history recorded for this order.</div>}
          </div>

          <div className="card">
            <div className="card__head"><div><h2>Emails</h2></div></div>
            {emails.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Email</th><th>Sent</th><th>To</th><th>Resend ID</th></tr></thead>
                  <tbody>
                    {emails.map((e, n) => (
                      <tr key={n}>
                        <td>{EMAIL_LABEL[e.type] || e.type}<br /><small className="muted">{e.subject}</small></td>
                        <td>{when(e.sentAt)}</td>
                        <td>{e.to}</td>
                        <td>{e.resendId
                          ? <a href={`https://resend.com/emails/${e.resendId}`} target="_blank" rel="noreferrer"><code>{e.resendId}</code></a>
                          : <span className="chip chip--warn chip--plain">Not sent</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <div className="card__sub">No emails sent yet.</div>}
          </div>
        </div>

        <div className="editor__side">
          <div className="card">
            <div className="card__head"><h2>Customer</h2></div>
            <dl className="kv kv--left">
              <dt>Name</dt><dd>{order.customer?.email ? <Link to={`/customers/${encodeURIComponent(order.customer.email.toLowerCase())}`}>{order.customer?.name || order.customer.email}</Link> : order.customer?.name || '–'}</dd>
              <dt>Email</dt><dd>{order.customer?.email ? <a href={`mailto:${order.customer.email}`}>{order.customer.email}</a> : '–'}</dd>
              <dt>Phone</dt><dd>{order.customer?.phone ? <a href={`tel:${order.customer.phone}`}>{order.customer.phone}</a> : '–'}</dd>
            </dl>
          </div>
          <div className="card">
            <div className="card__head"><h2>Ship to</h2></div>
            {a ? (
              <address className="address">
                {order.shipping?.name || order.customer?.name}<br />
                {a.line1}{a.line2 ? <><br />{a.line2}</> : null}<br />
                {[a.city, a.state, a.postal_code].filter(Boolean).join(' ')}<br />
                {a.country === 'AU' ? 'Australia' : a.country}
              </address>
            ) : <div className="card__sub">No address.</div>}
            <div className="card__sub" style={{ marginTop: 10 }}>{order.shipping?.method || 'Shipping'}</div>
            {order.tracking?.number && (
              <div className="tracking"><Truck size={15} /> {order.tracking.carrier} {order.tracking.url
                ? <a href={order.tracking.url} target="_blank" rel="noreferrer">{order.tracking.number}</a> : order.tracking.number}</div>
            )}
          </div>
          <PaymentCard order={order} stripeUrl={stripeUrl} test={test} onMessage={toast.show} />
          {order.note && (
            <div className="card">
              <div className="card__head"><h2><StickyNote size={16} /> Note</h2></div>
              <p className="card__sub" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{order.note}</p>
            </div>
          )}
          <OrderMargin order={order} />
        </div>
      </div>

      {composing && order.customer?.email && <ComposeEmail target={{ to: order.customer.email, name: order.customer.name, subject: `About your AXIA order #${orderNo(order)}`, orderId: order.id, orderNumber: orderNo(order) }}
        onClose={() => setComposing(false)} onSent={m => { setComposing(false); toast.show(m); }} />}
      {changing && assigning === null && <StatusDrawer order={order} pieces={pieces} initial={fromShip ? 'shipped' : undefined} onClose={() => { setChanging(false); setFromShip(false); }} onDone={m => { setChanging(false); setFromShip(false); toast.show(m); }} onAssign={line => { setFromShip(true); setAssigning(line); }} onReturn={() => { setChanging(false); setReturning(true); }} />}
      {returning && <ReturnDrawer order={order} pieces={pieces} onClose={() => setReturning(false)} onDone={(m, id) => { setReturning(false); toast.show(m); nav(`/returns/${encodeURIComponent(id)}`); }} />}
      {assigning !== null && <AssignPieceDrawer order={order} line={assigning} pieces={pieces} onClose={() => setAssigning(null)} onDone={m => { setAssigning(null); toast.show(m); }} />}
      {viewing && <PieceDrawer piece={pieces.find(p => p.key === viewing.key) || viewing} pieces={pieces} onClose={() => setViewing(null)} onDone={m => { setViewing(null); toast.show(m); }} />}
      {deleting && (() => {
        const assigned = pieces.filter(x => x.orderId === order.id).length;
        const real = !test && !['pending', 'cancelled', 'refunded'].includes(order.status || 'pending');
        return (
          <ConfirmDelete title={`Delete order #${orderNo(order)}?`} action="Delete order for good" phrase={orderNo(order)}
            phraseLabel={<>Type the order number <b>{orderNo(order)}</b> to confirm</>}
            onClose={() => setDeleting(false)}
            onConfirm={async () => {
              await adminApi(`/orders/${encodeURIComponent(order.id)}/delete`, { confirm: orderNo(order) });
              nav('/orders', { replace: true });
            }}>
            {real ? (
              <div className="notice notice--error">
                <b>This is a real, paid order ({aud(order.totalAUD, 2)}).</b> Deleting it doesn’t refund {order.customer?.name || 'the customer'}, and it drops out of your sales, GST records and the dashboard.
                Refund it in Stripe first if you need to, and print the tax invoice if you need to keep it.
              </div>
            ) : (
              <div className="notice notice--warn">{test ? 'A Stripe test order.' : `This order is ${STATUS_LABEL[order.status || 'pending'] || order.status}.`} Deleting it removes it everywhere and can’t be undone.</div>
            )}
            <p>Deleting it also:</p>
            <ul>
              <li>takes it out of {order.customer?.name || 'the customer'}’s portal account, if they have one</li>
              <li>{assigned ? `unassigns ${assigned === 1 ? 'the 1 piece' : `the ${assigned} pieces`} from it (they stay in the registry, unsold, with no owner or ship date)` : 'frees any registry pieces assigned to it'}</li>
              <li>removes it from their customer record and email history, and deletes the record if this was their only order</li>
              <li>unlinks support conversations about it, and cancels unused account invites made for it</li>
            </ul>
            <p className="muted">Stripe is left as it is: the payment stays in your Stripe dashboard. If Stripe re-sends this order, it won’t come back.</p>
          </ConfirmDelete>
        );
      })()}
      {toast.node}
    </>
  );
}
