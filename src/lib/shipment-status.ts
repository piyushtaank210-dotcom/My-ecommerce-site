/**
 * Where a parcel is.
 *
 * The order's own status says where the *order* is: pending, confirmed,
 * packed, shipped, delivered. This is the other thing — where the *parcel*
 * is, as the courier says. An order can be confirmed and its parcel can be
 * in transit; an order can be delivered and its parcel's last update can
 * still be "out for delivery".
 *
 * The courier's own words are kept as they are — the code, the label and
 * the sentence — because the shop's word and the courier's word are not
 * the same and pretending otherwise loses information. This module only
 * says which of the shop's own handful of states the courier's words fall
 * into, so that the back office can filter on it and the customer can be
 * told something plain.
 *
 * The words it reads
 * ------------------
 *
 * Shiprocket reports two things about a parcel: the courier's own code
 * for it (`DLVD`, `OFD`, `PKD`) and the label Shiprocket puts on it
 * (`DELIVERED`, `OUT FOR DELIVERY`, `PICKED UP`). The courier's code is
 * different for every courier — the same journey is `PKD` for one of them
 * and `SH` for another — so the **words** are what the shop reads, and
 * the code is only a second opinion for when there are no words at all.
 *
 * The words are matched against the courier's own vocabulary as well as
 * Shiprocket's. Shiprocket's published order statuses run:
 *
 *     New · Invoiced · Ready To Ship · Pickup Scheduled · Canceled ·
 *     Shipped · Delivered · ePayment Failed · Returned · Unfulfillable ·
 *     Pickup Queue · Pickup Rescheduled · Pickup Error · RTO Initiated ·
 *     RTO Delivered · RTO Acknowledged · Cancellation Requested ·
 *     Out for Delivery · In Transit · Return Pending · Return Initiated ·
 *     Return Pickup Queued · Return Pickup Error · Return In Transit ·
 *     Return Delivered · Return Cancelled · Return Pickup Generated ·
 *     Return Cancellation Requested · Return Pickup Cancelled
 *
 * and the undelivered case it reports as `UNDELIVERED`. Every one of
 * them is read here.
 *
 * It holds no data and imports nothing, so a client component is free to
 * use it.
 */

/** Where a parcel can be. */
export const SHIPMENT_STATUSES = [
  "pending",
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "exception",
  "cancelled",
  "unknown",
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

/** What each of them is called, in the shop's own words. */
export const SHIPMENT_STATUS_LABEL: Record<ShipmentStatus, string> = {
  pending: "Waiting to be picked up",
  picked_up: "Picked up",
  in_transit: "In transit",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  exception: "Delivery exception",
  cancelled: "Cancelled",
  unknown: "Status unknown",
};

/**
 * A short line about each of them, for the customer.
 *
 * The customer is told what is going on, not what the courier's system
 * called it.
 */
export const SHIPMENT_STATUS_NOTE: Record<ShipmentStatus, string> = {
  pending: "The courier has been given the parcel and has not collected it yet.",
  picked_up: "The courier has collected the parcel.",
  in_transit: "The parcel is on its way.",
  out_for_delivery: "The parcel is out for delivery today.",
  delivered: "The parcel was delivered.",
  exception: "There is a problem with this delivery. We are looking into it.",
  cancelled: "This shipment was called off.",
  unknown: "The courier has not said where the parcel is yet.",
};

/**
 * The words that mean something has gone wrong.
 *
 * A parcel that could not be delivered says "DELIVERED" inside its own
 * words — "NOT DELIVERED", "UNDELIVERED", "RTO DELIVERED" — so this is
 * read before anything else, or the shop would tell a customer that a
 * parcel which came back had been delivered.
 */
const PROBLEM_WORDS = [
  /NOT\s*DELIVERED/,
  /UNDELIVERED/,
  /\bNDR\b/,
  /\bRTO\b/,
  /RETURN\s*TO\s*ORIGIN/,
  /RETURN\s*TO\s*DELIVERY/,
  /\bRETURN(?:ED|S)?\b/,
  /REFUSED/,
  /NOT\s*COLLECTIBLE/,
  /NON\s*COMPLIANT/,
  /FAILED\s*ATTEMPT/,
  /ATTEMPTED\s*DELIVERY/,
  /REATTEMPT/,
  /PICKUP\s*ERROR/,
  /UNFULFILLABLE/,
  /SECURITY\s*CHECK/,
  /E?PAYMENT\s*FAILED/,
  /\bLOST\b/,
  /DAMAGED/,
];

/** The words that mean the shipment has been called off. */
const CANCELLED_WORDS = [
  /CANCELLED/,
  /CANCELED/,
  /CANCELLATION\s*REQUESTED/,
];

/** The words that mean the parcel is out for delivery. */
const OUT_FOR_DELIVERY_WORDS = [
  /OUT\s*FOR\s*DELIVERY/,
  /\bOFD\b/,
  /\bOOD\b/,
];

/** The words that mean the parcel is moving. */
const IN_TRANSIT_WORDS = [
  /IN\s*TRANSIT/,
  /\bTRANSIT\b/,
  /OUT\s*FOR\s*SHIPMENT/,
  /DISPATCHED/,
  /REACHED/,
  /ARRIVED/,
  /AT\s*HUB/,
  /MOVING/,
  /IN\s*TRANSIT/,
];

/** The words that mean the courier has the parcel. */
const PICKED_UP_WORDS = [
  /\bPICKED\b/,
  /\bPICKED\s*UP\b/,
  /\bPKD\b/,
  /\bSHIPPED\b/,
  /\bSH\b/,
];

/** The words that mean the parcel is still with the shop, or booked for collection. */
const PENDING_WORDS = [
  /LABEL\s*GENERATED/,
  /MANIFEST\s*GENERATED/,
  /FULL\s*FILLED\s*MANIFEST/,
  /READY\s*TO\s*SHIP/,
  /\bINVOICED\b/,
  /\bNEW\b/,
  /PICKUP\s*SCHEDULED/,
  /PICKUP\s*QUEUE/,
  /PICKUP\s*RESCHEDULED/,
  /PICKUP\s*LOCATION\s*CHANGED/,
  /AWAITING\s*PICKUP/,
  /NOT\s*PICKED/,
  /TO\s*BE\s*PICKED/,
  /\bLD\b/,
  /\bMF\b/,
  /\bPU\b/,
];

/**
 * The codes, for when there are no words at all.
 *
 * These are the courier's own short codes, and they differ from courier
 * to courier. They are only consulted when nothing was said in words, so
 * that a courier which sends only a code is still understood.
 */
const PROBLEM_CODES = new Set([
  "NDR",
  "RTO",
  "RTOI",
  "RTD",
  "FAD",
  "RAD",
  "AD",
  "NCR",
  "SEC",
]);

const CANCELLED_CODES = new Set(["CN", "PC", "RC"]);

const OUT_FOR_DELIVERY_CODES = new Set(["OFD", "OOD"]);

const IN_TRANSIT_CODES = new Set(["IT", "AR", "OFS", "TR"]);

const PICKED_UP_CODES = new Set(["PK", "PKD", "SH"]);

const PENDING_CODES = new Set(["LD", "MF", "IN", "RG", "PU", "PKP", "PKQ", "PKS"]);

const DELIVERED_CODES = new Set(["DLVD", "DEL", "D"]);

/**
 * A tracking number, as the shop writes it down.
 *
 * Couriers write the same number in different ways — with dashes, in
 * lower case, with a space — so it is reduced to the letters and digits
 * themselves. That is what a parcel is looked up by.
 */
export function normaliseAwb(value: string | null | undefined): string {
  return String(value ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/**
 * The courier's own tracking page for a parcel.
 *
 * It is the address the customer can follow the parcel on, in the
 * courier's own panel.
 */
export function shiprocketTrackingUrl(
  awb: string | null | undefined
): string | null {
  const number = String(awb ?? "").trim();
  if (!number) return null;
  return `https://www.shiprocket.in/shipment-tracking/${encodeURIComponent(number)}`;
}

/**
 * The journey a parcel makes, in order.
 *
 * A parcel only ever moves forward along it. This is what the shop
 * uses to refuse a status that would take the parcel backwards.
 */
const THE_JOURNEY: ShipmentStatus[] = [
  "pending",
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "delivered",
];

/**
 * How far along the journey a status is.
 *
 * A status that is not on the journey — a problem with the delivery, or
 * a shipment called off — has no place on it, and is handled on its own
 * terms.
 */
export function shipmentStatusRank(status: ShipmentStatus): number {
  return THE_JOURNEY.indexOf(status);
}

/**
 * Whether a status would take the parcel backwards.
 *
 * The courier sends its news again now and then, and a delivery that
 * arrives late can be an older piece of news than the one already
 * recorded. A parcel that has been delivered must not go back to
 * "picked up" because of it — and the customer must not be told that
 * it has.
 *
 * A status that is not on the journey is never backwards: a delivery
 * that has gone wrong, or a shipment that has been called off, is news
 * in its own right.
 */
export function shipmentStatusGoesBackwards(
  from: ShipmentStatus | null | undefined,
  to: ShipmentStatus
): boolean {
  if (!from) return false;
  const fromAt = shipmentStatusRank(from);
  const toAt = shipmentStatusRank(to);
  if (fromAt < 0 || toAt < 0) return false;
  return toAt < fromAt;
}

/**
 * Which of the shop's own states the courier's words fall into.
 *
 * The order of the tests matters, and not only because a parcel that
 * was *not* delivered has "DELIVERED" in its own words. A parcel that
 * is still waiting to be collected says "PICKUP SCHEDULED", and one that
 * has been collected says "PICKED UP" — so the word "PICKUP" has to be
 * read before the word "PICKED", or a parcel waiting for the courier
 * would be reported as collected.
 */
export function shipmentStatusFromCourier(input: {
  /** The courier's short code, such as `DLVD` or `OFD`. */
  code?: string | null;
  /** The label on it, such as `DELIVERED` or `OUT FOR DELIVERY`. */
  label?: string | null;
  /** The sentence the courier wrote, when they wrote one. */
  status?: string | null;
  /** What the event said it was doing, when the event said it. */
  activity?: string | null;
}): ShipmentStatus {
  const label = String(input.label ?? "").trim().toUpperCase();
  const code = String(input.code ?? "").trim().toUpperCase();
  const status = String(input.status ?? "").trim().toUpperCase();
  const activity = String(input.activity ?? "").trim().toUpperCase();

  const words = [label, status, activity].filter(Boolean).join(" ");

  // Called off. This is read before the problems, because a return that
  // has been called off — "RETURN CANCELLED", "PICKUP CANCELLED" — is a
  // thing that has been settled rather than something going wrong.
  if (CANCELLED_WORDS.some((re) => re.test(words))) return "cancelled";
  if (CANCELLED_CODES.has(code)) return "cancelled";

  // Something went wrong with the delivery: it was refused, it could not
  // be delivered, or it is coming back.
  //
  // This is read before "delivered", and it has to be: a parcel that was
  // *not* delivered has "DELIVERED" in its own words, and reading that as
  // delivered would be the opposite of the truth.
  if (PROBLEM_WORDS.some((re) => re.test(words))) return "exception";
  if (PROBLEM_CODES.has(code)) return "exception";

  // Delivered.
  if (/DELIVERED/.test(words) || DELIVERED_CODES.has(code)) {
    return "delivered";
  }

  // Out for delivery.
  if (OUT_FOR_DELIVERY_WORDS.some((re) => re.test(words))) return "out_for_delivery";
  if (OUT_FOR_DELIVERY_CODES.has(code)) return "out_for_delivery";

  // Moving.
  if (IN_TRANSIT_WORDS.some((re) => re.test(words))) return "in_transit";
  if (IN_TRANSIT_CODES.has(code)) return "in_transit";

  // The courier has it.
  if (PICKED_UP_WORDS.some((re) => re.test(words))) return "picked_up";
  if (PICKED_UP_CODES.has(code)) return "picked_up";

  // Still with the shop, or booked for collection.
  if (PENDING_WORDS.some((re) => re.test(words))) return "pending";
  if (PENDING_CODES.has(code)) return "pending";

  // The courier said nothing the shop can read. The shop says so rather
  // than guessing.
  return "unknown";
}
