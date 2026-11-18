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
| Custom domain | Hostname attached to the channel, verified via DNS | `domain` + `domainStatus`; requests are resolved from the `Host` header and only a **verified + live** domain is served |
| Themes | Theme editor with accent, layout, typography | Per-storefront theme JSON: accent, light/dark, font, grid/list, hero copy, announcement banner |
| White labelling | Remove platform branding, add own logo/footer/contacts | Logo, footer, support contacts, and a `whiteLabel` switch that removes the platform line |
| Product listing | Per-channel publication and channel prices | `products.onlinePublished`; storefront price = catalogue `sellCents` (cost is never exposed) |
| Checkout | Hosted, provider-orchestrated payment | OpenPay (`@fiatden/openpay`) hosted charge, created server-side with an idempotency key |
| Payment confirmation | Signed webhooks, retries, idempotent fulfilment | Signed webhook verified with the SDK, order confirmation idempotent per order |
| Orders | Separate online-order queue feeding inventory | `storefront_orders` + items; a paid order creates a normal `sale` atomically |
| Inventory | Reserve on order, decrement on fulfilment | Stock is validated when the order is placed and decremented atomically when it is paid |
| Accounting | Online orders post to the same ledger | Paid orders post through the existing finance ledger exactly like POS sales |
| Tax/shipping | Configurable rates and thresholds | Pickup/delivery, flat delivery rate, free-delivery threshold, delivery note |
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

- A **paid** order and its sale are written in **one SQLite transaction**. If the
  stock check or ledger posting fails, the order stays unpaid and the webhook
  returns `5xx` so the provider retries.
- Confirmation is **idempotent per order**: retries or duplicate webhooks never
  double-sell or double-post.
- Online payments credit the **mobile / online POS** finance account; manual
  payments credit the **cash** account. Both follow the existing routing in
  `finance_payment_accounts`.
- Cancelling an unpaid order never touches stock or money.

---

## Configuration

### Storefront screen (`/storefront`)

Managers and root admins with `storefront:manage` can set:

- **Address & domain** — public slug, draft/live/paused status, custom hostname,
  and its verification state.
- **Theme** — accent colour, light/dark appearance, font family, grid/list
  layout, hero headline/subheading, announcement banner.
- **White labelling** — display name, tagline, logo, footer text, support email
  and phone, and hiding platform branding.
- **Payments** — manual or OpenPay online, currency, OpenPay merchant id,
  publishable key, and provider preference.
- **Fulfilment** — pickup and/or delivery, flat delivery rate, free-delivery
  threshold, and a delivery note.
- **SEO** — page title and description.

`storefront:read` can view the screen and orders; `storefront:manage` is required
to change anything. Sales agents, inventory staff, and viewers have no access.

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
3. Enter the domain on the storefront screen and set verification to
   **Verified** once DNS resolves.

The proxy rewrites root requests on a non-app hostname to the domain resolver.
The resolver serves a storefront only when its domain is verified and the
storefront is live — an unverified hostname can never impersonate a store.

---

## Data and sync

Migration `0016_storefronts` adds:

| Table / column | Purpose |
|---|---|
| `storefronts` | One row per store: slug, status, domain, domain status, theme/branding/payment/shipping/SEO JSON |
| `storefront_orders` | Customer orders with server-calculated totals, payment references, sale link, and status |
| `storefront_order_items` | Immutable price/quantity snapshot per order line |
| `products.onlinePublished` | Per-product publication switch for the storefront |

Storefront, order, and order-item writes are queued through the existing Mongo
outbox (`Storefront`, `StorefrontOrder`, `StorefrontOrderItem`), so the cloud
view stays in step even after an offline period.

---

## Security notes

- Public product reads select only `id, sku, name, description, sellCents,
  stockQty, trackStock`. Cost price and margins are never returned.
- Totals are always recomputed from the catalogue; the client sends only product
  ids and quantities.
- Public checkout is rate-limited per storefront + client IP.
- SVG/logo uploads reuse the same 200 KB limit as store branding.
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
normalisation/verification gating, public product filtering (no cost leak),
server-side pricing and shipping, stock checks, manual and online payment
fulfilment, idempotency, cancellation, tenant isolation, signature
verification, and outbox collections.
