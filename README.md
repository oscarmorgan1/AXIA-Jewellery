# AXIA Jewellery

The storefront is the static site in this folder (HTML/CSS/vanilla JS). Products now come from **Cloud Firestore** and are managed in the **admin portal** (React + TypeScript, Vite) at `/admin`. Everything is served by a small Node server (`server/`) on **Firebase App Hosting** in the `axia-jewellery` project, which also runs Stripe checkout and sends order emails through Resend. App Hosting is connected to GitHub, so merging to `main` deploys.

```
index.html, store.html, ...     storefront pages: / is index.html (the brand homepage), /store the store, /waitlist the sign-up page
assets/js/catalogue.js          loads products from Firestore, then runs page scripts
assets/data/products.js         offline fallback: the public view (Coming soon pieces as teasers)
private/catalogue.json          full catalogue, the seed source (git-ignored, written by export:products)
admin-portal/                   admin portal source (React + TS), builds to /admin
server/                         web server: serves the site, Stripe checkout + webhook, Resend emails
apphosting.yaml                 App Hosting settings and the secrets it reads
scripts/                        seed, grant admin, export catalogue (Firebase Admin SDK)
firebase.json                   hosting + emulators config
firestore.rules, storage.rules  security rules
```

## Run it locally

Needs Node 20+ and Java 17+ (for the Firebase emulators).

```bash
npm install          # also installs admin-portal/
npm run dev          # emulators + seed + admin portal dev server
```

To try checkout locally as well, put test keys in a git-ignored `.env` (`STRIPE_SECRET_KEY=sk_test_...`, plus `RESEND_API_KEY` and `ORDER_EMAIL_FROM` if you want emails) and run `npm run serve` alongside the emulators: the site and API are then at http://localhost:5050. Forward webhooks with the Stripe CLI: `stripe listen --forward-to localhost:5050/api/stripe/webhook`, and put the `whsec_...` it prints in `.env` as `STRIPE_WEBHOOK_SECRET`.

Then open:

| What | URL |
| --- | --- |
| Admin portal (hot reload) | http://127.0.0.1:5173/admin/ |
| Storefront (served like production) | http://127.0.0.1:5000/ |
| Emulator UI (data, users, files) | http://127.0.0.1:4000/ |

Local admin login: `admin@axia.test` / `axia-admin-123` (emulator only).

Seeding loads factory costs from `private/AXIA-backend-data.json` if it exists. Put your copy there (the folder is git-ignored) or pass `npm run seed -- --private /path/to/file.json`. Emulator data resets when you stop `npm run dev`.

On localhost the storefront reads the emulator. Add `?catalogue=live` to read production, or `?catalogue=static` to use the bundled file.

## Photos

Pages show web-sized WebP copies of the photos in `assets/img` (600px and 1200px wide, next to each original as `1-600.webp` and `1-1200.webp`). After adding or replacing a photo, run `npm run images` to make its copies, then commit them. A photo without copies still shows: the server falls back to the original.

## Data model

| Collection | Who can read | Who can write | Holds |
| --- | --- | --- | --- |
| `products/{id}` | admins | admins | The catalogue. Browsers get the public view from `GET /api/catalogue` (live pieces in full, Coming soon pieces as teasers with no prices or description), same fields as `products.js`, plus `sort`, `archived`, `updatedAt`. `coll` lists the collection slugs it belongs to. `cat` is the type: chain, bracelet, pendant, necklace, ring, earrings or any word typed under Type > New type; the storefront names sizes to suit (`AXIA_TYPE` in `catalogue.js`: rings say "Ring size"). `art: 'none'` means no placeholder drawing. Sizes live in `widths: [{width, hidden, images, variants: [{length, priceAUD}]}]`: every width × length has its own price, and a `hidden` width shows as Coming soon. A set has `set: {components: [{productId, width, length}], sharedWidth, pricing}` (a null width or length means the buyer picks; pricing is a fixed price, pieces less an amount, or pieces less a percentage). A product merged into another keeps its document with `archived: true` and `mergedInto: {id, width}`, so old orders, bags and links (302 to the new page) still work |
| `collections/{slug}` | admins (visitors via `/api/catalogue`) | admins | Reusable groups of products, the shop's categories (Cuban, Tennis, Rings, ...). `showInShop` ones become the Shop All tabs, in `sort` order, and ones other than the original four are added to the menu and footer Shop links (`axia.js`). They can be created from the product editor too |
| `site/shop` | admins (visitors via `/api/catalogue`) | admins | The Open shop switch (`open: true/false`), under Website in the portal. Missing or false means closed: buttons say "Reserve your spot" and the server refuses checkout |
| `site/countdown` | admins (visitors via `/api/catalogue`) | admins | The launch countdown (timer, text or hidden), edited under Website in the portal. Without it the site shows "Dropping soon" |
| `site/promotions` | admins (visitors via `/api/catalogue`, only the ones running) | admins | Promotions, edited under **Promotions**: `items: [{ id, name, on, pct (1-90), scope: all/collections/products, collections, productIds, maxPriceAUD, startsAt, endsAt, allowPromos, banner: { show, strip, style: theme/photo, theme, image, eyebrow, headline, text, ctaLabel, ctaHref, showCountdown } }]`. Prices in `products/` are never changed: the storefront (`AXIA_SALE` in `catalogue.js`) and checkout (`server/promotions.js`) take the biggest running promotion covering each piece off its current price, to the whole dollar, so editing a price moves its sale price too. A promotion stops on its own at `endsAt`. The home page shows its banner and countdown, shop pages a slim bar. Orders keep `listPriceAUD` and `promotion` per line, and `promotions` and `storeDiscountPct` (the biggest %) on the order |
| `site/discount` | admins (visitors via `/api/catalogue`, only while it runs) | admins | The older single store discount: `on`, `pct`, `endsAt`, `allowPromos`. Still honoured as an "every piece" promotion with no banner; **Promotions** offers to move it in |
| `site/giveaway` | admins (visitors via `/api/catalogue`) | admins | When the AXIA Giveaway closes (Website > Giveaway): `endsAt`, `show`, `label`, `endedText`. Counted down on the First Drop (giveaway) page and the home page; once it closes the "closed" text shows and the mobile "Enter to win" bar goes |
| `site/media` | admins (visitors via `/api/catalogue`) | the server | The site film uploaded under Website > Site film (`store`, used on the homepage, waitlist and store pages; an older `landing` entry is only used if `store` is empty), with 1080p and 720p MP4 links, a poster and sizes. A missing slot uses the built-in film in `assets/video/` |
| `visits/{day}_{id}` | admins | server only (`POST /api/visit`, rate limited) | Anonymous unique visitors: one entry per browser per day (Sydney time) with landing page, referring site and device. Shown on the dashboard. Admins who have signed in to the portal aren't counted |
| `signups/{id}` | admins | server only (`POST /api/signup`, rate limited) | Waitlist registrations from the landing and First Drop pages. Shown under Customers |
| `messages/{id}` | admins | server only (`POST /api/message`, rate limited) | Support page contact form. Shown in the Inbox |
| `productCosts/{id}` | admins | admins | Factory cost, quoted size, notes, and `variants["width\|length"]` with each size's own cost. **Private** Margins shows each piece at its sale price while a promotion runs, and has a price simulator (nothing it tries is saved). An order's margin (on its page) is worked out from what was paid: each line's `priceAUD` is already after its promotion, and the promo code's `discountAUD` is shared across the lines by value; a free gift adds its cost |
| `internal/costAssumptions` | admins | admins | Payment fee, packaging, returns reserve, GST, freight per piece (US$) and the USD rate |
| `migrations/{id}` | nobody | server only (`/api/admin/migrations`) | Runs of the temporary catalogue migration (Settings > Catalogue migration): what changed and a copy of every document before, for Undo |
| `internal/firstDropPlan` | admins | admins | Internal unit plan |
| `orders/{id}` | admins | admins | Online orders keyed by Stripe Checkout session id, and manual orders keyed `manual_…` (see "Manual orders" below). Written by the webhook and the admin API with the Admin SDK. Holds each line's engraving, the promo code used, `source` (`online` or `manual`), `payment` (`method`: stripe or manual, `status`: paid, unpaid or refunded, `via`, `reference`, `paidAt`, and a manual order's Stripe `link`), `emailsOff`, `statusHistory`, and `emails` (every customer email with its Resend ID) |
| `pieces/{key}` | admins | admins | The piece registry: one physical piece per serial (key = serial in capitals, letters and digits only), with its product, supplier, supplier order date, the order line it fills and its shipped date (set when the order is marked Shipped). The public `/genuine` check goes through `GET /api/genuine`, which returns only the product name and the customer's purchase date (the order's date), and only for a piece in a paid order that wasn't cancelled or refunded; anything else is a 404. Rate limited |
| `suppliers/{id}` | admins | admins | Manufacturers and suppliers (name, contact, usual lead time, notes), picked when adding a piece. A piece also keeps the supplier's order number, the date it was ordered from them and `receivedOn` (null while it's still being made) |
| `returns/{id}` | admins | server only (`/api/admin/returns`, `/api/account/returns`) | Returns of shipped pieces: the order, the units coming back (order line and registry serial), reason, step, return label, refund and history. See "Returns" below |
| `customers/{email}` | nobody | nobody | One record per buyer, keyed by lower-cased email: latest name, phone and address, order ids, first and last order dates, and private notes. Created or updated by the webhook on every order; the portal reads it through `/api/admin/customers`, which also creates records for older orders |
| `accounts/{uid}` (+ subfolders) | that signed-in customer, admins | server only (`/api/account/*`) | A customer's portal account at `/portal`: name, phone, address, `marketing.email`. Customer-safe copies of their orders, pieces and support conversations live here, so the private collections stay admin-only. Linked from `customers/{email}` (`uid`, `account.status`: invited or active) |
| `accountInvites/{hash}` | nobody | nobody | "Claim your AXIA account" links while they're waiting, keyed by the SHA-256 of the emailed token: email, order, 30-day expiry. Server only. Once the account exists they're deleted, and what the invite was for (order or transfer, sent, claimed and how) is kept on `accounts/{uid}.invite` and `customers/{email}.account.invite`, shown on the customer's page in admin |
| `adminSignInCodes/{uid}` | nobody | nobody | The admin's current sign-in code, hashed, with its expiry and attempt count. Server only (`/api/auth/code/*`) |
| `promoCodes/{id}` | nobody | nobody | Promo codes, keyed by the first Stripe promotion code id. Only the server reads and writes them (portal goes through `/api/admin/promos`). Stripe can't change a code's text, discount, limit or end date, so editing one of those turns the old Stripe code off and makes a new one under the same record (`stripe.previousPromotionCodeIds`, `previousCodes`, `redeemedBefore` keep old orders and uses counted) |

"Admin" means a Firebase Auth user with the custom claim `admin: true` whose current sign-in has passed the emailed code (see "Admin sign-in codes" below). The rules also refuse any cost or economics field on a public product.

### Admin sign-in codes (email 2FA)

After the password or Google step, the portal emails a 6-digit code to the admin's account address (through Resend, from `ORDER_EMAIL_FROM`) and opens only once it's entered. A code works for 10 minutes and 5 tries; a new one can be sent every 45 seconds, up to 6 an hour. Each verified sign-in is remembered on that device until you log off, so you enter a code once per new sign-in, not on every visit.

This is enforced on the server side, not only in the portal: `POST /api/auth/code/verify` adds the sign-in's `auth_time` to the user's `mfa` custom claim, and the Firestore rules, Storage rules and `/api/admin/*` all refuse an admin token whose `auth_time` isn't in that list. Codes are stored hashed in `adminSignInCodes/{uid}`, which only the server can read. Locally with no Resend key, `npm run serve` prints the code in its terminal instead of emailing it.

### Admin on the home screen (PWA)

The portal can be installed like an app. On iPhone or iPad open `/admin` in Safari, tap Share, then **Add to Home Screen**; on Android Chrome use the menu's **Install app** (desktop Chrome shows an install icon in the address bar). It opens full screen at `/admin` with the AXIA icon.

The files are in `admin-portal/public/` (manifest, `sw.js`, `offline.html`, icons; regenerate the icons with `node scripts/admin-icons.mjs`). The service worker is scoped to `/admin/` so the storefront is untouched, and it caches nothing from the signed-in portal: no pages, API responses, Firestore data or images. The only stored file is the "You're offline" page shown when a page load fails with no connection.

The raw `AXIA-backend-data.json` must never be committed or deployed: `.gitignore` and the Hosting `ignore` list both exclude it.

### App Check

App Check (reCAPTCHA Enterprise, `admin-portal/src/appCheck.ts`) proves Firebase requests come from this site. No storefront page talks to Firestore or the Storage API: products, collections and site settings come from the server (`/api/catalogue`, Admin SDK, which App Check doesn't gate), and photos and videos load from download URLs that carry their own token. So enforcement only touches the two portals, whose visitors already need App Check to sign in once Authentication is enforced.

To enforce, in Firebase console > App Check > APIs:

1. **Authentication**, then **Cloud Firestore**: the portals keep working; requests from scripts using the public API key are refused.
2. **Cloud Storage**: about 15 minutes later, run `npm run check:media` (a plain, token-free request to every Storage URL the storefront uses, like a shopper's browser makes). Every line should pass. If one fails, unenforce Storage and the site recovers within minutes.

Locally, the emulators ignore App Check. A local build pointed at production needs a debug token (see `appCheck.ts`).

## Going live (one time)

1. In the [Firebase console](https://console.firebase.google.com/project/axia-jewellery):
   - **Firestore Database**: create it in production mode (`australia-southeast1` is closest to your customers).
   - **Authentication**: enable *Email/Password* (and *Google* if you want the Google button).
   - **Storage**: create the default bucket (needs the Blaze plan) so photo uploads work.
2. Sign in and deploy the rules first:
   ```bash
   npx firebase login
   npx firebase deploy --only firestore:rules,storage --project axia-jewellery
   ```
3. Load the catalogue and private costs into production (needs Google credentials:
   `gcloud auth application-default login`, or `GOOGLE_APPLICATION_CREDENTIALS` pointing at a service-account key kept outside the repo):
   ```bash
   npm run seed -- --prod --private /path/to/AXIA-backend-data.json
   ```
4. Create your admin account (or, if you already signed in with Google, drop `--create`):
   ```bash
   npm run set-admin -- you@example.com --create 'a-strong-password' --prod
   ```
5. The site and portal deploy through App Hosting when you merge to `main`. Rules still deploy from your machine:
   ```bash
   npx firebase deploy --only firestore:rules,storage --project axia-jewellery
   ```

### Upgrading a database seeded before collections existed

```bash
npx firebase deploy --only firestore:rules --project axia-jewellery
npm run migrate:collections -- --prod   # adds starter collections, never overwrites your edits
```

Any change to `firestore.rules` (for example the `site` rule that the Website countdown needs) only takes effect after `npx firebase deploy --only firestore:rules`. App Hosting deploys the site, not the rules.

The server uses clean URLs (`/collection` rather than `/collection.html`; old `.html` links redirect). Pages, scripts and styles are served with `Cache-Control: no-cache`, so visitors get a new deploy on their next page load. Only the root pages, `assets/` and `admin/` are ever served.

Before later deploys, refresh the offline fallback so it matches Firestore: `npm run export:products -- --prod` (it also writes the full catalogue to `private/catalogue.json` for seeding, which never goes in git).

## Payments and email

Checkout only works while the shop is open: **Settings > Shop > Open shop** in the portal. The server checks the same switch before creating any payment, so closing it stops checkout immediately.

Checkout uses **Stripe Checkout** (Stripe's hosted payment page). `checkout.html` shows the bag, then `POST /api/checkout` prices every piece from Firestore. The browser only sends which piece, width, length, colour, engraving and quantity; any price it sends is ignored and sends the buyer to Stripe, which collects the address, shipping choice (free standard or A$25 express), discount code and card. Stripe then calls `POST /api/stripe/webhook`, which writes the order to `orders/` (shown in the portal) and emails a confirmation through **Resend**. Refunds made in the Stripe dashboard mark the order Refunded.

Discount codes are Stripe **promotion codes**: create them in the Stripe dashboard under Product catalogue > Coupons (for example `FREE15` for 15% off). The old codes written into the checkout page are gone.

### Secrets

Set these once in App Hosting (Cloud Secret Manager). **Create all three before merging the change that adds them to `apphosting.yaml`, or the rollout fails.** Each command asks for the value and offers to grant your backend access; say yes.

```bash
npx firebase apphosting:secrets:set stripe-secret-key --project axia-jewellery      # sk_test_... (sk_live_... at cutover)
npx firebase apphosting:secrets:set stripe-webhook-secret --project axia-jewellery  # whsec_... from the webhook endpoint below
npx firebase apphosting:secrets:set resend-api-key --project axia-jewellery         # re_...
npx firebase apphosting:secrets:set resend-webhook-secret --project axia-jewellery  # whsec_... from Resend > Webhooks (Marketing results)
```

If you created a secret without granting access: `npx firebase apphosting:secrets:grantaccess <name> --backend <backend-id> --project axia-jewellery`.

### Stripe webhook

In Stripe (test mode first): Developers > Webhooks > Add endpoint, URL `https://<your App Hosting URL>/api/stripe/webhook` (the `...hosted.app` address on the App Hosting dashboard, or the custom domain once it's connected), with these events:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `charge.refunded`

Copy its signing secret (`whsec_...`) into `stripe-webhook-secret`.

### Resend

Verify the sending domain in Resend (Domains > Add domain, then add the DNS records it shows). The sender and reply-to addresses are plain settings in `apphosting.yaml` (`ORDER_EMAIL_FROM`, `ORDER_EMAIL_REPLY_TO`).

### Order status and customer emails

Open an order in the portal to see everything about it and change its status: New, In progress, Shipped (with carrier, tracking number and link), Fulfilled or Cancelled. The portal shows exactly which email will go to which address and asks you to confirm before anything is saved. Changes go through `POST /api/admin/orders/:id/status`, which needs the signed-in admin's Firebase ID token. Each email sent (confirmation and status updates) is logged on the order with its Resend ID. Cancelling doesn't refund; do that in Stripe, which then marks the order Refunded.

### Manual orders

**Orders > New order** makes an order for someone who isn't buying online (in person, by phone or message). Pick an existing customer or add a new one (the email is optional), choose the pieces, sizes, colours and engraving (each line can have its own price, which replaces the catalogue and promotion price, and a % or A$ discount), an optional % or A$ discount off the whole order (after any promo code), the shipping (checkout's choices, or Collected in person) and a promo code. `POST /api/admin/manual-orders/quote` prices it with the same code as checkout (`priceCart` in `server/pricing.js`), so running promotions, sets, the free gift over A$999 and promo code rules (a promotion that refuses codes, switched off, ended, use limit) all work exactly as online. The order is saved in `orders/` with `source: 'manual'` and the same fields as an online one, so it shows everywhere orders do (dashboard, customers, margins, pieces, returns, the customer portal).

Payment is either:

- **Stripe payment link:** the server makes a Stripe Checkout page for the order's exact total (its lines at the order's prices, shipping as a line, the promo discount as a one-off amount-off coupon), open for about 24 hours, and emails the customer a "Pay for your AXIA order" link. When they pay, the webhook (`checkout.session.completed`, `metadata.manualOrderId`) marks the order paid and sends the confirmation and account invite like an online order. The order page shows the link to copy and can make a new one (which closes the old one).
- **Manual payment:** recorded as paid (cash, bank transfer, card in person, other, with an optional reference) or not paid yet. **Mark paid** and **Mark not paid** on the order page change it later.

Unpaid orders show as Awaiting payment, and their status can still be moved on. **Don't send any emails** (or no email address) sends nothing automatic for the order (no confirmation, payment link or invite), and status changes on it default to no email. An order date can be set for orders recorded after the fact.

Existing orders without a `source` are tagged `online`, with their payment status, when the server starts (`tagOrderSources()` in `server/manual-orders.js`). Tests: `npm run test:manual` (Firestore emulator, Stripe faked).

### Customers and search

Every order creates or updates a customer record. Customers in the portal joins those records with orders, waitlist sign-ups and Inbox messages by email, so each person has one page with their open orders, order history, total spent, pieces bought, codes used, sign-ups, messages and private notes. The header search (Ctrl K) covers orders (number, name, email, phone, engraving, tracking, code), customers, products, collections, promo codes and messages.

### Welcome email

Sign-ups from the landing and First Drop pages go through `POST /api/signup`, which saves them to `signups/` and emails a one-time welcome with the first-order code (`FREE15`, 15% off; change with the `WELCOME_CODE` and `WELCOME_PERCENT_OFF` variables). The email's Resend ID is logged on the sign-up (`welcomeEmail`) and the customer record, and shows in the customer's activity. Create the code itself under Promo codes so it works at checkout; the Promo codes page warns while it's missing. If the server can't be reached, the forms fall back to saving straight to Firestore, without the email.

Links in every email point at `https://axiajewellery.com` (override with `EMAIL_LINK_URL`), never the temporary App Hosting address.

### Unsubscribe

Every email has an Unsubscribe link at the bottom and the one-click `List-Unsubscribe` header that Gmail and Apple Mail show. The link opens `/unsubscribe`, which asks the person to confirm (so link scanners can't unsubscribe anyone) and has a Resubscribe option. Unsubscribing marks their customer record `unsubscribed` and turns off email consent on their waitlist sign-ups; the portal shows them as Unsubscribed. Order emails and your replies still reach them. Signing up again with the email box ticked puts them back on the list. Links are signed with a random key the server creates in `serverConfig/unsubscribe` (server-only), or `UNSUBSCRIBE_SECRET` if set.

### Marketing emails

**Marketing** in the portal emails the waitlist in the AXIA layout (dark header, big photo, optional countdown figure, message, button, a grid of pieces with photos and from prices) and shows how each send did. Start from a template ("Drop is live in 48 hours", which takes its date from the Website countdown, "Store is live", or Blank), edit it beside a live preview, send yourself a test (marked [Test], only to the address you type), then **Review and send** (type SEND to confirm). Drafts save as you go. `{{first_name}}` in the text becomes each person's first name.

Who gets it: waitlist sign-ups who ticked the email box, or "Everyone subscribed" (also portal accounts with news and offers on). Anyone marked `unsubscribed` is left out when the list is made and checked again before each batch goes, so unsubscribing mid-send still counts. Every email has its own unsubscribe link and the one-click `List-Unsubscribe` header, and a spam complaint unsubscribes the person automatically. Sends go through Resend's batch API, 100 at a time with idempotency keys, in steps the portal drives (closing the tab pauses it; **Continue sending** picks it up). Sender is `MARKETING_EMAIL_FROM` if set, otherwise `ORDER_EMAIL_FROM`.

Results: **Connect Resend** on the Marketing page adds a webhook in Resend (`/api/resend/webhook`, events delivered, opened, clicked, bounced, complained) and turns on open and click tracking for the sending domain; the signing secret is kept in `serverConfig/resendWebhook` (server only). It needs a full-access Resend key; with a sending-only key, follow the manual steps shown there and paste the signing secret (or set `RESEND_WEBHOOK_SECRET`). Without the webhook, **Check Resend now** on a sent email reads each email's latest state from Resend's email list. Each send shows sent, delivered, opened, clicked, bounces, spam complaints, the links clicked and every person's status, and is logged on the customer's activity.

Stored server-only (no rules change needed, the catch-all already denies browsers): `campaigns/{id}` with `recipients/{email}`, `campaignEmails/{resendId}` (for the webhook), `resendEvents/{id}` (so Resend's retries count once). Erasing a customer also removes them from campaign results. Email photos live in `assets/img/email/`.

### Replies and messages

Reply to an Inbox inquiry, or message a customer from their page or from an order, without leaving the portal. You see exactly what will be sent before it goes. Emails go through Resend (`POST /api/admin/messages/send`) in the AXIA layout, and replies to them land at `ORDER_EMAIL_REPLY_TO`. Each one is logged with its Resend ID on the inquiry (`replies`), on the order if it's about one, and on the customer record. Inquiries link the order they mention, whatever the format (`#XYZQWE`, `axia-xyzqwe`, `xyz qwe`), plus any other orders from the same email.

Each new paid order emails `ORDER_ALERT_TO` (the `order-alert-to` App Hosting secret, comma-separated) with the order number, customer, pieces, total, shipping address and a link to the order in the admin portal. Reply-To is the customer. It's sent once per order (`teamAlertedAt` on the order, plus a Resend idempotency key), test-mode orders say so in the subject, and a failed alert is logged but never fails the Stripe webhook.

Each new support-page inquiry also emails `INQUIRY_ALERT_TO` (the `inquiry-alert-to` App Hosting secret, comma-separated for more than one). The alert's Reply-To is the customer, so replying from your mail app answers them directly; replying from the Inbox logs it on their record. The address stays in server config and is never sent to the browser, and a failed alert never stops the message being saved.

### Site film and product videos

One site film plays on the homepage, the waitlist page and the store page; swap it under Website > Site film. Product videos are uploaded on each product's page (Video card). Either way the portal uploads the original straight to Cloud Storage (`media/uploads/`, through a one-off upload session from `POST /api/admin/media/upload-url`), then `POST /api/admin/media/video` converts it with ffmpeg (the `ffmpeg-static` package). ffmpeg reads the original through a short-lived local server that streams it from Storage, so a big phone video never fills the server's memory. The original is deleted afterwards.

- **Site film:** sound removed, cut to 20 seconds, a 1080p and a 720p H.264 MP4 that start playing before they finish downloading, and a poster, in `media/store/`. The links go in `site/media.store`, which the storefront uses for every page's film. "Use original" goes back to the built-in film.
- **Product video:** one 720p MP4 (no sound, up to 30 seconds) and a poster in `products/{id}/`, saved on the product as `video` and `videoPoster`. The product page only loads it when someone taps the video thumbnail.

Pages never download the site film up front: it loads only when it's about to scroll into view, and phones (or data-saver connections) get the 720p one. The App Hosting service account needs read and write access to the Storage bucket (`STORAGE_BUCKET`, default `axia-jewellery.firebasestorage.app`); conversion is why `apphosting.yaml` asks for 2 CPUs and 2 GiB.

### Promo codes

Promo codes are made under Promo codes in the portal. Each one becomes a Stripe coupon (percent off, applied once) plus a promotion code, so customers enter it on the Stripe checkout page. Affiliate codes carry the affiliate's name, and the page totals orders, sales and discount per code and per affiliate from paid orders. Codes made while the test key is in use exist only in Stripe test mode, so recreate them after switching to live keys.

### Going live with payments

At cutover, add a live-mode webhook endpoint in Stripe with the same URL and events, then replace `stripe-secret-key` and `stripe-webhook-secret` with the live values (run the same `secrets:set` commands; they add a new version) and roll out again. Orders record whether they were test or live (`stripe.livemode`).

### Returns

Every return has an end goal, chosen when it's opened (by you or the customer) and switchable until the money or replacement goes out: a **refund**, or an **exchange** for what they asked for instead. The tracker follows it: a refund ends **Payment refunded → Cancelled**, an exchange ends **Replacement sent → Exchanged**. Sending a replacement records its tracking and lets you pick in-stock registry pieces; each joins the order line in place of the returned piece, dated shipped, and appears in the customer's Pieces. Finishing an exchange puts the order back to where it was (it's never cancelled).

A shipped order is cancelled by bringing it back. Picking Cancelled on a shipped or delivered order (or Actions, Start a return) opens a return instead: choose the pieces coming back by serial, the reason, and the return label if it's made. The order shows **In return** while the return is open, and Returns in the sidebar lists every return (with a count of new customer requests). Each return has a tracker: **Return started → Label created → Product received → Payment refunded → Cancelled**. Every step can email the customer, and you see what's sent before it goes.

- **Label created:** carrier, tracking number and an optional link to the label. Return slip prints the packing slip for inside the parcel (return number, serials, the return address from Returns).
- **Payment refunded:** refund the amount in Stripe from the portal (keyed by return, so it never refunds twice), or record a refund already made in the Stripe dashboard. The suggested amount is the whole order for a full return, or the returned lines less their share of any discount.
- **Finish:** a return of everything on the order cancels it; a partial one puts the order back to the status it had. Pieces with a serial leave the order and go back into stock as soon as the return is marked **received** (their portal copy goes and /genuine stops answering for them), ready to sell or send as someone's replacement. The order they went out on, when it shipped, who owned them and the return are kept on the piece (`returns`), and its owner list starts again for the next buyer. The registry shows all of it as the piece's **Piece history**; when an exchange's replacement goes out, the order's history notes which serial replaced which.
- **Decline:** with a note that's emailed; the order goes back to where it was.

Customers start a return from Pieces (Return, on a delivered piece from their own order). They choose refund or exchange (and what they'd like instead). The Return button shows for 30 days from the ship date and the server refuses requests after that; engraved pieces only if faulty. The request alerts `INQUIRY_ALERT_TO`, and they follow it on the order page (`accounts/{uid}/returns/{id}`), print the return slip once the label is ready, or withdraw it while it's still a request. While a return is open its pieces can't be transferred, and Stripe's `charge.refunded` doesn't override the In return status (it records `stripe.refundedAUD`).

## Analytics and privacy

The public storefront runs **Google Analytics 4** (the Firebase project's GA4 property: page views, exits, traffic sources, country and city). It also runs **Microsoft Clarity** (click heatmaps and session recordings), project `zvc3xaq16x`, set as `CLARITY_PROJECT_ID` in apphosting.yaml. Clarity is told about the visitor's choice through its Consent API v2 (analytics granted only after OK, ads storage always denied). To turn it off, remove the variable and take Clarity out of `privacy.html`. Neither runs on `/admin`, `/portal`, `/checkout`, `/unsubscribe` or `/styleguide`, and Clarity is off on `/genuine` because its URL carries the serial.

The **Meta Pixel** (`META_PIXEL_ID`, a plain value in apphosting.yaml) measures Meta ads. It follows the same consent and exclusions, with autoConfig off, and sends PageView plus ViewContent and CustomizeProduct (product page, never the engraving text), Search (search results and `collection?q=`), AddToCart (bag), Lead (waitlist and giveaway sign-ups, no contact details), Contact (support form, topic only), InitiateCheckout and Purchase (`/checkout`, once per order, `eventID` `order-<number>` for dedupe). It runs on `/checkout` but not on `/genuine`, `/unsubscribe` or `/styleguide`; the confirmation step moves Stripe's `session_id` out of the URL into `sessionStorage` before the pixel loads. Pages queue events with `(window.axiaPx = window.axiaPx || []).push([name, params, {eventID}])`, and nothing is sent unless analytics is on.

- `server/analytics.js` reads `GA_MEASUREMENT_ID`, `CLARITY_PROJECT_ID`, `META_PIXEL_ID` and `ANALYTICS_CONSENT` (apphosting.yaml) and adds one `<script src="/assets/js/analytics.js">` to each storefront page. A tool with no ID stays off.
- Only those pages' CSP gets the GA4, Clarity and Meta hosts (`GA_HOSTS`, `CLARITY_HOSTS`, `META_HOSTS` in `server/csp.js`). Every other response keeps the tight policy.
- `assets/js/analytics.js` shows a small notice on the first visit. With `ANALYTICS_CONSENT=notice` (the default) both tools run unless the visitor declines; `opt-in` waits for OK. The choice lives in `localStorage.axia_consent` and can be changed from the privacy page. Admins (`axia_no_track`), bots and browsers sending Global Privacy Control are never tracked.
- Clarity masks every form, input and `[data-private]` element. GA4 only sees the `id`, `cat` and campaign (`utm_*`, `gclid`, `fbclid`) query parameters, with Google signals and ad personalisation off.

The privacy policy is `privacy.html` (`/privacy`), linked from every footer, the waitlist forms and the portal sign-in screens. **Update it when the site starts collecting something new** (a new form field, collection or provider).

## Customer portal (/portal)

Customers get an account at `/portal` (source in `admin-portal/portal/`, built to `/portal` by `npm run build`; it shares the admin's sign-in design and styles but none of its code). When an order is paid and that email has no account yet, the webhook sends a separate "Claim your AXIA account" email with a link to `/portal/claim?t=…` (works for 30 days; an expired link offers a fresh one). Claiming sets a password and the "new drops and offers" choice, which uses the same `unsubscribed` flag as the unsubscribe link. The claim page also offers **Continue with Google**: it only accepts the Google account with the invited email, then claims the invite (`POST /api/account/claim/google`). Customers can sign in with Google using the same email. Anyone can also make an account without an order at `/portal/signup`: Continue with Google creates it straight away, or entering a name and email sends a "Finish setting up your AXIA account" link to the same claim page (`POST /api/account/signup`, rate limited; it says the same thing whether or not the email already has an account). Forgot password emails a link to `/portal/reset` through Resend.

The portal has a sidebar: Orders, Pieces, Support, Saved bag, Details, Address, Emails and Sign-in. Customers who sign in at `/admin` are sent to `/portal`, since admin and portal share one sign-in. The person icon in the store header opens `/portal` (with a dot once signed in). Signed in, the bag is saved to the account (`accounts/{uid}/saved/cart`, through `/api/account/cart`) by `/portal/sync.js` (source `admin-portal/portal/sync.ts`), which `assets/js/axia.js` loads only for signed-in visitors: the first sync on a browser merges the guest bag with the saved one, then the most recently changed bag wins, so checking out on one device empties it everywhere.

Orders: `server/sync.js` writes a customer-safe copy of each order to `accounts/{uid}/orders/{id}` whenever it changes (Stripe webhook, admin status change, receipt lookup) and copies all past orders when an account is claimed. It leaves out Stripe ids, the email log, who changed what, and any status note that wasn't emailed to them. The portal's Orders tab and order page listen to it live, so a status change in admin shows up for the customer at once. Confirmation and status emails link to the order's page (`/portal/orders/{id}`). `npm test` checks what the copy may contain.

Pieces: `syncPiece()` in `server/sync.js` writes the owner's copy of each registry piece to `accounts/{uid}/pieces/{key}`: serial, product, size, photo, purchase date (the order's date in Sydney, as on /genuine) and order number, never the supplier, supplier order, received date or notes. The owner is the account of the piece's paid order; a piece that's unassigned or whose order is cancelled or refunded is taken back out (the private record keeps `portalUid` to know where its copy is). The admin portal calls `POST /api/admin/pieces/:key/sync` after it adds, edits or assigns a piece, and every order sync refreshes its pieces.

Admins can send or resend an invite from a customer's page (Portal account card). Customers who ordered before accounts launched aren't invited automatically.

Transfers: on a delivered piece, Transfer asks for the recipient's email and an optional note, then `POST /api/account/pieces/:key/transfer` (server/transfers.js) creates `pieceTransfers/{id}` (server only) and emails them. With an account they get a link to their Pieces tab; without one, a claim link that opens Pieces once they set a password. The recipient sees the offer (`accounts/{uid}/incoming/{id}`: the piece and the sender's name and note, never the sender's email) and accepts or declines; the sender can cancel while it's pending, and it expires after 14 days (swept every 6 hours and whenever either of them signs in). The sender is emailed when it's accepted, declined or expires. Accepting sets `ownerUid` on the piece, which `syncPiece()` uses instead of the order's buyer (only for the order it was transferred from), moves the portal copy, and adds to `owners`, the history shown on the piece in admin. The new owner doesn't see the original order. /genuine is unchanged and never shows who owns a piece.

Support: customers message the team from the Support tab (or "Message us" on an order). `POST /api/account/messages` saves it to `messages/{id}` like the contact form, with the sender's `uid` and `source: 'portal'`, so it lands in the admin Inbox (chip "Portal") and emails `INQUIRY_ALERT_TO`. Their follow-ups (`/api/account/messages/:id/reply`) go on `customerReplies`, move it back to New, sort it to the top and alert the team again. Replying from the Inbox posts the reply into their account and emails them "You have a new message from AXIA" with a short preview and a link to `/portal/support/{id}` (the reply is saved even if email isn't set up). `syncThread()` writes their side to `accounts/{uid}/threads/{id}`: the messages and when, never who on the team replied or the Resend ids. The Support tab shows an unread count until they open the conversation. Deleting a portal message in the Inbox removes their copy too. **Close case** in the Inbox (or ticking "Close the case after sending" on a reply) marks it Done and shows "Case closed" in their account (`POST /api/admin/messages/:id/status`); Reopen case, or their next message, opens it again.

Locally, with no Resend key, `npm run serve` prints invite and reset links in its terminal. Develop the portal with `npm --prefix admin-portal run dev:portal` (http://127.0.0.1:5174/portal/). Rules tests: `npm run test:rules` (needs Java for the emulator).
