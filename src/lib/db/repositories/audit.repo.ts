// Unified append-only audit log (audit_events). Unlike domain-specific audit
// tables (message_audit, inventory_audit, global_announcement_audit), this is a
// single cross-cutting activity feed for security-relevant events: logins, role
// changes, price/product edits, and store switches.
//
// actorId/storeId deliberately have NO foreign keys so that (a) failed-login
// events can reference an unknown/absent user, and (b) events survive user or
// store deletion for compliance retention.

import { getDB } from '../sqlite';
import { nowISO, type AuditAction, type AuditEvent } from '../../types';
import { newId } from '../../ids';
import { writeTx } from './_tx';

export interface RecordAuditInput {
  storeId?: string | null;
  actorId?: string | null;
  actorEmail?: string | null;
  action: AuditAction;
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
}

function auditOutbox(event: AuditEvent) {
  return { op: 'upsert' as const, collection: 'AuditEvent', docId: event.id, payload: event };
}

/**
 * Insert an audit event into an ALREADY-OPEN transaction so the audited
 * action and its trail commit (or roll back) atomically. Used by e.g.
 * salesRepo.purge, which must never leave an un-purged row without its trail
 * or a purged row without one.
 */
export function recordInTx(d: import('better-sqlite3').Database, input: RecordAuditInput): { event: AuditEvent; outbox: ReturnType<typeof auditOutbox> } {
  const event: AuditEvent = {
    id: newId(),
    storeId: input.storeId ?? null,
    actorId: input.actorId ?? null,
    actorEmail: input.actorEmail ?? null,
    action: input.action,
    entityType: input.entityType ?? null,
    entityId: input.entityId ?? null,
    metadataJson: JSON.stringify(input.metadata ?? {}),
    ip: input.ip ?? null,
    createdAt: nowISO(),
  };
  d.prepare(
    `INSERT INTO audit_events(id,storeId,actorId,actorEmail,action,entityType,entityId,metadataJson,ip,createdAt)
     VALUES(?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    event.id,
    event.storeId,
    event.actorId,
    event.actorEmail,
    event.action,
    event.entityType,
    event.entityId,
    event.metadataJson,
    event.ip,
    event.createdAt,
  );
  return { event, outbox: auditOutbox(event) };
}

export interface AuditQueryFilters {
  storeId?: string | null;
  actionPrefix?: string;
  actorEmail?: string;
  fromISO?: string;
  toISO?: string;
  search?: string;
  limit?: number;
}

export const auditRepo = {
  record(input: RecordAuditInput): AuditEvent {
    return writeTx((d) => {
      const { event, outbox } = recordInTx(d, input);
      return { result: event, outbox: [outbox] };
    });
  },

  /** Store-scoped feed (manager view). */
  listForStore(storeId: string, limit = 100): AuditEvent[] {
    return getDB()
      .prepare<[string, number], AuditEvent>(
        'SELECT * FROM audit_events WHERE storeId=? ORDER BY createdAt DESC LIMIT ?',
      )
      .all(storeId, Math.min(Math.max(limit, 1), 500));
  },

  /** Platform-wide feed (root view). */
  listAll(limit = 200): AuditEvent[] {
    return getDB()
      .prepare<[number], AuditEvent>(
        'SELECT * FROM audit_events ORDER BY createdAt DESC LIMIT ?',
      )
      .all(Math.min(Math.max(limit, 1), 500));
  },

  /** Filtered feed for UI search and CSV export (max 500 rows). */
  query(filters: AuditQueryFilters): AuditEvent[] {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filters.storeId !== undefined && filters.storeId !== null && filters.storeId !== '') {
      clauses.push('storeId = ?');
      params.push(filters.storeId);
    }
    if (filters.actionPrefix && filters.actionPrefix.trim()) {
      clauses.push('action LIKE ?');
      params.push(`${filters.actionPrefix.trim()}%`);
    }
    if (filters.actorEmail && filters.actorEmail.trim()) {
      clauses.push('LOWER(COALESCE(actorEmail, \'\')) LIKE ?');
      params.push(`%${filters.actorEmail.trim().toLowerCase()}%`);
    }
    if (filters.fromISO && filters.fromISO.trim()) {
      clauses.push('createdAt >= ?');
      params.push(filters.fromISO.trim());
    }
    if (filters.toISO && filters.toISO.trim()) {
      clauses.push('createdAt <= ?');
      params.push(filters.toISO.trim());
    }
    if (filters.search && filters.search.trim()) {
      const q = `%${filters.search.trim().toLowerCase()}%`;
      clauses.push(
        '(LOWER(action) LIKE ? OR LOWER(COALESCE(actorEmail, \'\')) LIKE ? OR LOWER(COALESCE(entityType, \'\')) LIKE ? OR LOWER(COALESCE(entityId, \'\')) LIKE ? OR LOWER(metadataJson) LIKE ?)',
      );
      params.push(q, q, q, q, q);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(filters.limit ?? 200, 1), 500);
    params.push(limit);

    return getDB()
      .prepare<unknown[], AuditEvent>(
        `SELECT * FROM audit_events ${whereSql} ORDER BY createdAt DESC LIMIT ?`,
      )
      .all(...params);
  },
};
