"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "./guard";
import {
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
  markAllNotificationsRead,
  markNotificationRead,
} from "./notifications";

/**
 * The customer's own messages, and the back office's.
 *
 * Marking a message as read is the customer's business and nobody
 * else's: the message has to belong to the person marking it, so one
 * customer cannot read another's mail by guessing its number.
 */

export async function markMessageReadAction(formData: FormData): Promise<void> {
  const user = await requireUser("/account/notifications");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;

  await markNotificationRead(id, user.id);
  revalidatePath("/account/notifications");
}

export async function markAllMessagesReadAction(): Promise<void> {
  const user = await requireUser("/account/notifications");
  await markAllNotificationsRead(user.id);
  revalidatePath("/account/notifications");
}

export async function markAdminMessageReadAction(
  formData: FormData
): Promise<void> {
  const user = await requireUser("/admin");
  // Only somebody who works in the back office may read its messages.
  const { isStaff } = await import("./roles");
  if (!isStaff(user.role)) return;

  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;

  await markAdminNotificationRead(id);
  revalidatePath("/admin");
}

export async function markAllAdminMessagesReadAction(): Promise<void> {
  const user = await requireUser("/admin");
  const { isStaff } = await import("./roles");
  if (!isStaff(user.role)) return;

  await markAllAdminNotificationsRead();
  revalidatePath("/admin");
}
