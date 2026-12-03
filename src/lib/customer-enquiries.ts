import { getDb } from "./db";
import { getCurrentUser } from "./auth";

/**
 * The customer's own enquiries, and the shop's replies to them.
 *
 * An enquiry arrives from the contact page. A customer who is signed in
 * when they write it has it linked to their account, so that they can
 * find it again — and find the shop's answer to it — without having to
 * remember an email thread.
 *
 * An enquiry made without signing in has no account on it. It is found
 * by the address on it instead, so that somebody who wrote to the shop
 * before they had an account still finds their own enquiry when they
 * sign in afterwards.
 *
 * Nothing here is ever about anybody else's enquiry. The rule is the
 * same one the orders and the return requests use: the enquiry belongs
 * to the account that wrote it, or to the address it carries.
 */

type Row = Record<string, unknown>;
const str = (v: unknown) => String(v ?? "");
const num = (v: unknown) => Number(v ?? 0);
const strOrNull = (v: unknown) =>
  v === null || v === undefined ? null : String(v);

/** An enquiry, as the customer reads it. */
export type CustomerEnquiry = {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  subject: string;
  order_id: string | null;
  message: string;
  status: string;
  handled_by_name: string | null;
  handled_at: string | null;
  email_status: string | null;
  email_sent_at: string | null;
  created_at: string;
  /** The shop's replies to it, oldest first. */
  replies: {
    id: number;
    body: string;
    status: string;
    error: string | null;
    sent_by_name: string | null;
    sent_at: string | null;
    created_at: string;
  }[];
};

/**
 * The enquiries this customer wrote, with the shop's replies.
 *
 * The address on the enquiry is what links it to a person when it was
 * written without signing in, and it is matched exactly — the same
 * address, in the same case-insensitive way the rest of the shop
 * matches one.
 */
export async function getEnquiriesForUser(
  user: { id: number; email: string }
): Promise<CustomerEnquiry[]> {
  const db = getDb();
  const address = user.email.trim().toLowerCase();

  const rows = (await db
    .prepare(
      `SELECT m.id, m.name, m.email, m.phone, m.subject, m.order_id, m.message,
              m.status, m.handled_at, m.email_status, m.email_sent_at, m.created_at,
              u.name AS handled_by_name
         FROM contact_messages m
         LEFT JOIN users u ON u.id = m.handled_by
        WHERE m.user_id = ?
           OR lower(m.email) = ?
        ORDER BY m.created_at DESC
        LIMIT 100`
    )
    .all(user.id, address)) as Row[];

  if (!rows.length) return [];

  // The replies for all of them, asked for in one go — the database is
  // far away, so one question beats a hundred.
  const ids = rows.map((r) => num(r.id));
  const placeholders = ids.map((_, i) => `$${i + 1}`).join(",");
  const replyRows = (await db
    .prepare(
      `SELECT id, message_id, body, status, error, sent_by_name, sent_at, created_at
         FROM enquiry_replies
        WHERE message_id IN (${placeholders})
        ORDER BY created_at ASC, id ASC`
    )
    .all(...ids)) as Row[];

  const repliesByEnquiry = new Map<number, CustomerEnquiry["replies"]>();
  for (const r of replyRows) {
    const messageId = num(r.message_id);
    const list = repliesByEnquiry.get(messageId) ?? [];
    list.push({
      id: num(r.id),
      body: str(r.body),
      status: str(r.status),
      error: strOrNull(r.error),
      sent_by_name: strOrNull(r.sent_by_name),
      sent_at: strOrNull(r.sent_at),
      created_at: str(r.created_at),
    });
    repliesByEnquiry.set(messageId, list);
  }

  return rows.map((r) => ({
    id: num(r.id),
    name: str(r.name),
    email: str(r.email),
    phone: strOrNull(r.phone),
    subject: str(r.subject),
    order_id: strOrNull(r.order_id),
    message: str(r.message),
    status: str(r.status),
    handled_by_name: strOrNull(r.handled_by_name),
    handled_at: strOrNull(r.handled_at),
    email_status: strOrNull(r.email_status),
    email_sent_at: strOrNull(r.email_sent_at),
    created_at: str(r.created_at),
    replies: repliesByEnquiry.get(num(r.id)) ?? [],
  }));
}

/**
 * The account an enquiry made from belongs to, when there is one.
 *
 * The contact page is open to anybody, but a customer who is signed in
 * when they write to the shop has their enquiry linked to their
 * account, so that they can find it — and the shop's answer to it —
 * in their own panel.
 */
export async function currentAccountId(): Promise<number | null> {
  const user = await getCurrentUser();
  return user?.id ?? null;
}
