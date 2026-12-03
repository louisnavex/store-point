// Domain types shared between layers.
// Field names use camelCase; SQLite stores as TEXT/INTEGER with conversions.

export type Role =
  | 'ROOT_ADMIN' // global, cross-store superuser
  | 'MANAGER' // store admin (pricing, users, brand)
  | 'INVENTORY' // stock ops, no cost visibility
  | 'SALES_AGENT' // POS only, no cost
  | 'VIEWER';

export const ROLES: Role[] = [
  'ROOT_ADMIN',
  'MANAGER',
  'INVENTORY',
  'SALES_AGENT',
  'VIEWER',
];

export type PaymentMethod = 'cash' | 'mobile' | 'card' | 'other';
export type SalePaymentMethod = PaymentMethod | 'split';
export type SaleStatus = 'completed' | 'refunded' | 'partial_refund';
export type ChannelKind = 'general' | 'announcement' | 'direct';
export type EmojiCategory = 'quick' | 'celebrate' | 'ops';
export type MessageAuditAction =
  | 'created'
  | 'edited'
  | 'deleted'
  | 'reaction_added'
  | 'reaction_removed'
  | 'pinned'
  | 'unpinned'
  | 'read'
  | 'acknowledged'
  | 'attachment_added'
  | 'attachment_removed'
  | 'channel_created'
  | 'channel_deleted'
  | 'emoji_created'
  | 'emoji_updated'
  | 'emoji_deleted'
  | 'quick_reply_created'
  | 'quick_reply_updated'
  | 'quick_reply_deleted';
export type AttachmentKind = 'image' | 'video' | 'audio' | 'document';

/**
 * Metadata for a file attached to a message. Binary bytes are stored on the
 * local filesystem (storageKey) and streamed back through an authenticated
 * route; only this row is synced to Mongo so the DB stays small.
 */
export interface MessageAttachment {
  id: string;
  storeId: string;
  channelId: string;
  messageId: string;
  uploadedById: string;
  kind: AttachmentKind;
  mimeType: string;
  fileName: string;
  byteSize: number;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  storageKey: string;
  checksum: string | null;
  createdAt: string;
  deletedAt: string | null;
}
export type NotificationKind = 'message' | 'announcement' | 'global_announcement' | 'low_stock';

/** Unified, append-only activity log across the platform. */
export type AuditAction =
  | 'auth.login_success'
  | 'auth.login_failure'
  | 'user.invite'
  | 'user.role_change'
  | 'user.suspend'
  | 'user.reactivate'
  | 'user.remove'
  | 'product.create'
  | 'product.update'
  | 'product.delete'
  | 'product.category_create'
  | 'product.category_update'
  | 'product.category_delete'
  | 'product.clone'
  | 'product.bulk_import'
  | 'product.stocktake'
  | 'product.price_sync'
  | 'inventory.transfer_out'
  | 'inventory.transfer_in'
  | 'inventory.transfer_dispatch'
  | 'inventory.transfer_receive'
  | 'inventory.transfer_cancel'
  | 'pos.shift_open'
  | 'pos.shift_close'
  | 'store.create'
  | 'store.update'
  | 'store.switch'
  | 'user.assign_existing'
  | 'announcement.create'
  | 'sale.purged'
  | 'finance.account_create'
  | 'finance.account_update'
  | 'finance.account_archive'
  | 'finance.payment_map'
  | 'finance.expense'
  | 'finance.stock_purchase'
  | 'finance.money_in'
  | 'finance.transfer'
  | 'finance.adjustment'
  | 'finance.reconcile'
  | 'finance.reversal'
  | 'finance.backfill'
  | 'supplier.create'
  | 'supplier.update'
  | 'supplier.archive'
  | 'procurement.order_create'
  | 'procurement.order_place'
  | 'procurement.order_cancel'
  | 'procurement.receive'
  | 'procurement.payment'
  | 'storefront.create'
  | 'storefront.settings'
  | 'storefront.status'
  | 'storefront.product_publish'
  | 'storefront.order_paid'
  | 'storefront.order_cancel'
  | 'storefront.order_fulfilled'
  | 'storefront.inquiry_status'
  | 'storefront.inquiry_reply'
  | 'storefront.inquiry_delete';

export interface AuditEvent {
  id: string;
  storeId: string | null;
  actorId: string | null;
  actorEmail: string | null;
  action: AuditAction;
  entityType: string | null;
  entityId: string | null;
  metadataJson: string;
  ip: string | null;
  createdAt: string;
}
export type NotificationPriority = 'normal' | 'high';
export type GlobalAnnouncementPriority = 'normal' | 'high' | 'critical';

export interface Channel {
  id: string;
  storeId: string;
  slug: string;
  name: string;
  description: string;
  kind: ChannelKind;
  directKey?: string | null;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Message {
  id: string;
  storeId: string;
  channelId: string;
  authorId: string;
  parentId: string | null;
  /** Plain-text caption. May be empty for a media-only message. */
  body: string;
  reactions: Record<string, string[]>;
  pinned: 0 | 1;
  requiresAck: 0 | 1;
  editedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface MessageAudit {
  id: string;
  storeId: string;
  messageId: string | null;
  channelId: string | null;
  actorId: string;
  action: MessageAuditAction;
  metadataJson: string;
  createdAt: string;
}

/** Append-only body history retained for compliance and dispute resolution. */
export interface MessageRevision {
  id: string;
  storeId: string;
  messageId: string;
  version: number;
  body: string;
  revisedById: string;
  createdAt: string;
}

export interface MessageSeenState {
  seen: boolean;
  seenAt: string | null;
}

export interface DirectConversation {
  channel: Channel;
  partnerId: string;
  partnerName: string;
  partnerEmail: string;
  unread: number;
  lastMessageBody: string | null;
  lastMessageAt: string | null;
}

export interface DirectTarget {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface ChannelRead {
  channelId: string;
  userId: string;
  lastReadAt: string;
  updatedAt: string;
}

export interface MessageAcknowledgment {
  messageId: string;
  userId: string;
  acknowledgedAt: string;
}

export interface ChannelUnread {
  channelId: string;
  unread: number;
}

export interface UnreadSummary {
  total: number;
  channels: ChannelUnread[];
}

export interface StoreMessageEmoji {
  id: string;
  storeId: string;
  emoji: string;
  label: string;
  category: EmojiCategory;
  position: number;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface StoreQuickReply {
  id: string;
  storeId: string;
  title: string;
  body: string;
  position: number;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  isRoot: 0 | 1;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Membership {
  id: string;
  userId: string;
  storeId: string;
  /** Primary role — used for display and ordering; kept for backward-compat. */
  role: Role;
  /** JSON array of all assigned roles; the union of their permissions applies. */
  rolesJson: string;
  active: 0 | 1;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Brand {
  accent?: string; // hex color like "#0ea5e9"
  accentFg?: string;
  logoDataUrl?: string; // data URL for self-contained branding
  tagline?: string;
  currencySymbol?: string; // override ISO symbol e.g. "₦", "$", "KES"
}

export interface Store {
  id: string;
  slug: string;
  name: string;
  currency: string;
  brandJson: string; // JSON of Brand
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface GlobalAnnouncement {
  id: string;
  title: string;
  body: string;
  priority: GlobalAnnouncementPriority;
  requiresAck: 0 | 1;
  createdById: string;
  publishedAt: string;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface GlobalAnnouncementAcknowledgment {
  announcementId: string;
  userId: string;
  storeId: string;
  acknowledgedAt: string;
}

export interface GlobalAnnouncementAudit {
  id: string;
  announcementId: string | null;
  actorId: string;
  action: 'created' | 'acknowledged' | 'deleted';
  metadataJson: string;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  priority: NotificationPriority;
  title: string;
  body: string;
  href: string;
  createdAt: string;
}

export interface InventoryAudit {
  id: string;
  storeId: string;
  productId: string;
  actorId: string;
  delta: number;
  beforeQty: number;
  afterQty: number;
  reason: string;
  createdAt: string;
}

export type StockTransferStatus = 'completed' | 'in_transit' | 'received' | 'cancelled';

export interface StockTransfer {
  id: string;
  number: string;
  fromStoreId: string;
  toStoreId: string;
  actorId: string;
  status: StockTransferStatus;
  note: string;
  totalQty: number;
  totalCostCents: number;
  createdAt: string;
}

export interface StockTransferResolution {
  id: string;
  transferId: string;
  action: 'received' | 'cancelled';
  actorId: string;
  note: string;
  itemsJson: string;
  createdAt: string;
}

export interface StockTransferItem {
  id: string;
  transferId: string;
  fromProductId: string;
  toProductId: string;
  sku: string;
  productName: string;
  qty: number;
  unitCostCents: number;
}

// ---------------------------------------------------------------------------
// Finance / treasury ledger
// ---------------------------------------------------------------------------

export type FinanceAccountKind = 'cash' | 'bank' | 'mobile' | 'card' | 'savings' | 'other';
export type FinanceAccountStatus = 'active' | 'archived';

export type FinanceTransactionType =
  | 'sale'
  | 'refund'
  | 'sale_purge'
  | 'expense'
  | 'owner_draw'
  | 'transfer'
  | 'capital'
  | 'adjustment'
  | 'opening'
  | 'reconciliation'
  | 'reversal';

export type FinanceReconciliationStatus = 'matched' | 'discrepancy' | 'adjusted';

/**
 * A place money actually sits (till, bank, mobile-money/online POS wallet).
 * The balance is derived from `FinanceEntry` rows, never stored here.
 */
export interface FinanceAccount {
  id: string;
  storeId: string;
  name: string;
  kind: FinanceAccountKind;
  provider: string;
  /** Free-form masked reference only — never store full card/account numbers. */
  accountRef: string;
  note: string;
  status: FinanceAccountStatus;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Routes a checkout payment method to the account that receives the money. */
export interface FinancePaymentAccount {
  id: string;
  storeId: string;
  method: PaymentMethod;
  accountId: string;
  updatedBy: string | null;
  updatedAt: string;
}

/** Immutable journal header. Corrections are new reversal transactions. */
export interface FinanceTransaction {
  id: string;
  storeId: string;
  type: FinanceTransactionType;
  category: string;
  description: string;
  amountCents: number;
  currency: string;
  occurredAt: string;
  createdBy: string | null;
  sourceType: string | null;
  sourceId: string | null;
  reversalOfId: string | null;
  metadataJson: string;
  createdAt: string;
}

/** Immutable signed line: positive = money into the account, negative = out. */
export interface FinanceEntry {
  id: string;
  storeId: string;
  transactionId: string;
  accountId: string;
  amountCents: number;
  memo: string;
  createdAt: string;
}

export interface FinanceReconciliation {
  id: string;
  storeId: string;
  accountId: string;
  countedCents: number;
  expectedCents: number;
  varianceCents: number;
  note: string;
  status: FinanceReconciliationStatus;
  adjustmentTransactionId: string | null;
  reconciledBy: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Procurement: suppliers, purchase orders, receiving, and payables
// ---------------------------------------------------------------------------

export type SupplierStatus = 'active' | 'archived';
export type PurchaseOrderStatus = 'draft' | 'ordered' | 'partial' | 'received' | 'cancelled';
export type PurchaseOrderPaymentStatus = 'unpaid' | 'paid';

/** A vendor the store buys stock from. Archived suppliers stay on old orders. */
export interface Supplier {
  id: string;
  storeId: string;
  name: string;
  contactName: string;
  email: string;
  phone: string;
  address: string;
  notes: string;
  status: SupplierStatus;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * A purchase order header. Receiving updates status/receivedCents; payment is
 * tracked separately so goods can be received on credit and paid later.
 */
export interface PurchaseOrder {
  id: string;
  storeId: string;
  supplierId: string;
  number: string;
  status: PurchaseOrderStatus;
  currency: string;
  orderedAt: string | null;
  expectedAt: string | null;
  receivedAt: string | null;
  cancelledAt: string | null;
  notes: string;
  paymentStatus: PurchaseOrderPaymentStatus;
  paidAt: string | null;
  paidFromAccountId: string | null;
  paymentTransactionId: string | null;
  subtotalCents: number;
  totalCents: number;
  receivedCents: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseOrderLine {
  id: string;
  storeId: string;
  purchaseOrderId: string;
  productId: string;
  productName: string;
  productSku: string;
  qtyOrdered: number;
  qtyReceived: number;
  unitCostCents: number;
  lineTotalCents: number;
  createdAt: string;
  updatedAt: string;
}

/** Immutable receiving event; receipt lines snapshot quantities and costs. */
export interface PurchaseReceipt {
  id: string;
  storeId: string;
  purchaseOrderId: string;
  receivedBy: string;
  note: string;
  createdAt: string;
}

export interface PurchaseReceiptLine {
  id: string;
  storeId: string;
  receiptId: string;
  purchaseOrderLineId: string;
  productId: string;
  qty: number;
  unitCostCents: number;
  createdAt: string;
}

export interface ProductCategory {
  id: string;
  storeId: string;
  name: string;
  description: string;
  /** Optional parent category ID for subcategories. */
  parentId: string | null;
  /** Display order within the store's category list. */
  position: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface StorefrontContact {
  id: string;
  storeId: string;
  storefrontId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  subject: string;
  message: string;
  status: 'unread' | 'read' | 'replied';
  replyNote?: string;
  repliedById?: string | null;
  repliedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ProductVariant {
  id: string;
  storeId: string;
  productId: string;
  sku: string;
  name: string;
  priceDeltaCents: number;
  stockQty: number;
  active: 0 | 1;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Product {
  id: string;
  storeId: string;
  sku: string;
  name: string;
  description: string;
  /** Store-scoped category this product belongs to, if any. */
  categoryId: string | null;
  costCents: number;
  sellCents: number;
  stockQty: number;
  lowStockThreshold: number;
  active: 0 | 1;
  /** 1 = inventoried physical item; 0 = service (no stock tracking). */
  trackStock: 0 | 1;
  /** 1 = listed on this store's public storefront (defaults to on). */
  onlinePublished: 0 | 1;
  /** 1 = highlighted in the storefront's featured collection. */
  onlineFeatured: 0 | 1;
  /** Storefront-only price override in minor units; null uses sellCents. */
  onlinePriceCents: number | null;
  /** Optional strikethrough / compare-at price in minor units for sale badges. */
  onlineCompareAtCents?: number | null;
  /** JSON array of image URLs or data URLs shown on the storefront listing. */
  onlineImagesJson: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Customer {
  id: string;
  storeId: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Sale {
  id: string;
  storeId: string;
  customerId: string | null;
  cashierId: string;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  paymentMethod: SalePaymentMethod;
  receiptNumber: string;
  status: SaleStatus;
  note: string;
  idempotencyKey: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** Purge (enterprise-style void): soft-deleted, restocked, retained for audit.
   *  Visible only to roles with SalesPurgedRead (higher-ups). */
  purgedAt: string | null;
  purgedBy: string | null;
  purgeReason: string | null;
}

export interface SalePayment {
  id: string;
  storeId: string;
  saleId: string;
  method: PaymentMethod;
  amountCents: number;
  createdAt: string;
}

export interface PosShift {
  id: string;
  storeId: string;
  cashierId: string;
  status: 'open' | 'closed';
  openingFloatCents: number;
  expectedCashCents: number | null;
  countedCashCents: number | null;
  varianceCents: number | null;
  note: string;
  openedAt: string;
  closedAt: string | null;
  closedById: string | null;
}

export interface SaleItem {
  id: string;
  saleId: string;
  productId: string;
  variantId?: string | null;
  variantLabel?: string | null;
  productName: string;
  productSku: string;
  qty: number;
  sellCentsSnapshot: number;
  lineTotalCents: number;
}

export interface Refund {
  id: string;
  storeId: string;
  saleId: string;
  cashierId: string;
  totalRefundCents: number;
  reason: string;
  idempotencyKey: string | null;
  createdAt: string;
}

export interface RefundItem {
  id: string;
  refundId: string;
  saleItemId: string;
  qty: number;
  refundCents: number;
}

// ---------------------------------------------------------------------------
// Storefront: the public, customer-facing channel for one store
// ---------------------------------------------------------------------------

export type StorefrontStatus = 'draft' | 'live' | 'paused';
export type StorefrontDomainStatus = 'unverified' | 'pending' | 'verified';
export type StorefrontPaymentMode = 'online' | 'manual';
export type StorefrontFulfillment = 'pickup' | 'delivery';
export type StorefrontOrderStatus = 'pending' | 'paid' | 'cancelled';
export type StorefrontPaymentStatus = 'pending' | 'paid' | 'failed' | 'cancelled';

/** Visual configuration of the public storefront. */
export interface StorefrontTheme {
  mode: 'light' | 'dark';
  accent: string;
  font: 'sans' | 'serif' | 'mono';
  layout: 'grid' | 'list';
  heroHeadline: string;
  heroSubhead: string;
  bannerText: string;
  heroImageUrl?: string;
}

/** Customer-facing identity, including white-label controls. */
export interface StorefrontBranding {
  displayName: string;
  tagline: string;
  logoDataUrl: string;
  /** 1 = hide all "powered by" platform branding on the storefront. */
  whiteLabel: 0 | 1;
  footerText: string;
  supportEmail: string;
  supportPhone: string;
}

/** Checkout / payment settings. Secrets stay in env, never in this row. */
export interface StorefrontPayment {
  mode: StorefrontPaymentMode;
  currency: string;
  merchantId: string;
  publicKey: string;
  providerPreference: '' | 'paystack' | 'flutterwave' | 'korapay' | 'hyperswitch';
  /** How long checkout holds stock for an unpaid order, in minutes. */
  inventoryHoldMinutes: number;
}

export interface StorefrontShipping {
  deliveryEnabled: 0 | 1;
  pickupEnabled: 0 | 1;
  flatRateCents: number;
  freeDeliveryOverCents: number;
  note: string;
}

export interface StorefrontSeo {
  title: string;
  description: string;
}

/** One storefront per store; null domain means it is only served at /s/<slug>. */
export interface Storefront {
  id: string;
  storeId: string;
  slug: string;
  status: StorefrontStatus;
  domain: string | null;
  domainStatus: StorefrontDomainStatus;
  /** Random token published at `_storepoint-challenge.<domain>` as TXT. */
  domainVerificationToken: string;
  domainVerifiedAt: string | null;
  domainLastCheckedAt: string | null;
  themeJson: string;
  brandingJson: string;
  paymentJson: string;
  shippingJson: string;
  seoJson: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface StorefrontOrder {
  id: string;
  storeId: string;
  storefrontId: string;
  number: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  fulfillment: StorefrontFulfillment;
  shippingAddress: string;
  note: string;
  subtotalCents: number;
  discountCents?: number;
  couponId?: string | null;
  couponCode?: string;
  shippingCents: number;
  totalCents: number;
  currency: string;
  paymentMode: StorefrontPaymentMode;
  paymentStatus: StorefrontPaymentStatus;
  paymentProvider: string;
  paymentReference: string;
  paymentUrl: string;
  saleId: string | null;
  status: StorefrontOrderStatus;
  idempotencyKey: string | null;
  createdAt: string;
  updatedAt: string;
  paidAt: string | null;
  cancelledAt: string | null;
  fulfilledAt: string | null;
  trackingNumber: string;
  trackingUrl: string;
}

export interface StorefrontOrderItem {
  id: string;
  storeId: string;
  orderId: string;
  productId: string;
  variantId?: string | null;
  variantLabel?: string | null;
  productName: string;
  productSku: string;
  qty: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface PublicProductVariant {
  id: string;
  sku: string;
  name: string;
  priceDeltaCents: number;
  priceCents: number;
  stockQty: number;
}

/** Product shape safe to render on the public storefront (never includes cost). */
export interface PublicStorefrontProduct {
  id: string;
  sku: string;
  name: string;
  description: string;
  categoryId: string | null;
  categoryName: string;
  categoryParentId?: string | null;
  categoryParentName?: string | null;
  /** 1 = shown in the storefront's featured collection. */
  featured: 0 | 1;
  /** Effective online price (storefront override, otherwise sellCents). */
  priceCents: number;
  /** Optional strikethrough / original price when higher than priceCents. */
  compareAtPriceCents: number | null;
  /** Physical quantity on hand. */
  stockQty: number;
  /** On-hand minus active checkout holds — the quantity a customer can buy. */
  availableQty: number;
  trackStock: 0 | 1;
  images: string[];
  variants?: PublicProductVariant[];
}

export type MediaAssetOwner = 'product' | 'storefront_logo' | 'storefront_hero';

export interface MediaAsset {
  id: string;
  storeId: string;
  ownerType: MediaAssetOwner;
  ownerId: string;
  mimeType: string;
  fileName: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  storageKey: string;
  createdBy: string;
  createdAt: string;
  deletedAt: string | null;
}

export type CouponDiscountType = 'percent' | 'fixed';

export interface StorefrontCoupon {
  id: string;
  storeId: string;
  storefrontId: string;
  code: string;
  description: string;
  discountType: CouponDiscountType;
  /** Percentage (1..100) for 'percent' or minor units for 'fixed'. */
  discountValue: number;
  minOrderCents: number;
  maxUses: number | null;
  usedCount: number;
  startsAt: string | null;
  expiresAt: string | null;
  active: 0 | 1;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface OutboxRow {
  id: number;
  op: 'upsert' | 'soft_delete';
  collection: string;
  docId: string;
  payloadJson: string;
  createdAt: string;
  syncedAt: string | null;
}

/** Helper: now as ISO timestamp. */
export function nowISO(): string {
  return new Date().toISOString();
}
