// Mongoose schemas mirroring SQLite. Used only by the sync worker to drain outbox.

import mongoose, { Schema } from 'mongoose';

const ts = { type: String, required: true };

const UserSchema = new Schema(
  {
    _id: { type: String, required: true },
    email: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    passwordHash: String,
    isRoot: { type: Boolean, default: false },
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false },
);

const StoreSchema = new Schema(
  {
    _id: { type: String, required: true },
    slug: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    currency: { type: String, default: 'USD' },
    brandJson: { type: String, default: '{}' },
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false },
);

const MembershipSchema = new Schema(
  {
    _id: { type: String, required: true },
    userId: { type: String, required: true, index: true },
    storeId: { type: String, required: true, index: true },
    role: { type: String, required: true },
    rolesJson: { type: String, default: '[]' },
    active: { type: Boolean, default: true },
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false },
);

const ChannelSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    slug: { type: String, required: true },
    name: { type: String, required: true },
    description: { type: String, default: '' },
    kind: { type: String, required: true },
    directKey: { type: String, index: true, sparse: true },
    createdById: { type: String, required: true },
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false, indexes: [{ key: { storeId: 1, slug: 1 }, unique: true }] },
);

const ChannelParticipantSchema = new Schema(
  {
    _id: { type: String, required: true },
    channelId: { type: String, required: true, index: true },
    storeId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const MessageSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    channelId: { type: String, required: true, index: true },
    authorId: { type: String, required: true },
    parentId: String,
    body: { type: String, required: true },
    reactionsJson: { type: String, default: '{}' },
    pinned: { type: Boolean, default: false },
    requiresAck: { type: Boolean, default: false },
    editedAt: String,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false },
);

const MessageRevisionSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    messageId: { type: String, required: true, index: true },
    version: { type: Number, required: true },
    body: { type: String, required: true },
    revisedById: { type: String, required: true },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false, indexes: [{ key: { messageId: 1, version: 1 }, unique: true }] },
);

const MessageAcknowledgmentSchema = new Schema(
  {
    _id: { type: String, required: true },
    messageId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    acknowledgedAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const MessageAuditSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    messageId: String,
    channelId: String,
    actorId: { type: String, required: true },
    action: { type: String, required: true },
    metadataJson: { type: String, default: '{}' },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const MessageAttachmentSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    channelId: { type: String, required: true, index: true },
    messageId: { type: String, required: true, index: true },
    uploadedById: { type: String, required: true },
    kind: { type: String, required: true },
    mimeType: { type: String, required: true },
    fileName: { type: String, required: true },
    byteSize: { type: Number, required: true },
    durationMs: Number,
    width: Number,
    height: Number,
    // Bytes are not replicated to Mongo; the key points at the local volume.
    storageKey: { type: String, required: true },
    checksum: String,
    createdAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false },
);

const GlobalAnnouncementSchema = new Schema(
  {
    _id: { type: String, required: true },
    title: { type: String, required: true },
    body: { type: String, required: true },
    priority: { type: String, default: 'normal' },
    requiresAck: { type: Boolean, default: false },
    createdById: { type: String, required: true },
    publishedAt: ts,
    expiresAt: String,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false },
);

const GlobalAnnouncementAcknowledgmentSchema = new Schema(
  {
    _id: { type: String, required: true },
    announcementId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    storeId: { type: String, required: true, index: true },
    acknowledgedAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const GlobalAnnouncementAuditSchema = new Schema(
  {
    _id: { type: String, required: true },
    announcementId: { type: String, index: true },
    actorId: { type: String, required: true },
    action: { type: String, required: true },
    metadataJson: { type: String, default: '{}' },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const AuditEventSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, index: true },
    actorId: { type: String, index: true },
    actorEmail: String,
    action: { type: String, required: true, index: true },
    entityType: String,
    entityId: String,
    metadataJson: { type: String, default: '{}' },
    ip: String,
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const InventoryAuditSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    productId: { type: String, required: true, index: true },
    actorId: { type: String, required: true },
    delta: { type: Number, required: true },
    beforeQty: { type: Number, required: true },
    afterQty: { type: Number, required: true },
    reason: { type: String, required: true },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const FinanceAccountSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    kind: { type: String, required: true },
    provider: { type: String, default: '' },
    accountRef: { type: String, default: '' },
    note: { type: String, default: '' },
    status: { type: String, default: 'active' },
    createdBy: String,
    createdAt: ts,
    updatedAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const FinancePaymentAccountSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    method: { type: String, required: true },
    accountId: { type: String, required: true, index: true },
    updatedBy: String,
    updatedAt: ts,
  },
  { _id: false, versionKey: false, strict: false, indexes: [{ key: { storeId: 1, method: 1 }, unique: true }] },
);

const FinanceTransactionSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    type: { type: String, required: true, index: true },
    category: { type: String, default: 'general' },
    description: { type: String, default: '' },
    amountCents: { type: Number, required: true },
    currency: { type: String, required: true },
    occurredAt: { type: String, required: true, index: true },
    createdBy: String,
    sourceType: String,
    sourceId: String,
    reversalOfId: String,
    metadataJson: { type: String, default: '{}' },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const FinanceEntrySchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    transactionId: { type: String, required: true, index: true },
    accountId: { type: String, required: true, index: true },
    amountCents: { type: Number, required: true },
    memo: { type: String, default: '' },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const FinanceReconciliationSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    accountId: { type: String, required: true, index: true },
    countedCents: { type: Number, required: true },
    expectedCents: { type: Number, required: true },
    varianceCents: { type: Number, required: true },
    note: { type: String, default: '' },
    status: { type: String, default: 'matched' },
    adjustmentTransactionId: String,
    reconciledBy: { type: String, required: true },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const StorefrontContactSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    storefrontId: { type: String, required: true, index: true },
    customerName: { type: String, required: true },
    customerEmail: { type: String, required: true, index: true },
    customerPhone: { type: String, default: '' },
    subject: { type: String, default: '' },
    message: { type: String, required: true },
    status: { type: String, default: 'unread', index: true },
    replyNote: { type: String, default: '' },
    repliedById: String,
    repliedAt: String,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false },
);

const ProductCategorySchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    description: { type: String, default: '' },
    parentId: { type: String, default: null, index: true },
    position: { type: Number, default: 0 },
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false, indexes: [{ key: { storeId: 1, name: 1 }, unique: true }] },
);

const ProductSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    sku: { type: String, required: true, index: true },
    name: { type: String, required: true },
    description: { type: String, default: '' },
    categoryId: { type: String, default: null, index: true },
    costCents: { type: Number, default: 0 },
    sellCents: { type: Number, default: 0 },
    stockQty: { type: Number, default: 0 },
    lowStockThreshold: { type: Number, default: 5 },
    active: { type: Boolean, default: true },
    trackStock: { type: Boolean, default: true },
    onlinePublished: { type: Boolean, default: true },
    onlineFeatured: { type: Boolean, default: false },
    onlinePriceCents: { type: Number, default: null },
    onlineCompareAtCents: { type: Number, default: null },
    onlineImagesJson: { type: String, default: '[]' },
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false, indexes: [{ key: { storeId: 1, sku: 1 }, unique: true }] },
);

const CustomerSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    phone: { type: String, default: '' },
    email: { type: String, default: '' },
    notes: { type: String, default: '' },
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false },
);

const SaleSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    customerId: String,
    cashierId: { type: String, required: true },
    subtotalCents: Number,
    discountCents: { type: Number, default: 0 },
    totalCents: { type: Number, required: true },
    paymentMethod: { type: String, default: 'cash' },
    receiptNumber: { type: String, required: true },
    status: { type: String, default: 'completed' },
    note: { type: String, default: '' },
    idempotencyKey: { type: String, index: true, sparse: true },
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
    // Purge metadata (enterprise-style void): retained so higher-ups can see
    // who removed a transaction and why, even after it left the live views.
    purgedAt: String,
    purgedBy: String,
    purgeReason: String,
  },
  { _id: false, versionKey: false, strict: false },
);

const SaleItemSchema = new Schema(
  {
    _id: { type: String, required: true },
    saleId: { type: String, required: true, index: true },
    productId: { type: String, required: true },
    variantId: String,
    variantLabel: String,
    productName: String,
    productSku: String,
    qty: Number,
    sellCentsSnapshot: Number,
    lineTotalCents: Number,
  },
  { _id: false, versionKey: false, strict: false },
);

const SalePaymentSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    saleId: { type: String, required: true, index: true },
    method: { type: String, required: true },
    amountCents: { type: Number, required: true },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const PosShiftSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    cashierId: { type: String, required: true },
    status: { type: String, default: 'open' },
    openingFloatCents: { type: Number, default: 0 },
    expectedCashCents: Number,
    countedCashCents: Number,
    varianceCents: Number,
    note: { type: String, default: '' },
    openedAt: ts,
    closedAt: String,
    closedById: String,
  },
  { _id: false, versionKey: false, strict: false },
);

const ProductVariantSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    productId: { type: String, required: true, index: true },
    sku: { type: String, required: true },
    name: { type: String, required: true },
    priceDeltaCents: { type: Number, default: 0 },
    stockQty: { type: Number, default: 0 },
    active: { type: Boolean, default: true },
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false },
);

const RefundSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    saleId: { type: String, required: true, index: true },
    cashierId: String,
    totalRefundCents: Number,
    reason: { type: String, default: '' },
    idempotencyKey: { type: String, index: true, sparse: true },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const RefundItemSchema = new Schema(
  {
    _id: { type: String, required: true },
    refundId: { type: String, required: true, index: true },
    saleItemId: { type: String, required: true },
    qty: Number,
    refundCents: Number,
  },
  { _id: false, versionKey: false, strict: false },
);

const StorefrontSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, unique: true, index: true },
    slug: { type: String, required: true, index: true },
    status: { type: String, default: 'draft' },
    domain: { type: String, index: true },
    domainStatus: { type: String, default: 'unverified' },
    domainVerificationToken: { type: String, default: '' },
    domainVerifiedAt: String,
    domainLastCheckedAt: String,
    themeJson: { type: String, default: '{}' },
    brandingJson: { type: String, default: '{}' },
    paymentJson: { type: String, default: '{}' },
    shippingJson: { type: String, default: '{}' },
    seoJson: { type: String, default: '{}' },
    createdBy: { type: String, required: true },
    createdAt: ts,
    updatedAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const StorefrontOrderSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    storefrontId: { type: String, required: true, index: true },
    number: { type: String, required: true },
    customerName: { type: String, required: true },
    customerEmail: { type: String, required: true },
    customerPhone: { type: String, default: '' },
    fulfillment: { type: String, default: 'pickup' },
    shippingAddress: { type: String, default: '' },
    note: { type: String, default: '' },
    subtotalCents: { type: Number, default: 0 },
    discountCents: { type: Number, default: 0 },
    couponId: { type: String, default: null },
    couponCode: { type: String, default: '' },
    shippingCents: { type: Number, default: 0 },
    totalCents: { type: Number, required: true },
    currency: { type: String, required: true },
    paymentMode: { type: String, default: 'manual' },
    paymentStatus: { type: String, default: 'pending' },
    paymentProvider: { type: String, default: '' },
    paymentReference: { type: String, default: '' },
    paymentUrl: { type: String, default: '' },
    saleId: String,
    status: { type: String, default: 'pending' },
    idempotencyKey: String,
    createdAt: ts,
    updatedAt: ts,
    paidAt: String,
    cancelledAt: String,
    fulfilledAt: String,
    trackingNumber: { type: String, default: '' },
    trackingUrl: { type: String, default: '' },
  },
  { _id: false, versionKey: false, strict: false, indexes: [{ key: { storefrontId: 1, number: 1 }, unique: true }] },
);

const StorefrontOrderItemSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    orderId: { type: String, required: true, index: true },
    productId: { type: String, required: true },
    variantId: String,
    variantLabel: String,
    productName: { type: String, default: '' },
    productSku: { type: String, default: '' },
    qty: { type: Number, required: true },
    unitPriceCents: { type: Number, required: true },
    lineTotalCents: { type: Number, required: true },
  },
  { _id: false, versionKey: false, strict: false },
);

const MediaAssetSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    ownerType: { type: String, required: true, index: true },
    ownerId: { type: String, required: true, index: true },
    mimeType: { type: String, required: true },
    fileName: { type: String, required: true },
    byteSize: { type: Number, required: true },
    width: Number,
    height: Number,
    storageKey: { type: String, required: true },
    createdBy: { type: String, required: true },
    createdAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false },
);

const StorefrontCouponSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    storefrontId: { type: String, required: true, index: true },
    code: { type: String, required: true },
    description: { type: String, default: '' },
    discountType: { type: String, required: true },
    discountValue: { type: Number, required: true },
    minOrderCents: { type: Number, default: 0 },
    maxUses: Number,
    usedCount: { type: Number, default: 0 },
    startsAt: String,
    expiresAt: String,
    active: { type: Number, default: 1 },
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false, indexes: [{ key: { storefrontId: 1, code: 1 } }] },
);

const SupplierSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    contactName: { type: String, default: '' },
    email: { type: String, default: '' },
    phone: { type: String, default: '' },
    address: { type: String, default: '' },
    notes: { type: String, default: '' },
    status: { type: String, default: 'active' },
    createdBy: String,
    createdAt: ts,
    updatedAt: ts,
  },
  { _id: false, versionKey: false, strict: false, indexes: [{ key: { storeId: 1, name: 1 } }] },
);

const PurchaseOrderSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    supplierId: { type: String, required: true, index: true },
    number: { type: String, required: true },
    status: { type: String, default: 'draft' },
    currency: { type: String, default: 'USD' },
    orderedAt: String,
    expectedAt: String,
    receivedAt: String,
    cancelledAt: String,
    notes: { type: String, default: '' },
    paymentStatus: { type: String, default: 'unpaid' },
    paidAt: String,
    paidFromAccountId: String,
    paymentTransactionId: String,
    subtotalCents: { type: Number, default: 0 },
    totalCents: { type: Number, default: 0 },
    receivedCents: { type: Number, default: 0 },
    createdBy: String,
    createdAt: ts,
    updatedAt: ts,
  },
  { _id: false, versionKey: false, strict: false, indexes: [{ key: { storeId: 1, number: 1 }, unique: true }] },
);

const PurchaseOrderLineSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    purchaseOrderId: { type: String, required: true, index: true },
    productId: { type: String, required: true, index: true },
    productName: { type: String, default: '' },
    productSku: { type: String, default: '' },
    qtyOrdered: { type: Number, default: 0 },
    qtyReceived: { type: Number, default: 0 },
    unitCostCents: { type: Number, default: 0 },
    lineTotalCents: { type: Number, default: 0 },
    createdAt: ts,
    updatedAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const PurchaseReceiptSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    purchaseOrderId: { type: String, required: true, index: true },
    receivedBy: { type: String, required: true },
    note: { type: String, default: '' },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const PurchaseReceiptLineSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    receiptId: { type: String, required: true, index: true },
    purchaseOrderLineId: { type: String, required: true },
    productId: { type: String, required: true },
    qty: { type: Number, default: 0 },
    unitCostCents: { type: Number, default: 0 },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const StockTransferSchema = new Schema(
  {
    _id: { type: String, required: true },
    number: { type: String, required: true, unique: true, index: true },
    fromStoreId: { type: String, required: true, index: true },
    toStoreId: { type: String, required: true, index: true },
    actorId: { type: String, required: true },
    status: { type: String, default: 'completed' },
    note: { type: String, default: '' },
    totalQty: { type: Number, required: true },
    totalCostCents: { type: Number, default: 0 },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const StockTransferItemSchema = new Schema(
  {
    _id: { type: String, required: true },
    transferId: { type: String, required: true, index: true },
    fromProductId: { type: String, required: true },
    toProductId: { type: String, required: true },
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    qty: { type: Number, required: true },
    unitCostCents: { type: Number, default: 0 },
  },
  { _id: false, versionKey: false, strict: false },
);

const StockTransferResolutionSchema = new Schema(
  {
    _id: { type: String, required: true },
    transferId: { type: String, required: true, unique: true, index: true },
    action: { type: String, required: true },
    actorId: { type: String, required: true },
    note: { type: String, default: '' },
    itemsJson: { type: String, default: '[]' },
    createdAt: ts,
  },
  { _id: false, versionKey: false, strict: false },
);

const StoreMessageEmojiSchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    emoji: { type: String, required: true },
    label: { type: String, default: '' },
    category: { type: String, default: 'ops' },
    position: { type: Number, default: 0 },
    createdById: { type: String, required: true },
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false },
);

const StoreQuickReplySchema = new Schema(
  {
    _id: { type: String, required: true },
    storeId: { type: String, required: true, index: true },
    title: { type: String, required: true },
    body: { type: String, required: true },
    position: { type: Number, default: 0 },
    createdById: { type: String, required: true },
    createdAt: ts,
    updatedAt: ts,
    deletedAt: String,
  },
  { _id: false, versionKey: false, strict: false },
);

// reuse same collection name so duplicate model registration errors don't fire
export const M = {
  User: mongoose.models.User || mongoose.model('User', UserSchema),
  Store: mongoose.models.Store || mongoose.model('Store', StoreSchema),
  Membership: mongoose.models.Membership || mongoose.model('Membership', MembershipSchema),
  Channel: mongoose.models.Channel || mongoose.model('Channel', ChannelSchema),
  ChannelParticipant: mongoose.models.ChannelParticipant || mongoose.model('ChannelParticipant', ChannelParticipantSchema),
  Message: mongoose.models.Message || mongoose.model('Message', MessageSchema),
  MessageRevision: mongoose.models.MessageRevision || mongoose.model('MessageRevision', MessageRevisionSchema),
  MessageAcknowledgment: mongoose.models.MessageAcknowledgment || mongoose.model('MessageAcknowledgment', MessageAcknowledgmentSchema),
  MessageAudit: mongoose.models.MessageAudit || mongoose.model('MessageAudit', MessageAuditSchema),
  MessageAttachment: mongoose.models.MessageAttachment || mongoose.model('MessageAttachment', MessageAttachmentSchema),
  StoreMessageEmoji: mongoose.models.StoreMessageEmoji || mongoose.model('StoreMessageEmoji', StoreMessageEmojiSchema),
  StoreQuickReply: mongoose.models.StoreQuickReply || mongoose.model('StoreQuickReply', StoreQuickReplySchema),
  InventoryAudit: mongoose.models.InventoryAudit || mongoose.model('InventoryAudit', InventoryAuditSchema),
  AuditEvent: mongoose.models.AuditEvent || mongoose.model('AuditEvent', AuditEventSchema),
  GlobalAnnouncement: mongoose.models.GlobalAnnouncement || mongoose.model('GlobalAnnouncement', GlobalAnnouncementSchema),
  GlobalAnnouncementAcknowledgment: mongoose.models.GlobalAnnouncementAcknowledgment || mongoose.model('GlobalAnnouncementAcknowledgment', GlobalAnnouncementAcknowledgmentSchema),
  GlobalAnnouncementAudit: mongoose.models.GlobalAnnouncementAudit || mongoose.model('GlobalAnnouncementAudit', GlobalAnnouncementAuditSchema),
  FinanceAccount: mongoose.models.FinanceAccount || mongoose.model('FinanceAccount', FinanceAccountSchema),
  FinancePaymentAccount: mongoose.models.FinancePaymentAccount || mongoose.model('FinancePaymentAccount', FinancePaymentAccountSchema),
  FinanceTransaction: mongoose.models.FinanceTransaction || mongoose.model('FinanceTransaction', FinanceTransactionSchema),
  FinanceEntry: mongoose.models.FinanceEntry || mongoose.model('FinanceEntry', FinanceEntrySchema),
  FinanceReconciliation: mongoose.models.FinanceReconciliation || mongoose.model('FinanceReconciliation', FinanceReconciliationSchema),
  ProductCategory: mongoose.models.ProductCategory || mongoose.model('ProductCategory', ProductCategorySchema),
  Product: mongoose.models.Product || mongoose.model('Product', ProductSchema),
  ProductVariant: mongoose.models.ProductVariant || mongoose.model('ProductVariant', ProductVariantSchema),
  Storefront: mongoose.models.Storefront || mongoose.model('Storefront', StorefrontSchema),
  StorefrontOrder: mongoose.models.StorefrontOrder || mongoose.model('StorefrontOrder', StorefrontOrderSchema),
  StorefrontOrderItem: mongoose.models.StorefrontOrderItem || mongoose.model('StorefrontOrderItem', StorefrontOrderItemSchema),
  MediaAsset: mongoose.models.MediaAsset || mongoose.model('MediaAsset', MediaAssetSchema),
  StorefrontCoupon: mongoose.models.StorefrontCoupon || mongoose.model('StorefrontCoupon', StorefrontCouponSchema),
  StorefrontContact: mongoose.models.StorefrontContact || mongoose.model('StorefrontContact', StorefrontContactSchema),
  Customer: mongoose.models.Customer || mongoose.model('Customer', CustomerSchema),
  Sale: mongoose.models.Sale || mongoose.model('Sale', SaleSchema),
  SaleItem: mongoose.models.SaleItem || mongoose.model('SaleItem', SaleItemSchema),
  SalePayment: mongoose.models.SalePayment || mongoose.model('SalePayment', SalePaymentSchema),
  PosShift: mongoose.models.PosShift || mongoose.model('PosShift', PosShiftSchema),
  Refund: mongoose.models.Refund || mongoose.model('Refund', RefundSchema),
  RefundItem: mongoose.models.RefundItem || mongoose.model('RefundItem', RefundItemSchema),
  Supplier: mongoose.models.Supplier || mongoose.model('Supplier', SupplierSchema),
  PurchaseOrder: mongoose.models.PurchaseOrder || mongoose.model('PurchaseOrder', PurchaseOrderSchema),
  PurchaseOrderLine: mongoose.models.PurchaseOrderLine || mongoose.model('PurchaseOrderLine', PurchaseOrderLineSchema),
  PurchaseReceipt: mongoose.models.PurchaseReceipt || mongoose.model('PurchaseReceipt', PurchaseReceiptSchema),
  PurchaseReceiptLine: mongoose.models.PurchaseReceiptLine || mongoose.model('PurchaseReceiptLine', PurchaseReceiptLineSchema),
  StockTransfer: mongoose.models.StockTransfer || mongoose.model('StockTransfer', StockTransferSchema),
  StockTransferItem: mongoose.models.StockTransferItem || mongoose.model('StockTransferItem', StockTransferItemSchema),
  StockTransferResolution: mongoose.models.StockTransferResolution || mongoose.model('StockTransferResolution', StockTransferResolutionSchema),
};
