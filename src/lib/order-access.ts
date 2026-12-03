import { parseRole, isStaff } from "./roles";

/**
 * Who may see an order.
 *
 * The customer it belongs to, or somebody who works in the back office.
 * Nobody else.
 *
 * The rule is in one place so that every page and every route asks the
 * same question the same way. It is deliberately a plain function with no
 * database in it, so that the question can be asked — and answered — in
 * a test.
 *
 * A signed-in customer
 * --------------------
 *
 * An order belongs to the account that placed it. The shop asks for a
 * sign-in before the checkout, so every order the shop makes has an
 * owner, and only that owner may open it.
 *
 * An order that belongs to no account — one placed before accounts
 * existed, or one made by a customer who was not signed in — can only be
 * opened by the person whose address it carries. The email on the order
 * is the only thing that links it to a person, so that is what is
 * checked.
 *
 * A visitor who is not signed in
 * ------------------------------
 *
 * Sees nothing. The order id is a receipt, not a key: it is eight
 * characters long and it is written on the page, in the confirmation
 * email and on the invoice, so anyone who has seen one can write it
 * down. An order carries a name, an address, a telephone number and a
 * payment reference, and none of that is anybody else's business.
 *
 * The customer who placed the order is signed in when they reach the
 * checkout, so they are signed in when they open it too. A visitor who
 * is not signed in is sent to the sign-in page rather than shown the
 * order, and the order is still there when they come back.
 */
export function maySeeOrder(
  viewer: { id: number; role: string; email?: string } | null | undefined,
  order: { user_id: number | null; email?: string | null }
): boolean {
  // Somebody who works in the back office.
  if (viewer && isStaff(parseRole(viewer.role))) return true;

  // A visitor who is not signed in sees nothing.
  if (!viewer) return false;

  // The order belongs to an account: only that account may open it.
  if (order.user_id !== null && order.user_id !== undefined) {
    return order.user_id === viewer.id;
  }

  // The order belongs to no account, so the address on it is what links
  // it to a person. The order's own address is the one that counts.
  const onTheOrder = String(order.email ?? "").trim().toLowerCase();
  const onTheAccount = String(viewer.email ?? "").trim().toLowerCase();
  if (!onTheOrder || !onTheAccount) return false;
  return onTheOrder === onTheAccount;
}
