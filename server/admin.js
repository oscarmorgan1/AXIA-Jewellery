// /api/admin/*  Actions the admin portal can't do with Firestore alone, because
// they need the Stripe or Resend keys: changing an order's status (and emailing
// the customer), managing promo codes in Stripe, and deletes that have to clean
// up references everywhere (server/deletes.js).
//
// Every request must carry the signed-in admin's Firebase ID token
// (Authorization: Bearer <token>) with the `admin: true` custom claim, from a
// sign-in that has passed the emailed code (server/twofactor.js).
import express from 'express';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db, stripe } from './services.js';
import { createHash } from 'node:crypto';
import { videoUploadUrl, processVideo, resetVideo } from './media.js';
import { STATUS_EMAILS, statusEmail, messageEmail, newMessageEmail, sendEmail, brandUrl } from './email.js';
import { isVerifiedAdmin } from './twofactor.js';
import { sydneyDay } from './forms.js';
import { emailEntry, historyEntry, push, upsertCustomer, customerId } from './orders.js';
import { sendAccountInvite } from './account.js';
import { syncOrder, syncPiece, stripeReceipt, syncThread } from './sync.js';
import { adminReturnRoutes } from './returns.js';
import { deletePromo, deleteSupplier, deleteOrder, eraseCustomer } from './deletes.js';
import { systemStatus } from './status.js';
import { adminMarketingRoutes } from './marketing.js';
import { adminManualOrderRoutes } from './manual-orders.js';
import { previewMigration, applyMigration, undoMigration, listMigrations } from './migrate-variants.js';

/**
 * Statuses an admin can set. `refunded` only comes from Stripe, with the money;
 * `in_return` only from a return (server/returns.js).
 */
export const ADMIN_STATUSES = ['paid', 'in_progress', 'shipped', 'fulfilled', 'cancelled'];

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

async function requireAdmin(req, res, next) {
  try {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) throw new HttpError(401, 'Sign in again');
    // checkRevoked: honour a revoked session or disabled account right away
    // (e.g. after revoking an ex-admin's refresh tokens), not just when the
    // short-lived ID token next expires.
    const user = await getAuth().verifyIdToken(token, true);
    if (user.admin !== true) throw new HttpError(403, 'Not an admin');
    if (!isVerifiedAdmin(user)) throw new HttpError(401, 'Enter the code we emailed you to finish signing in');
    req.admin = { uid: user.uid, email: user.email || '' };
    next();
  } catch (err) {
    res.status(err.status || 401).json({ error: err.status ? err.message : 'Sign in again' });
  }
}

const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function siteOrigin(req, order) {
  const host = req.get('x-forwarded-host') || req.get('host');
  return (process.env.PUBLIC_SITE_URL || (order && order.siteUrl) || `${req.protocol}://${host}`).replace(/\/$/, '');
}

async function changeStatus(req) {
  const ref = db.collection('orders').doc(str(req.params.id, 300));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpError(404, 'Order not found');
  const order = snap.data();

  const status = str(req.body.status, 40);
  if (!ADMIN_STATUSES.includes(status)) throw new HttpError(400, 'Unknown status');
  if (order.status === 'in_return') throw new HttpError(409, 'This order has a return open. Move it on from the return instead.');
  // A shipped order is cancelled by bringing it back: that's a return.
  if (status === 'cancelled' && ['shipped', 'fulfilled'].includes(order.status)) throw new HttpError(409, 'This order has shipped. Start a return to cancel it.');
  const notify = req.body.notify !== false && !!STATUS_EMAILS[status];
  const tracking = status === 'shipped' ? {
    carrier: str(req.body.tracking && req.body.tracking.carrier, 60),
    number: str(req.body.tracking && req.body.tracking.number, 80),
    url: /^https:\/\//.test(str(req.body.tracking && req.body.tracking.url, 500)) ? str(req.body.tracking.url, 500) : '',
  } : null;
  const note = str(req.body.note, 1000);

  const update = {
    status,
    updatedAt: FieldValue.serverTimestamp(),
    ...(tracking ? { tracking } : {}),
  };
  let email = null;
  if (notify) {
    if (!order.customer || !order.customer.email) throw new HttpError(400, 'This order has no customer email');
    const mail = statusEmail(order, status, siteOrigin(req, order), { tracking, note });
    // Keyed by order, status and second, so a double click doesn't send twice.
    const key = `order-status/${ref.id}/${status}/${Math.floor(Date.now() / 10000)}`;
    const sent = await sendEmail({ to: order.customer.email, ...mail, idempotencyKey: key });
    email = emailEntry(`status:${status}`, order.customer.email, mail.subject, sent);
    update.emails = push(email);
  }
  update.statusHistory = push(historyEntry(status, req.admin.email || req.admin.uid, {
    emailed: !!(email && email.resendId), ...(note ? { note } : {}), ...(tracking ? { tracking } : {}),
  }));
  await ref.update(update);
  const pieces = status === 'shipped' ? await markPiecesShipped(ref.id) : 0;
  await syncOrder(ref.id); // the customer's portal shows it (and its pieces) straight away
  return { status, pieces, email: email && { resendId: email.resendId, status: email.status } };
}

/**
 * The ship date on each registry piece assigned to the order (pieces/{key}),
 * the day it's marked shipped. Pieces that already have a date keep it.
 */
async function markPiecesShipped(orderId) {
  const snap = await db.collection('pieces').where('orderId', '==', orderId).get();
  const day = sydneyDay();
  const todo = snap.docs.filter(d => !d.get('shippedOn'));
  if (!todo.length) return 0;
  const batch = db.batch();
  // A piece still marked as with the maker has evidently arrived if it's in the box.
  todo.forEach(d => batch.update(d.ref, {
    shippedOn: day, ...(d.get('receivedOn') === null ? { receivedOn: day } : {}), updatedAt: FieldValue.serverTimestamp(),
  }));
  await batch.commit();
  return todo.length;
}

// ---- Stripe receipt: the hosted receipt Stripe made for the order's charge.
// The link lives on the charge, not the order, so it's looked up when asked for
// and saved on the order (stripe.receiptUrl) so the next time is instant.

async function orderReceipt(req) {
  try { return await stripeReceipt(db.collection('orders').doc(str(req.params.id, 300))); } catch (err) {
    if (err.status) throw new HttpError(err.status, err.message);
    throw err;
  }
}

// ---- Promo codes: a Stripe coupon (the discount) plus a promotion code (what
// the customer types). Saved in Firestore `promoCodes/{promotionCodeId}`;
// sales per code are worked out in the portal from orders.promotionCodeId.

const CODE = /^[A-Z0-9][A-Z0-9_-]{2,29}$/;

async function createPromo(req) {
  if (!stripe) throw new HttpError(503, 'Stripe is not configured');
  const code = str(req.body.code, 30).toUpperCase();
  if (!CODE.test(code)) throw new HttpError(400, 'Codes are 3 to 30 letters, numbers, - or _');
  const percentOff = Number(req.body.percentOff);
  if (!(percentOff > 0 && percentOff <= 100)) throw new HttpError(400, 'Discount must be between 1 and 100%');
  const kind = req.body.kind === 'affiliate' ? 'affiliate' : 'standard';
  const affiliate = kind === 'affiliate' ? { name: str(req.body.affiliateName, 80), email: str(req.body.affiliateEmail, 120) } : null;
  if (affiliate && !affiliate.name) throw new HttpError(400, 'Add the affiliate’s name');
  const maxRedemptions = Number(req.body.maxRedemptions) > 0 ? Math.floor(Number(req.body.maxRedemptions)) : null;
  const expires = req.body.expiresAt ? Date.parse(req.body.expiresAt) : NaN;
  if (req.body.expiresAt && !(expires > Date.now())) throw new HttpError(400, 'The end date must be in the future');

  const existing = await db.collection('promoCodes').where('code', '==', code).limit(1).get();
  if (!existing.empty) throw new HttpError(409, `${code} already exists`);

  const metadata = { kind, ...(affiliate ? { affiliate: affiliate.name } : {}) };
  const coupon = await stripe.coupons.create({ percent_off: percentOff, duration: 'once', name: `${code} (${percentOff}% off)`, metadata });
  const promo = await stripe.promotionCodes.create({
    promotion: { type: 'coupon', coupon: coupon.id },
    code,
    metadata,
    ...(maxRedemptions ? { max_redemptions: maxRedemptions } : {}),
    ...(expires > 0 ? { expires_at: Math.floor(expires / 1000) } : {}),
  });
  const doc = {
    code, kind, percentOff, affiliate, active: true,
    maxRedemptions, expiresAt: expires > 0 ? Timestamp.fromMillis(expires) : null,
    stripe: { couponId: coupon.id, promotionCodeId: promo.id, livemode: !!promo.livemode },
    createdAt: FieldValue.serverTimestamp(), createdBy: req.admin.email || req.admin.uid,
  };
  await db.collection('promoCodes').doc(promo.id).set(doc);
  return { id: promo.id };
}

async function setPromoActive(req) {
  if (!stripe) throw new HttpError(503, 'Stripe is not configured');
  const ref = db.collection('promoCodes').doc(str(req.params.id, 100));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpError(404, 'Code not found');
  const active = req.body.active === true;
  await stripe.promotionCodes.update(snap.get('stripe.promotionCodeId'), { active });
  await ref.update({ active, updatedAt: FieldValue.serverTimestamp() });
  return { active };
}

/**
 * Edits a promo code. Name, type and affiliate change in place (and in the Stripe
 * metadata). Stripe can't change a promotion code's text, discount, use limit or
 * end date, so changing any of those switches the old Stripe code off and makes a
 * new one, kept under the same record here: `stripe.previousPromotionCodeIds` and
 * `previousCodes` let orders on the old one still count towards this code, and
 * `redeemedBefore` carries the old uses over so the limit stays a total.
 */
export async function editPromo(req) {
  if (!stripe) throw new HttpError(503, 'Stripe is not configured');
  const ref = db.collection('promoCodes').doc(str(req.params.id, 100));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpError(404, 'Code not found');
  const p = snap.data();

  const code = str(req.body.code, 30).toUpperCase();
  if (!CODE.test(code)) throw new HttpError(400, 'Codes are 3 to 30 letters, numbers, - or _');
  const percentOff = Number(req.body.percentOff);
  if (!(percentOff > 0 && percentOff <= 100)) throw new HttpError(400, 'Discount must be between 1 and 100%');
  const kind = req.body.kind === 'affiliate' ? 'affiliate' : 'standard';
  const affiliate = kind === 'affiliate' ? { name: str(req.body.affiliateName, 80), email: str(req.body.affiliateEmail, 120) } : null;
  if (affiliate && !affiliate.name) throw new HttpError(400, 'Add the affiliate’s name');
  const maxRedemptions = Number(req.body.maxRedemptions) > 0 ? Math.floor(Number(req.body.maxRedemptions)) : null;
  const expires = req.body.expiresAt ? Date.parse(req.body.expiresAt) : NaN;
  const oldExpires = p.expiresAt ? p.expiresAt.toMillis() : null;
  const expiresAt = expires > 0 ? expires : null;

  const codeChanged = code !== p.code;
  const replace = codeChanged || percentOff !== p.percentOff || maxRedemptions !== (p.maxRedemptions || null) || expiresAt !== oldExpires;
  if (!replace && kind === p.kind && JSON.stringify(affiliate) === JSON.stringify(p.affiliate || null)) return { id: ref.id, changed: false };

  if (codeChanged) {
    const clash = await db.collection('promoCodes').where('code', '==', code).limit(1).get();
    if (!clash.empty && clash.docs[0].id !== ref.id) throw new HttpError(409, `${code} already exists`);
  }

  const metadata = { kind, affiliate: affiliate ? affiliate.name : '' };
  const oldId = p.stripe.promotionCodeId;
  const update = {
    code, kind, percentOff, affiliate, maxRedemptions, expiresAt: expiresAt ? Timestamp.fromMillis(expiresAt) : null,
    updatedAt: FieldValue.serverTimestamp(),
    edits: FieldValue.arrayUnion({ at: Timestamp.now(), by: req.admin.email || req.admin.uid, from: { code: p.code, percentOff: p.percentOff, maxRedemptions: p.maxRedemptions || null, expiresAt: p.expiresAt || null }, newStripeCode: replace }),
  };

  if (!replace) {
    await stripe.promotionCodes.update(oldId, { metadata });
    await ref.update(update);
    return { id: ref.id, changed: true, replaced: false };
  }

  if (expiresAt && expiresAt <= Date.now()) throw new HttpError(400, 'The end date must be in the future');
  const old = await stripe.promotionCodes.retrieve(oldId);
  const redeemed = (p.redeemedBefore || 0) + (old.times_redeemed || 0);
  if (maxRedemptions && maxRedemptions <= redeemed) {
    throw new HttpError(400, `${p.code} has already been used ${redeemed} ${redeemed === 1 ? 'time' : 'times'}, so the limit has to be more than that`);
  }

  // The text has to be free in Stripe first, so the old code goes off before the new one is made.
  const wasActive = !!old.active;
  if (wasActive) await stripe.promotionCodes.update(oldId, { active: false });
  let promo, couponId = p.stripe.couponId;
  try {
    if (percentOff !== p.percentOff) {
      couponId = (await stripe.coupons.create({ percent_off: percentOff, duration: 'once', name: `${code} (${percentOff}% off)`, metadata })).id;
    }
    promo = await stripe.promotionCodes.create({
      promotion: { type: 'coupon', coupon: couponId },
      code, metadata, active: p.active !== false,
      ...(maxRedemptions ? { max_redemptions: maxRedemptions - redeemed } : {}),
      ...(expiresAt ? { expires_at: Math.floor(expiresAt / 1000) } : {}),
    });
  } catch (err) {
    if (wasActive) await stripe.promotionCodes.update(oldId, { active: true }).catch(() => {});
    throw err;
  }
  await stripe.promotionCodes.update(oldId, { metadata: { ...metadata, replacedBy: promo.id } }).catch(() => {});
  await ref.update({
    ...update,
    redeemedBefore: redeemed,
    'stripe.couponId': couponId,
    'stripe.promotionCodeId': promo.id,
    'stripe.livemode': !!promo.livemode,
    'stripe.previousPromotionCodeIds': FieldValue.arrayUnion(oldId),
    ...(codeChanged ? { previousCodes: FieldValue.arrayUnion(p.code) } : {}),
  });
  return { id: ref.id, changed: true, replaced: true };
}

async function listPromos() {
  const snap = await db.collection('promoCodes').orderBy('createdAt', 'desc').get();
  return snap.docs.map(d => {
    const v = d.data();
    return {
      id: d.id, ...v,
      createdAt: v.createdAt ? v.createdAt.toMillis() : null,
      expiresAt: v.expiresAt ? v.expiresAt.toMillis() : null,
      updatedAt: v.updatedAt ? v.updatedAt.toMillis() : null,
      edits: undefined,
    };
  });
}

// ---- Customers: one record per email, made by the webhook on every order.
// Listing also creates records for any order placed before customers existed.

const millis = t => (t && t.toMillis ? t.toMillis() : null);

async function listCustomers(backfill = true) {
  const [customers, orders] = await Promise.all([db.collection('customers').get(), db.collection('orders').select('customer', 'shipping', 'createdAt').get()]);
  const known = new Map(customers.docs.map(d => [d.id, new Set(d.get('orderIds') || [])]));
  const missing = orders.docs.filter(o => {
    const id = customerId(o.get('customer.email'));
    return id && !id.includes('/') && !(known.get(id) && known.get(id).has(o.id));
  });
  if (backfill && missing.length) {
    // Oldest first, so the newest order's details win.
    missing.sort((a, b) => (millis(a.get('createdAt')) || 0) - (millis(b.get('createdAt')) || 0));
    for (const o of missing) await upsertCustomer(db, o.id, o.data(), o.get('createdAt') || undefined);
    return listCustomers(false);
  }
  return customers.docs.map(d => {
    const v = d.data();
    return { ...v, id: d.id, emails: (v.emails || []).map(e => ({ ...e, sentAt: millis(e.sentAt) })), unsubscribed: v.unsubscribed ? { ...v.unsubscribed, at: millis(v.unsubscribed.at) } : null, firstOrderAt: millis(v.firstOrderAt), lastOrderAt: millis(v.lastOrderAt), createdAt: millis(v.createdAt), updatedAt: millis(v.updatedAt),
      account: v.account ? { status: v.account.status, invitedAt: millis(v.account.invitedAt), since: millis(v.account.since),
        invite: v.account.invite ? { ...v.account.invite, sentAt: millis(v.account.invite.sentAt), lastSentAt: millis(v.account.invite.lastSentAt), expiresAt: millis(v.account.invite.expiresAt), claimedAt: millis(v.account.invite.claimedAt) } : null } : null };
  });
}

async function saveCustomerNotes(req) {
  const ref = db.collection('customers').doc(customerId(str(req.params.id, 200)));
  if (!(await ref.get()).exists) throw new HttpError(404, 'Customer not found');
  await ref.update({ notes: str(req.body.notes, 5000), updatedAt: FieldValue.serverTimestamp() });
  return { ok: true };
}

/** Emails (another) "Claim your AXIA account" link, for their latest order. */
async function resendInvite(req) {
  const id = customerId(str(req.params.id, 200));
  const snap = await db.collection('customers').doc(id).get();
  if (!snap.exists) throw new HttpError(404, 'Customer not found');
  const orderIds = snap.get('orderIds') || [];
  if (!orderIds.length) throw new HttpError(400, 'Invites are for customers who have ordered');
  const orders = await db.getAll(...orderIds.slice(-20).map(o => db.collection('orders').doc(o)));
  const latest = orders.filter(o => o.exists).sort((a, b) => (millis(b.get('createdAt')) || 0) - (millis(a.get('createdAt')) || 0))[0];
  const result = await sendAccountInvite({
    email: id, name: snap.get('name') || '', orderId: latest ? latest.id : null,
    orderNumber: latest ? latest.get('orderNumber') || '' : '', siteUrl: siteOrigin(req, latest && latest.data()),
  });
  if (result.status === 'has_account') throw new HttpError(409, 'They already have an account');
  if (result.subject) {
    await db.collection('customers').doc(id).update({ emails: push({ ...emailEntry('account-invite', id, result.subject, result.sent), by: req.admin.email || req.admin.uid }) });
  }
  return { status: result.status };
}

// ---- Messages: reply to an Inbox inquiry or write to a customer, sent through
// Resend. Each email is logged with its Resend ID on the inquiry (replies),
// the order (if about one) and the customer record.

const EMAIL = /^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/;

async function sendMessage(req) {
  const to = customerId(str(req.body.to, 200));
  if (!EMAIL.test(to)) throw new HttpError(400, 'That email address doesn’t look right');
  const subject = str(req.body.subject, 200);
  const body = typeof req.body.body === 'string' ? req.body.body.trim().slice(0, 10000) : '';
  if (!subject) throw new HttpError(400, 'Add a subject');
  if (body.length < 2) throw new HttpError(400, 'Write a message');

  const inquiryRef = req.body.inquiryId ? db.collection('messages').doc(str(req.body.inquiryId, 200)) : null;
  const orderRef = req.body.orderId ? db.collection('orders').doc(str(req.body.orderId, 300)) : null;
  const [inquiry, order] = await Promise.all([inquiryRef && inquiryRef.get(), orderRef && orderRef.get()]);
  if (inquiryRef && !inquiry.exists) throw new HttpError(404, 'Inquiry not found');
  if (orderRef && !order.exists) throw new HttpError(404, 'Order not found');

  const q = inquiry && inquiry.data();
  const o = order && order.data();
  // A conversation started from their account: the reply lives in the portal,
  // and the email only says there's a new message (with a preview and a link).
  const portal = !!(q && q.uid);
  const mail = portal ? newMessageEmail({
    name: q.name, subject: q.subject || q.topic || 'your message', body, siteUrl: siteOrigin(req, o),
    url: `${brandUrl()}/portal/support/${encodeURIComponent(inquiryRef.id)}`,
  }) : messageEmail({
    name: str(req.body.name, 100) || (o && o.customer && o.customer.name) || (q && q.name) || '',
    subject, body, siteUrl: siteOrigin(req, o),
    orderNumber: o ? o.orderNumber || orderRef.id.slice(-6).toUpperCase() : '',
    quote: q ? { text: q.message, at: q.createdAt ? q.createdAt.toDate().toLocaleString('en-AU', { timeZone: 'Australia/Sydney' }) : '' } : null,
  });
  // Same message to the same person within 10 seconds is a double click, not a second email.
  const key = `message/${createHash('sha256').update([to, subject, body].join('\n')).digest('hex').slice(0, 32)}/${Math.floor(Date.now() / 10000)}`;
  const sent = await sendEmail({ to, ...mail, idempotencyKey: key });
  // A portal reply is saved even without email set up: they'll see it when they sign in.
  if (!sent && !portal) throw new HttpError(503, 'Email isn’t set up (RESEND_API_KEY or ORDER_EMAIL_FROM is missing), so nothing was sent');
  const entry = { ...emailEntry(q ? 'reply' : 'message', to, portal ? mail.subject : subject, sent), body, by: req.admin.email || req.admin.uid,
    ...(inquiryRef ? { inquiryId: inquiryRef.id } : {}), ...(orderRef ? { orderId: orderRef.id } : {}) };

  const writes = [db.collection('customers').doc(to).set({ email: to, emails: push(entry), updatedAt: FieldValue.serverTimestamp() }, { merge: true })];
  // Done on a portal conversation also closes the case in their account.
  const done = req.body.markDone !== false;
  if (inquiryRef) writes.push(inquiryRef.update({ replies: push(entry), lastAt: entry.sentAt, ...(done ? { status: 'done', ...(portal ? { closedAt: entry.sentAt } : {}) } : {}) }));
  if (orderRef) writes.push(orderRef.update({ emails: push(entry), updatedAt: FieldValue.serverTimestamp() }));
  await Promise.all(writes);
  if (portal) await syncThread(inquiryRef.id);
  return { resendId: entry.resendId, status: entry.status, portal };
}

const handle = fn => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    if (err instanceof HttpError || (err && err.status >= 400 && err.status < 500 && !err.type)) return res.status(err.status).json({ error: err.message });
    console.error(`admin: ${req.method} ${req.path} failed`, err);
    const stripeMsg = err && err.type && String(err.type).startsWith('Stripe') ? err.message : '';
    res.status(500).json({ error: stripeMsg ? `Stripe: ${stripeMsg}` : `Something went wrong: ${err.message || err}` });
  }
};

export function adminRoutes() {
  const router = express.Router();
  // The migration preview carries the cost spreadsheet (about 30 KB), so it gets more room.
  router.use('/api/admin/migrations', requireAdmin, express.json({ limit: '512kb' }));
  router.use('/api/admin', express.json({ limit: '32kb' }), requireAdmin);
  router.post('/api/admin/orders/:id/status', handle(changeStatus));
  // Deletes (server/deletes.js). Orders and customers need the order number or email typed back.
  router.post('/api/admin/orders/:id/delete', handle(req => deleteOrder(str(req.params.id, 300), { confirm: str(req.body.confirm, 40), by: req.admin.email || req.admin.uid })));
  router.post('/api/admin/customers/:id/erase', handle(req => eraseCustomer(str(req.params.id, 200), { confirm: str(req.body.confirm, 200), by: req.admin.email || req.admin.uid })));
  router.post('/api/admin/suppliers/:id/delete', handle(req => deleteSupplier(str(req.params.id, 100))));
  router.post('/api/admin/promos/:id/delete', handle(req => deletePromo(str(req.params.id, 100))));
  router.get('/api/admin/orders/:id/receipt', handle(orderReceipt));
  router.get('/api/admin/customers', handle(() => listCustomers()));
  router.post('/api/admin/customers/:id/notes', handle(saveCustomerNotes));
  router.post('/api/admin/customers/:id/invite', handle(resendInvite));
  // The portal writes pieces itself (firestore.rules); this refreshes the owner's portal copy after.
  router.post('/api/admin/pieces/:key/sync', handle(async req => ({ owner: await syncPiece(str(req.params.key, 40).toUpperCase().replace(/[^A-Z0-9]/g, '')) })));
  router.post('/api/admin/messages/send', handle(sendMessage));
  // Done / New. On a conversation from the portal, Done closes the case ("Case closed" in their
  // account) and New reopens it, so it goes through here to refresh their copy.
  router.post('/api/admin/messages/:id/status', handle(async req => {
    const status = req.body.status === 'done' ? 'done' : 'new';
    const ref = db.collection('messages').doc(str(req.params.id, 100));
    const snap = await ref.get();
    if (!snap.exists) throw new HttpError(404, 'Message not found');
    const portal = typeof snap.get('uid') === 'string' && !!snap.get('uid');
    await ref.update({ status, ...(portal ? { closedAt: status === 'done' ? Timestamp.now() : null } : {}) });
    if (portal) await syncThread(ref.id);
    return { ok: true };
  }));
  // Deletes an Inbox message, and the customer's portal copy if they sent it from their account.
  router.post('/api/admin/messages/:id/delete', handle(async req => {
    const ref = db.collection('messages').doc(str(req.params.id, 100));
    const snap = await ref.get();
    if (!snap.exists) throw new HttpError(404, 'Message not found');
    const uid = snap.get('uid');
    if (typeof uid === 'string' && uid) await db.collection('accounts').doc(uid).collection('threads').doc(ref.id).delete();
    await ref.delete();
    return { ok: true };
  }));
  router.post('/api/admin/media/upload-url', handle(req => videoUploadUrl({
    slot: str(req.body.slot, 20), contentType: str(req.body.contentType, 100), size: Number(req.body.size), origin: req.get('origin'),
  })));
  router.post('/api/admin/media/video', handle(req => processVideo({
    slot: str(req.body.slot, 20), path: req.body.path, productId: str(req.body.productId, 100), width: str(req.body.width, 20) || null, by: req.admin.email || req.admin.uid,
  })));
  router.post('/api/admin/media/reset', handle(req => resetVideo(str(req.body.slot, 20))));
  router.use(adminReturnRoutes(handle));
  router.use(adminMarketingRoutes(handle));
  router.use(adminManualOrderRoutes(handle));
  router.get('/api/admin/promos', handle(listPromos));
  router.post('/api/admin/promos', handle(createPromo));
  router.post('/api/admin/promos/:id/active', handle(setPromoActive));
  router.post('/api/admin/promos/:id/edit', handle(editPromo));
  router.get('/api/admin/status', handle(systemStatus));
  // Temporary: the product merge and cost import (server/migrate-variants.js). The
  // spreadsheet rows come in the body, so these take a bigger body than the rest.
  router.get('/api/admin/migrations', handle(() => listMigrations()));
  router.post('/api/admin/migrations/variants/preview', handle(req => previewMigration(req.body || {})));
  router.post('/api/admin/migrations/variants/apply', handle(req => applyMigration(req.body || {}, req.admin.email || req.admin.uid)));
  router.post('/api/admin/migrations/:id/undo', handle(req => undoMigration(str(req.params.id, 100), req.admin.email || req.admin.uid)));
  return router;
}
