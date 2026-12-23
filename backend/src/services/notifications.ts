import type { Pool } from 'pg';
import { withTransaction } from '../db/pool.js';
import { containsPattern } from '../lib/sql.js';

export type BroadcastAudience = 'all' | 'employees' | 'admins';

export interface NotificationBroadcastRecord {
  id: string;
  title: string;
  body: string;
  audience: BroadcastAudience;
  sentBy: string | null;
  sentByName: string | null;
  recipientCount: number;
  createdAt: string;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  actorUserId: string | null;
  actorName?: string | null;
  title: string;
  body: string;
  type: string;
  link: string | null;
  metadata: Record<string, unknown> | null;
  isRead: boolean;
  createdAt: string;
}

export interface CreateNotificationInput {
  userId: string;
  actorUserId?: string | null;
  title: string;
  body: string;
  type?: string;
  link?: string | null;
  metadata?: Record<string, unknown> | null;
}

export async function createNotification(
  pool: Pool,
  input: CreateNotificationInput,
): Promise<NotificationRecord> {
  const res = await pool.query<{
    id: string;
    user_id: string;
    actor_user_id: string | null;
    title: string;
    body: string;
    type: string;
    link: string | null;
    metadata: Record<string, unknown> | null;
    is_read: boolean;
    created_at: Date;
  }>(
    `INSERT INTO notifications (user_id, actor_user_id, title, body, type, link, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, user_id, actor_user_id, title, body, type, link, metadata, is_read, created_at`,
    [
      input.userId,
      input.actorUserId || null,
      input.title.trim(),
      input.body.trim(),
      input.type || 'system',
      input.link || null,
      input.metadata ? JSON.stringify(input.metadata) : null,
    ],
  );

  const row = res.rows[0];
  if (!row) {
    throw new Error('Failed to insert notification');
  }
  return {
    id: row.id,
    userId: row.user_id,
    actorUserId: row.actor_user_id,
    title: row.title,
    body: row.body,
    type: row.type,
    link: row.link,
    metadata: row.metadata,
    isRead: row.is_read,
    createdAt: row.created_at.toISOString(),
  };
}

export async function notifyAdmins(
  pool: Pool,
  input: Omit<CreateNotificationInput, 'userId'>,
): Promise<void> {
  const adminsRes = await pool.query<{ id: string }>(
    `SELECT id FROM users
     WHERE role = 'admin' AND is_active = true
       AND ($1::uuid IS NULL OR id != $1::uuid)`,
    [input.actorUserId || null],
  );

  for (const admin of adminsRes.rows) {
    await createNotification(pool, {
      ...input,
      userId: admin.id,
    });
  }
}

export async function notifyDepartmentUsers(
  pool: Pool,
  departmentId: string | null,
  input: Omit<CreateNotificationInput, 'userId'>,
): Promise<void> {
  const usersRes = await pool.query<{ id: string }>(
    `SELECT id FROM users
     WHERE is_active = true
       AND ($1::uuid IS NULL OR id != $1::uuid)
       AND (role = 'admin' OR ($2::uuid IS NOT NULL AND department_id = $2::uuid))`,
    [input.actorUserId || null, departmentId || null],
  );

  for (const user of usersRes.rows) {
    await createNotification(pool, {
      ...input,
      userId: user.id,
    });
  }
}

export async function listUserNotifications(
  pool: Pool,
  userId: string,
  options: { limit?: number; offset?: number; unreadOnly?: boolean } = {},
): Promise<{ items: NotificationRecord[]; unreadCount: number }> {
  const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
  const offset = Math.max(0, options.offset ?? 0);

  const unreadRes = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text as count FROM notifications WHERE user_id = $1 AND is_read = false AND type IN ('ticket', 'broadcast')`,
    [userId],
  );
  const unreadCount = parseInt(unreadRes.rows[0]?.count || '0', 10);

  let query = `
    SELECT n.id, n.user_id, n.actor_user_id, n.title, n.body, n.type, n.link, n.metadata, n.is_read, n.created_at,
           u.display_name AS actor_name
    FROM notifications n
    LEFT JOIN users u ON u.id = n.actor_user_id
    WHERE n.user_id = $1 AND n.type IN ('ticket', 'broadcast')
  `;
  const params: unknown[] = [userId];

  if (options.unreadOnly) {
    query += ` AND n.is_read = false`;
  }

  query += ` ORDER BY n.created_at DESC LIMIT $2 OFFSET $3`;
  params.push(limit, offset);

  const itemsRes = await pool.query<{
    id: string;
    user_id: string;
    actor_user_id: string | null;
    actor_name: string | null;
    title: string;
    body: string;
    type: string;
    link: string | null;
    metadata: Record<string, unknown> | null;
    is_read: boolean;
    created_at: Date;
  }>(query, params);

  const items: NotificationRecord[] = itemsRes.rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    actorUserId: row.actor_user_id,
    actorName: row.actor_name,
    title: row.title,
    body: row.body,
    type: row.type,
    link: row.link,
    metadata: row.metadata,
    isRead: row.is_read,
    createdAt: row.created_at.toISOString(),
  }));

  return { items, unreadCount };
}

export async function getUnreadCount(pool: Pool, userId: string): Promise<number> {
  const res = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text as count FROM notifications WHERE user_id = $1 AND is_read = false AND type IN ('ticket', 'broadcast')`,
    [userId],
  );
  return parseInt(res.rows[0]?.count || '0', 10);
}

export async function markNotificationRead(
  pool: Pool,
  userId: string,
  notificationId: string,
): Promise<boolean> {
  const res = await pool.query(
    `UPDATE notifications SET is_read = true WHERE id = $1 AND user_id = $2`,
    [notificationId, userId],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function markAllNotificationsRead(
  pool: Pool,
  userId: string,
): Promise<number> {
  const res = await pool.query(
    `UPDATE notifications SET is_read = true WHERE user_id = $1 AND is_read = false AND type IN ('ticket', 'broadcast')`,
    [userId],
  );
  return res.rowCount ?? 0;
}

export async function deleteNotification(
  pool: Pool,
  userId: string,
  notificationId: string,
): Promise<boolean> {
  const res = await pool.query(
    `DELETE FROM notifications WHERE id = $1 AND user_id = $2`,
    [notificationId, userId],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function clearAllNotifications(
  pool: Pool,
  userId: string,
): Promise<number> {
  const res = await pool.query(
    `DELETE FROM notifications WHERE user_id = $1 AND type IN ('ticket', 'broadcast')`,
    [userId],
  );
  return res.rowCount ?? 0;
}

export async function createBroadcast(
  pool: Pool,
  input: {
    title: string;
    body: string;
    audience: BroadcastAudience;
    actorUserId: string;
  },
): Promise<NotificationBroadcastRecord> {
  const title = input.title.trim();
  const body = input.body.trim();

  return withTransaction(pool, async (client) => {
    const roleClause =
      input.audience === 'employees'
        ? `AND role = 'employee'`
        : input.audience === 'admins'
          ? `AND role = 'admin'`
          : '';

    const recipientsRes = await client.query<{ id: string }>(
      `SELECT id FROM users
        WHERE is_active = true
          AND id <> $1::uuid
          ${roleClause}`,
      [input.actorUserId],
    );
    const recipientIds = recipientsRes.rows.map((r) => r.id);

    const insertedRes = await client.query<{
      id: string;
      title: string;
      body: string;
      audience: BroadcastAudience;
      sent_by: string | null;
      recipient_count: number;
      created_at: Date;
    }>(
      `INSERT INTO notification_broadcasts (title, body, audience, sent_by, recipient_count)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, title, body, audience, sent_by, recipient_count, created_at`,
      [title, body, input.audience, input.actorUserId, recipientIds.length],
    );
    const row = insertedRes.rows[0];
    if (!row) throw new Error('Failed to insert broadcast');

    if (recipientIds.length > 0) {
      const metadata = JSON.stringify({
        audience: input.audience,
        broadcastId: row.id,
      });
      await client.query(
        `INSERT INTO notifications (user_id, actor_user_id, title, body, type, link, metadata, broadcast_id)
         SELECT uid, $2::uuid, $3, $4, 'broadcast', NULL, $5::jsonb, $6::uuid
           FROM unnest($1::uuid[]) AS uid`,
        [recipientIds, input.actorUserId, title, body, metadata, row.id],
      );
    }

    const senderRes = await client.query<{ display_name: string }>(
      `SELECT display_name FROM users WHERE id = $1::uuid`,
      [input.actorUserId],
    );

    return {
      id: row.id,
      title: row.title,
      body: row.body,
      audience: row.audience,
      sentBy: row.sent_by,
      sentByName: senderRes.rows[0]?.display_name ?? null,
      recipientCount: row.recipient_count,
      createdAt: row.created_at.toISOString(),
    };
  });
}

export async function listBroadcasts(
  pool: Pool,
  options: { q?: string; page?: number; pageSize?: number } = {},
): Promise<{ items: NotificationBroadcastRecord[]; total: number; page: number; pageSize: number }> {
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.max(1, Math.min(options.pageSize ?? 20, 100));
  const offset = (page - 1) * pageSize;

  const conditions: string[] = [];
  const params: unknown[] = [];
  const q = (options.q ?? '').trim();
  if (q) {
    params.push(containsPattern(q));
    const p = `$${params.length}`;
    conditions.push(
      `(b.title ILIKE ${p} ESCAPE '\\' OR b.body ILIKE ${p} ESCAPE '\\' OR coalesce(u.display_name, '') ILIKE ${p} ESCAPE '\\')`,
    );
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const countRes = await pool.query<{ total: number }>(
    `SELECT count(*)::int AS total
       FROM notification_broadcasts b
       LEFT JOIN users u ON u.id = b.sent_by
       ${where}`,
    params,
  );
  const total = countRes.rows[0]?.total ?? 0;

  params.push(pageSize, offset);
  const limitParam = `$${params.length - 1}`;
  const offsetParam = `$${params.length}`;

  const rowsRes = await pool.query<{
    id: string;
    title: string;
    body: string;
    audience: BroadcastAudience;
    sent_by: string | null;
    sent_by_name: string | null;
    recipient_count: number;
    created_at: Date;
  }>(
    `SELECT b.id, b.title, b.body, b.audience, b.sent_by, u.display_name AS sent_by_name,
            b.recipient_count, b.created_at
       FROM notification_broadcasts b
       LEFT JOIN users u ON u.id = b.sent_by
       ${where}
      ORDER BY b.created_at DESC
      LIMIT ${limitParam} OFFSET ${offsetParam}`,
    params,
  );

  return {
    items: rowsRes.rows.map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      audience: row.audience,
      sentBy: row.sent_by,
      sentByName: row.sent_by_name,
      recipientCount: row.recipient_count,
      createdAt: row.created_at.toISOString(),
    })),
    total,
    page,
    pageSize,
  };
}

export async function deleteBroadcast(
  pool: Pool,
  id: string,
): Promise<{ deleted: boolean; title?: string; recipientCount?: number }> {
  const res = await pool.query<{ title: string; recipient_count: number }>(
    `DELETE FROM notification_broadcasts
      WHERE id = $1::uuid
      RETURNING title, recipient_count`,
    [id],
  );
  const row = res.rows[0];
  if (!row) return { deleted: false };
  return { deleted: true, title: row.title, recipientCount: row.recipient_count };
}

export async function deleteBroadcastsBatch(
  pool: Pool,
  ids: string[],
): Promise<{ deletedCount: number; titles: string[] }> {
  if (ids.length === 0) return { deletedCount: 0, titles: [] };
  const res = await pool.query<{ title: string }>(
    `DELETE FROM notification_broadcasts
      WHERE id = ANY($1::uuid[])
      RETURNING title`,
    [ids],
  );
  return {
    deletedCount: res.rowCount ?? 0,
    titles: res.rows.map((r) => r.title),
  };
}
