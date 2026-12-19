// Manual orders (server/manual-orders.js) against the Firestore emulator, with
// Stripe faked in memory: `npm run test:manual`.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
delete process.env.RESEND_API_KEY;

const { db, stripe } = await import('../server/services.js');
const { quoteManual, tagOrderSources, markStripePaid, adminManualOrderRoutes } = await import('../server/manual-orders.js');
const { Timestamp } = await import('firebase-admin/firestore');

// A tiny Stripe: coupons, promotion codes and Checkout Sessions.
let sessions, coupons, n;
stripe.coupons.create = async p => { const c = { id: `co_${++n}`, ...p }; coupons.set(c.id, c); return c; };
stripe.promotionCodes.retrieve = async id => ({ id, times_redeemed: 0 });
stripe.checkout.sessions.create = async p => { const s = { id: `cs_test_${++n}`, url: `https://checkout.stripe.test/${n}`, status: 'open', payment_status: 'unpaid', livemode: false, ...p }; sessions.set(s.id, s); return s; };
stripe.checkout.sessions.retrieve = async id => sessions.get(id);
stripe.checkout.sessions.expire = async id => { sessions.get(id).status = 'expired'; return sessions.get(id); };

// Calls a route the way server/admin.js does, as a signed-in admin.
const router = adminManualOrderRoutes(fn => async (req, res) => {
  try { res.json(await fn(req)); } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
async function call(path, body) {
  const layer = router.stack.find(l => l.route && l.route.path === path.replace(/\/orders\/[^/]+\//, '/orders/:id/'));
  const id = (path.match(/\/orders\/([^/]+)\//) || [])[1];
  const req = { body, params: { id }, admin: { email: 'admin@axia.test' }, protocol: 'http', get: h => (h === 'host' ? 'localhost:5050' : undefined) };
  let out;
  const res = { status(c) { this.code = c; return this; }, json(v) { out = { code: this.code || 200, ...v }; } };
  await layer.route.stack[0].handle(req, res);
  return out;
}

const chain = { id: 'chain', name: 'Test Chain', cat: 'chain', width: '4mm', variants: [{ length: '20"', priceAUD: 500 }, { length: '22"', priceAUD: 550 }], col: ['Silver'] };

beforeEach(async () => {
  sessions = new Map(); coupons = new Map(); n = 0;
  for (const c of await db.listCollections()) await db.recursiveDelete(c);
  await db.doc('products/chain').set(chain);
  await db.doc('promoCodes/promo_1').set({ code: 'FREE15', percentOff: 15, active: true, maxRedemptions: null, expiresAt: null, stripe: { promotionCodeId: 'promo_1' }, createdAt: Timestamp.now() });
});

test('quotes like checkout: promotions, promo code % off the pieces, shipping on top', async () => {
  await db.doc('site/promotions').set({ items: [{ id: 'sale', name: 'Sale', on: true, pct: 10, scope: 'all', allowPromos: true }] });
  const q = await quoteManual({ items: [{ id: 'chain', length: '22"', q: 2 }], promoCode: 'free15', shipping: { method: 'express' } });
  assert.equal(q.lines[0].priceAUD, 495); // 550 less 10%, to the dollar
  assert.equal(q.lines[0].listPriceAUD, 550);
  assert.equal(q.subtotalAUD, 990);
  assert.equal(q.discountAUD, 148.5);
  assert.equal(q.shippingAUD, 25);
  assert.equal(q.totalAUD, 866.5);
  assert.equal(q.promoError, '');
});

test('custom line price, line discounts and an order discount', async () => {
  await db.doc('site/promotions').set({ items: [{ id: 'sale', name: '30', on: true, pct: 30, scope: 'all', allowPromos: true }] });
  const q = await quoteManual({
    items: [
      { id: 'chain', length: '20"', q: 2, priceAUD: 400 },               // custom price: no promotion on top
      { id: 'chain', length: '22"', discount: { type: 'amount', value: 35 } }, // 550 less 30% = 385, less A$35
      { id: 'chain', length: '20"', discount: { type: 'pct', value: 10 } },    // 350 less 10%
    ],
    promoCode: 'FREE15', discount: { type: 'amount', value: 50 },
  });
  assert.equal(q.lines[0].priceAUD, 400);
  assert.equal(q.lines[0].customPrice, true);
  assert.equal(q.lines[0].promo, null);
  assert.equal(q.lines[0].listPriceAUD, 500);
  assert.equal(q.lines[1].priceAUD, 350);
  assert.equal(q.lines[1].listPriceAUD, 550);
  assert.deepEqual(q.lines[1].lineDiscount, { type: 'amount', value: 35, amountAUD: 35 });
  assert.equal(q.lines[2].priceAUD, 315);
  assert.equal(q.subtotalAUD, 1465);
  assert.equal(q.promoDiscountAUD, 219.75);
  assert.deepEqual(q.orderDiscount, { type: 'amount', value: 50, amountAUD: 50 });
  assert.equal(q.discountAUD, 269.75);
  assert.equal(q.totalAUD, 1195.25);
  assert.equal(q.gift, null); // no gift product in this test
});

test('a promotion that refuses promo codes blocks the code, as checkout does', async () => {
  await db.doc('site/promotions').set({ items: [{ id: 'sale', name: 'Big Sale', on: true, pct: 20, scope: 'all', allowPromos: false }] });
  const q = await quoteManual({ items: [{ id: 'chain', length: '20"' }], promoCode: 'FREE15' });
  assert.match(q.promoError, /Big Sale/);
  assert.equal(q.discountAUD, 0);
});

test('manual payment, paid: saved as a paid manual order with a customer record, no emails when off', async () => {
  const r = await call('/api/admin/manual-orders', {
    customer: { name: 'Sam Buyer', email: 'Sam@Example.com', phone: '0400' }, items: [{ id: 'chain', length: '20"' }],
    shipping: { method: 'pickup' }, payment: { method: 'manual', paid: true, via: 'Cash' }, sendEmails: false,
  });
  assert.equal(r.code, 200, r.error);
  const o = (await db.doc(`orders/${r.id}`).get()).data();
  assert.equal(o.source, 'manual');
  assert.equal(o.status, 'paid');
  assert.equal(o.payment.status, 'paid');
  assert.equal(o.payment.via, 'Cash');
  assert.equal(o.emailsOff, true);
  assert.equal(o.orderNumber, r.id.slice(-6).toUpperCase());
  assert.equal(o.customer.email, 'sam@example.com');
  assert.equal(o.totalAUD, 500);
  assert.deepEqual(o.emails, []);
  assert.ok((await db.doc('customers/sam@example.com').get()).get('orderIds').includes(r.id));
});

test('Stripe link: a Checkout page for the exact total, then the webhook marks it paid', async () => {
  const r = await call('/api/admin/manual-orders', {
    customer: { name: 'Lee' }, items: [{ id: 'chain', length: '22"' }], promoCode: 'FREE15',
    shipping: { method: 'express' }, payment: { method: 'stripe' },
  });
  assert.equal(r.code, 200, r.error);
  assert.ok(r.link && r.link.url);
  const s = sessions.get([...sessions.keys()][0]);
  assert.equal(s.metadata.manualOrderId, r.id);
  // 550 + 25 shipping, less 15% of the 550 as a one-off amount-off coupon
  assert.deepEqual(s.line_items.map(l => l.price_data.unit_amount), [55000, 2500]);
  assert.equal(coupons.get(s.discounts[0].coupon).amount_off, 8250);
  let o = (await db.doc(`orders/${r.id}`).get()).data();
  assert.equal(o.status, 'pending');
  assert.equal(o.payment.method, 'stripe');
  assert.equal(o.payment.status, 'unpaid');

  // A new link closes the old one.
  const again = await call(`/api/admin/orders/${r.id}/payment-link`, {});
  assert.equal(again.code, 200, again.error);
  assert.equal(s.status, 'expired');

  const paid = [...sessions.values()][1];
  Object.assign(paid, { status: 'complete', payment_status: 'paid', payment_intent: 'pi_123' });
  await markStripePaid(paid.id, 'http://localhost:5050');
  await markStripePaid(paid.id, 'http://localhost:5050'); // Stripe retries are harmless
  o = (await db.doc(`orders/${r.id}`).get()).data();
  assert.equal(o.status, 'paid');
  assert.equal(o.payment.status, 'paid');
  assert.equal(o.payment.via, 'Stripe');
  assert.equal(o.stripe.paymentIntent, 'pi_123');
  assert.equal(o.statusHistory.filter(h => h.status === 'paid').length, 1);
});

test('mark paid by hand and back again', async () => {
  const r = await call('/api/admin/manual-orders', { customer: { name: 'Kim' }, items: [{ id: 'chain', length: '20"' }], payment: { method: 'manual', paid: false } });
  assert.equal((await db.doc(`orders/${r.id}`).get()).get('status'), 'pending');
  assert.equal((await call(`/api/admin/orders/${r.id}/payment`, { status: 'paid', via: 'Bank transfer', reference: 'ref 1' })).code, 200);
  let o = (await db.doc(`orders/${r.id}`).get()).data();
  assert.equal(o.status, 'paid');
  assert.equal(o.payment.via, 'Bank transfer');
  assert.equal((await call(`/api/admin/orders/${r.id}/payment`, { status: 'paid', via: 'Cash' })).code, 409);
  assert.equal((await call(`/api/admin/orders/${r.id}/payment`, { status: 'unpaid' })).code, 200);
  o = (await db.doc(`orders/${r.id}`).get()).data();
  assert.equal(o.status, 'pending');
  assert.equal(o.payment.status, 'unpaid');
});

test('existing orders are tagged online, with their payment status', async () => {
  await db.doc('orders/cs_test_a').set({ status: 'shipped' });
  await db.doc('orders/cs_test_b').set({ status: 'refunded' });
  await db.doc('orders/cs_test_c').set({ status: 'pending' });
  await db.doc('orders/manual_x').set({ status: 'paid', source: 'manual', payment: { method: 'manual', status: 'paid' } });
  assert.equal(await tagOrderSources(), 3);
  const get = async id => (await db.doc(`orders/${id}`).get()).data();
  assert.deepEqual(await get('cs_test_a'), { status: 'shipped', source: 'online', payment: { method: 'stripe', status: 'paid' } });
  assert.equal((await get('cs_test_b')).payment.status, 'refunded');
  assert.equal((await get('cs_test_c')).payment.status, 'unpaid');
  assert.equal((await get('manual_x')).source, 'manual');
  assert.equal(await tagOrderSources(), 0); // once each
});
