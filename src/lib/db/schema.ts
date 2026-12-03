// SQLite schema — single source of truth for the local DB.
// Migrations are idempotent and tracked in the `meta` table.

import type { Database as DB } from 'better-sqlite3';

export type Migration = { id: string; /** A migration may also include a `check` function that returns
 true if the migration has already been applied (e.g. when adding a column). */ check?: (d: DB) => boolean; sql: string };

function hasColumn(d: DB, table: string, column: string): boolean {
  // We interpolate the table name into the SQL (table identifiers aren't
  // bind-able), so the prepared statement must NOT receive any bind params.
  const stmt = d.prepare(`PRAGMA table_info(${table})`);
  const rows = stmt.all() as Array<{ name: string }>;
  return rows.some((r) => r.name === column);
}

function hasTable(d: DB, tableName: string): boolean {
  const row = d.prepare<[string], { name: string }>(
    "SELECT name FROM sqlite_master WHERE type='table' AND name = ?",
  ).get(tableName);
  return !!row;
}

function hasIndex(d: DB, indexName: string): boolean {
  const stmt = d.prepare(`SELECT name FROM sqlite_master WHERE type='index' AND name = ?`);
  const rows = stmt.all(indexName) as Array<{ name: string }>;
  return rows.length > 0;
}

function hasTrigger(d: DB, triggerName: string): boolean {
  const row = d.prepare<[string], { name: string }>(
    "SELECT name FROM sqlite_master WHERE type='trigger' AND name = ?",
  ).get(triggerName);
  return !!row;
}

export const MIGRATIONS: Migration[] = [
  {
    id: '0001_initial',
    sql: `
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        passwordHash TEXT NOT NULL,
        isRoot INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

      CREATE TABLE IF NOT EXISTS stores (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        brandJson TEXT NOT NULL DEFAULT '{}',
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_stores_slug ON stores(slug);

      CREATE TABLE IF NOT EXISTS memberships (
        id TEXT PRIMARY KEY,
        userId TEXT NOT NULL,
        storeId TEXT NOT NULL,
        role TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT,
        UNIQUE(userId, storeId),
        FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(userId);
      CREATE INDEX IF NOT EXISTS idx_memberships_store ON memberships(storeId);

      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        sku TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        costCents INTEGER NOT NULL DEFAULT 0,
        sellCents INTEGER NOT NULL DEFAULT 0,
        stockQty INTEGER NOT NULL DEFAULT 0,
        lowStockThreshold INTEGER NOT NULL DEFAULT 5,
        active INTEGER NOT NULL DEFAULT 1,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT,
        UNIQUE(storeId, sku),
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_products_store ON products(storeId);
      CREATE INDEX IF NOT EXISTS idx_products_name ON products(storeId, name);

      CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_customers_store ON customers(storeId);

      CREATE TABLE IF NOT EXISTS sales (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        customerId TEXT,
        cashierId TEXT NOT NULL,
        subtotalCents INTEGER NOT NULL,
        discountCents INTEGER NOT NULL DEFAULT 0,
        totalCents INTEGER NOT NULL,
        paymentMethod TEXT NOT NULL DEFAULT 'cash',
        receiptNumber TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'completed',
        note TEXT NOT NULL DEFAULT '',
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_sales_store ON sales(storeId);
      CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(storeId, createdAt);

      CREATE TABLE IF NOT EXISTS sale_items (
        id TEXT PRIMARY KEY,
        saleId TEXT NOT NULL,
        productId TEXT NOT NULL,
        productName TEXT NOT NULL,
        productSku TEXT NOT NULL,
        qty INTEGER NOT NULL,
        sellCentsSnapshot INTEGER NOT NULL,
        lineTotalCents INTEGER NOT NULL,
        FOREIGN KEY(saleId) REFERENCES sales(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(saleId);

      CREATE TABLE IF NOT EXISTS refunds (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        saleId TEXT NOT NULL,
        cashierId TEXT NOT NULL,
        totalRefundCents INTEGER NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        createdAt TEXT NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(saleId) REFERENCES sales(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_refunds_store ON refunds(storeId);
      CREATE INDEX IF NOT EXISTS idx_refunds_sale ON refunds(saleId);

      CREATE TABLE IF NOT EXISTS refund_items (
        id TEXT PRIMARY KEY,
        refundId TEXT NOT NULL,
        saleItemId TEXT NOT NULL,
        qty INTEGER NOT NULL,
        refundCents INTEGER NOT NULL,
        FOREIGN KEY(refundId) REFERENCES refunds(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_refund_items_refund ON refund_items(refundId);

      CREATE TABLE IF NOT EXISTS outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        op TEXT NOT NULL,
        collection TEXT NOT NULL,
        docId TEXT NOT NULL,
        payloadJson TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        syncedAt TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_outbox_unsynced ON outbox(syncedAt);
    `,
  },
  {
    id: '0003_messaging',
    sql: `
      CREATE TABLE IF NOT EXISTS channels (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        slug TEXT NOT NULL,
        directKey TEXT,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'general',
        createdById TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT,
        UNIQUE(storeId, slug),
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(createdById) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_channels_store ON channels(storeId, createdAt);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_channels_direct_key ON channels(storeId, directKey) WHERE directKey IS NOT NULL;

      CREATE TABLE IF NOT EXISTS channel_participants (
        channelId TEXT NOT NULL,
        storeId TEXT NOT NULL,
        userId TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        PRIMARY KEY(channelId, userId),
        FOREIGN KEY(channelId) REFERENCES channels(id) ON DELETE CASCADE,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_channel_participants_user ON channel_participants(storeId, userId);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        channelId TEXT NOT NULL,
        authorId TEXT NOT NULL,
        parentId TEXT,
        body TEXT NOT NULL,
        reactionsJson TEXT NOT NULL DEFAULT '{}',
        pinned INTEGER NOT NULL DEFAULT 0,
        requiresAck INTEGER NOT NULL DEFAULT 0,
        editedAt TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(channelId) REFERENCES channels(id) ON DELETE CASCADE,
        FOREIGN KEY(authorId) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_messages_channel_created ON messages(channelId, createdAt);
      CREATE INDEX IF NOT EXISTS idx_messages_store_created ON messages(storeId, createdAt);
      CREATE INDEX IF NOT EXISTS idx_messages_parent ON messages(parentId);

      CREATE TABLE IF NOT EXISTS channel_reads (
        channelId TEXT NOT NULL,
        userId TEXT NOT NULL,
        lastReadAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        PRIMARY KEY(channelId, userId),
        FOREIGN KEY(channelId) REFERENCES channels(id) ON DELETE CASCADE,
        FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS message_acknowledgments (
        messageId TEXT NOT NULL,
        userId TEXT NOT NULL,
        acknowledgedAt TEXT NOT NULL,
        PRIMARY KEY(messageId, userId),
        FOREIGN KEY(messageId) REFERENCES messages(id) ON DELETE CASCADE,
        FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_message_acks_message ON message_acknowledgments(messageId);

      CREATE TABLE IF NOT EXISTS message_audit (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        messageId TEXT,
        channelId TEXT,
        actorId TEXT NOT NULL,
        action TEXT NOT NULL,
        metadataJson TEXT NOT NULL DEFAULT '{}',
        createdAt TEXT NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(messageId) REFERENCES messages(id) ON DELETE SET NULL,
        FOREIGN KEY(channelId) REFERENCES channels(id) ON DELETE SET NULL,
        FOREIGN KEY(actorId) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_message_audit_store_created ON message_audit(storeId, createdAt);
    `,
  },
  {
    id: '0002_idempotency',
    // Idempotency keys: re-running the same checkout / refund request (e.g. a
    // retried POST) must yield the same persisted record, not a duplicate.
    //
    // Safe on existing schemas: `ALTER TABLE ... ADD COLUMN` fails if the column
    // is already there. We pre-check with `PRAGMA table_info` and skip the
    // ALTER (and the partial index creation) when not needed. The migration is
    // recorded in `meta` only after both schema changes succeed.
    check: (d) => hasColumn(d, 'sales', 'idempotencyKey')
      && hasColumn(d, 'refunds', 'idempotencyKey')
      && hasIndex(d, 'idx_sales_idemp')
      && hasIndex(d, 'idx_refunds_idemp'),
    sql: `
      ALTER TABLE sales ADD COLUMN idempotencyKey TEXT;
      ALTER TABLE refunds ADD COLUMN idempotencyKey TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_idemp
        ON sales(storeId, idempotencyKey)
        WHERE idempotencyKey IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_refunds_idemp
        ON refunds(storeId, idempotencyKey)
        WHERE idempotencyKey IS NOT NULL;
    `,
  },
  {
    id: '0004_direct_messaging',
    // Direct conversations are participant-scoped channels. The directKey
    // index guarantees one stable conversation per pair inside a store.
    check: (d) => hasColumn(d, 'channels', 'directKey')
      && hasTable(d, 'channel_participants')
      && hasIndex(d, 'idx_channels_direct_key')
      && hasIndex(d, 'idx_channel_participants_user'),
    sql: `
      ALTER TABLE channels ADD COLUMN directKey TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_channels_direct_key ON channels(storeId, directKey) WHERE directKey IS NOT NULL;
      CREATE TABLE IF NOT EXISTS channel_participants (
        channelId TEXT NOT NULL,
        storeId TEXT NOT NULL,
        userId TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        PRIMARY KEY(channelId, userId),
        FOREIGN KEY(channelId) REFERENCES channels(id) ON DELETE CASCADE,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_channel_participants_user ON channel_participants(storeId, userId);
    `,
  },
  {
    id: '0005_messaging_governance',
    check: (d) => {
      if (!hasTable(d, 'message_revisions') || !hasIndex(d, 'idx_message_revisions_message')) return false;
      const revisionCount = d.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM message_revisions').get()?.count ?? 0;
      const messageCount = d.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM messages').get()?.count ?? 0;
      return revisionCount >= messageCount
        && hasTrigger(d, 'prevent_message_audit_update')
        && hasTrigger(d, 'prevent_message_audit_delete')
        && hasTrigger(d, 'prevent_message_revision_update')
        && hasTrigger(d, 'prevent_message_revision_delete')
        && hasTrigger(d, 'validate_channel_participant_store_insert')
        && hasTrigger(d, 'validate_channel_participant_store_update');
    },
    sql: `
      CREATE TABLE IF NOT EXISTS message_revisions (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        messageId TEXT NOT NULL,
        version INTEGER NOT NULL,
        body TEXT NOT NULL,
        revisedById TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        UNIQUE(messageId, version),
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(messageId) REFERENCES messages(id) ON DELETE CASCADE,
        FOREIGN KEY(revisedById) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_message_revisions_message ON message_revisions(messageId, version);
      INSERT OR IGNORE INTO message_revisions(id,storeId,messageId,version,body,revisedById,createdAt)
        SELECT id || ':v1', storeId, id, 1, body, authorId, createdAt FROM messages;
      INSERT INTO outbox(op,collection,docId,payloadJson,createdAt)
        SELECT 'upsert', 'MessageRevision', r.id,
          json_object('id', r.id, 'storeId', r.storeId, 'messageId', r.messageId, 'version', r.version, 'body', r.body, 'revisedById', r.revisedById, 'createdAt', r.createdAt),
          r.createdAt
        FROM message_revisions r
        WHERE NOT EXISTS (SELECT 1 FROM outbox o WHERE o.collection='MessageRevision' AND o.docId=r.id);

      CREATE TRIGGER IF NOT EXISTS prevent_message_audit_update
      BEFORE UPDATE ON message_audit
      BEGIN
        SELECT RAISE(ABORT, 'message audit is append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_message_audit_delete
      BEFORE DELETE ON message_audit
      BEGIN
        SELECT RAISE(ABORT, 'message audit is append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_message_revision_update
      BEFORE UPDATE ON message_revisions
      BEGIN
        SELECT RAISE(ABORT, 'message revisions are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_message_revision_delete
      BEFORE DELETE ON message_revisions
      BEGIN
        SELECT RAISE(ABORT, 'message revisions are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS validate_channel_participant_store_insert
      BEFORE INSERT ON channel_participants
      WHEN NOT EXISTS (SELECT 1 FROM channels WHERE id=NEW.channelId AND storeId=NEW.storeId)
      BEGIN
        SELECT RAISE(ABORT, 'channel participant store mismatch');
      END;
      CREATE TRIGGER IF NOT EXISTS validate_channel_participant_store_update
      BEFORE UPDATE OF channelId,storeId ON channel_participants
      WHEN NOT EXISTS (SELECT 1 FROM channels WHERE id=NEW.channelId AND storeId=NEW.storeId)
      BEGIN
        SELECT RAISE(ABORT, 'channel participant store mismatch');
      END;
    `,
  },
  {
    id: '0006_inventory_audit',
    check: (d) => hasTable(d, 'inventory_audit')
      && ['storeId', 'productId', 'actorId', 'delta', 'beforeQty', 'afterQty', 'reason', 'createdAt'].every((column) => hasColumn(d, 'inventory_audit', column))
      && hasIndex(d, 'idx_inventory_audit_store_created')
      && hasIndex(d, 'idx_inventory_audit_product_created')
      && hasTrigger(d, 'prevent_inventory_audit_update')
      && hasTrigger(d, 'prevent_inventory_audit_delete'),
    sql: `
      CREATE TABLE IF NOT EXISTS inventory_audit (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        productId TEXT NOT NULL,
        actorId TEXT NOT NULL,
        delta INTEGER NOT NULL,
        beforeQty INTEGER NOT NULL,
        afterQty INTEGER NOT NULL,
        reason TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(productId) REFERENCES products(id) ON DELETE SET NULL,
        FOREIGN KEY(actorId) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_inventory_audit_store_created ON inventory_audit(storeId, createdAt);
      CREATE INDEX IF NOT EXISTS idx_inventory_audit_product_created ON inventory_audit(productId, createdAt);
      CREATE TRIGGER IF NOT EXISTS prevent_inventory_audit_update
      BEFORE UPDATE ON inventory_audit
      BEGIN
        SELECT RAISE(ABORT, 'inventory audit is append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_inventory_audit_delete
      BEFORE DELETE ON inventory_audit
      BEGIN
        SELECT RAISE(ABORT, 'inventory audit is append-only');
      END;
    `,
  },
  {
    id: '0007_global_announcements',
    check: (d) => hasTable(d, 'global_announcements')
      && hasTable(d, 'global_announcement_acknowledgments')
      && hasTable(d, 'global_announcement_audit')
      && hasIndex(d, 'idx_global_announcements_active')
      && hasIndex(d, 'idx_global_announcement_acks_announcement')
      && hasIndex(d, 'idx_global_announcement_audit_created')
      && hasTrigger(d, 'prevent_global_announcement_ack_update')
      && hasTrigger(d, 'prevent_global_announcement_ack_delete')
      && hasTrigger(d, 'prevent_global_announcement_audit_update')
      && hasTrigger(d, 'prevent_global_announcement_audit_delete'),
    sql: `
      CREATE TABLE IF NOT EXISTS global_announcements (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'normal',
        requiresAck INTEGER NOT NULL DEFAULT 0,
        createdById TEXT NOT NULL,
        publishedAt TEXT NOT NULL,
        expiresAt TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT,
        FOREIGN KEY(createdById) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_global_announcements_active ON global_announcements(publishedAt, expiresAt, deletedAt);

      CREATE TABLE IF NOT EXISTS global_announcement_acknowledgments (
        announcementId TEXT NOT NULL,
        userId TEXT NOT NULL,
        storeId TEXT NOT NULL,
        acknowledgedAt TEXT NOT NULL,
        PRIMARY KEY(announcementId, userId),
        FOREIGN KEY(announcementId) REFERENCES global_announcements(id) ON DELETE CASCADE,
        FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_global_announcement_acks_announcement ON global_announcement_acknowledgments(announcementId);
      CREATE TRIGGER IF NOT EXISTS prevent_global_announcement_ack_update
      BEFORE UPDATE ON global_announcement_acknowledgments
      BEGIN
        SELECT RAISE(ABORT, 'global announcement acknowledgments are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_global_announcement_ack_delete
      BEFORE DELETE ON global_announcement_acknowledgments
      BEGIN
        SELECT RAISE(ABORT, 'global announcement acknowledgments are append-only');
      END;

      CREATE TABLE IF NOT EXISTS global_announcement_audit (
        id TEXT PRIMARY KEY,
        announcementId TEXT,
        actorId TEXT NOT NULL,
        action TEXT NOT NULL,
        metadataJson TEXT NOT NULL DEFAULT '{}',
        createdAt TEXT NOT NULL,
        FOREIGN KEY(announcementId) REFERENCES global_announcements(id) ON DELETE SET NULL,
        FOREIGN KEY(actorId) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_global_announcement_audit_created ON global_announcement_audit(createdAt);
      CREATE TRIGGER IF NOT EXISTS prevent_global_announcement_audit_update
      BEFORE UPDATE ON global_announcement_audit
      BEGIN
        SELECT RAISE(ABORT, 'global announcement audit is append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_global_announcement_audit_delete
      BEFORE DELETE ON global_announcement_audit
      BEGIN
        SELECT RAISE(ABORT, 'global announcement audit is append-only');
      END;
    `,
  },
  {
    id: '0008_audit_events',
    check: (d) => hasTable(d, 'audit_events')
      && ['storeId', 'actorId', 'actorEmail', 'action', 'entityType', 'entityId', 'metadataJson', 'ip', 'createdAt'].every((column) => hasColumn(d, 'audit_events', column))
      && hasIndex(d, 'idx_audit_events_store_created')
      && hasIndex(d, 'idx_audit_events_actor_created')
      && hasIndex(d, 'idx_audit_events_action_created')
      && hasTrigger(d, 'prevent_audit_events_update')
      && hasTrigger(d, 'prevent_audit_events_delete'),
    sql: `
      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        storeId TEXT,
        actorId TEXT,
        actorEmail TEXT,
        action TEXT NOT NULL,
        entityType TEXT,
        entityId TEXT,
        metadataJson TEXT NOT NULL DEFAULT '{}',
        ip TEXT,
        createdAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_events_store_created ON audit_events(storeId, createdAt);
      CREATE INDEX IF NOT EXISTS idx_audit_events_actor_created ON audit_events(actorId, createdAt);
      CREATE INDEX IF NOT EXISTS idx_audit_events_action_created ON audit_events(action, createdAt);
      CREATE TRIGGER IF NOT EXISTS prevent_audit_events_update
      BEFORE UPDATE ON audit_events
      BEGIN
        SELECT RAISE(ABORT, 'audit events are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_audit_events_delete
      BEFORE DELETE ON audit_events
      BEGIN
        SELECT RAISE(ABORT, 'audit events are append-only');
      END;
    `,
  },
  {
    id: '0009_rate_limits',
    check: (d) => hasTable(d, 'rate_limit_hits')
      && hasIndex(d, 'idx_rate_limit_hits_key_created'),
    sql: `
      CREATE TABLE IF NOT EXISTS rate_limit_hits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT NOT NULL,
        createdAt INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rate_limit_hits_key_created ON rate_limit_hits(key, createdAt);
    `,
  },
  {
    id: '0010_multi_role',
    // Memberships can now hold several roles (e.g. SALES_AGENT + INVENTORY).
    // The legacy `role` column remains as the primary/display role; `rolesJson`
    // holds the authoritative list. Existing rows are backfilled from `role`.
    check: (d) => hasColumn(d, 'memberships', 'rolesJson'),
    sql: `
      ALTER TABLE memberships ADD COLUMN rolesJson TEXT;
      UPDATE memberships SET rolesJson = json_array(role) WHERE rolesJson IS NULL;
    `,
  },
  {
    id: '0011_service_products',
    // Products can be services (device charging, repairs, etc.) that have no
    // stock. `trackStock = 0` means checkout/refund never mutate inventory and
    // low-stock alerts ignore them. Existing products default to tracked (1).
    check: (d) => hasColumn(d, 'products', 'trackStock'),
    sql: `
      ALTER TABLE products ADD COLUMN trackStock INTEGER NOT NULL DEFAULT 1;
    `,
  },
  {
    id: '0012_message_attachments',
    // WhatsApp-style rich messages: images, video, voice notes, and documents.
    // Binary bytes live on the local filesystem (see lib/messaging/attachments);
    // only metadata is stored here so the DB stays small and stays in the
    // outbox/Mongo sync path. A message may be attachment-only (empty body).
    check: (d) => hasTable(d, 'message_attachments')
      && ['storeId', 'channelId', 'messageId', 'uploadedById', 'kind', 'mimeType', 'fileName', 'byteSize', 'durationMs', 'width', 'height', 'storageKey', 'checksum', 'createdAt', 'deletedAt']
        .every((column) => hasColumn(d, 'message_attachments', column))
      && hasIndex(d, 'idx_message_attachments_message')
      && hasIndex(d, 'idx_message_attachments_store_created'),
    sql: `
      CREATE TABLE IF NOT EXISTS message_attachments (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        channelId TEXT NOT NULL,
        messageId TEXT NOT NULL,
        uploadedById TEXT NOT NULL,
        kind TEXT NOT NULL,
        mimeType TEXT NOT NULL,
        fileName TEXT NOT NULL,
        byteSize INTEGER NOT NULL,
        durationMs INTEGER,
        width INTEGER,
        height INTEGER,
        storageKey TEXT NOT NULL,
        checksum TEXT,
        createdAt TEXT NOT NULL,
        deletedAt TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(channelId) REFERENCES channels(id) ON DELETE CASCADE,
        FOREIGN KEY(messageId) REFERENCES messages(id) ON DELETE CASCADE,
        FOREIGN KEY(uploadedById) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_message_attachments_message ON message_attachments(messageId, createdAt);
      CREATE INDEX IF NOT EXISTS idx_message_attachments_store_created ON message_attachments(storeId, createdAt);
    `,
  },
  {
    id: '0013_sales_purge',
    // Enterprise-style purge of a mistaken sale: the row is soft-deleted
    // (deletedAt) and excluded from every sales/report query for all roles,
    // while the purge metadata stays on the record so higher-ups (and the
    // append-only audit log) can always see who removed it and why.
    check: (d) => hasColumn(d, 'sales', 'purgedAt')
      && hasColumn(d, 'sales', 'purgedBy')
      && hasColumn(d, 'sales', 'purgeReason'),
    sql: `
      ALTER TABLE sales ADD COLUMN purgedAt TEXT;
      ALTER TABLE sales ADD COLUMN purgedBy TEXT;
      ALTER TABLE sales ADD COLUMN purgeReason TEXT;
    `,
  },
  {
    id: '0014_finance_ledger',
    // Treasury / account-management ledger.
    //
    // Balances are NEVER stored as mutable columns: they are derived from
    // `finance_entries`, an append-only journal. Corrections are reversing
    // entries, never edits. `finance_transactions` groups balanced entries
    // (a transfer has two lines; expenses/sales have one account line).
    //
    // Automatic posts from checkout/refund/purge live in the same SQLite
    // transaction as the sale itself, so money can never move without a sale
    // or a sale exist without its cash movement.
    check: (d) => hasTable(d, 'finance_accounts')
      && hasTable(d, 'finance_payment_accounts')
      && hasTable(d, 'finance_transactions')
      && hasTable(d, 'finance_entries')
      && hasTable(d, 'finance_reconciliations')
      && hasIndex(d, 'idx_finance_entries_account_created')
      && hasTrigger(d, 'prevent_finance_tx_update')
      && hasTrigger(d, 'prevent_finance_tx_delete')
      && hasTrigger(d, 'prevent_finance_entry_update')
      && hasTrigger(d, 'prevent_finance_entry_delete')
      && hasTrigger(d, 'prevent_finance_reconciliation_update')
      && hasTrigger(d, 'prevent_finance_reconciliation_delete'),
    sql: `
      CREATE TABLE IF NOT EXISTS finance_accounts (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'cash',
        provider TEXT NOT NULL DEFAULT '',
        accountRef TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        createdBy TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(createdBy) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_finance_accounts_store ON finance_accounts(storeId, status);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_finance_accounts_active_name
        ON finance_accounts(storeId, name COLLATE NOCASE)
        WHERE status != 'archived';

      CREATE TABLE IF NOT EXISTS finance_payment_accounts (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        method TEXT NOT NULL,
        accountId TEXT NOT NULL,
        updatedBy TEXT,
        updatedAt TEXT NOT NULL,
        UNIQUE(storeId, method),
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(accountId) REFERENCES finance_accounts(id),
        FOREIGN KEY(updatedBy) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_finance_payments_store ON finance_payment_accounts(storeId);

      CREATE TABLE IF NOT EXISTS finance_transactions (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        type TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        description TEXT NOT NULL DEFAULT '',
        amountCents INTEGER NOT NULL,
        currency TEXT NOT NULL,
        occurredAt TEXT NOT NULL,
        createdBy TEXT,
        sourceType TEXT,
        sourceId TEXT,
        reversalOfId TEXT,
        metadataJson TEXT NOT NULL DEFAULT '{}',
        createdAt TEXT NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(createdBy) REFERENCES users(id),
        FOREIGN KEY(reversalOfId) REFERENCES finance_transactions(id)
      );
      CREATE INDEX IF NOT EXISTS idx_finance_tx_store_occurred ON finance_transactions(storeId, occurredAt);
      CREATE INDEX IF NOT EXISTS idx_finance_tx_type_occurred ON finance_transactions(storeId, type, occurredAt);
      CREATE INDEX IF NOT EXISTS idx_finance_tx_source ON finance_transactions(storeId, sourceType, sourceId);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_finance_tx_source_unique
        ON finance_transactions(storeId, sourceType, sourceId, type)
        WHERE sourceType IS NOT NULL AND sourceId IS NOT NULL;

      CREATE TABLE IF NOT EXISTS finance_entries (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        transactionId TEXT NOT NULL,
        accountId TEXT NOT NULL,
        amountCents INTEGER NOT NULL,
        memo TEXT NOT NULL DEFAULT '',
        createdAt TEXT NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(transactionId) REFERENCES finance_transactions(id) ON DELETE CASCADE,
        FOREIGN KEY(accountId) REFERENCES finance_accounts(id)
      );
      CREATE INDEX IF NOT EXISTS idx_finance_entries_account_created ON finance_entries(storeId, accountId, createdAt);
      CREATE INDEX IF NOT EXISTS idx_finance_entries_tx ON finance_entries(transactionId);

      CREATE TABLE IF NOT EXISTS finance_reconciliations (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        accountId TEXT NOT NULL,
        countedCents INTEGER NOT NULL,
        expectedCents INTEGER NOT NULL,
        varianceCents INTEGER NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'matched',
        adjustmentTransactionId TEXT,
        reconciledBy TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(accountId) REFERENCES finance_accounts(id),
        FOREIGN KEY(adjustmentTransactionId) REFERENCES finance_transactions(id),
        FOREIGN KEY(reconciledBy) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_finance_reconciliations_account
        ON finance_reconciliations(storeId, accountId, createdAt);

      CREATE TRIGGER IF NOT EXISTS prevent_finance_tx_update
      BEFORE UPDATE ON finance_transactions
      BEGIN
        SELECT RAISE(ABORT, 'finance transactions are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_finance_tx_delete
      BEFORE DELETE ON finance_transactions
      BEGIN
        SELECT RAISE(ABORT, 'finance transactions are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_finance_entry_update
      BEFORE UPDATE ON finance_entries
      BEGIN
        SELECT RAISE(ABORT, 'finance entries are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_finance_entry_delete
      BEFORE DELETE ON finance_entries
      BEGIN
        SELECT RAISE(ABORT, 'finance entries are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_finance_reconciliation_update
      BEFORE UPDATE ON finance_reconciliations
      BEGIN
        SELECT RAISE(ABORT, 'finance reconciliations are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_finance_reconciliation_delete
      BEFORE DELETE ON finance_reconciliations
      BEGIN
        SELECT RAISE(ABORT, 'finance reconciliations are append-only');
      END;
    `,
  },
  {
    // Procurement closes the loop between inventory and the treasury ledger:
    // suppliers -> purchase orders -> receipts (stock in) -> payable -> payment.
    //
    // Receiving is append-only (receipts + receipt lines cannot be edited) and
    // updates stock at weighted-average cost in the same transaction. Goods can
    // be received on credit: the payable is derived from receivedCents until a
    // supplier payment posts an `expense` to the chosen finance account.
    id: '0015_procurement',
    check: (d) => hasTable(d, 'suppliers')
      && hasTable(d, 'purchase_orders')
      && hasTable(d, 'purchase_order_lines')
      && hasTable(d, 'purchase_receipts')
      && hasTable(d, 'purchase_receipt_lines')
      && hasIndex(d, 'idx_purchase_orders_store_status')
      && hasTrigger(d, 'prevent_purchase_receipt_update')
      && hasTrigger(d, 'prevent_purchase_receipt_delete')
      && hasTrigger(d, 'prevent_purchase_receipt_line_update')
      && hasTrigger(d, 'prevent_purchase_receipt_line_delete'),
    sql: `
      CREATE TABLE IF NOT EXISTS suppliers (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        name TEXT NOT NULL,
        contactName TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        createdBy TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(createdBy) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_suppliers_store ON suppliers(storeId, status);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_suppliers_active_name
        ON suppliers(storeId, name COLLATE NOCASE)
        WHERE status != 'archived';

      CREATE TABLE IF NOT EXISTS purchase_orders (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        supplierId TEXT NOT NULL,
        number TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        currency TEXT NOT NULL,
        orderedAt TEXT,
        expectedAt TEXT,
        receivedAt TEXT,
        cancelledAt TEXT,
        notes TEXT NOT NULL DEFAULT '',
        paymentStatus TEXT NOT NULL DEFAULT 'unpaid',
        paidAt TEXT,
        paidFromAccountId TEXT,
        paymentTransactionId TEXT,
        subtotalCents INTEGER NOT NULL DEFAULT 0,
        totalCents INTEGER NOT NULL DEFAULT 0,
        receivedCents INTEGER NOT NULL DEFAULT 0,
        createdBy TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        UNIQUE(storeId, number),
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(supplierId) REFERENCES suppliers(id),
        FOREIGN KEY(paidFromAccountId) REFERENCES finance_accounts(id),
        FOREIGN KEY(paymentTransactionId) REFERENCES finance_transactions(id),
        FOREIGN KEY(createdBy) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_purchase_orders_store_created
        ON purchase_orders(storeId, createdAt);
      CREATE INDEX IF NOT EXISTS idx_purchase_orders_store_status
        ON purchase_orders(storeId, status, createdAt);
      CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier
        ON purchase_orders(storeId, supplierId, status);

      CREATE TABLE IF NOT EXISTS purchase_order_lines (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        purchaseOrderId TEXT NOT NULL,
        productId TEXT NOT NULL,
        productName TEXT NOT NULL,
        productSku TEXT NOT NULL,
        qtyOrdered INTEGER NOT NULL,
        qtyReceived INTEGER NOT NULL DEFAULT 0,
        unitCostCents INTEGER NOT NULL,
        lineTotalCents INTEGER NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(purchaseOrderId) REFERENCES purchase_orders(id) ON DELETE CASCADE,
        FOREIGN KEY(productId) REFERENCES products(id)
      );
      CREATE INDEX IF NOT EXISTS idx_po_lines_order ON purchase_order_lines(purchaseOrderId);
      CREATE INDEX IF NOT EXISTS idx_po_lines_store_product ON purchase_order_lines(storeId, productId);

      CREATE TABLE IF NOT EXISTS purchase_receipts (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        purchaseOrderId TEXT NOT NULL,
        receivedBy TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        createdAt TEXT NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(purchaseOrderId) REFERENCES purchase_orders(id) ON DELETE CASCADE,
        FOREIGN KEY(receivedBy) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_purchase_receipts_order
        ON purchase_receipts(storeId, purchaseOrderId, createdAt);

      CREATE TABLE IF NOT EXISTS purchase_receipt_lines (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        receiptId TEXT NOT NULL,
        purchaseOrderLineId TEXT NOT NULL,
        productId TEXT NOT NULL,
        qty INTEGER NOT NULL,
        unitCostCents INTEGER NOT NULL,
        createdAt TEXT NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(receiptId) REFERENCES purchase_receipts(id) ON DELETE CASCADE,
        FOREIGN KEY(purchaseOrderLineId) REFERENCES purchase_order_lines(id),
        FOREIGN KEY(productId) REFERENCES products(id)
      );
      CREATE INDEX IF NOT EXISTS idx_purchase_receipt_lines_receipt
        ON purchase_receipt_lines(receiptId);

      CREATE TRIGGER IF NOT EXISTS prevent_purchase_receipt_update
      BEFORE UPDATE ON purchase_receipts
      BEGIN
        SELECT RAISE(ABORT, 'purchase receipts are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_purchase_receipt_delete
      BEFORE DELETE ON purchase_receipts
      BEGIN
        SELECT RAISE(ABORT, 'purchase receipts are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_purchase_receipt_line_update
      BEFORE UPDATE ON purchase_receipt_lines
      BEGIN
        SELECT RAISE(ABORT, 'purchase receipt lines are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_purchase_receipt_line_delete
      BEFORE DELETE ON purchase_receipt_lines
      BEGIN
        SELECT RAISE(ABORT, 'purchase receipt lines are append-only');
      END;
    `,
  },
  {
    // Storefront: one public, customer-facing channel per store. Products are
    // listed online (`products.onlinePublished`), customers place orders with
    // server-calculated prices, and a paid order becomes a normal sale (stock
    // decrement + finance ledger posting) in the same transaction.
    id: '0016_storefronts',
    check: (d) => hasTable(d, 'storefronts')
      && hasTable(d, 'storefront_orders')
      && hasTable(d, 'storefront_order_items')
      && hasColumn(d, 'products', 'onlinePublished')
      && hasIndex(d, 'idx_storefronts_slug')
      && hasIndex(d, 'idx_storefronts_domain')
      && hasIndex(d, 'idx_storefront_orders_store_created')
      && hasIndex(d, 'idx_storefront_orders_number')
      && hasIndex(d, 'idx_storefront_order_items_order'),
    sql: `
      ALTER TABLE products ADD COLUMN onlinePublished INTEGER NOT NULL DEFAULT 1;

      CREATE TABLE IF NOT EXISTS storefronts (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL UNIQUE,
        slug TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        domain TEXT,
        domainStatus TEXT NOT NULL DEFAULT 'unverified',
        themeJson TEXT NOT NULL DEFAULT '{}',
        brandingJson TEXT NOT NULL DEFAULT '{}',
        paymentJson TEXT NOT NULL DEFAULT '{}',
        shippingJson TEXT NOT NULL DEFAULT '{}',
        seoJson TEXT NOT NULL DEFAULT '{}',
        createdBy TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(createdBy) REFERENCES users(id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_storefronts_slug
        ON storefronts(slug COLLATE NOCASE);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_storefronts_domain
        ON storefronts(domain COLLATE NOCASE) WHERE domain IS NOT NULL;

      CREATE TABLE IF NOT EXISTS storefront_orders (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        storefrontId TEXT NOT NULL,
        number TEXT NOT NULL,
        customerName TEXT NOT NULL,
        customerEmail TEXT NOT NULL,
        customerPhone TEXT NOT NULL DEFAULT '',
        fulfillment TEXT NOT NULL DEFAULT 'pickup',
        shippingAddress TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        subtotalCents INTEGER NOT NULL,
        shippingCents INTEGER NOT NULL DEFAULT 0,
        totalCents INTEGER NOT NULL,
        currency TEXT NOT NULL,
        paymentMode TEXT NOT NULL DEFAULT 'manual',
        paymentStatus TEXT NOT NULL DEFAULT 'pending',
        paymentProvider TEXT NOT NULL DEFAULT '',
        paymentReference TEXT NOT NULL DEFAULT '',
        paymentUrl TEXT NOT NULL DEFAULT '',
        saleId TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        idempotencyKey TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        paidAt TEXT,
        cancelledAt TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(storefrontId) REFERENCES storefronts(id) ON DELETE CASCADE,
        FOREIGN KEY(saleId) REFERENCES sales(id),
        UNIQUE(storefrontId, number)
      );
      CREATE INDEX IF NOT EXISTS idx_storefront_orders_store_created
        ON storefront_orders(storeId, createdAt);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_storefront_orders_number
        ON storefront_orders(storefrontId, number);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_storefront_orders_idempotency
        ON storefront_orders(storefrontId, idempotencyKey)
        WHERE idempotencyKey IS NOT NULL;

      CREATE TABLE IF NOT EXISTS storefront_order_items (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        orderId TEXT NOT NULL,
        productId TEXT NOT NULL,
        productName TEXT NOT NULL,
        productSku TEXT NOT NULL,
        qty INTEGER NOT NULL,
        unitPriceCents INTEGER NOT NULL,
        lineTotalCents INTEGER NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(orderId) REFERENCES storefront_orders(id) ON DELETE CASCADE,
        FOREIGN KEY(productId) REFERENCES products(id)
      );
      CREATE INDEX IF NOT EXISTS idx_storefront_order_items_order
        ON storefront_order_items(orderId);
    `,
  },
  {
    // Enterprise storefront operations:
    //  - expiring stock reservations so an unpaid checkout cannot oversell
    //  - automated TXT domain-ownership verification
    //  - per-product storefront media and price overrides
    //  - fulfilment / tracking details on online orders
    id: '0017_storefront_operations',
    check: (d) => hasColumn(d, 'storefronts', 'domainVerificationToken')
      && hasColumn(d, 'storefronts', 'domainVerifiedAt')
      && hasColumn(d, 'storefronts', 'domainLastCheckedAt')
      && hasColumn(d, 'storefront_orders', 'fulfilledAt')
      && hasColumn(d, 'storefront_orders', 'trackingNumber')
      && hasColumn(d, 'storefront_orders', 'trackingUrl')
      && hasColumn(d, 'products', 'onlinePriceCents')
      && hasColumn(d, 'products', 'onlineImagesJson')
      && hasTable(d, 'storefront_stock_reservations')
      && hasIndex(d, 'idx_storefront_reservations_order')
      && hasIndex(d, 'idx_storefront_reservations_product')
      && hasIndex(d, 'idx_storefront_reservations_expiry'),
    sql: `
      ALTER TABLE storefronts ADD COLUMN domainVerificationToken TEXT NOT NULL DEFAULT '';
      ALTER TABLE storefronts ADD COLUMN domainVerifiedAt TEXT;
      ALTER TABLE storefronts ADD COLUMN domainLastCheckedAt TEXT;

      ALTER TABLE storefront_orders ADD COLUMN fulfilledAt TEXT;
      ALTER TABLE storefront_orders ADD COLUMN trackingNumber TEXT NOT NULL DEFAULT '';
      ALTER TABLE storefront_orders ADD COLUMN trackingUrl TEXT NOT NULL DEFAULT '';

      ALTER TABLE products ADD COLUMN onlinePriceCents INTEGER;
      ALTER TABLE products ADD COLUMN onlineImagesJson TEXT NOT NULL DEFAULT '[]';

      CREATE TABLE IF NOT EXISTS storefront_stock_reservations (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        storefrontId TEXT NOT NULL,
        orderId TEXT NOT NULL,
        productId TEXT NOT NULL,
        qty INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        expiresAt TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        releasedAt TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(storefrontId) REFERENCES storefronts(id) ON DELETE CASCADE,
        FOREIGN KEY(orderId) REFERENCES storefront_orders(id) ON DELETE CASCADE,
        FOREIGN KEY(productId) REFERENCES products(id)
      );
      CREATE INDEX IF NOT EXISTS idx_storefront_reservations_order
        ON storefront_stock_reservations(orderId);
      CREATE INDEX IF NOT EXISTS idx_storefront_reservations_product
        ON storefront_stock_reservations(storeId, productId, status);
      CREATE INDEX IF NOT EXISTS idx_storefront_reservations_expiry
        ON storefront_stock_reservations(status, expiresAt);
    `,
  },
  {
    // Storefront merchandising: a product can be highlighted in the public
    // shop's featured collection independently of being listed online.
    id: '0018_storefront_featured',
    check: (d) => hasColumn(d, 'products', 'onlineFeatured'),
    sql: `
      ALTER TABLE products ADD COLUMN onlineFeatured INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    // Store-scoped product categories. Names are unique per store and
    // soft-deleted so historic products never lose their grouping metadata.
    id: '0019_product_categories',
    check: (d) => hasTable(d, 'product_categories')
      && hasIndex(d, 'idx_product_categories_store')
      && hasIndex(d, 'idx_product_categories_unique_name'),
    sql: `
      CREATE TABLE IF NOT EXISTS product_categories (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        position INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_product_categories_store
        ON product_categories(storeId, position, name COLLATE NOCASE);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_product_categories_unique_name
        ON product_categories(storeId, name COLLATE NOCASE)
        WHERE deletedAt IS NULL;
    `,
  },
  {
    // Each product can belong to at most one category in its own store.
    id: '0020_product_category_assignment',
    check: (d) => hasColumn(d, 'products', 'categoryId')
      && hasIndex(d, 'idx_products_category'),
    sql: `
      ALTER TABLE products ADD COLUMN categoryId TEXT REFERENCES product_categories(id);
      CREATE INDEX IF NOT EXISTS idx_products_category
        ON products(storeId, categoryId);
    `,
  },
  {
    // Storefront media storage metadata (bytes live on UPLOAD_DIR volume),
    // product compare-at pricing, and promo/coupon discounts.
    id: '0021_storefront_media_and_promotions',
    check: (d) => hasTable(d, 'media_assets')
      && hasIndex(d, 'idx_media_assets_store_owner')
      && hasIndex(d, 'idx_media_assets_storage')
      && hasTable(d, 'storefront_coupons')
      && hasIndex(d, 'idx_storefront_coupons_unique_code')
      && hasIndex(d, 'idx_storefront_coupons_store')
      && hasColumn(d, 'products', 'onlineCompareAtCents')
      && hasColumn(d, 'storefront_orders', 'couponId')
      && hasColumn(d, 'storefront_orders', 'couponCode')
      && hasColumn(d, 'storefront_orders', 'discountCents'),
    sql: `
      CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        ownerType TEXT NOT NULL,
        ownerId TEXT NOT NULL,
        mimeType TEXT NOT NULL,
        fileName TEXT NOT NULL,
        byteSize INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        storageKey TEXT NOT NULL,
        createdBy TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        deletedAt TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_media_assets_store_owner
        ON media_assets(storeId, ownerType, ownerId, createdAt);
      CREATE INDEX IF NOT EXISTS idx_media_assets_storage
        ON media_assets(storageKey);

      CREATE TABLE IF NOT EXISTS storefront_coupons (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        storefrontId TEXT NOT NULL,
        code TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        discountType TEXT NOT NULL,
        discountValue INTEGER NOT NULL,
        minOrderCents INTEGER NOT NULL DEFAULT 0,
        maxUses INTEGER,
        usedCount INTEGER NOT NULL DEFAULT 0,
        startsAt TEXT,
        expiresAt TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(storefrontId) REFERENCES storefronts(id) ON DELETE CASCADE
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_storefront_coupons_unique_code
        ON storefront_coupons(storefrontId, code COLLATE NOCASE)
        WHERE deletedAt IS NULL;
      CREATE INDEX IF NOT EXISTS idx_storefront_coupons_store
        ON storefront_coupons(storeId, active);

      ALTER TABLE products ADD COLUMN onlineCompareAtCents INTEGER;
      ALTER TABLE storefront_orders ADD COLUMN couponId TEXT;
      ALTER TABLE storefront_orders ADD COLUMN couponCode TEXT NOT NULL DEFAULT '';
      ALTER TABLE storefront_orders ADD COLUMN discountCents INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    // Product subcategories via optional parentId.
    id: '0022_category_subcategories',
    check: (d) => hasColumn(d, 'product_categories', 'parentId')
      && hasIndex(d, 'idx_product_categories_parent'),
    sql: `
      ALTER TABLE product_categories ADD COLUMN parentId TEXT REFERENCES product_categories(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_product_categories_parent
        ON product_categories(storeId, parentId);
    `,
  },
  {
    // Storefront visitor contact inquiries table.
    id: '0023_storefront_contacts',
    check: (d) => hasTable(d, 'storefront_contacts')
      && hasIndex(d, 'idx_storefront_contacts_store'),
    sql: `
      CREATE TABLE IF NOT EXISTS storefront_contacts (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        storefrontId TEXT NOT NULL,
        customerName TEXT NOT NULL,
        customerEmail TEXT NOT NULL,
        customerPhone TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        message TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'unread',
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(storefrontId) REFERENCES storefronts(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_storefront_contacts_store
        ON storefront_contacts(storeId, status, createdAt);
    `,
  },
  {
    // Inter-store inventory transfers: atomic movement of stock between stores
    // with full item-level history and append-only triggers.
    id: '0024_stock_transfers',
    check: (d) => hasTable(d, 'stock_transfers')
      && hasTable(d, 'stock_transfer_items')
      && hasIndex(d, 'idx_stock_transfers_from')
      && hasIndex(d, 'idx_stock_transfers_to')
      && hasIndex(d, 'idx_stock_transfer_items_transfer')
      && hasTrigger(d, 'prevent_stock_transfer_update')
      && hasTrigger(d, 'prevent_stock_transfer_delete')
      && hasTrigger(d, 'prevent_stock_transfer_item_update')
      && hasTrigger(d, 'prevent_stock_transfer_item_delete'),
    sql: `
      CREATE TABLE IF NOT EXISTS stock_transfers (
        id TEXT PRIMARY KEY,
        number TEXT NOT NULL UNIQUE,
        fromStoreId TEXT NOT NULL,
        toStoreId TEXT NOT NULL,
        actorId TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'completed',
        note TEXT NOT NULL DEFAULT '',
        totalQty INTEGER NOT NULL,
        totalCostCents INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL,
        FOREIGN KEY(fromStoreId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(toStoreId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(actorId) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_stock_transfers_from
        ON stock_transfers(fromStoreId, createdAt);
      CREATE INDEX IF NOT EXISTS idx_stock_transfers_to
        ON stock_transfers(toStoreId, createdAt);

      CREATE TABLE IF NOT EXISTS stock_transfer_items (
        id TEXT PRIMARY KEY,
        transferId TEXT NOT NULL,
        fromProductId TEXT NOT NULL,
        toProductId TEXT NOT NULL,
        sku TEXT NOT NULL,
        productName TEXT NOT NULL,
        qty INTEGER NOT NULL,
        unitCostCents INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY(transferId) REFERENCES stock_transfers(id) ON DELETE CASCADE,
        FOREIGN KEY(fromProductId) REFERENCES products(id),
        FOREIGN KEY(toProductId) REFERENCES products(id)
      );
      CREATE INDEX IF NOT EXISTS idx_stock_transfer_items_transfer
        ON stock_transfer_items(transferId);

      CREATE TRIGGER IF NOT EXISTS prevent_stock_transfer_update
      BEFORE UPDATE ON stock_transfers
      BEGIN
        SELECT RAISE(ABORT, 'stock transfers are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_stock_transfer_delete
      BEFORE DELETE ON stock_transfers
      BEGIN
        SELECT RAISE(ABORT, 'stock transfers are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_stock_transfer_item_update
      BEFORE UPDATE ON stock_transfer_items
      BEGIN
        SELECT RAISE(ABORT, 'stock transfer items are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_stock_transfer_item_delete
      BEFORE DELETE ON stock_transfer_items
      BEGIN
        SELECT RAISE(ABORT, 'stock transfer items are append-only');
      END;
    `,
  },
  {
    // Store-scoped custom messaging emojis and quick responses.
    id: '0025_messaging_customization',
    check: (d) => hasTable(d, 'store_message_emojis')
      && hasTable(d, 'store_quick_replies')
      && hasIndex(d, 'idx_store_message_emojis_store')
      && hasIndex(d, 'idx_store_quick_replies_store'),
    sql: `
      CREATE TABLE IF NOT EXISTS store_message_emojis (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        emoji TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'ops',
        position INTEGER NOT NULL DEFAULT 0,
        createdById TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(createdById) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_store_message_emojis_store
        ON store_message_emojis(storeId, deletedAt, position, createdAt);

      CREATE TABLE IF NOT EXISTS store_quick_replies (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        createdById TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(createdById) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_store_quick_replies_store
        ON store_quick_replies(storeId, deletedAt, position, createdAt);
    `,
  },
  {
    // Platform operational advances:
    //  - split tender payments (sale_payments)
    //  - POS till shift drawer sessions (pos_shifts)
    //  - two-step inter-store transfer resolutions (append-only, preserving stock_transfers immutability)
    //  - product variants (product_variants + sale_items / storefront_order_items snapshot columns)
    //  - storefront contact inquiry reply tracking columns
    id: '0026_platform_advances',
    check: (d) => hasTable(d, 'sale_payments')
      && hasIndex(d, 'idx_sale_payments_sale')
      && hasIndex(d, 'idx_sale_payments_store')
      && hasTable(d, 'pos_shifts')
      && hasIndex(d, 'idx_pos_shifts_store_opened')
      && hasTable(d, 'stock_transfer_resolutions')
      && hasIndex(d, 'idx_stock_transfer_resolutions_transfer')
      && hasTrigger(d, 'prevent_stock_transfer_resolution_update')
      && hasTrigger(d, 'prevent_stock_transfer_resolution_delete')
      && hasTable(d, 'product_variants')
      && hasIndex(d, 'idx_product_variants_product')
      && hasIndex(d, 'idx_product_variants_store_sku')
      && hasColumn(d, 'sale_items', 'variantId')
      && hasColumn(d, 'sale_items', 'variantLabel')
      && hasColumn(d, 'storefront_order_items', 'variantId')
      && hasColumn(d, 'storefront_order_items', 'variantLabel')
      && hasColumn(d, 'storefront_contacts', 'replyNote')
      && hasColumn(d, 'storefront_contacts', 'repliedById')
      && hasColumn(d, 'storefront_contacts', 'repliedAt'),
    sql: `
      CREATE TABLE IF NOT EXISTS sale_payments (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        saleId TEXT NOT NULL,
        method TEXT NOT NULL,
        amountCents INTEGER NOT NULL,
        createdAt TEXT NOT NULL,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(saleId) REFERENCES sales(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_sale_payments_sale ON sale_payments(saleId);
      CREATE INDEX IF NOT EXISTS idx_sale_payments_store ON sale_payments(storeId, createdAt);

      CREATE TABLE IF NOT EXISTS pos_shifts (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        cashierId TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        openingFloatCents INTEGER NOT NULL DEFAULT 0,
        expectedCashCents INTEGER,
        countedCashCents INTEGER,
        varianceCents INTEGER,
        note TEXT NOT NULL DEFAULT '',
        openedAt TEXT NOT NULL,
        closedAt TEXT,
        closedById TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(cashierId) REFERENCES users(id),
        FOREIGN KEY(closedById) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_pos_shifts_store_opened ON pos_shifts(storeId, openedAt);

      CREATE TABLE IF NOT EXISTS stock_transfer_resolutions (
        id TEXT PRIMARY KEY,
        transferId TEXT NOT NULL UNIQUE,
        action TEXT NOT NULL,
        actorId TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        itemsJson TEXT NOT NULL DEFAULT '[]',
        createdAt TEXT NOT NULL,
        FOREIGN KEY(transferId) REFERENCES stock_transfers(id) ON DELETE CASCADE,
        FOREIGN KEY(actorId) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_stock_transfer_resolutions_transfer
        ON stock_transfer_resolutions(transferId, createdAt);
      CREATE TRIGGER IF NOT EXISTS prevent_stock_transfer_resolution_update
      BEFORE UPDATE ON stock_transfer_resolutions
      BEGIN
        SELECT RAISE(ABORT, 'stock transfer resolutions are append-only');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_stock_transfer_resolution_delete
      BEFORE DELETE ON stock_transfer_resolutions
      BEGIN
        SELECT RAISE(ABORT, 'stock transfer resolutions are append-only');
      END;

      CREATE TABLE IF NOT EXISTS product_variants (
        id TEXT PRIMARY KEY,
        storeId TEXT NOT NULL,
        productId TEXT NOT NULL,
        sku TEXT NOT NULL,
        name TEXT NOT NULL,
        priceDeltaCents INTEGER NOT NULL DEFAULT 0,
        stockQty INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        deletedAt TEXT,
        FOREIGN KEY(storeId) REFERENCES stores(id) ON DELETE CASCADE,
        FOREIGN KEY(productId) REFERENCES products(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_product_variants_product ON product_variants(storeId, productId);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_product_variants_store_sku
        ON product_variants(storeId, sku COLLATE NOCASE)
        WHERE deletedAt IS NULL;

      ALTER TABLE sale_items ADD COLUMN variantId TEXT;
      ALTER TABLE sale_items ADD COLUMN variantLabel TEXT;

      ALTER TABLE storefront_order_items ADD COLUMN variantId TEXT;
      ALTER TABLE storefront_order_items ADD COLUMN variantLabel TEXT;

      ALTER TABLE storefront_contacts ADD COLUMN replyNote TEXT NOT NULL DEFAULT '';
      ALTER TABLE storefront_contacts ADD COLUMN repliedById TEXT;
      ALTER TABLE storefront_contacts ADD COLUMN repliedAt TEXT;
    `,
  },
];

export { hasColumn, hasIndex, hasTable, hasTrigger };
