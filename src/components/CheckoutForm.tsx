"use client";

import { useRef, useState } from "react";
import Script from "next/script";
import { useRouter } from "next/navigation";
import {
  Banknote,
  CreditCard,
  Loader2,
  Lock,
  MapPin,
  Smartphone,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { money } from "@/lib/format";
import { STATES } from "@/lib/states";
import type { Address } from "@/lib/types";
import {
  CHECKOUT_FIELDS,
  checkCheckoutField,
  type CheckoutFieldName,
  type FieldProblem,
} from "@/lib/checkout-fields";
import { toast } from "./Toaster";
/**
 * Razorpay's own checkout.
 *
 * The script is Razorpay's; it opens a window on their site where the
 * customer chooses how to pay — UPI, a card, netbanking, a wallet, an
 * EMI. It is loaded here rather than in the layout because it is only
 * needed at the checkout, and it is loaded after the page is ready
 * because nothing happens until the customer asks to pay.
 */
const RAZORPAY_SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";

/** The colour the gateway's window is shown in. */
const BRAND = "#0071c5";

/**
 * Where the id of the checkout attempt is kept.
 *
 * It is kept in the tab's own storage, so that it survives a reload of
 * the checkout page but does not follow the customer to another tab or
 * another browser.
 */
const ATTEMPT_KEY = "consoleseller.checkout.attempt";

/**
 * A fresh id for a checkout attempt.
 */
function newAttemptId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `attempt-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * The id of this checkout attempt, or a fresh one.
 *
 * The id is read from the tab's storage, so that a reload of the page
 * is the same attempt rather than a second one. It is written back
 * straight away, so that the next request — and the next reload — carry
 * the same id.
 */
function readAttemptId(): string {
  if (typeof window === "undefined") return newAttemptId();
  try {
    const existing = window.sessionStorage.getItem(ATTEMPT_KEY);
    if (existing) return existing;
    const fresh = newAttemptId();
    window.sessionStorage.setItem(ATTEMPT_KEY, fresh);
    return fresh;
  } catch {
    // A browser that will not keep storage simply gets a fresh id each
    // time, which is what it did before.
    return newAttemptId();
  }
}

/**
 * Forgets the id of this checkout attempt.
 *
 * It is called when the attempt has come to an end — the order is paid
 * for, or it has been put away. The next attempt is a new one.
 */
function forgetAttemptId(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(ATTEMPT_KEY);
  } catch {
    /* Nothing to do — the id is forgotten when the tab closes anyway. */
  }
}

/** The shop's name, as the gateway shows it. */
const STORE_NAME = process.env.NEXT_PUBLIC_STORE_NAME || "ConsoleSeller";

type RazorpayResponse = {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
};

type RazorpayOptions = {
  key: string;
  amount: number;
  currency: string;
  order_id: string;
  name: string;
  description?: string;
  prefill?: { name?: string; email?: string; contact?: string };
  notes?: Record<string, string>;
  theme?: { color?: string };
  handler: (response: RazorpayResponse) => void;
  modal?: { ondismiss?: () => void; onescape?: () => void };
};

type RazorpayInstance = {
  open: () => void;
  on: (event: string, handler: (response: unknown) => void) => void;
};

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayInstance;
  }
}

/** What the shop's own endpoint answered with. */
type GatewayOrder = {
  order_id: string;
  amount: number;
  currency: string;
  key_id: string | null;
  shop_order_id: string;
  pending_token: string;
};

export function CheckoutForm({
  account,
  savedAddresses = [],
  total = 0,
  buy = null,
}: {
  /** The signed-in customer's details, if there is one. */
  account?: { name: string; email: string; phone: string | null } | null;
  savedAddresses?: Address[];
  /** What the order comes to, so the button can say so. */
  total?: number;
  /** The basket bought with "buy now", when that is what is being bought. */
  buy?: string | null;
}) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [method, setMethod] = useState<"online" | "cod">("online");
  const formRef = useRef<HTMLFormElement>(null);
  // The field the shop has just pointed at. It is marked so that the
  // customer can see which one the message is about.
  const [flagged, setFlagged] = useState<CheckoutFieldName | null>(null);
  // Whether the money has been taken. It stops a closed payment window
  // from putting away an order that has in fact been paid for.
  const paid = useRef(false);
  // The id of this attempt at paying.
  //
  // It is sent with every request to start an order. The shop turns it
  // into the key that makes a repeated attempt the same attempt: a
  // customer who taps "Pay now" twice, or whose browser retries after
  // the network wobbles, gets one order to pay against rather than two
  // and two chances to be charged.
  //
  // It is kept in the browser's storage for the tab rather than in the
  // component, so that it survives a reload. A page reload used to mint
  // a fresh id, which made the second load a different attempt: the
  // customer got a second order for the same basket, and the stock was
  // taken off the shelf twice.
  const attemptId = useRef<string>(readAttemptId());

  const preferred =
    savedAddresses.find((a) => a.is_default) ?? savedAddresses[0] ?? null;

  /** Fills the address fields from a saved address. */
  function useSaved(id: string) {
    const saved = savedAddresses.find((a) => a.id === Number(id));
    const form = formRef.current;
    if (!saved || !form) return;
    const set = (name: string, value: string) => {
      const el = form.elements.namedItem(name);
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement
      ) {
        el.value = value;
      }
    };
    set("name", saved.name);
    set("phone", saved.phone);
    set("address1", saved.address1);
    set("address2", saved.address2 ?? "");
    set("city", saved.city);
    set("state", saved.state);
    set("pincode", saved.pincode);

    // A saved address was checked when it was saved, so the fields it
    // has just filled are right — any mark on them goes.
    setErrors((prev) => {
      const next = { ...prev };
      for (const name of CHECKOUT_FIELDS) delete next[name];
      return next;
    });
    setFlagged(null);
  }

  /** What the customer has typed into a field. */
  function field(name: string): string {
    const form = formRef.current;
    if (!form) return "";
    const el = form.elements.namedItem(name);
    return el instanceof HTMLInputElement ? el.value.trim() : "";
  }

  /**
   * What the customer has typed into a field, of any kind.
   *
   * A field may be a box, a list or a larger box, and all three are
   * read the same way.
   */
  function valueOf(name: string): string {
    const form = formRef.current;
    if (!form) return "";
    const el = form.elements.namedItem(name);
    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement
    ) {
      return el.value;
    }
    return "";
  }

  /**
   * Scrolls to a field and puts the caret in it.
   *
   * The page is moved so that the field is on the screen — on a phone
   * the form is longer than the window, and a field the customer
   * cannot see is a field they cannot correct — and the caret is put
   * in it, so that the correction can be made at once.
   */
  function pointAt(name: CheckoutFieldName) {
    const form = formRef.current;
    if (!form) return;
    const el = form.elements.namedItem(name);
    if (!(el instanceof HTMLElement)) return;

    // The caret goes in first, without the browser's own jump to it, so
    // that the scroll below is the one the customer sees.
    el.focus({ preventScroll: true });
    scrollToField(el);

    // On a phone the keyboard covers the foot of the screen, and the
    // page is scrolled again once it has opened — otherwise the field
    // can end up behind it.
    const view = typeof window === "undefined" ? null : window.visualViewport;
    if (view) {
      const onResize = () => scrollToField(el);
      view.addEventListener("resize", onResize, { once: true });
      window.setTimeout(
        () => view.removeEventListener("resize", onResize),
        700
      );
    }
  }

  /**
   * Brings a field into the middle of what the customer can see.
   *
   * The middle of the screen rather than the top of it, because the
   * shop's header is fixed to the top of the page and would otherwise
   * sit over the field.
   */
  function scrollToField(el: HTMLElement) {
    if (typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const view = window.visualViewport;
    const seen = view ? view.height : window.innerHeight;
    const top = view ? view.offsetTop : 0;
    const centre = top + (seen - rect.height) / 2;
    window.scrollTo({
      top: window.scrollY + rect.top - centre,
      behavior: wantsLessMovement() ? "auto" : "smooth",
    });
  }

  /**
   * Checks one field and, if it is wrong, says so.
   *
   * The shop's own rule is used, so that the form cannot disagree with
   * the shop about what is acceptable. The message goes under the
   * field, where the customer is looking, and is said again in a
   * pop-up that stands away from the field and so has to name the
   * detail it is about all by itself.
   */
  function checkField(name: CheckoutFieldName): FieldProblem | null {
    return checkCheckoutField(name, valueOf(name));
  }

  /**
   * Marks a field that is wrong, or unmarks one that has been put
   * right.
   *
   * The record is left alone when nothing has changed, so that the
   * page is not drawn again for nothing while the customer is typing.
   */
  function markField(name: CheckoutFieldName, problem: FieldProblem | null) {
    setErrors((prev) => {
      const had = prev[name];
      const now = problem?.message;
      if (had === now) return prev;
      const next = { ...prev };
      if (now) next[name] = now;
      else delete next[name];
      return next;
    });
    setFlagged((prev) => (problem ? name : prev === name ? null : prev));
  }

  /**
   * Brings a field into view, if it is not already there.
   *
   * A field the customer has just left is normally on the screen, but
   * it need not be — the form is taller than a phone, and the field
   * can be above the fold. This is used when a mistake is found while
   * the customer is filling the form in, so that the message is about
   * something they can see.
   */
  function revealIfOffScreen(name: CheckoutFieldName) {
    const form = formRef.current;
    if (!form) return;
    const el = form.elements.namedItem(name);
    if (!(el instanceof HTMLElement)) return;

    const rect = el.getBoundingClientRect();
    const view = window.visualViewport;
    const seen = view ? view.height : window.innerHeight;
    const top = view ? view.offsetTop : 0;
    if (rect.top >= top && rect.bottom <= top + seen) return;

    scrollToField(el);
  }

  /**
   * What happens when the customer leaves a field.
   *
   * The field is checked the moment they are done with it, so that a
   * mistake is found while it is still in front of them. The message
   * goes under the field, and is said again in a pop-up, which stands
   * away from the field and so has to name the detail it is about.
   *
   * The field is brought back into view and, where the customer has
   * walked away from the form altogether, the caret is put back into
   * it — so that the mistake can be put right at once. It is not taken
   * back from a customer who has moved on to another field, because
   * that would trap them in one they have finished with.
   */
  function handleBlur(name: CheckoutFieldName, event?: React.FocusEvent) {
    const problem = checkField(name);
    markField(name, problem);
    if (!problem) return;

    revealIfOffScreen(name);
    refocusIfAbandoned(name, event);
    toast(problem.notice, "error", {
      duration: 6000,
      placement: "top",
      key: "checkout-field",
    });
  }

  /**
   * Puts the caret back into a field the customer has walked away from.
   *
   * It is only put back when the customer has walked away into nothing
   * — the browser says which field the caret went to, and there being
   * none of them means they have left the form altogether. Where the
   * caret has gone to another field, they are on their way there and
   * the caret is left where they put it.
   */
  function refocusIfAbandoned(
    name: CheckoutFieldName,
    event?: React.FocusEvent
  ) {
    // The field the caret went to, if it went to one.
    const movedTo = (event as React.FocusEvent | undefined)?.relatedTarget;
    if (movedTo) return;

    const form = formRef.current;
    if (!form) return;
    const el = form.elements.namedItem(name);
    if (!(el instanceof HTMLElement)) return;

    el.focus({ preventScroll: true });
  }

  /**
   * What happens when the customer types in a field that was wrong.
   *
   * It is checked again as they type, so that the message under it
   * goes as soon as it has been put right. A field that was not wrong
   * is left alone, so that nobody is told off mid-sentence.
   */
  function handleChange(name: CheckoutFieldName) {
    if (!errors[name]) return;
    markField(name, checkField(name));
  }

  /**
   * What happens when the customer picks a state.
   *
   * A state is either right or it is not one, so the field is checked
   * the moment it is chosen rather than when it is left.
   */
  function handleState() {
    const problem = checkField("state");
    markField("state", problem);
    if (problem) {
      toast(problem.notice, "error", {
        duration: 6000,
        placement: "top",
        key: "checkout-field",
      });
    }
  }

  /**
   * Starts the order.
   *
   * The details are checked here first, so that a mistake is found
   * while the customer is still looking at the form and the field that
   * is wrong can be taken to. The shop checks them again anyway — the
   * browser is the customer's side of the conversation.
   *
   * The shop is asked for an order to pay against, and it answers with
   * the gateway's order, the amount and the currency. Money taken at the
   * door is finished here instead.
   */
  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const form = formRef.current;
    if (!form) return;

    // Every field is checked, and the first one that is wrong — in the
    // order they appear on the page — is the one that is pointed at.
    const wrong: { name: CheckoutFieldName; problem: FieldProblem }[] = [];
    for (const name of CHECKOUT_FIELDS) {
      const problem = checkField(name);
      if (problem) wrong.push({ name, problem });
    }

    if (wrong.length > 0) {
      const found: Record<string, string> = {};
      for (const { name, problem } of wrong) found[name] = problem.message;
      setErrors(found);
      setMessage("Check the highlighted fields.");
      setFlagged(wrong[0].name);
      pointAt(wrong[0].name);
      toast(wrong[0].problem.notice, "error", {
        duration: 6000,
        placement: "top",
        key: "checkout-field",
      });
      return;
    }

    setBusy(true);
    setMessage(null);
    setErrors({});
    setFlagged(null);

    const details = Object.fromEntries(new FormData(form).entries());

    let response: Response;
    try {
      response = await fetch("/api/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...details,
          // The id of this attempt, so that a repeated request is
          // answered with the order that has already been made.
          checkout_attempt: attemptId.current,
          // The basket bought with "buy now", when that is the basket.
          // It names the purchase; the shop reads what is in it itself.
          ...(buy ? { buy } : {}),
        }),
      });
    } catch {
      setBusy(false);
      setMessage(
        "We could not reach the shop. Please check your connection and try again."
      );
      return;
    }

    const body = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      errors?: Record<string, string>;
      mode?: string;
      order_id?: string;
      amount?: number;
      currency?: string;
      key_id?: string | null;
      shop_order_id?: string;
      pending_token?: string;
    };

    if (!response.ok || !body.ok) {
      setBusy(false);
      setErrors(body.errors ?? {});
      setMessage(body.error ?? "We could not start the order. Please try again.");

      // The shop named the fields that are wrong, so the customer is
      // taken to the first of them, in the order they appear.
      const named = CHECKOUT_FIELDS.find((name) => body.errors?.[name]);
      if (named) {
        setFlagged(named);
        pointAt(named);
        const problem = checkField(named);
        toast(problem?.notice ?? body.errors?.[named] ?? body.error ?? "", "error", {
          duration: 6000,
          placement: "top",
          key: "checkout-field",
        });
      }
      return;
    }

    // Money taken at the door — the order is in.
    if (body.mode === "cod") {
      // The order is placed, so this attempt is over. The next one
      // starts fresh.
      forgetAttemptId();
      router.push(`/order/${body.order_id}`);
      return;
    }

    await openGateway({
      order_id: body.order_id ?? "",
      amount: body.amount ?? 0,
      currency: body.currency ?? "INR",
      key_id: body.key_id ?? null,
      shop_order_id: body.shop_order_id ?? "",
      pending_token: body.pending_token ?? "",
    });
  }

  /**
   * Opens the gateway's own window.
   */
  async function openGateway(order: GatewayOrder) {
    const ready = await gatewayIsReady();
    if (!ready || !window.Razorpay) {
      setBusy(false);
      setMessage(
        "The payment window could not be loaded. Please check your connection and try again."
      );
      return;
    }

    const razorpay = new window.Razorpay({
      // The key that opens the checkout is the key that can verify the
      // payment, so it is the one the shop's own answer carried.
      key: order.key_id || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || "",
      amount: order.amount,
      currency: order.currency,
      order_id: order.order_id,
      name: STORE_NAME,
      description: `Order ${order.shop_order_id}`,
      prefill: {
        name: field("name"),
        email: field("email"),
        contact: contactForGateway(field("phone")),
      },
      notes: { shop_order_id: order.shop_order_id },
      theme: { color: BRAND },
      handler: (response) => {
        void confirmPayment(response, order);
      },
      modal: {
        // The window was closed without paying. Nothing has been paid,
        // so the order the shop wrote is put away again.
        ondismiss: () => {
          void abandonOrder(order);
        },
      },
    });

    // A payment that was refused. The customer can try again inside the
    // window, so the order is left alone until the window is closed.
    razorpay.on("payment.failed", (response) => {
      setMessage(failedMessage(response));
    });

    razorpay.open();
  }

  /**
   * Checks that the payment is real, and finishes the order.
   */
  async function confirmPayment(
    response: RazorpayResponse,
    order: GatewayOrder
  ) {
    paid.current = true;
    // The money is on its way; the order is not going to be started
    // again, so this attempt is over.
    forgetAttemptId();

    let verified: Response;
    try {
      verified = await fetch("/api/verify-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          razorpay_order_id: response.razorpay_order_id,
          razorpay_payment_id: response.razorpay_payment_id,
          razorpay_signature: response.razorpay_signature,
        }),
      });
    } catch {
      setBusy(false);
      setMessage(
        "We could not confirm your payment just now. If you have been charged, please do not pay again — we will confirm your order by email."
      );
      return;
    }

    const body = (await verified.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      order_id?: string;
    };

    if (!verified.ok || !body.ok) {
      setBusy(false);
      setMessage(
        body.error ??
          "We could not confirm your payment just now. If you have been charged, please do not pay again — we will confirm your order by email."
      );
      return;
    }

    // The payment is in. The order is not confirmed by that — it is
    // pending until the shop has checked it.
    toast("Payment received — we are checking your order now.", "success");
    router.push(`/order/${body.order_id}`);
  }

  /**
   * Puts away an order the customer did not pay for.
   *
   * The basket is left as it was, so they can simply try again.
   */
  async function abandonOrder(order: GatewayOrder, reason?: string) {
    if (paid.current) return;

    setBusy(false);
    setMessage(
      reason ??
        "The payment was not completed, so no order has been placed. Your basket is untouched — you can try again."
    );

    // The order this attempt made has been put away, so the next try is
    // a new attempt and not this one all over again.
    forgetAttemptId();

    try {
      await fetch("/api/cancel-pending-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: order.shop_order_id,
          pending_token: order.pending_token,
        }),
      });
    } catch {
      // The shop will sort it out — an order that was never paid for is
      // not one the customer has to worry about.
    }
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      className="space-y-6"
      noValidate
    >
      <Script src={RAZORPAY_SCRIPT} strategy="afterInteractive" />

      {message && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13.5px] font-medium text-red-700"
        >
          {message}
        </p>
      )}

      <Section title="Contact details">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Full name"
            name="name"
            placeholder="Write your name"
            error={errors.name}
            flagged={flagged === "name"}
            onBlur={(e) => handleBlur("name", e)}
            onChange={() => handleChange("name")}
            autoComplete="name"
            defaultValue={account?.name ?? preferred?.name ?? ""}
          />
          <Field
            label="Email address"
            name="email"
            type="email"
            placeholder="you@example.com"
            error={errors.email}
            flagged={flagged === "email"}
            onBlur={(e) => handleBlur("email", e)}
            onChange={() => handleChange("email")}
            autoComplete="email"
            defaultValue={account?.email ?? ""}
          />
          <Field
            label="Phone number"
            name="phone"
            type="tel"
            placeholder="98765 43210"
            error={errors.phone}
            flagged={flagged === "phone"}
            onBlur={(e) => handleBlur("phone", e)}
            onChange={() => handleChange("phone")}
            autoComplete="tel"
            className="sm:col-span-2"
            defaultValue={account?.phone ?? preferred?.phone ?? ""}
          />
        </div>
      </Section>

      <Section title="Delivery address">
        {savedAddresses.length > 0 && (
          <div className="mb-4">
            <label htmlFor="savedAddress" className="label">
              Use a saved address
            </label>
            <select
              id="savedAddress"
              name="savedAddress"
              defaultValue=""
              onChange={(e) => useSaved(e.target.value)}
              className="input cursor-pointer"
            >
              <option value="">Type a new address</option>
              {savedAddresses.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} — {a.address1}, {a.city}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Address line 1"
            name="address1"
            placeholder="Flat / House no., Street"
            error={errors.address1}
            flagged={flagged === "address1"}
            onBlur={(e) => handleBlur("address1", e)}
            onChange={() => handleChange("address1")}
            autoComplete="address-line1"
            className="sm:col-span-2"
            defaultValue={preferred?.address1 ?? ""}
          />
          <Field
            label="Address line 2 (optional)"
            name="address2"
            placeholder="Area, landmark"
            error={errors.address2}
            autoComplete="address-line2"
            className="sm:col-span-2"
            defaultValue={preferred?.address2 ?? ""}
          />
          <Field
            label="City"
            name="city"
            placeholder="Pune"
            error={errors.city}
            flagged={flagged === "city"}
            onBlur={(e) => handleBlur("city", e)}
            onChange={() => handleChange("city")}
            autoComplete="address-level2"
            defaultValue={preferred?.city ?? ""}
          />
          <div>
            <label htmlFor="state" className="label">
              State
            </label>
            <select
              id="state"
              name="state"
              defaultValue={preferred?.state ?? ""}
              onBlur={(e) => handleBlur("state", e)}
              onChange={() => handleState()}
              aria-invalid={Boolean(errors.state)}
              aria-describedby={errors.state ? "state-error" : undefined}
              className={`input h-[42px] cursor-pointer ${errors.state ? "input-error" : ""} ${
                flagged === "state" ? "input-flagged" : ""
              }`}
            >
              <option value="" disabled>
                Select state
              </option>
              {STATES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            {errors.state && (
              <p id="state-error" className="mt-1 text-[12.5px] text-red-600">
                {errors.state}
              </p>
            )}
          </div>
          <Field
            label="PIN code"
            name="pincode"
            placeholder="411001"
            error={errors.pincode}
            flagged={flagged === "pincode"}
            onBlur={(e) => handleBlur("pincode", e)}
            onChange={() => handleChange("pincode")}
            autoComplete="postal-code"
            defaultValue={preferred?.pincode ?? ""}
          />
          <div>
            <label htmlFor="notes" className="label">
              Order notes (optional)
            </label>
            <textarea
              id="notes"
              name="notes"
              rows={3}
              placeholder="Delivery instructions…"
              className="input resize-none"
            />
          </div>
        </div>

        {account && (
          <label className="mt-4 flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              name="saveAddress"
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 text-brand focus:ring-brand"
            />
            <span className="text-[13px] leading-relaxed text-gray-500">
              Save this address to my account for next time.
            </span>
          </label>
        )}
      </Section>

      <Section title="Payment method">
        <p className="-mt-2 mb-4 text-[12.5px] text-gray-500">
          Paying now is done on our payment provider&rsquo;s secure page.
          Your card details never reach our servers.
        </p>
        <div className="grid gap-2.5 sm:grid-cols-2">
          <PaymentOption
            value="online"
            label="Pay now"
            sub="UPI, card, netbanking, EMI"
            Icon={Smartphone}
            checked={method === "online"}
            onSelect={setMethod}
          />
          <PaymentOption
            value="cod"
            label="Cash on Delivery"
            sub="Pay when it arrives"
            Icon={Banknote}
            checked={method === "cod"}
            onSelect={setMethod}
          />
        </div>
      </Section>

      <button type="submit" disabled={busy} className="btn btn-primary btn-lg w-full">
        {busy ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            {method === "cod" ? "Placing your order…" : "Opening the payment window…"}
          </>
        ) : method === "cod" ? (
          <>
            <Lock className="h-4 w-4" />
            Place order
          </>
        ) : (
          <>
            <CreditCard className="h-4 w-4" />
            Pay {total > 0 ? money(total) : "now"}
          </>
        )}
      </button>

      <p className="flex items-center justify-center gap-1.5 text-[12.5px] text-gray-500">
        <Lock className="h-3.5 w-3.5" />
        Your details stay on this server and are never shared.
      </p>
    </form>
  );
}

/**
 * Whether the visitor has asked their system for less movement.
 *
 * A customer who has asked for that does not want the page sliding
 * about; the field is put in front of them at once instead.
 */
function wantsLessMovement(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The customer's number, as the gateway wants it.
 *
 * The gateway shows the country the number belongs to, and it wants the
 * number with that country on the front of it — "9876543210" on its own
 * is not enough for it to know where the number is from, and it asks
 * the customer for it again. The shop is in India and takes Indian
 * numbers, so the country is put on the front of the number when it is
 * not there already.
 */
function contactForGateway(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  return phone;
}

/**
 * Whether the gateway's script has arrived.
 *
 * It is loaded in the background, so it may not be there yet when the
 * customer presses the button. This waits a little for it rather than
 * telling them to try again.
 */
async function gatewayIsReady(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (window.Razorpay) return true;

  return new Promise((resolve) => {
    let waited = 0;
    const timer = window.setInterval(() => {
      if (window.Razorpay) {
        window.clearInterval(timer);
        resolve(true);
        return;
      }
      waited += 100;
      if (waited >= 10000) {
        window.clearInterval(timer);
        resolve(false);
      }
    }, 100);
  });
}

/**
 * What the gateway said when it refused the payment.
 */
function failedMessage(response: unknown): string {
  const error = (response as { error?: { description?: string; message?: string } })
    ?.error;
  return (
    error?.description ??
    error?.message ??
    "The payment was not completed, so no order has been placed. Your basket is untouched — you can try again."
  );
}

function PaymentOption({
  value,
  label,
  sub,
  Icon,
  checked,
  onSelect,
}: {
  value: string;
  label: string;
  sub: string;
  Icon: LucideIcon;
  checked: boolean;
  onSelect: (value: "online" | "cod") => void;
}) {
  return (
    <label
      className={`flex cursor-pointer items-center gap-3 rounded-lg border bg-white p-3.5 transition-colors hover:border-gray-300 ${
        checked ? "border-brand bg-brand-tint" : "border-gray-200"
      }`}
    >
      <input
        type="radio"
        name="paymentMethod"
        value={value}
        checked={checked}
        onChange={() => onSelect(value as "online" | "cod")}
        className="sr-only"
      />
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-tint text-brand">
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-[13.5px] font-semibold text-ink">
          {label}
        </span>
        <span className="block text-[12px] text-gray-500">{sub}</span>
      </span>
    </label>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5">
      <h2 className="mb-4 flex items-center gap-2 text-[15px] font-bold text-ink">
        {title === "Delivery address" && (
          <MapPin className="h-4 w-4 text-brand" />
        )}
        {title}
      </h2>
      {children}
    </section>
  );
}

function Field({
  label,
  name,
  error,
  flagged = false,
  onBlur,
  onChange,
  type = "text",
  placeholder,
  autoComplete,
  className = "",
  defaultValue = "",
}: {
  label: string;
  name: string;
  error?: string;
  /** Whether this is the field the shop has just pointed at. */
  flagged?: boolean;
  /** Called when the customer leaves the field. */
  onBlur?: (event: React.FocusEvent<HTMLInputElement>) => void;
  /** Called when the customer types in the field. */
  onChange?: () => void;
  type?: string;
  placeholder?: string;
  autoComplete?: string;
  className?: string;
  defaultValue?: string;
}) {
  return (
    <div className={className}>
      <label htmlFor={name} className="label">
        {label}
      </label>
      <input
        id={name}
        name={name}
        type={type}
        placeholder={placeholder}
        autoComplete={autoComplete}
        defaultValue={defaultValue}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${name}-error` : undefined}
        onBlur={onBlur}
        onChange={onChange}
        className={`input h-[42px] ${error ? "input-error" : ""} ${
          flagged ? "input-flagged" : ""
        }`}
      />
      {error && (
        <p id={`${name}-error`} className="mt-1 text-[12.5px] text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
