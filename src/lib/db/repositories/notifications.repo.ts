import { getDB } from '../sqlite';
import { globalAnnouncementsRepo } from './global-announcements.repo';
import type { AppNotification } from '../../types';

export const notificationsRepo = {
  messagesSince(storeId: string, userId: string, since: string, until: string, limit = 50): AppNotification[] {
    const rows = getDB().prepare<[string, string, string, string, string, number], {
      id: string;
      kind: 'general' | 'announcement' | 'direct';
      channelId: string;
      channelName: string;
      body: string;
      createdAt: string;
      authorName: string;
      attachmentCount: number;
    }>(
      `SELECT m.id, c.kind, c.id AS channelId, c.name AS channelName, m.body, m.createdAt,
              (SELECT COUNT(*) FROM message_attachments a WHERE a.messageId=m.id AND a.deletedAt IS NULL) AS attachmentCount,
              COALESCE(u.name, 'A team member') AS authorName
       FROM messages m
       JOIN channels c ON c.id=m.channelId AND c.storeId=m.storeId AND c.deletedAt IS NULL
       LEFT JOIN users u ON u.id=m.authorId AND u.deletedAt IS NULL
       WHERE m.storeId=? AND m.deletedAt IS NULL AND m.authorId<>?
         AND m.createdAt>? AND m.createdAt<=?
         AND (c.kind<>'direct' OR EXISTS (
           SELECT 1 FROM channel_participants p
           WHERE p.channelId=c.id AND p.storeId=c.storeId AND p.userId=?
         ))
       ORDER BY m.createdAt ASC LIMIT ?`,
    ).all(storeId, userId, since, until, userId, limit);

    return rows.map((row) => {
      const isAnnouncement = row.kind === 'announcement';
      const isDirect = row.kind === 'direct';
      const trimmed = row.body.trim();
      const attachmentNote = row.attachmentCount === 0
        ? ''
        : row.attachmentCount === 1
          ? '📎 Attachment'
          : `📎 ${row.attachmentCount} attachments`;
      const summary = trimmed
        ? `${trimmed.length > 160 ? `${trimmed.slice(0, 157)}…` : trimmed}${attachmentNote ? ` · ${attachmentNote}` : ''}`
        : attachmentNote || 'New message';
      return {
        id: `message:${row.id}`,
        kind: isAnnouncement ? 'announcement' : 'message',
        priority: isAnnouncement ? 'high' : 'normal',
        title: isAnnouncement ? 'New announcement' : isDirect ? `Message from ${row.authorName}` : `New message in ${row.channelName}`,
        body: summary,
        href: isDirect ? `/messages?dm=${encodeURIComponent(row.channelId)}` : `/messages?channel=${encodeURIComponent(row.channelId)}`,
        createdAt: row.createdAt,
      } satisfies AppNotification;
    });
  },

  globalSince(since: string, until: string): AppNotification[] {
    return globalAnnouncementsRepo.since(since, until).map((announcement) => ({
      id: `global-announcement:${announcement.id}`,
      kind: 'global_announcement',
      priority: announcement.priority === 'critical' ? 'high' : announcement.priority === 'high' ? 'high' : 'normal',
      title: announcement.title,
      body: announcement.body.length > 160 ? `${announcement.body.slice(0, 157)}…` : announcement.body,
      href: '/dashboard',
      createdAt: announcement.publishedAt,
    } satisfies AppNotification));
  },
};
