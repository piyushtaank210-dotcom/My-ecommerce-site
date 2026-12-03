/**
 * Single source of truth for the database schema.
 * Imported by both the Next.js app (src/lib/db.ts) and the seed script (scripts/seed.mjs).
 *
 * The shop's timestamps are kept as text rather than as dates. They are
 * written in one format — UTC, ISO 8601, to the millisecond — so they
 * sort as they are, they read the same way on every page, and the code
 * that compares them keeps working the way it always has.
 *
 * The schema is written once and built for whichever database the shop
 * is on. PostgreSQL is where the shop's data belongs — one database that
 * every instance shares — and the SQLite file is what the shop kept its
 * data in before, and is still what a machine with no PostgreSQL to point
 * at uses. Only three things differ between them, and they are all
 * spelled out here.
 */

/** The database the shop is running on. */
export type Dialect = "postgres" | "sqlite";

/**
 * The tables the returns system added after the first version.
 *
 * They are kept apart from the main schema so that a migration can
 * create them on a database written before they existed, without
 * running the whole schema over again. Every statement in here is
 * written so that running it twice changes nothing.
 */
export function returnsSchemaSql(identity: string, now: string): string {
  return `-- A refund, on its own row.
--
-- The request keeps a summary of the refund so a list can be drawn
-- without a join, but the refund itself is a record: what was owed, to
-- whom, which method it went back by, which transaction carried it, who
-- approved it and when. A refund is not a refund until the payment is
-- confirmed, so the row carries the dates of both the decision and the
-- money moving.
CREATE TABLE IF NOT EXISTS return_refunds (
  id                    TEXT PRIMARY KEY,
  return_id             TEXT NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  order_id              TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  user_id               INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- How much is going back, in rupees.
  amount                INTEGER NOT NULL,
  -- How much was calculated to be refundable, from the price the item
  -- was bought at and the quantity that is being returned. The amount
  -- above can never be more than this, and the difference is a
  -- deliberate deduction the shop has written down.
  calculated_amount     INTEGER,
  -- The price each unit was bought at, and how many units are going
  -- back. They are kept so that the refund can be worked out again
  -- later without having to trust the order as it stands now.
  unit_price            INTEGER,
  quantity              INTEGER,
  -- The method the money went back by.
  payment_method        TEXT,
  -- The method the customer actually paid with, as it is written on
  -- the order. A refund goes back the way the money came in.
  original_payment_method TEXT,
  -- The gateway's own reference for the payment.
  gateway_transaction_id TEXT,
  -- The payment the refund is against — the gateway's reference for
  -- the original charge.
  gateway_payment_id    TEXT,
  -- The refund the gateway issued, when it was issued by the gateway.
  gateway_refund_id     TEXT,
  -- 'not_initiated', 'pending', 'processing', 'completed' or 'failed'.
  status                TEXT NOT NULL DEFAULT 'pending',
  -- Who decided to refund it.
  approved_by           INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_by_name      TEXT,
  approved_at           TEXT NOT NULL,
  -- When the refund was put in front of the payment provider.
  initiated_at          TEXT,
  -- When the money actually reached the customer.
  completed_at          TEXT,
  -- Why a refund failed, when it did.
  failed_reason         TEXT,
  -- Whether the shop sent it to the gateway or paid it by hand. A
  -- refund the shop paid by hand carries the reference of the payment
  -- that was actually made.
  settled_by            TEXT,
  -- The administrator who confirmed the refund was paid, when it was
  -- confirmed by hand.
  confirmed_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  confirmed_by_name     TEXT,
  notes                 TEXT,
  created_at            TEXT NOT NULL ${now},
  updated_at            TEXT NOT NULL ${now}
);

-- The lines a refund is made of.
--
-- A refund is worked out from what the customer actually paid for each
-- thing that is coming back — the price on the order line, not the
-- price on the shelf today — and how many of them are coming back.
CREATE TABLE IF NOT EXISTS return_refund_lines (
  id                ${identity},
  refund_id         TEXT NOT NULL REFERENCES return_refunds(id) ON DELETE CASCADE,
  order_item_id     INTEGER REFERENCES order_items(id) ON DELETE SET NULL,
  product_slug      TEXT,
  name              TEXT NOT NULL,
  -- The price the customer paid for one of these.
  unit_price        INTEGER NOT NULL,
  quantity          INTEGER NOT NULL,
  -- What this line comes to.
  line_amount       INTEGER NOT NULL,
  created_at        TEXT NOT NULL ${now}
);

-- The history of a refund.
--
-- Every step a refund takes is written down: who raised it, who sent it
-- to the gateway, what the gateway said, and who confirmed the money
-- had gone back. It is the record that answers "what happened to this
-- refund".
CREATE TABLE IF NOT EXISTS return_refund_events (
  id                ${identity},
  refund_id         TEXT NOT NULL REFERENCES return_refunds(id) ON DELETE CASCADE,
  status            TEXT NOT NULL,
  from_status       TEXT,
  to_status         TEXT,
  actor_type        TEXT NOT NULL,
  actor_id          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name        TEXT,
  -- The reference the gateway or the bank gave.
  reference         TEXT,
  -- The amount this step was about.
  amount            INTEGER,
  note              TEXT,
  created_at        TEXT NOT NULL ${now}
);

-- A replacement, on its own row.
--
-- The serial number of the unit that came back, the serial number of the
-- unit that goes out, the courier, the tracking number and where the
-- parcel has got to. A replacement is a delivery, so it is tracked like
-- one.
CREATE TABLE IF NOT EXISTS return_replacements (
  id                    TEXT PRIMARY KEY,
  return_id             TEXT NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  order_id              TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  -- 'replacement' for a new unit, 'accessories' for the parts that
  -- were missing from the box.
  kind                  TEXT NOT NULL DEFAULT 'replacement',
  -- The serial of the unit that came back.
  original_serial       TEXT,
  -- The serial of the unit that goes out, when it is known.
  replacement_serial    TEXT,
  product_slug          TEXT,
  variant_id            TEXT,
  quantity              INTEGER NOT NULL DEFAULT 1,
  -- The shipment reference the shop gave the parcel.
  shipment_ref          TEXT,
  courier_name          TEXT,
  tracking_number       TEXT,
  dispatch_date         TEXT,
  delivery_status       TEXT NOT NULL DEFAULT 'dispatched',
  delivered_at          TEXT,
  created_by            INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by_name       TEXT,
  notes                 TEXT,
  created_at            TEXT NOT NULL ${now},
  updated_at            TEXT NOT NULL ${now}
);

-- An inspection of a unit that came back.
--
-- The inspection is its own record because the physical check is a fact
-- of its own: when it happened, who did it, what they found, and which
-- serial number was on the unit in front of them.
CREATE TABLE IF NOT EXISTS return_inspections (
  id                TEXT PRIMARY KEY,
  return_id         TEXT NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  inspected_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  inspected_by_name TEXT,
  -- 'passed' or 'failed'.
  result            TEXT NOT NULL,
  -- The serial number read off the unit that was inspected.
  serial_seen       TEXT,
  -- The condition the unit was found in.
  condition_notes   TEXT,
  notes             TEXT,
  inspected_at      TEXT NOT NULL,
  created_at        TEXT NOT NULL ${now}
);

-- The audit log of the back office.
--
-- Every decision, every note, every button a member of staff pressed on
-- a request. It is separate from the request's own history because it
-- answers a different question: not "where is this case" but "who did
-- what, and when".
CREATE TABLE IF NOT EXISTS admin_actions (
  id           ${identity},
  return_id    TEXT REFERENCES return_requests(id) ON DELETE CASCADE,
  -- What was done: 'approve', 'reject', 'request_evidence',
  -- 'schedule_pickup', 'mark_received', 'inspect', 'approve_refund',
  -- 'process_refund', 'complete_refund', 'dispatch_replacement',
  -- 'add_note' and so on.
  action       TEXT NOT NULL,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name   TEXT,
  actor_role   TEXT,
  from_status  TEXT,
  to_status    TEXT,
  note         TEXT,
  -- Anything else worth keeping, written as JSON.
  metadata     TEXT,
  created_at   TEXT NOT NULL ${now}
);

-- What the shop told the customer, and what the customer was told.
--
-- A row is a message. It is the customer's record of every change to
-- their case, and it is where an email that could not be sent is kept,
-- so that nothing is silently lost.
CREATE TABLE IF NOT EXISTS notifications (
  id          ${identity},
  -- 'customer' or 'admin'.
  audience    TEXT NOT NULL,
  user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE,
  -- The customer's address, for a guest order or an email.
  email       TEXT,
  return_id   TEXT REFERENCES return_requests(id) ON DELETE CASCADE,
  -- The order the message is about, when it is about an order.
  order_id    TEXT REFERENCES orders(id) ON DELETE CASCADE,
  -- The enquiry the message is about, when it is about an enquiry.
  enquiry_id  INTEGER REFERENCES contact_messages(id) ON DELETE CASCADE,
  -- 'in_app' or 'email'.
  channel     TEXT NOT NULL DEFAULT 'in_app',
  -- What the message is about: 'submitted', 'under_review',
  -- 'evidence_required', 'approved', 'rejected', 'pickup_scheduled',
  -- 'received', 'inspected', 'replacement_dispatched', 'refund_approved',
  -- 'refund_completed', 'resolved'.
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  -- Whether the customer has read it on their dashboard: 'unread' or
  -- 'read'. This is the dashboard's own business and nothing else
  -- touches it.
  status      TEXT NOT NULL DEFAULT 'unread',
  -- What became of the email: 'sent', 'not_configured' or 'failed'. It
  -- is kept apart from the read state, because a message can be
  -- unread and its email can still have gone out.
  email_status TEXT,
  -- Why the email failed, when it did.
  email_error TEXT,
  -- What makes this message unique. The same change never sends the
  -- same message twice.
  dedupe_key  TEXT UNIQUE,
  read_at     TEXT,
  -- When the email went out.
  sent_at     TEXT,
  -- When the email was recorded as sent, failed, or not configured.
  email_sent_at TEXT,
  created_at  TEXT NOT NULL ${now}
);

-- A file that has been sent but not yet attached to a request.
--
-- The customer picks their evidence and it is sent straight away, so
-- that they can be shown how each file is getting on. The file waits
-- here until the request is submitted, and is then moved onto the
-- request it belongs to.
CREATE TABLE IF NOT EXISTS return_uploads (
  id           TEXT PRIMARY KEY,
  user_id      INTEGER REFERENCES users(id) ON DELETE CASCADE,
  stored_name  TEXT NOT NULL,
  kind         TEXT NOT NULL DEFAULT 'photo',
  evidence_kind TEXT NOT NULL DEFAULT 'other',
  mime_type    TEXT,
  size_bytes   INTEGER,
  original_name TEXT,
  sha256       TEXT,
  -- The request the file was eventually attached to.
  return_id    TEXT REFERENCES return_requests(id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL ${now}
);

CREATE INDEX IF NOT EXISTS idx_return_uploads_user ON return_uploads(user_id);

-- One live refund per request.
--
-- A request may have a refund that failed and then another one, but it
-- may never have two refunds running at once — that is how the same
-- money goes back twice. The index is partial, so only the refunds
-- that are still in flight are counted.
CREATE UNIQUE INDEX IF NOT EXISTS idx_refunds_one_live
  ON return_refunds(return_id)
  WHERE status IN ('pending', 'processing', 'completed');

CREATE INDEX IF NOT EXISTS idx_refund_lines_refund  ON return_refund_lines(refund_id);
CREATE INDEX IF NOT EXISTS idx_refund_events_refund ON return_refund_events(refund_id);
`;
}

/**
 * The table the dispatch and refund of an order added.
 *
 * It is kept apart from the main schema so that a migration can create
 * it on a database written before it existed, without running the whole
 * schema over again. Every statement in here is written so that running
 * it twice changes nothing.
 */
export function orderDispatchSchemaSql(identity: string, now: string): string {
  return `
-- A refund against an order.
--
-- The order keeps a summary of the refund so that the order's own page
-- can be drawn without a join. The refund itself is a record, on its own
-- row: which payment it is against, the shop's own receipt for it, how
-- much went back, and what the gateway said.
--
-- There is one refund per order. The unique key on the order id is what
-- enforces that — a second refund for the same order cannot be written,
-- so a double-tapped button or two requests arriving together cannot
-- send the money back twice.
CREATE TABLE IF NOT EXISTS order_refunds (
  id           TEXT PRIMARY KEY,
  order_id     TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  gateway      TEXT NOT NULL DEFAULT 'razorpay',
  -- The gateway's reference for the payment being refunded.
  payment_id   TEXT,
  -- The shop's own receipt for this refund. It is what the gateway is
  -- given, so that a retry is recognisable as the same refund.
  receipt      TEXT NOT NULL UNIQUE,
  -- How much is going back, in rupees.
  amount       INTEGER NOT NULL,
  -- none | pending | processed | failed
  status       TEXT NOT NULL DEFAULT 'pending',
  -- The gateway's own reference for the refund, once it has one.
  refund_id    TEXT,
  -- Why the last attempt did not work, when it did not.
  error        TEXT,
  created_at   TEXT NOT NULL ${now},
  updated_at   TEXT NOT NULL ${now},
  refunded_at  TEXT
);
`;
}

/**
 * The tables the shipment tracking added.
 *
 * They are kept apart from the main schema so that a migration can create
 * them on a database written before they existed, without running the
 * whole schema over again. Every statement is written so that running it
 * twice changes nothing.
 *
 * There are three tables, and they answer three different questions:
 *
 *   order_shipments            — what is known about the parcel right now
 *   shipment_tracking_events   — everything the courier has said, in order
 *   courier_webhook_events     — what the courier's webhook has sent, once
 *
 * The middle one is the history. The first is the summary of it, and the
 * last one is the courier's own deliveries, kept so that the same
 * delivery is never acted on twice.
 */
export function shipmentTrackingSchemaSql(identity: string, now: string): string {
  return `
-- The parcel.
--
-- One row for each consignment the shop knows about. An order usually
-- has one, but the key is on the order and the tracking number together,
-- so an order that had a second consignment written against it keeps
-- both.
--
-- The tracking number is kept twice: once as it was given, so that what
-- the courier called it is what the shop shows, and once in the one form
-- the shop matches on, so that a webhook which says the same number a
-- different way still finds the parcel.
CREATE TABLE IF NOT EXISTS order_shipments (
  id             TEXT PRIMARY KEY,
  order_id       TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  awb            TEXT NOT NULL,
  awb_key        TEXT NOT NULL,
  -- The courier carrying it, as the courier calls itself.
  courier_name   TEXT,
  -- Shiprocket's own reference for the shipment.
  shipment_id    TEXT,
  -- Where the parcel is, in the shop's own states.
  status         TEXT NOT NULL DEFAULT 'pending',
  -- The courier's own words for that.
  status_code    TEXT,
  status_label   TEXT,
  status_text    TEXT,
  -- Where the parcel is.
  location       TEXT,
  -- When the parcel is expected, when the courier says.
  estimated_delivery TEXT,
  -- When the courier collected it, and when it arrived.
  picked_up_at   TEXT,
  delivered_at   TEXT,
  -- When the parcel went out.
  shipment_date  TEXT,
  -- Where the customer can follow it.
  tracking_url   TEXT,
  -- Where the last thing we heard about it came from: api or webhook.
  source         TEXT NOT NULL DEFAULT 'api',
  -- When the courier last said anything.
  last_event_at  TEXT,
  created_at     TEXT NOT NULL ${now},
  updated_at     TEXT NOT NULL ${now},
  UNIQUE (order_id, awb_key)
);

CREATE INDEX IF NOT EXISTS idx_order_shipments_order ON order_shipments(order_id);
CREATE INDEX IF NOT EXISTS idx_order_shipments_awb   ON order_shipments(awb_key);

-- Everything the courier has said about the parcel.
--
-- One row per event, and the same event is only ever written once: the
-- key is what the event is made of, so an event that arrives twice — once
-- through the courier's webhook and once when somebody asks for the
-- tracking again — is still one event.
CREATE TABLE IF NOT EXISTS shipment_tracking_events (
  id            ${identity},
  shipment_id   TEXT NOT NULL REFERENCES order_shipments(id) ON DELETE CASCADE,
  order_id      TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  awb           TEXT NOT NULL,
  status        TEXT,
  status_code   TEXT,
  status_label  TEXT,
  activity      TEXT,
  location      TEXT,
  -- When the courier says it happened.
  occurred_at   TEXT,
  -- Where it came from: api or webhook.
  source        TEXT NOT NULL DEFAULT 'api',
  -- What makes this event this event. It is unique, and that is what
  -- makes the same event land once.
  event_key     TEXT NOT NULL UNIQUE,
  -- What the courier actually sent, kept so that a puzzling event can be
  -- read afterwards.
  payload       TEXT,
  created_at    TEXT NOT NULL ${now}
);

CREATE INDEX IF NOT EXISTS idx_tracking_events_order    ON shipment_tracking_events(order_id);
CREATE INDEX IF NOT EXISTS idx_tracking_events_shipment ON shipment_tracking_events(shipment_id);

-- The courier's webhook, and what it sent.
--
-- The key is the delivery's own. A webhook that is delivered twice — the
-- courier does that when it does not hear back — is acted on once.
CREATE TABLE IF NOT EXISTS courier_webhook_events (
  event_id     TEXT PRIMARY KEY,
  awb          TEXT,
  outcome      TEXT NOT NULL,
  payload      TEXT,
  received_at  TEXT NOT NULL ${now}
);
`;
}

/**
 * The table the shop's replies to an enquiry are kept in.
 *
 * It is kept apart from the main schema so that a migration can create
 * it on a database written before it existed, without running the whole
 * schema over again. Every statement in here is written so that running
 * it twice changes nothing.
 */
export function enquiryRepliesSchemaSql(identity: string, now: string): string {
  return `
-- A reply the shop wrote to a customer.
--
-- Every attempt is kept: what was written, where it was sent, what
-- became of it, and who wrote it. A reply that did not go out is never
-- recorded as one that did — the status says which of the two it was.
CREATE TABLE IF NOT EXISTS enquiry_replies (
  id           ${identity},
  -- The enquiry it answers. Removing the enquiry removes its replies.
  message_id   INTEGER NOT NULL REFERENCES contact_messages(id) ON DELETE CASCADE,
  -- What the shop wrote.
  body         TEXT NOT NULL,
  -- Where it went, and under what name.
  to_email     TEXT NOT NULL,
  to_name      TEXT,
  subject      TEXT NOT NULL,
  -- sent | failed | pending
  --
  -- A reply that is still being sent is 'pending'. It becomes 'sent'
  -- when the mail service says it went out, and 'failed' when it did
  -- not — a reply that failed is never recorded as one that was sent.
  status       TEXT NOT NULL DEFAULT 'pending',
  -- The mail service's own reference for the message.
  email_id     TEXT,
  -- Why it did not go out, when it did not.
  error        TEXT,
  -- The key the reply was written under.
  --
  -- It is unique, and it is what makes a second click a second click
  -- rather than a second email: the same key is never written twice,
  -- so a reply that has already been sent is not sent again.
  reply_key    TEXT NOT NULL UNIQUE,
  -- Who wrote it.
  sent_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  sent_by_name TEXT,
  created_at   TEXT NOT NULL ${now},
  -- When it actually went out.
  sent_at      TEXT
);

CREATE INDEX IF NOT EXISTS idx_enquiry_replies_message ON enquiry_replies(message_id);
`;
}

/**
 * The schema, built for one database or the other.
 */
export function schemaSql(dialect: Dialect = "postgres"): string {
  // A row that numbers itself. SQLite does it with a rowid; PostgreSQL
  // needs to be told.
  //
  // The number is the row's primary key, so the row can be pointed at:
  // an order points at a customer, a line points at an order. PostgreSQL
  // will not accept a foreign key to a column that is not unique, and an
  // identity column on its own is only guaranteed by the sequence that
  // hands out the numbers — so the key is stated.
  const identity =
    dialect === "postgres"
      ? "INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY"
      : "INTEGER PRIMARY KEY AUTOINCREMENT";

  // The shop's clock. PostgreSQL's own timestamp format does not read the
  // same way on every machine, so the shop writes its own: UTC, ISO 8601,
  // to the millisecond.
  const clock =
    dialect === "postgres"
      ? `CREATE OR REPLACE FUNCTION shop_now() RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;`
      : "";

  const now =
    dialect === "postgres" ? "DEFAULT shop_now()" : "DEFAULT (datetime('now'))";

  return `
${clock}
CREATE TABLE IF NOT EXISTS categories (
  slug        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  icon        TEXT,
  blurb       TEXT,
  spec_fields TEXT DEFAULT '[]',
  position    INTEGER DEFAULT 0
);

/**
 * The categories inside a category.
 *
 * A console might be "PS5" or "PS4"; a controller might be "DualSense" or
 * "Edge". Each one belongs to exactly one category, so the same name may
 * be used twice in the catalogue without the two colliding.
 */
CREATE TABLE IF NOT EXISTS subcategories (
  slug          TEXT PRIMARY KEY,
  category_slug TEXT NOT NULL REFERENCES categories(slug) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  position      INTEGER DEFAULT 0
);

/**
 * The brands the store sells.
 *
 * A product names its brand, and the brand list is kept here so the back
 * office can manage it — rename a brand and the products that carry it
 * follow.
 */
CREATE TABLE IF NOT EXISTS brands (
  slug     TEXT PRIMARY KEY,
  name     TEXT NOT NULL,
  blurb    TEXT,
  position INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS products (
  slug             TEXT PRIMARY KEY,
  sku              TEXT,
  name             TEXT NOT NULL,
  brand            TEXT,
  category_slug    TEXT,
  subcategory      TEXT,
  model_number     TEXT,
  price            INTEGER NOT NULL,
  mrp              INTEGER NOT NULL,
  sale_price       INTEGER,
  purchase_cost    INTEGER,
  rating           REAL DEFAULT 0,
  reviews          INTEGER DEFAULT 0,
  stock            INTEGER DEFAULT 0,
  low_stock_threshold INTEGER NOT NULL DEFAULT 5,
  condition        TEXT NOT NULL DEFAULT 'new',
  badge            TEXT,
  short_desc       TEXT,
  description      TEXT,
  specs            TEXT DEFAULT '{}',
  tags             TEXT DEFAULT '[]',
  image            TEXT,
  image_alt        TEXT,
  attributes       TEXT DEFAULT '{}',
  seo_title        TEXT,
  meta_description TEXT,
  weight_grams     INTEGER,
  package_length   INTEGER,
  package_width    INTEGER,
  package_height   INTEGER,
  warranty         TEXT,
  returns          TEXT,
  listed           INTEGER NOT NULL DEFAULT 1,
  status           TEXT NOT NULL DEFAULT 'published',
  position         INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS product_images (
  id           TEXT PRIMARY KEY,
  product_slug TEXT NOT NULL REFERENCES products(slug) ON DELETE CASCADE,
  path         TEXT NOT NULL,
  alt          TEXT,
  position     INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS variants (
  id           TEXT PRIMARY KEY,
  product_slug TEXT NOT NULL REFERENCES products(slug) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  sku          TEXT,
  price        INTEGER NOT NULL,
  mrp          INTEGER NOT NULL,
  stock        INTEGER DEFAULT 0,
  low_stock_threshold INTEGER NOT NULL DEFAULT 5,
  image        TEXT,
  barcode      TEXT,
  attributes   TEXT DEFAULT '{}',
  position     INTEGER DEFAULT 0
);

/**
 * The store's own settings, one row each.
 *
 * The backorder policy lives here: whether a shopper may buy something the
 * shelf does not have.
 */
CREATE TABLE IF NOT EXISTS store_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hero_slides (
  id              TEXT PRIMARY KEY,
  image           TEXT NOT NULL,
  alt             TEXT NOT NULL,
  image_position  TEXT DEFAULT '50% 50%',
  eyebrow         TEXT,
  title           TEXT NOT NULL,
  body            TEXT,
  primary_label   TEXT,
  primary_href    TEXT,
  secondary_label TEXT,
  secondary_href  TEXT,
  note            TEXT,
  side            TEXT NOT NULL DEFAULT 'left',
  position        INTEGER DEFAULT 0,
  video           TEXT,
  video_poster    TEXT,
  mobile_image    TEXT,
  mobile_alt      TEXT,
  mobile_position TEXT DEFAULT '50% 50%',
  mobile_video    TEXT,
  mobile_video_poster TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id            ${identity},
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  phone         TEXT,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'member',
  created_at    TEXT NOT NULL ${now}
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cart_items (
  id           ${identity},
  session_id   TEXT NOT NULL,
  product_slug TEXT NOT NULL REFERENCES products(slug) ON DELETE CASCADE,
  variant_id   TEXT REFERENCES variants(id) ON DELETE SET NULL,
  quantity     INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL ${now}
);

-- A purchase the customer has started but not finished.
--
-- "Buy now" is a basket of its own: it is not the cart, and putting the
-- thing in the cart is not part of it. The row says what is being bought
-- and how much of it — the price is never kept here, because it is worked
-- out from the catalogue when the basket is read, and a price the browser
-- wrote down is not a price.
--
-- The same row carries a purchase that is waiting for a sign-in. A guest
-- who pressed "buy now" is sent to the sign-in page, and this row is what
-- they come back to. It is claimed once: the claim is a single statement,
-- so two sign-ins arriving at the same moment cannot both have it.
CREATE TABLE IF NOT EXISTS purchase_intents (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL,
  user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  product_slug TEXT NOT NULL REFERENCES products(slug) ON DELETE CASCADE,
  variant_id   TEXT REFERENCES variants(id) ON DELETE SET NULL,
  quantity     INTEGER NOT NULL DEFAULT 1,
  next_path    TEXT,
  status       TEXT NOT NULL DEFAULT 'pending',
  created_at   TEXT NOT NULL ${now},
  claimed_at   TEXT
);

CREATE TABLE IF NOT EXISTS orders (
  id             TEXT PRIMARY KEY,
  user_id        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL ${now},
  name           TEXT NOT NULL,
  email          TEXT NOT NULL,
  phone          TEXT NOT NULL,
  address1       TEXT NOT NULL,
  address2       TEXT,
  city           TEXT NOT NULL,
  state          TEXT NOT NULL,
  pincode        TEXT NOT NULL,
  notes          TEXT,
  subtotal       INTEGER NOT NULL,
  shipping       INTEGER NOT NULL,
  total          INTEGER NOT NULL,
  payment_method TEXT NOT NULL,
  -- The payment provider the order was paid through, and the provider's
  -- own reference for the payment. A refund goes back through the same
  -- provider, and it needs the provider's reference to do it.
  payment_gateway TEXT,
  payment_reference TEXT,
  -- The purchase this order came of, when it was bought outright with
  -- "buy now" rather than out of the cart. It is what tells the shop
  -- that the customer's cart was not part of this order and must be
  -- left alone.
  purchase_intent_id TEXT,
  -- Where the order is: pending, confirmed, packed, shipped, delivered
  -- or cancelled. A new order is always pending, and only the back
  -- office moves it.
  status         TEXT NOT NULL DEFAULT 'pending',
  -- Where the money is: pending, paid, failed, partially_refunded or
  -- refunded. It is nothing to do with where the parcel is — a paid
  -- order is still pending until somebody has checked it.
  payment_status TEXT NOT NULL DEFAULT 'pending',
  delivered_at   TEXT,
  -- The dispatch: who is carrying the order, how it is going, and the
  -- number it can be tracked by. They are written together, when the
  -- order is confirmed, and they are what the customer is shown.
  courier_partner      TEXT,
  shipping_method      TEXT,
  -- The shipping method when the shop picks one of its own, rather than
  -- one of the three the back office offers.
  custom_shipping_method TEXT,
  tracking_id           TEXT,
  shipping_confirmed_at TEXT,
  -- Why the order was cancelled, and when it was.
  cancellation_reason TEXT,
  -- The reason as one of the back office's own codes, so the reason can
  -- be counted without reading the sentence.
  cancellation_reason_code TEXT,
  cancelled_at TEXT,
  -- The refund. The gateway's own reference for it, how much went back,
  -- where it has got to, and when it was asked for.
  refund_id      TEXT,
  refund_amount  INTEGER,
  refund_status  TEXT NOT NULL DEFAULT 'none',
  refunded_at    TEXT,
  refund_error   TEXT
);


/**
 * The gateway's own order — the thing the customer actually pays against.
 *
 * The shop's order and the gateway's order are two records of the same
 * moment, and the shop keeps both so that a payment can always be traced
 * back to the order it belongs to and the other way round. The gateway's
 * order id is the receipt on the shop's order, and the shop's order id is
 * the receipt on the gateway's order.
 *
 * The idempotency key is what stops a double tap on "Pay now" from making
 * two orders to pay against. It is the key the gateway is given with the
 * request, so a repeat of the same request comes back as the same order
 * rather than a second one — and it is unique here, so the shop notices
 * the repeat as well.
 */
/**
 * A checkout attempt.
 *
 * The browser sends an id for the attempt with the request to start an
 * order, and the shop works out the order id from it. Two requests
 * arriving at the same moment therefore want the same order — and
 * Razorpay's order API has no idempotency of its own, so without this
 * each of them would make its own order at the gateway and leave the
 * extras behind as orphans.
 *
 * The attempt is the claim. The first request to write the row owns the
 * attempt; every other one waits for it to finish and then answers with
 * the same order. The gateway order id is written into the row once the
 * order is whole, so its presence is the signal that there is something
 * to wait for.
 */
CREATE TABLE IF NOT EXISTS checkout_attempts (
  attempt_key      TEXT PRIMARY KEY,
  order_id         TEXT NOT NULL,
  gateway_order_id TEXT,
  amount           INTEGER NOT NULL,
  currency         TEXT NOT NULL DEFAULT 'INR',
  created_at       TEXT NOT NULL ${now}
);

CREATE TABLE IF NOT EXISTS gateway_orders (
  gateway_order_id TEXT PRIMARY KEY,
  -- The shop's own order. One gateway order for one shop order.
  order_id         TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  gateway          TEXT NOT NULL DEFAULT 'razorpay',
  idempotency_key  TEXT UNIQUE,
  -- What is to be paid, in the gateway's own unit: paise.
  amount           INTEGER NOT NULL,
  currency         TEXT NOT NULL DEFAULT 'INR',
  status           TEXT NOT NULL DEFAULT 'created',
  created_at       TEXT NOT NULL ${now}
);

/**
 * A payment the gateway has taken.
 *
 * The payment id is the key, and it is the key that does the work: a
 * payment is applied to an order once and once only. The row is written
 * before the order is marked as paid, so two requests carrying the same
 * payment cannot both get past it — the second one finds the row already
 * there and leaves the order alone.
 */
CREATE TABLE IF NOT EXISTS gateway_payments (
  payment_id       TEXT PRIMARY KEY,
  -- The shop's order the payment was for.
  order_id         TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  gateway_order_id TEXT,
  gateway          TEXT NOT NULL DEFAULT 'razorpay',
  -- What was paid, in paise.
  amount           INTEGER NOT NULL,
  currency         TEXT NOT NULL DEFAULT 'INR',
  -- What the gateway said: 'captured', 'authorized', 'failed'.
  status           TEXT NOT NULL,
  method           TEXT,
  captured_at      TEXT,
  created_at       TEXT NOT NULL ${now}
);

/**
 * A webhook the gateway has sent.
 *
 * The gateway sends the same webhook again if it does not hear back, and
 * it may send one that arrives out of order. Every delivery is recorded
 * by its event id before anything is done about it, so that a webhook
 * that arrives twice is acted on once. The outcome column says what the
 * shop did about it, which is what the back office would be asked about
 * if a payment ever went missing.
 */
CREATE TABLE IF NOT EXISTS gateway_events (
  event_id    TEXT PRIMARY KEY,
  event_type  TEXT NOT NULL,
  gateway     TEXT NOT NULL DEFAULT 'razorpay',
  -- The body as it arrived, so that a delivery can be looked at again.
  payload     TEXT,
  -- What the shop did about it: 'applied', 'already_applied', 'ignored',
  -- 'rejected'.
  outcome     TEXT NOT NULL,
  received_at TEXT NOT NULL ${now}
);

CREATE TABLE IF NOT EXISTS order_items (
  id           ${identity},
  order_id     TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_slug TEXT NOT NULL,
  variant_id   TEXT,
  variant_name TEXT,
  name         TEXT NOT NULL,
  price        INTEGER NOT NULL,
  quantity     INTEGER NOT NULL,
  stock_state  TEXT NOT NULL DEFAULT 'settled',
  stock_state_note TEXT,
  backordered  INTEGER NOT NULL DEFAULT 0,
  -- The serial number of the unit that was sent, read off it before it
  -- was packed. It is what a claim is matched against, so it is worth
  -- having before the customer has anything to complain about.
  serial_number TEXT,
  -- The condition of the unit and its packaging before it went out,
  -- written as JSON: an array of paths.
  pre_dispatch_photos TEXT
);

/**
 * Every change to a stock level, and why it was made.
 *
 * One row is one movement: what the stock was, what it became, and the
 * reason it moved. The row a sale writes is what makes the history
 * auditable — and the index below is what makes a sale impossible to
 * deduct twice for the same order.
 */
CREATE TABLE IF NOT EXISTS inventory_movements (
  id                ${identity},
  stock_key         TEXT NOT NULL,
  product_slug      TEXT NOT NULL REFERENCES products(slug) ON DELETE CASCADE,
  variant_id        TEXT REFERENCES variants(id) ON DELETE SET NULL,
  previous_stock    INTEGER NOT NULL,
  quantity_changed  INTEGER NOT NULL,
  new_stock         INTEGER NOT NULL,
  movement_type     TEXT NOT NULL,
  reason            TEXT NOT NULL,
  note              TEXT,
  order_id          TEXT REFERENCES orders(id) ON DELETE SET NULL,
  user_id           INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at        TEXT NOT NULL ${now}
);

CREATE TABLE IF NOT EXISTS contact_messages (
  id         ${identity},
  name       TEXT NOT NULL,
  email      TEXT NOT NULL,
  -- The customer's phone number, when they gave one.
  phone      TEXT,
  subject    TEXT NOT NULL,
  order_id   TEXT,
  message    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'new',
  handled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  handled_at TEXT,
  -- The account the enquiry came from, when the customer was signed in
  -- when they wrote it. An enquiry made without signing in has none,
  -- and is found by the address on it instead.
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- What became of the notification the shop was sent about this
  -- enquiry: 'sent', 'not_configured' or 'failed'. The enquiry is
  -- saved whatever happens to the email, so a message that could not
  -- be sent can be sent again later.
  email_status TEXT,
  email_sent_at TEXT,
  created_at TEXT NOT NULL ${now}
);

${enquiryRepliesSchemaSql(identity, now)}

CREATE TABLE IF NOT EXISTS addresses (
  id         ${identity},
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label      TEXT NOT NULL DEFAULT 'Home',
  name       TEXT NOT NULL,
  phone      TEXT NOT NULL,
  address1   TEXT NOT NULL,
  address2   TEXT,
  city       TEXT NOT NULL,
  state      TEXT NOT NULL,
  pincode    TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL ${now}
);

CREATE TABLE IF NOT EXISTS return_requests (
  id                   TEXT PRIMARY KEY,
  order_id             TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  user_id              INTEGER REFERENCES users(id) ON DELETE SET NULL,
  type                 TEXT NOT NULL DEFAULT 'return',
  status               TEXT NOT NULL DEFAULT 'requested',
  reason               TEXT NOT NULL,
  customer_notes       TEXT,
  admin_notes          TEXT,
  rejection_reason     TEXT,
  pickup_courier       TEXT,
  pickup_tracking      TEXT,
  pickup_date          TEXT,
  received_at          TEXT,
  qc_status            TEXT NOT NULL DEFAULT 'pending',
  qc_notes             TEXT,
  refund_amount        INTEGER NOT NULL DEFAULT 0,
  refund_status        TEXT NOT NULL DEFAULT 'none',
  refund_method        TEXT,
  refund_reference     TEXT,
  refund_processed_at  TEXT,
  replacement_order_id TEXT,
  replacement_courier  TEXT,
  replacement_tracking TEXT,
  replacement_product_slug TEXT,
  replacement_variant_id TEXT,
  replacement_dispatch_date TEXT,
  replacement_delivery_status TEXT,
  replacement_delivered_at TEXT,
  -- The serial number of the unit that came back, as the customer reads it
  -- off the product. It is what a replacement is matched against.
  serial_number      TEXT,
  -- Whether the customer says the unit is still sealed: 'sealed',
  -- 'opened', or NULL where the claim does not depend on it.
  sealed_state       TEXT,
  -- What the customer says is missing from the box.
  missing_accessories TEXT,
  -- Where the missing accessories went, when we sent them.
  accessories_courier TEXT,
  accessories_tracking TEXT,
  accessories_dispatched_at TEXT,
  -- The day the parcel arrived. The claim is judged against this, and it
  -- is kept on the request so the record does not change if the order is
  -- edited later.
  delivery_date TEXT,
  -- Who the claim was made by. It is copied onto the request at the
  -- moment of submission, so the back office always sees the customer
  -- the claim was actually made by.
  customer_name TEXT,
  customer_email TEXT,
  customer_phone TEXT,
  -- The customer's explanation for evidence they could not send. A claim
  -- is never refused for the want of a photograph, so this is recorded
  -- rather than treated as a condition.
  evidence_excused TEXT,
  -- When the case was closed out.
  resolved_at TEXT,
  created_at           TEXT NOT NULL ${now},
  updated_at           TEXT NOT NULL ${now}
);

CREATE TABLE IF NOT EXISTS return_items (
  id            ${identity},
  return_id     TEXT NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  order_item_id INTEGER REFERENCES order_items(id) ON DELETE SET NULL,
  product_slug  TEXT NOT NULL,
  variant_id    TEXT,
  name          TEXT NOT NULL,
  price         INTEGER NOT NULL,
  quantity      INTEGER NOT NULL,
  reason_detail TEXT,
  qc_decision   TEXT NOT NULL DEFAULT 'pending',
  replacement_product_slug TEXT,
  replacement_variant_id TEXT,
  replacement_quantity INTEGER
);

CREATE TABLE IF NOT EXISTS return_images (
  id         ${identity},
  return_id  TEXT NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  path       TEXT NOT NULL,
  caption    TEXT,
  -- Whether this file is a photograph or a video: 'photo' or 'video'.
  -- A photograph is a still of something; an unboxing video is a
  -- continuous take of the box being opened.
  kind       TEXT NOT NULL DEFAULT 'photo',
  -- What the file is evidence of: 'product', 'package', 'serial',
  -- 'unboxing' or 'other'. It is what the customer chose when they sent
  -- it, and it is what the back office sorts by.
  evidence_kind TEXT NOT NULL DEFAULT 'other',
  -- The name of the file in the private evidence store. Evidence is not
  -- served from the public folder, so it is fetched through a route that
  -- checks who is asking.
  stored_name TEXT,
  -- What the file really is, as far as the shop can tell: its own
  -- reading of the bytes, not the name the browser sent.
  mime_type TEXT,
  -- How big the file is, in bytes.
  size_bytes INTEGER,
  -- The name the file arrived with, so the customer recognises it.
  original_name TEXT,
  -- Which round of evidence this is. The first round is 1; evidence
  -- sent after the back office asked for more is 2, and so on. Earlier
  -- rounds are kept, never replaced.
  version INTEGER NOT NULL DEFAULT 1,
  -- Whether a later round of evidence has replaced this one. The row is
  -- kept either way — the record of what was sent and when is the point.
  superseded INTEGER NOT NULL DEFAULT 0,
  -- Who sent it: 'customer' or 'staff'.
  uploaded_by_type TEXT NOT NULL DEFAULT 'customer',
  uploaded_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- A fingerprint of the bytes, so the same file cannot be filed twice.
  sha256 TEXT,
  -- The customer's note about this file, and the reason they gave for
  -- any evidence they could not send.
  note TEXT,
  created_at TEXT NOT NULL ${now}
);

-- A request to cancel an order.
--
-- Cancellation is its own thing and not a return: an order that has not
-- left the warehouse is cancelled, and an order that has been delivered
-- is dealt with under the return rules. The request is kept so that the
-- decision, the reason and the money are all on the record.
CREATE TABLE IF NOT EXISTS order_cancellations (
  id               TEXT PRIMARY KEY,
  order_id         TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  user_id          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- Whether the order had left the warehouse when the request was made.
  dispatch_state   TEXT NOT NULL DEFAULT 'before_dispatch',
  reason           TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'requested',
  admin_notes      TEXT,
  rejection_reason TEXT,
  refund_amount    INTEGER NOT NULL DEFAULT 0,
  refund_status    TEXT NOT NULL DEFAULT 'none',
  refund_reference TEXT,
  decided_at       TEXT,
  created_at       TEXT NOT NULL ${now},
  updated_at       TEXT NOT NULL ${now}
);

CREATE INDEX IF NOT EXISTS idx_cancellations_order ON order_cancellations(order_id);
CREATE INDEX IF NOT EXISTS idx_cancellations_status ON order_cancellations(status);

CREATE TABLE IF NOT EXISTS return_events (
  id         ${identity},
  return_id  TEXT NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  status     TEXT NOT NULL,
  -- The status the request was in before this change, and the one it is
  -- in now. It is what makes a timeline readable and what lets the back
  -- office be asked "who moved this, and from where".
  from_status TEXT,
  to_status   TEXT,
  actor_type TEXT NOT NULL,
  actor_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT,
  note       TEXT,
  -- Whether the customer may read this event. Most of them are shared;
  -- a note the back office writes for itself is not.
  visibility TEXT NOT NULL DEFAULT 'shared',
  created_at TEXT NOT NULL ${now}
);

${returnsSchemaSql(identity, now)}
${orderDispatchSchemaSql(identity, now)}
CREATE INDEX IF NOT EXISTS idx_products_category    ON products(category_slug);
CREATE INDEX IF NOT EXISTS idx_products_listed      ON products(listed);
CREATE INDEX IF NOT EXISTS idx_products_status      ON products(status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_sku   ON products(sku);
CREATE INDEX IF NOT EXISTS idx_product_images       ON product_images(product_slug);
CREATE INDEX IF NOT EXISTS idx_cart_session         ON cart_items(session_id);
CREATE INDEX IF NOT EXISTS idx_purchase_intents_user ON purchase_intents(user_id);
CREATE INDEX IF NOT EXISTS idx_variants_product     ON variants(product_slug);
CREATE INDEX IF NOT EXISTS idx_order_items_order    ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user        ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_user         ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_addresses_user       ON addresses(user_id);
CREATE INDEX IF NOT EXISTS idx_messages_status      ON contact_messages(status);
CREATE INDEX IF NOT EXISTS idx_variants_sku         ON variants(sku);
CREATE UNIQUE INDEX IF NOT EXISTS idx_variants_barcode ON variants(barcode) WHERE barcode IS NOT NULL AND barcode != '';
CREATE INDEX IF NOT EXISTS idx_subcategories_category ON subcategories(category_slug);
CREATE INDEX IF NOT EXISTS idx_brands_name          ON brands(name);
CREATE INDEX IF NOT EXISTS idx_inventory_product    ON inventory_movements(product_slug);
CREATE INDEX IF NOT EXISTS idx_inventory_stock_key  ON inventory_movements(stock_key);
CREATE INDEX IF NOT EXISTS idx_inventory_created     ON inventory_movements(created_at);
CREATE INDEX IF NOT EXISTS idx_inventory_order      ON inventory_movements(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_state    ON order_items(stock_state);
CREATE INDEX IF NOT EXISTS idx_returns_order        ON return_requests(order_id);
CREATE INDEX IF NOT EXISTS idx_returns_user         ON return_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_returns_status       ON return_requests(status);
CREATE INDEX IF NOT EXISTS idx_return_items_return  ON return_items(return_id);
CREATE INDEX IF NOT EXISTS idx_return_images_return ON return_images(return_id);
CREATE INDEX IF NOT EXISTS idx_return_events_return ON return_events(return_id);
CREATE INDEX IF NOT EXISTS idx_refunds_return       ON return_refunds(return_id);
CREATE INDEX IF NOT EXISTS idx_refunds_order        ON return_refunds(order_id);
CREATE INDEX IF NOT EXISTS idx_refunds_status       ON return_refunds(status);
CREATE INDEX IF NOT EXISTS idx_replacements_return  ON return_replacements(return_id);
CREATE INDEX IF NOT EXISTS idx_replacements_order   ON return_replacements(order_id);
CREATE INDEX IF NOT EXISTS idx_inspections_return   ON return_inspections(return_id);
CREATE INDEX IF NOT EXISTS idx_admin_actions_return ON admin_actions(return_id);
CREATE INDEX IF NOT EXISTS idx_admin_actions_action ON admin_actions(action);
CREATE INDEX IF NOT EXISTS idx_notifications_user   ON notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_return ON notifications(return_id);



/**
 * One sale per order per stock bucket.
 *
 * This is the last line of defence against a stock level being taken twice
 * for the same order: even if the code that writes the movement were run
 * again, the second write has nowhere to go. A restock is not covered —
 * an order can be cancelled, reopened and cancelled again, and each of
 * those is a real event that belongs in the history.
 */
CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_one_sale
  ON inventory_movements(order_id, stock_key)
  WHERE movement_type = 'sale' AND order_id IS NOT NULL;



`;
}

/**
 * The schema for PostgreSQL, which is where the shop's data belongs.
 */
export const SCHEMA_SQL = schemaSql("postgres");

/**
 * The schema for the SQLite file, which is what a machine with no
 * PostgreSQL to point at uses.
 */
export const SCHEMA_SQL_SQLITE = schemaSql("sqlite");
