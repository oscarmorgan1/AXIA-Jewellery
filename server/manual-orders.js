// Manual orders: orders made in the admin portal for someone who isn't buying
// online (in person, over the phone, a DM). They're priced exactly like
// checkout (server/pricing.js: the same products, sizes, promotions and free
// gift), take the same promo codes and shipping choices, and land in orders/
// beside online ones with `source: 'manual'`.
//
// Payment is one of:
//   - stripe: the server makes a Stripe Checkout page for the order's exact
//     total and (unless emails are off) emails the customer a link to it. The
//     webhook marks it paid (markStripePaid below), then sends the confirmation
//     just like an online order.
//   - manual: recorded as paid (cash, bank transfer, card in person...) or not
//     paid yet, and changed later from the order page.
// Either way the order tracks `payment: { method, status, via, reference, paidAt, link }`
// and stays `pending` (Awaiting payment) until paid.
//
// `emailsOff` (the "Don't send emails" tick, or no email address at all) keeps
// every automatic email from going: confirmation, account invite and payment
// link. The portal also defaults status changes on such an order to no email.
//
// Online orders carry `source: 'online'` (webhook.js); tagOrderSources() adds it,
// with their payment status, to orders made before sources existed.
import express from 'express';
import { randomBytes } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db, stripe, getProduct, getPromotions } from './services.js';
import { priceCart, CartError, GIFT_PRODUCT_ID, GIFT_THRESHOLD_AUD } from './pricing.js';
import { SHIPPING, setMeta } from './checkout.js';
import { confirmationEmail, paymentLinkEmail, sendEmail } from './email.js';
import { emailEntry, historyEntry, push, upsertCustomer, customerId } from './orders.js';
import { sendAccountInvite } from './account.js';
import { syncOrder } from './sync.js';
import { wasDeleted } from './deletes.js';

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

/** Shipping a manual order can have: checkout's choices, plus handing it over in person. */
export const MANUAL_SHIPPING = [...SHIPPING, { id: 'pickup', name: 'Collected in person', amountAUD: 0 }];
export const PAID_VIA = ['Cash', 'Bank transfer', 'Card in person', 'Stripe', 'Other'];

const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL = /^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/;
const cents = n => Math.round(Number(n || 0) * 100);
const money = c => Math.round(c) / 100;
// A Checkout Session lives for at most 24 hours; leave a little room.
const LINK_HOURS = 23.5;

function siteOrigin(req) {
  const host = req.get('x-forwarded-host') || req.get('host');
  return (process.env.PUBLIC_SITE_URL || `${req.protocol}://${host}`).replace(/\/$/, '');
}

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const randomId = n => [...randomBytes(n)].map(b => ALNUM[b % ALNUM.length]).join('');

/** A new order id whose 6-character number (the id's last 6, like online orders) isn't taken. */
async function newOrderId() {
  for (let i = 0; i < 8; i++) {
    const id = `manual_${randomId(24)}`;
    const no = id.slice(-6).toUpperCase();
    const clash = await db.collection('orders').where('orderNumber', '==', no).limit(1).get();
    if (clash.empty) return { id, orderNumber: no };
  }
  throw new HttpError(500, 'Could not make an order number. Please try again.');
}

function cleanCustomer(raw = {}) {
  const email = customerId(str(raw.email, 200));
  if (email && !EMAIL.test(email)) throw new HttpError(400, 'That email address doesn’t look right');
  const name = str(raw.name, 120);
  if (!name && !email) throw new HttpError(400, 'Add the customer’s name or email');
  return { name, email, phone: str(raw.phone, 40) };
}

function cleanAddress(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const a = {
    line1: str(raw.line1, 200), line2: str(raw.line2, 200) || null, city: str(raw.city, 100),
    state: str(raw.state, 60), postal_code: str(raw.postal_code, 20), country: str(raw.country, 2).toUpperCase() || 'AU',
  };
  return a.line1 || a.city || a.postal_code ? a : null;
}

/**
 * A promo code as checkout would take it: switched on, not ended, under its use
 * limit. Uses: Stripe's count of online uses, plus uses from before an edit, plus
 * manual orders (which never go through Stripe's code box).
 */
async function findPromo(code) {
  const snap = await db.collection('promoCodes').where('code', '==', code).limit(1).get();
  if (snap.empty) throw new HttpError(400, `${code} isn’t a promo code`);
  const doc = snap.docs[0];
  const p = doc.data();
  if (p.active === false) throw new HttpError(400, `${code} is switched off`);
  if (p.expiresAt && p.expiresAt.toMillis() <= Date.now()) throw new HttpError(400, `${code} has ended`);
  const promotionCodeId = (p.stripe && p.stripe.promotionCodeId) || doc.id;
  if (p.maxRedemptions) {
    const ids = new Set([doc.id, promotionCodeId, ...((p.stripe && p.stripe.previousPromotionCodeIds) || [])]);
    let online = 0;
    if (stripe && p.stripe && p.stripe.promotionCodeId) {
      online = (await stripe.promotionCodes.retrieve(p.stripe.promotionCodeId).catch(() => ({}))).times_redeemed || 0;
    }
    const manual = (await db.collection('orders').where('source', '==', 'manual').select('promotionCodeId', 'status').get())
      .docs.filter(d => ids.has(d.get('promotionCodeId')) && !['cancelled', 'refunded'].includes(d.get('status'))).length;
    if ((p.redeemedBefore || 0) + online + manual >= p.maxRedemptions) throw new HttpError(400, `${code} has reached its limit of ${p.maxRedemptions} uses`);
  }
  return { id: doc.id, promotionCodeId, code: p.code, percentOff: Number(p.percentOff) || 0 };
}

/**
 * Prices a manual order: the lines as checkout prices them, the promo code's
 * discount (a % off the pieces, as Stripe takes it), shipping and the total.
 * A promo code that can't be used comes back as `promoError`, so the form can
 * still show the rest.
 */
/** A discount the admin typed: { type: 'pct' | 'amount', value }, or null. `max` caps an amount (cents). */
function cleanDiscount(raw, maxCents) {
  if (!raw || typeof raw !== 'object') return null;
  const type = raw.type === 'amount' ? 'amount' : 'pct';
  const value = Math.round(Number(raw.value) * 100) / 100;
  if (!(value > 0)) return null;
  const off = type === 'pct' ? Math.round(maxCents * Math.min(value, 100) / 100) : Math.min(cents(value), maxCents);
  return { type, value: type === 'pct' ? Math.min(value, 100) : value, cents: off };
}

/**
 * The admin's own changes to each line: a custom unit price (replaces the catalogue
 * and promotion price) and a discount off the line (% or A$ off the line's total).
 * `listPriceAUD` keeps the catalogue price so the order shows what came off.
 */
function adjustLines(lines, raws) {
  for (const [i, l] of lines.entries()) {
    const a = (raws && raws[i]) || {};
    const catalogue = l.listPriceAUD || l.priceAUD;
    const custom = a.priceAUD === '' || a.priceAUD == null ? NaN : Number(a.priceAUD);
    if (Number.isFinite(custom) && custom >= 0 && Math.round(custom * 100) !== cents(l.priceAUD)) {
      l.priceAUD = money(cents(custom));
      l.customPrice = true;
      l.promo = null; // their price is the price
      delete l.listPriceAUD;
    }
    const d = cleanDiscount(a.discount, cents(l.priceAUD) * l.qty);
    if (d) {
      l.lineDiscount = { type: d.type, value: d.value, amountAUD: money(d.cents) };
      l.priceAUD = money(Math.round((cents(l.priceAUD) * l.qty - d.cents) / l.qty));
    }
    if (catalogue > l.priceAUD) l.listPriceAUD = catalogue;
    else delete l.listPriceAUD;
  }
  return lines;
}

export async function quoteManual(body = {}) {
  const promotions = await getPromotions();
  const priced = await priceCart(body.items, getProduct, { giftLength: body.giftLength, promotions });
  const lines = adjustLines(priced.lines, Array.isArray(body.items) ? body.items : []);
  const subtotalAUD = money(lines.reduce((a, l) => a + cents(l.priceAUD) * l.qty, 0));
  // The free gift goes with what's actually charged, as at checkout.
  const gift = priced.gift && subtotalAUD > GIFT_THRESHOLD_AUD ? priced.gift : null;
  const used = lines.filter(l => l.promo).map(l => l.promo);
  const ship = MANUAL_SHIPPING.find(s => s.id === str(body.shipping && body.shipping.method, 20)) || MANUAL_SHIPPING[0];

  let promo = null, promoError = '';
  const code = str(body.promoCode, 30).toUpperCase();
  if (code) {
    try {
      const blocking = used.find(p => !p.allowPromos);
      if (blocking) throw new HttpError(400, `Promo codes can’t be used with ${blocking.name}`);
      promo = await findPromo(code);
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      promoError = err.message;
    }
  }
  const subtotal = cents(subtotalAUD);
  const promoCents = promo ? Math.round(subtotal * promo.percentOff / 100) : 0;
  // A discount off the whole order, after the promo code.
  const od = cleanDiscount(body.discount, subtotal - promoCents);
  const discount = promoCents + (od ? od.cents : 0);
  const shipping = cents(ship.amountAUD);

  // The free gift's lengths, so the form can offer them.
  let giftLengths = [];
  if (gift) {
    const g = await getProduct(GIFT_PRODUCT_ID);
    giftLengths = [...new Set([...((g && g.variants) || []), ...((g && g.widths) || []).flatMap(w => w.variants || [])].map(v => v && v.length).filter(Boolean))];
  }
  return {
    lines, gift, giftLengths, promo, promoError,
    promotions: [...new Set(used.map(p => p.name))],
    storeDiscountPct: used.reduce((a, p) => Math.max(a, p.pct), 0),
    shipping: { id: ship.id, name: ship.name, amountAUD: ship.amountAUD },
    subtotalAUD: money(subtotal), discountAUD: money(discount), promoDiscountAUD: money(promoCents),
    orderDiscount: od ? { type: od.type, value: od.value, amountAUD: money(od.cents) } : null,
    shippingAUD: money(shipping),
    totalAUD: money(subtotal - discount + shipping),
  };
}

/** "2026-12-01" as that day in Sydney at noon (so it never slips a day), or now for today or nothing. */
function placedAt(raw) {
  const day = str(raw, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return Timestamp.now();
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
  if (day > today) throw new HttpError(400, 'The order date can’t be in the future');
  if (day === today) return Timestamp.now();
  const t = Date.parse(`${day}T12:00:00+10:00`);
  if (!(t > Date.parse('2020-01-01'))) throw new HttpError(400, 'That order date doesn’t look right');
  return Timestamp.fromMillis(t);
}

/** The confirmation and account invite, once an order is paid. Each goes once; nothing if emails are off. */
async function afterPaid(ref, siteUrl, { notify = true } = {}) {
  const snap = await ref.get();
  const o = snap.data();
  const email = o.customer && o.customer.email;
  const sent = [];
  if (notify && !o.emailsOff && email) {
    if (!o.emailSentAt) {
      const mail = confirmationEmail(o, siteUrl);
      const result = await sendEmail({ to: email, ...mail, idempotencyKey: `order-confirmation/${ref.id}` });
      if (result) {
        await ref.update({ emailSentAt: FieldValue.serverTimestamp(), emails: push(emailEntry('confirmation', email, mail.subject, result)) });
        sent.push('confirmation');
      }
    }
    if (!o.accountInvite) {
      try {
        const invite = await sendAccountInvite({ email, name: o.customer.name, orderId: ref.id, orderNumber: o.orderNumber, siteUrl });
        await ref.update({
          accountInvite: { status: invite.status, at: FieldValue.serverTimestamp() },
          ...(invite.subject ? { emails: push(emailEntry('account-invite', customerId(email), invite.subject, invite.sent)) } : {}),
        });
        if (invite.status === 'sent') sent.push('account invite');
      } catch (err) {
        console.error('manual order: account invite failed', ref.id, err);
      }
    }
  }
  await syncOrder(ref.id);
  return sent;
}

/** Closes an earlier payment page so it can't be paid twice. Best effort. */
async function expireLink(o) {
  const sid = o.payment && o.payment.link && o.payment.link.sessionId;
  if (!stripe || !sid) return;
  try {
    const s = await stripe.checkout.sessions.retrieve(sid);
    if (s.status === 'open') await stripe.checkout.sessions.expire(sid);
  } catch (err) {
    console.error('manual order: could not expire payment link', sid, err.message);
  }
}

/**
 * A Stripe payment page for the order's exact total: its lines at the prices
 * on the order, shipping as a line, and the promo code's discount as a one-off
 * amount-off coupon. Emails the link unless `notify` is false or emails are off.
 */
async function createPaymentLink(ref, req, { notify = true } = {}) {
  if (!stripe) throw new HttpError(503, 'Stripe isn’t set up (STRIPE_SECRET_KEY is missing)');
  const snap = await ref.get();
  if (!snap.exists) throw new HttpError(404, 'Order not found');
  const o = snap.data();
  if (o.source !== 'manual') throw new HttpError(400, 'Payment links are for manual orders');
  if (o.payment && o.payment.status === 'paid') throw new HttpError(409, 'This order is already paid');
  if (['cancelled', 'refunded'].includes(o.status)) throw new HttpError(409, 'This order is cancelled');
  if (!(o.totalAUD > 0)) throw new HttpError(400, 'There’s nothing to pay on this order');
  await expireLink(o);

  const origin = siteOrigin(req);
  const line_items = (o.items || []).map(i => ({
    quantity: i.qty || 1,
    price_data: {
      currency: 'aud', unit_amount: cents(i.priceAUD),
      product_data: {
        name: i.name, ...(i.options ? { description: i.options } : {}),
        ...(i.image && origin.startsWith('https://') ? { images: [/^https?:/.test(i.image) ? i.image : `${origin}/${encodeURI(i.image)}`] } : {}),
        metadata: Object.fromEntries(Object.entries({ productId: i.id, width: i.width, length: i.length, colour: i.colour, engraving: i.engraving, set: setMeta(i) }).filter(([, v]) => v)),
      },
    },
  }));
  if (o.shipping && o.shipping.amountAUD > 0) {
    line_items.push({ quantity: 1, price_data: { currency: 'aud', unit_amount: cents(o.shipping.amountAUD), product_data: { name: o.shipping.method || 'Shipping' } } });
  }
  let discounts;
  if (o.discountAUD > 0) {
    const coupon = await stripe.coupons.create({
      amount_off: cents(o.discountAUD), currency: 'aud', duration: 'once', max_redemptions: 1,
      name: [o.promotionCode, o.orderDiscount && 'Discount'].filter(Boolean).join(' + ').slice(0, 40) || 'Discount', metadata: { manualOrderId: ref.id },
    });
    discounts = [{ coupon: coupon.id }];
  }
  const expiresAt = Math.floor(Date.now() / 1000 + LINK_HOURS * 3600);
  const email = o.customer && o.customer.email;
  const session = await stripe.checkout.sessions.create({
    mode: 'payment', currency: 'aud', line_items,
    ...(discounts ? { discounts } : {}),
    ...(email ? { customer_email: email } : {}),
    expires_at: expiresAt,
    metadata: { manualOrderId: ref.id, orderNumber: o.orderNumber },
    payment_intent_data: { metadata: { manualOrderId: ref.id, orderNumber: o.orderNumber } },
    custom_text: { submit: { message: `Payment for AXIA order #${o.orderNumber}. Every piece is hand-set and made to order.` } },
    success_url: `${origin}/checkout?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/`,
  });

  const link = { url: session.url, sessionId: session.id, expiresAt: Timestamp.fromMillis(expiresAt * 1000), createdAt: Timestamp.now(), emailedTo: null };
  let emailed = null;
  if (notify && !o.emailsOff && email) {
    const mail = paymentLinkEmail(o, session.url, siteOrigin(req), { expiresAt: expiresAt * 1000 });
    const sent = await sendEmail({ to: email, ...mail, idempotencyKey: `payment-link/${session.id}` });
    emailed = emailEntry('payment-link', email, mail.subject, sent);
    if (sent) link.emailedTo = email;
  }
  await ref.update({
    'payment.method': 'stripe', 'payment.link': link, 'stripe.livemode': !!session.livemode,
    ...(emailed ? { emails: push(emailed) } : {}),
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { url: session.url, expiresAt: expiresAt * 1000, emailed: !!(emailed && emailed.resendId), emailTo: emailed ? email : null };
}

async function createManualOrder(req) {
  const body = req.body || {};
  const by = req.admin.email || req.admin.uid;
  const customer = cleanCustomer(body.customer);
  const address = cleanAddress(body.shipping && body.shipping.address);
  const q = await quoteManual(body);
  if (q.promoError) throw new HttpError(400, q.promoError);

  const method = body.payment && body.payment.method === 'stripe' ? 'stripe' : 'manual';
  const paid = method === 'manual' && body.payment.paid === true;
  const via = paid ? (PAID_VIA.includes(str(body.payment.via, 40)) ? str(body.payment.via, 40) : 'Other') : '';
  const emailsOff = body.sendEmails === false || !customer.email;
  if (method === 'stripe' && !stripe) throw new HttpError(503, 'Stripe isn’t set up, so it can’t take this payment. Record it as a manual payment instead.');
  if (method === 'stripe' && !(q.totalAUD > 0)) throw new HttpError(400, 'There’s nothing to pay, so record it as a manual payment instead');
  const at = placedAt(body.placedAt);

  const { id, orderNumber } = await newOrderId();
  const status = paid ? 'paid' : 'pending';
  const items = q.lines.map(l => ({
    id: l.id, name: l.name, options: l.options || '', width: l.width || '', length: l.length || '', colour: l.colour || '', engraving: l.engraving || '',
    qty: l.qty, priceAUD: l.priceAUD,
    ...(l.listPriceAUD > l.priceAUD ? { listPriceAUD: l.listPriceAUD } : {}),
    ...(l.promo ? { promotion: `${l.promo.name} (${l.promo.pct}%)` } : {}),
    ...(l.customPrice ? { customPrice: true } : {}),
    ...(l.lineDiscount ? { lineDiscount: l.lineDiscount } : {}),
    image: l.image || '',
    ...(l.components ? { components: l.components.map(c => ({ id: c.id, name: c.name || c.id, width: c.width || '', length: c.length || '', colour: c.colour || 'Silver', priceAUD: c.priceAUD })) } : {}),
  }));
  const order = {
    orderNumber, status, source: 'manual',
    customer,
    shipping: { name: str(body.shipping && body.shipping.name, 120) || customer.name, address, method: q.shipping.name, amountAUD: q.shippingAUD },
    items,
    gift: q.gift ? { id: q.gift.id, name: q.gift.name, length: q.gift.length || '' } : null,
    subtotalAUD: q.subtotalAUD, discountAUD: q.discountAUD,
    ...(q.orderDiscount ? { orderDiscount: q.orderDiscount, promoDiscountAUD: q.promoDiscountAUD } : {}),
    ...(q.storeDiscountPct ? { storeDiscountPct: q.storeDiscountPct } : {}),
    ...(q.promotions.length ? { promotions: q.promotions.join(', ') } : {}),
    promotionCode: q.promo ? q.promo.code : '', promotionCodeId: q.promo ? q.promo.promotionCodeId : '',
    totalAUD: q.totalAUD, currency: 'AUD',
    payment: {
      method, status: paid ? 'paid' : 'unpaid', via,
      reference: paid ? str(body.payment.reference, 120) : '',
      paidAt: paid ? at : null,
    },
    emailsOff,
    note: str(body.note, 2000),
    createdBy: by,
    customerId: customer.email || '',
    siteUrl: siteOrigin(req),
    emails: [],
    statusHistory: [historyEntry(status, by, { note: `Manual order${paid ? `, paid by ${via.toLowerCase()}` : method === 'stripe' ? ', Stripe payment link' : ', not paid yet'}` })],
    createdAt: at, updatedAt: FieldValue.serverTimestamp(),
  };
  const ref = db.collection('orders').doc(id);
  await ref.create(order);
  if (customer.email) await upsertCustomer(db, id, order, at);

  const result = { id, orderNumber, emails: [] };
  if (paid) result.emails = await afterPaid(ref, siteOrigin(req));
  else await syncOrder(id);
  if (method === 'stripe') {
    try {
      result.link = await createPaymentLink(ref, req);
    } catch (err) {
      // The order is saved either way; the link can be made again from its page.
      result.linkError = err.message || String(err);
    }
  }
  return result;
}

/** Records a payment made outside Stripe (or takes one back off), from the order page. */
async function setPayment(req) {
  const ref = db.collection('orders').doc(str(req.params.id, 300));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpError(404, 'Order not found');
  const o = snap.data();
  const by = req.admin.email || req.admin.uid;
  if (o.source !== 'manual') throw new HttpError(400, 'Online orders are paid through Stripe');
  const pay = o.payment || {};

  if (req.body.status === 'paid') {
    if (pay.status === 'paid') throw new HttpError(409, 'This order is already paid');
    if (['cancelled', 'refunded'].includes(o.status)) throw new HttpError(409, 'This order is cancelled');
    const via = PAID_VIA.includes(str(req.body.via, 40)) ? str(req.body.via, 40) : 'Other';
    await expireLink(o);
    await ref.update({
      'payment.status': 'paid', 'payment.method': 'manual', 'payment.via': via,
      'payment.reference': str(req.body.reference, 120), 'payment.paidAt': Timestamp.now(), 'payment.recordedBy': by,
      ...(o.status === 'pending' ? { status: 'paid' } : {}),
      statusHistory: push(historyEntry(o.status === 'pending' ? 'paid' : 'payment', by, { note: `Paid by ${via.toLowerCase()}` })),
      updatedAt: FieldValue.serverTimestamp(),
    });
    const emails = await afterPaid(ref, siteOrigin(req), { notify: req.body.notify !== false });
    return { status: 'paid', emails };
  }

  if (req.body.status === 'unpaid') {
    if (pay.status !== 'paid') throw new HttpError(409, 'This order isn’t marked paid');
    if (pay.method === 'stripe' || (o.stripe && o.stripe.paymentIntent)) throw new HttpError(409, 'This was paid through Stripe. Refund it in Stripe instead.');
    await ref.update({
      'payment.status': 'unpaid', 'payment.paidAt': null, 'payment.via': '', 'payment.reference': '',
      ...(o.status === 'paid' ? { status: 'pending' } : {}),
      statusHistory: push(historyEntry(o.status === 'paid' ? 'pending' : 'payment', by, { note: 'Marked not paid' })),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await syncOrder(ref.id);
    return { status: 'unpaid' };
  }
  throw new HttpError(400, 'Unknown payment status');
}

/**
 * The webhook, for a Checkout Session made by createPaymentLink: marks the
 * manual order paid and sends what an online order gets. Safe to repeat.
 */
export async function markStripePaid(sessionId, siteUrl) {
  const s = await stripe.checkout.sessions.retrieve(sessionId);
  const id = s.metadata && s.metadata.manualOrderId;
  if (!id || await wasDeleted(id)) return;
  const ref = db.collection('orders').doc(id);
  const snap = await ref.get();
  if (!snap.exists) return;
  if (!(s.payment_status === 'paid' || s.payment_status === 'no_payment_required')) return; // a delayed payment: wait for it
  const o = snap.data();
  if (!(o.payment && o.payment.status === 'paid' && o.payment.sessionId === s.id)) {
    const twice = o.payment && o.payment.status === 'paid';
    if (twice) console.error('manual order: paid again through Stripe, refund one of them', id, s.id);
    await ref.update({
      'payment.status': 'paid', 'payment.method': 'stripe', 'payment.via': 'Stripe', 'payment.sessionId': s.id, 'payment.paidAt': Timestamp.now(),
      ...(twice ? { 'payment.paidTwice': true } : {}),
      'stripe.sessionId': s.id,
      'stripe.paymentIntent': typeof s.payment_intent === 'string' ? s.payment_intent : (s.payment_intent && s.payment_intent.id) || '',
      'stripe.livemode': !!s.livemode,
      ...(o.status === 'pending' ? { status: 'paid' } : {}),
      statusHistory: push(historyEntry(o.status === 'pending' ? 'paid' : 'payment', 'stripe', { note: 'Paid through the Stripe link' })),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  await afterPaid(ref, o.siteUrl || siteUrl);
}

/** What an order's payment status is, for orders made before `payment` existed. */
export const paymentStatusOf = status => (status === 'pending' ? 'unpaid' : status === 'refunded' ? 'refunded' : 'paid');

/**
 * Tags every order without a source as `online` (they all came through Stripe
 * Checkout before manual orders existed), with its payment status. Runs when
 * the server starts; cheap once done, as it only writes orders missing a source.
 */
export async function tagOrderSources() {
  try {
    const snap = await db.collection('orders').select('source', 'status', 'payment').get();
    const todo = snap.docs.filter(d => !d.get('source'));
    for (let i = 0; i < todo.length; i += 400) {
      const batch = db.batch();
      todo.slice(i, i + 400).forEach(d => batch.update(d.ref, {
        source: 'online',
        ...(d.get('payment') ? {} : { payment: { method: 'stripe', status: paymentStatusOf(d.get('status')) } }),
      }));
      await batch.commit();
    }
    if (todo.length) console.log(`orders: tagged ${todo.length} existing order${todo.length === 1 ? '' : 's'} as online`);
    return todo.length;
  } catch (err) {
    console.error('orders: could not tag order sources', err);
    return 0;
  }
}

export function adminManualOrderRoutes(handle) {
  const router = express.Router();
  router.get('/api/admin/manual-orders/options', handle(async () => ({
    shipping: MANUAL_SHIPPING.map(s => ({ id: s.id, name: s.name, amountAUD: s.amountAUD })), paidVia: PAID_VIA, stripe: !!stripe,
  })));
  router.post('/api/admin/manual-orders/quote', handle(async req => {
    try {
      return await quoteManual(req.body || {});
    } catch (err) {
      if (err instanceof CartError) throw new HttpError(409, err.message);
      throw err;
    }
  }));
  router.post('/api/admin/manual-orders', handle(async req => {
    try {
      return await createManualOrder(req);
    } catch (err) {
      if (err instanceof CartError) throw new HttpError(409, err.message);
      throw err;
    }
  }));
  router.post('/api/admin/orders/:id/payment', handle(setPayment));
  router.post('/api/admin/orders/:id/payment-link', handle(req => createPaymentLink(db.collection('orders').doc(str(req.params.id, 300)), req, { notify: req.body.notify !== false })));
  return router;
}
