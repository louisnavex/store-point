# Online storefronts

Every store can publish a **public storefront** that sells the same catalogue it
sells at the till. One storefront belongs to exactly one store, and all of its
settings — address, custom domain, theme, white-label branding, shipping, and
payment — are configured inside that store's **Online storefront** screen.

The public shop is served at:

- `https://<app>/s/<slug>` — always available;
- `https://<custom-domain>/` — only when the domain is configured, **verified**,
  and the storefront is **live**.

---

## How it compares to enterprise platforms

The same capabilities are expected from Shopify, WooCommerce, BigCommerce,
Medusa, Saleor, and Square Online. Store Point keeps the parts that matter for a
single-store owner without adding an external hosting dependency:

| Capability | Enterprise pattern | Store Point implementation |
|---|---|---|
| Storefront per store | Separate sales channel with its own settings | `storefronts` row keyed uniquely by `storeId` |
| Custom domain | Hostname attached to the channel, verified via DNS | Random token published at `_storepoint-challenge.<domain>`, automated TXT lookup, `domain` + `domainStatus`; only a **verified + live** domain is served |
| Themes | Theme editor with accent, layout, typography | Per-storefront theme JSON: accent, light/dark, font, grid/list (with responsive 2-column mobile grid & mobile grid/list toggle), hero copy + hero cover image, dismissible announcement banner |
| White labelling | Remove platform branding, add own logo/footer/contacts | Logo (uploaded to container media storage), footer, support contacts, and a `whiteLabel` switch that removes the platform line |
| Product listing | Per-channel publication, prices, and media | `products.onlinePublished`, `onlineFeatured`, `onlinePriceCents` override, `onlineCompareAtCents` strike-through price, and up to 6 container-stored images per product (shared across `/products`, `/pos`, and `/storefront`; cost is never exposed) |
| Merchandising & search | Featured collections, categories, quick-view, wishlist, search, filters, sorting | Per-product featured flag with a homepage rail; store-scoped product categories with shop & POS filters; mobile bottom-sheet quick-view modal with gallery & related items; persistent wishlist & stock-clamped cart; instant typo-tolerant search; on-sale/in-stock/featured/saved filters; price, name, and savings sorting |
| Promotions & discounts | Coupon / promo codes with min spend & redemption caps | `storefront_coupons` supports percentage and fixed-amount promo codes, one-tap copy, minimum order spend, start/expiry windows, max uses, and automatic discount posting into `sales` & finance ledger |
| Checkout | Hosted, provider-orchestrated payment | OpenPay (`@fiatden/openpay`) hosted charge, created server-side with an idempotency key, promo validation, and free-delivery progress bar |
| Payment confirmation | Signed webhooks, retries, idempotent fulfilment | Signed webhook verified with the SDK, order confirmation idempotent per order, automatic Customer CRM linking by email |
| Orders & tracking | Online-order queue, search/status tabs, CSV export, customer self-service tracking | `storefront_orders` + items; searchable admin queue with status filters and CSV export; themed printable receipt with share/copy/refresh actions; customer self-service Track Order modal verified by order # + email with recent-order shortcut |
| Inventory | Reserve on order, decrement on fulfilment | Expiring holds at checkout (available vs on-hand), consumed on payment and released on cancellation/expiry |
| Accounting | Online orders post to the same ledger | Paid orders (including promo discounts and CRM customer ID) post through the existing finance ledger exactly like POS sales |
| Tax/shipping | Configurable rates and thresholds | Pickup/delivery, flat delivery rate, free-delivery threshold, delivery note |
| SEO | Canonical URLs, structured data, sitemap | Per-storefront metadata + OpenGraph hero images, JSON-LD offers + product images, live-storefront sitemap, and robots rules that exclude the staff app |
| Media storage | Persistent object/disk storage decoupled from DB | Binary bytes live on the container's `UPLOAD_DIR` volume and stream via `/api/storefront/media/[id]`; SQLite + Mongo outbox store lightweight `media_assets` metadata, reclaimed by `npm run attachments:gc` |
| Multi-tenancy | Hard isolation per shop | Every query is `storeId`-scoped; public reads return only published, public fields |

---

## Order lifecycle

```
customer adds to cart
        │
        ▼
 createOrder  ──►  pending  (server-calculated totals, stock checked)
        │
        ├── manual mode ──────────────► staff "Mark paid"
        │
        └── online mode ──► OpenPay charge ──► customer pays
                                              │
                                     signed webhook (charge.success)
                                              │
                                              ▼
                                          markPaid
                                              │
                     ┌────────────────────────┴─────────────────────────┐
                     ▼                                                  ▼
            sale + sale_items written                            order marked paid
            stock decremented                                    saleId linked
            finance ledger credited
```

- Placing an order creates an **expiring stock hold** for each tracked line (default
  30 minutes, configurable 1–240). Availability is `on-hand − active holds`, so two
  shoppers cannot buy the same last unit while both are paying.
- A **paid** order and its sale are written in **one SQLite transaction**. The hold is
  consumed in the same transaction; if the stock check or ledger posting fails, the
  order stays unpaid, the hold stays active, and the webhook returns `5xx` so the
  provider retries. Cancelling or failing an order releases the hold, and expired
  holds are swept lazily plus periodically by the sync worker.
- Confirmation is **idempotent per order**: retries or duplicate webhooks never
  double-sell or double-post.
- Online payments credit the **mobile / online POS** finance account; manual
  payments credit the **cash** account. Both follow the existing routing in
  `finance_payment_accounts`.
- Cancelling an unpaid order never touches stock or money.

---

## Configuration

### Storefront screen (`/storefront`)

The screen is split into keyboard-accessible, deep-linkable tabs — **Overview**,
**Shop settings**, **Products**, **Promotions**, and **Orders** — with analytics
KPIs (online revenue, average order value, pending/fulfilled orders, active
promos) and searchable order status tabs. `#overview`, `#settings`, `#products`,
`#promotions`, and `#orders` open the matching tab directly, and the Overview tab
includes a launch checklist that links to whichever section still needs attention.

Managers and root admins with `storefront:manage` can set:

- **Address & domain** — public slug, draft/live/paused status, custom hostname,
  and its verification state.
- **Theme** — accent colour, light/dark appearance, font family, grid/list
  layout, hero headline/subheading, hero cover image, announcement banner.
- **White labelling** — display name, tagline, logo, footer text, support email
  and phone, and hiding platform branding.
- **Products** — per-product online price override, compare-at price, featured
  toggle, and up to 6 container-stored images (also editable directly in `/products`).
- **Promotions** — percentage or fixed-amount promo codes, minimum spend,
  redemption cap, and optional start/expiry dates.
- **Payments** — manual or OpenPay online, currency, OpenPay merchant id,
  publishable key, and provider preference.
- **Fulfilment** — pickup and/or delivery, flat delivery rate, free-delivery
  threshold, and a delivery note.
- **SEO** — page title and description.

`storefront:read` can view the screen, analytics, and orders; `storefront:manage`
is required to change anything. Sales agents, inventory staff, and viewers have no
access.

### OpenPay environment

```bash
OPENPAY_SECRET_KEY=sk_live_...        # server-only API key
OPENPAY_BASE_URL=https://api...       # OpenPay API host
OPENPAY_WEBHOOK_SECRET=whsec_...      # webhook signing secret
```

Without `OPENPAY_SECRET_KEY`, online checkout is refused with a clear message
and storefronts can still be run in manual mode. The secret key is **never**
stored in SQLite, Mongo, or the browser.

Register the webhook URL with OpenPay:

```
https://<app>/api/storefront/openpay/webhook
```

The handler verifies `X-Webhook-Signature-V1` (or the legacy
`X-Webhook-Signature` + `X-Webhook-Timestamp`) against the raw request body
before changing anything. Deliveries older than 5 minutes are rejected, so a
captured payload cannot be replayed.

### Custom domain

1. Add an `A` record (server IP) or `CNAME` (app host) for the domain.
2. Ensure the reverse proxy serves this app for that hostname and preserves the
   original `Host` header.
3. Enter the domain on the storefront screen and save. A random token is generated.
4. Publish a TXT record named `_storepoint-challenge.<domain>` whose value is the
   token shown on the screen.
5. Click **Check DNS now**. The server resolves the TXT record and compares it to the
   stored token; a match marks the domain **Verified** with a timestamp.

Changing the domain issues a new token and resets verification. A previously
verified domain stays verified through transient DNS failures until the hostname
is changed, so a resolver blip cannot take the shop offline.

The proxy rewrites root requests on a non-app hostname to the domain resolver.
The resolver serves a storefront only when its domain is verified and the
storefront is live — an unverified hostname can never impersonate a store.

---

## Data and sync

Migration `0016_storefronts` adds the storefront tables; `0017_storefront_operations`
adds holds, domain verification, media/pricing, and fulfilment; `0018_storefront_featured`
adds the featured merchandising flag; `0019_product_categories` and
`0020_product_category_assignment` add store-scoped categories and product
assignment; `0021_storefront_media_and_promotions` adds `media_assets`,
`storefront_coupons`, `products.onlineCompareAtCents`, and promo tracking
columns on `storefront_orders`.

| Table / column | Purpose |
|---|---|
| `storefronts` | One row per store: slug, status, domain, domain status, TXT verification token/timestamps, theme (including `heroImageUrl`)/branding/payment/shipping/SEO JSON |
| `storefront_orders` | Customer orders with server-calculated totals, applied `couponId`/`couponCode`/`discountCents`, payment references, sale link, status, fulfilment and tracking |
| `storefront_order_items` | Immutable price/quantity snapshot per order line |
| `storefront_stock_reservations` | Expiring holds per order line (`active` → `consumed` / `released` / `expired`) |
| `storefront_coupons` | Promo codes per storefront (percent/fixed discount, min spend, max uses, used count, schedule, soft delete) |
| `media_assets` | Container-stored image metadata (`storeId`, `ownerType`, `ownerId`, `mimeType`, dimensions, `storageKey`) backed by the `UPLOAD_DIR` volume |
| `product_categories` | Store-scoped product categories; names are unique per store and soft-deleted |
| `products.categoryId` | Optional category assignment for a product |
| `products.onlinePublished` | Per-product publication switch for the storefront |
| `products.onlineFeatured` | Per-product switch for the public featured collection |
| `products.onlinePriceCents` | Optional storefront price override (null = catalogue price) |
| `products.onlineCompareAtCents` | Optional strike-through compare-at price for on-sale badges |
| `products.onlineImagesJson` | Up to six container-backed `/api/storefront/media/[id]` URLs (or legacy URLs) for the product gallery |

Storefront, category, product, coupon, media asset, order, and order-item writes
are queued through the existing Mongo outbox (`Storefront`, `ProductCategory`,
`Product`, `StorefrontCoupon`, `MediaAsset`, `StorefrontOrder`,
`StorefrontOrderItem`), so the cloud view stays in step even after an offline
period. Stock reservations are operational state local to SQLite (like rate
limits): they expire quickly and are swept lazily and by the sync worker, while
unreferenced image files on disk are cleaned by the shared orphan GC sweep.

---

## Security notes

- Public product reads select only public catalogue fields (identity, name,
  description, category name, effective online price, compare-at price, stock,
  media, featured flag). Cost price and margins are never returned.
- Totals and promo code discounts are always computed server-side from the
  catalogue and coupon table; checkout creates/releases redemption counts
  atomically.
- Public checkout, promo validation, and customer order lookup are rate-limited
  per storefront + client IP; self-service order tracking requires matching order
  number and checkout email.
- Container image uploads (`/api/storefront/media`) require authenticated store
  membership + `product:write` or `storefront:manage`, enforce a 5 MB limit per
  image, validate magic bytes (`PNG`/`JPEG`/`WebP`/`GIF`) and reject SVG/active
  scripts, and serve binary streams with `X-Content-Type-Options: nosniff`.
- Public reads of `/api/storefront/media/[id]` only allow assets attached to a
  live storefront (or an active published product in a live storefront); all
  other assets require matching authenticated store membership.
- The webhook is the only path that can mark an online order paid, and only
  after signature verification.
- Paid orders respect the same tenant and permission boundaries as POS sales;
  staff order actions re-check active membership server-side.

---

## Testing

```bash
npm run test:storefront
npm run typecheck
npm run typecheck:scripts
```

The storefront test covers storefront provisioning and slug uniqueness, domain
normalisation and TXT verification (matching, mismatching, and missing records),
public product filtering (no cost leak), category creation, assignment, counts
and public names, featured merchandising, typo-tolerant search ranking, online
price and compare-at overrides, 6-photo `UPLOAD_DIR` media storage + magic-byte
checks + orphan GC sweep, promo code validation/redemption/cancellation/ledger
settlement, Customer CRM auto-linking and deduplication on paid orders,
server-side pricing and shipping, expiring holds and release on cancellation,
oversell prevention, manual and online payment fulfilment (including that the
sale total matches the channel price), customer order lookup, analytics,
fulfilment/tracking, idempotency, tenant isolation, signature verification, and
outbox collections.

## Enterprise gaps still open

These are deliberately not implemented yet, so the next iteration has a clear
scope:

- **Customer notifications** — order confirmation, payment receipt, and dispatch
  email/SMS need an email or SMS provider and a template/queue system.
- **Tax** — prices are currently tax-free. VAT/sales-tax modes require a rate
  model, inclusive/exclusive pricing, and tax lines on orders and sales.
- **Variants and options** — products are single-SKU; size/colour variants need a
  variant table and variant-level stock.
- **Shipping zones and rates** — one flat rate plus a free-delivery threshold;
  weight- or destination-based zones are future work.
- **Multi-currency presentment** — orders settle in the store currency; OpenPay's
  currency switching and FX are not wired into storefront totals.
- **Abandoned-cart recovery** — customer carts persist locally in the browser,
  but automated recovery emails require customer notification infrastructure.
- **Automated TLS and host routing** — the reverse proxy must terminate TLS for a
  custom domain; certificate automation is deployment-specific.
