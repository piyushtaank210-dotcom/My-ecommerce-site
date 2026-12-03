import { getOrder } from "./orders";
import {
  createReturnRequest,
  getOrderReturnEligibility,
  getActiveReturnForItem,
  isProductReturnable,
  type ReturnType,
} from "./returns";
import { peekUploads, claimUploads } from "./return-uploads";
import { MAX_PHOTOS, MAX_VIDEOS } from "./evidence";
import {
  checkRequestAllowed,
  mandatoryEvidenceFor,
  mandatoryEvidenceNotice,
  missingEvidenceFor,
  policyForReason,
  returnWindowExpiredNotice,
} from "./return-policy";

/**
 * The customer's claim, and the checks it has to pass.
 *
 * Everything here runs on the server, whatever the browser said. The
 * order is looked up and its owner checked; the delivery date is
 * compared with the order's own record of it; and the claim is refused
 * if the information the chosen reason needs is missing.
 *
 * Where evidence cannot be sent, the customer is asked to say why. That
 * is the alternative to sending it, and it is never a reason on its
 * own to refuse a genuine claim.
 */

export type SubmitReturnInput = {
  orderId: string;
  type: ReturnType;
  reason: string;
  customerNotes: string;
  items: {
    orderItemId: number;
    productSlug: string;
    variantId: string | null;
    name: string;
    price: number;
    quantity: number;
  }[];
  serialNumber?: string;
  missingAccessories?: string;
  sealedState?: string;
  deliveryDate: string;
  contactName: string;
  contactEmail: string;
  contactPhone?: string;
  evidenceExcused?: string;
  uploadIds?: string[];
};

export type SubmitReturnResult = {
  ok: boolean;
  message?: string;
  errors?: Record<string, string>;
  returnId?: string;
};

/**
 * Checks a claim and, if it holds up, writes it.
 */
export async function submitReturnRequest(
  input: SubmitReturnInput,
  user: { id: number; email: string } | null
): Promise<SubmitReturnResult> {
  const orderId = input.orderId.trim();
  const reason = input.reason.trim();
  const customerNotes = input.customerNotes.trim();
  const serialNumber = (input.serialNumber ?? "").trim();
  const missingAccessories = (input.missingAccessories ?? "").trim();
  const sealedState = (input.sealedState ?? "").trim();
  const deliveryDate = input.deliveryDate.trim();
  const contactName = input.contactName.trim();
  const contactEmail = input.contactEmail.trim();
  const contactPhone = (input.contactPhone ?? "").trim();
  const evidenceExcused = (input.evidenceExcused ?? "").trim();
  const uploadIds = (input.uploadIds ?? []).filter(Boolean);

  if (!orderId) return { ok: false, message: "Order ID is missing." };

  // The shop can turn returns and replacements off. The claim is
  // refused here, on the server, whatever the form says.
  const { getReturnsEnabled } = await import("./settings");
  if (!(await getReturnsEnabled())) {
    return {
      ok: false,
      message:
        "The shop is not taking returns at the moment. Please contact us and we will look at your case.",
    };
  }

  const order = (await getOrder(orderId));
  if (!order) return { ok: false, message: "Order not found." };

  // The order must belong to the person making the claim.
  //
  // A claim is made by an account: the shop asks for a sign-in before
  // the checkout, so every order the shop makes has an owner, and only
  // that owner may claim against it. An order that belongs to no
  // account — one placed before accounts existed — is claimed by
  // whoever's address it carries, which is the only thing on it that
  // points at a person.
  //
  // Without this, anybody who had seen an order id could file a claim
  // against somebody else's order.
  if (!user) {
    return {
      ok: false,
      message: "Please sign in to your account to open a return request.",
    };
  }
  if (order.user_id !== null && order.user_id !== user.id) {
    return { ok: false, message: "You are not authorized to return this order." };
  }
  if (order.user_id === null) {
    const onTheOrder = order.email.trim().toLowerCase();
    const onTheAccount = user.email.trim().toLowerCase();
    if (!onTheOrder || onTheOrder !== onTheAccount) {
      return {
        ok: false,
        message: "You are not authorized to return this order.",
      };
    }
  }

  // A claim can only be made once the parcel has arrived, and only
  // inside the window. Both are worked out from the order's own record
  // of the delivery, not from the browser's clock.
  const eligibility = (await getOrderReturnEligibility(order));
  if (!eligibility.isDelivered) {
    return {
      ok: false,
      message: "Returns can only be requested once your order has been delivered.",
    };
  }
  if (eligibility.isWindowClosed) {
    return {
      ok: false,
      message: returnWindowExpiredNotice(eligibility.windowDays),
    };
  }

  if (!reason) {
    return {
      ok: false,
      errors: { reason: "Please choose a reason for the return or replacement." },
      message: "Please choose a reason.",
    };
  }

  // The rules for this reason decide what may be asked for. A request
  // for a remedy the rules do not allow is refused here, on the server,
  // and not only in the form.
  const policy = policyForReason(reason);

  const allowed = checkRequestAllowed({
    reason,
    type: input.type,
    sealedConfirmed: sealedState === "sealed",
  });
  if (!allowed.ok) return { ok: false, message: allowed.message };

  // The details the customer must give, whatever the reason is.
  if (customerNotes.length < 10) {
    return {
      ok: false,
      errors: { customerNotes: "Please describe what happened, in a little detail." },
      message: "Please describe what happened.",
    };
  }

  if (!deliveryDate) {
    return {
      ok: false,
      errors: { deliveryDate: "Please give the date the parcel arrived." },
      message: "Please give the date the parcel arrived.",
    };
  }

  if (contactName.length < 2) {
    return {
      ok: false,
      errors: { contactName: "Please give your name." },
      message: "Please give your name.",
    };
  }

  if (!contactEmail.includes("@") || !contactEmail.includes(".")) {
    return {
      ok: false,
      errors: { contactEmail: "Please give an email address we can reply to." },
      message: "Please give a valid email address.",
    };
  }

  if (!input.items.length) {
    return {
      ok: false,
      errors: { items: "Select at least one item to return or replace." },
      message: "Select at least one item to return.",
    };
  }

  // The list of what is missing is the information this reason needs —
  // there is nothing else that can stand in for it.
  if (policy.kind === "missing_accessories" && missingAccessories.length < 3) {
    return {
      ok: false,
      errors: {
        missingAccessories: "Please list which accessories are missing from the box.",
      },
      message: "Please list which accessories are missing.",
    };
  }

  // The items being claimed are worked out from the order, not taken
  // from what the browser sent. The browser says which lines it wants;
  // the shop decides what those lines were and what they cost.
  //
  // A line that is not on this order is refused, the price is the price
  // the customer paid, and the quantity is capped at what was ordered.
  const orderLines = new Map<number, (typeof order.items)[number]>();
  for (const line of order.items) {
    if (line.id !== null && line.id !== undefined) orderLines.set(Number(line.id), line);
  }

  const claimedItems: {
    orderItemId: number;
    productSlug: string;
    variantId: string | null;
    name: string;
    price: number;
    quantity: number;
  }[] = [];

  for (const it of input.items) {
    const line = orderLines.get(Number(it.orderItemId));
    if (!line) {
      return {
        ok: false,
        errors: { items: "One of the items you picked is not on this order." },
        message: "One of the items you picked is not on this order.",
      };
    }
    const ordered = Number(line.quantity ?? 0);
    const asked = Number(it.quantity);
    if (!Number.isFinite(asked) || asked <= 0) {
      return {
        ok: false,
        errors: { items: "Choose how many of each item you are returning." },
        message: "Choose how many of each item you are returning.",
      };
    }
    if (asked > ordered) {
      return {
        ok: false,
        errors: {
          items: `You ordered ${ordered} of ${line.name}, so that is all that can be returned.`,
        },
        message: `You ordered ${ordered} of ${line.name}, so that is all that can be returned.`,
      };
    }
    claimedItems.push({
      orderItemId: Number(it.orderItemId),
      productSlug: String(line.product_slug ?? ""),
      variantId: line.variant_id ?? null,
      name: String(line.name ?? ""),
      price: Number(line.price ?? 0),
      quantity: asked,
    });
  }

  // One claim per item: a second request about the same unit is
  // refused, and the customer is told about the one that is open.
  for (const it of claimedItems) {
    if (!(await isProductReturnable(it.productSlug))) {
      return { ok: false, message: `${it.name} is marked as non-returnable.` };
    }
    const existingActive = (await getActiveReturnForItem(it.orderItemId));
    if (existingActive) {
      return {
        ok: false,
        message: `An active ${existingActive.type} request (${existingActive.id}) already exists for ${it.name}.`,
      };
    }
  }

  // The evidence that came with the claim, looked at before the claim is
  // written so that the shop knows what the customer sent.
  const staged = await peekUploads(uploadIds, user?.id ?? order.user_id);
  const photos = staged.filter((e) => e.kind === "photo");
  const videos = staged.filter((e) => e.kind === "video");

  // A request carries a set number of photographs and videos. More than
  // that is refused here rather than left for the back office to make
  // sense of.
  if (photos.length > MAX_PHOTOS || videos.length > MAX_VIDEOS) {
    return {
      ok: false,
      message: `A request can carry up to ${MAX_PHOTOS} photographs and ${MAX_VIDEOS} videos. Please send fewer.`,
    };
  }

  // The evidence the rules ask for. Where it has not been sent, the
  // customer is asked to say why — and the claim still goes forward,
  // because a claim is never turned away for the want of a photograph.
  //
  // Some evidence is different: a claim about a unit that arrived
  // broken, or one that does not work, cannot be assessed without the
  // photographs and the video that show it. Those are refused here,
  // whatever the customer says, and the form refuses them too.
  const onFile = {
    photographs: photos.length,
    videos: videos.length,
    description: customerNotes.length >= 10,
    serialNumber: serialNumber.length > 0,
    missingList: missingAccessories.length >= 3,
  };

  const missingMandatory = mandatoryEvidenceFor(policy, onFile);
  if (missingMandatory.length) {
    return {
      ok: false,
      errors: {
        evidence: mandatoryEvidenceNotice(missingMandatory),
      },
      message: mandatoryEvidenceNotice(missingMandatory),
    };
  }

  const missingEvidence = missingEvidenceFor(policy, onFile);

  if (missingEvidence.length && evidenceExcused.length < 10) {
    return {
      ok: false,
      errors: {
        evidenceExcused:
          "Please tell us why you cannot send this evidence — we will still look at your claim.",
      },
      message:
        "We could not see all the evidence this request normally carries. Tell us why you cannot send it and we will still review your claim.",
    };
  }

  const type: ReturnType =
    input.type === "replacement"
      ? "replacement"
      : input.type === "accessories"
        ? "accessories"
        : "return";

  let returnId: string;
  try {
    returnId = (await createReturnRequest({
      orderId,
      userId: user?.id ?? order.user_id,
      type,
      reason,
      customerNotes: customerNotes || null,
      serialNumber: serialNumber || null,
      // The customer's answer about the seal. For a voluntary return it
      // has to be "sealed" — the request is refused above if it is not,
      // so the confirmation is recorded as it was made. For every other
      // reason it is what the customer said, and the back office reads
      // it: a unit that has been opened cannot be returned for a change
      // of mind, and knowing that saves everyone the round trip.
      sealedState:
        policy.requiresSealed
          ? "sealed"
          : sealedState === "sealed" || sealedState === "opened"
            ? sealedState
            : null,
      missingAccessories: missingAccessories || null,
      deliveryDate,
      customerName: contactName,
      customerEmail: contactEmail,
      customerPhone: contactPhone || null,
      evidenceExcused: evidenceExcused || null,
      evidence: staged.map((e) => ({
        path: `/evidence/${e.storedName}`,
        kind: e.kind,
        evidenceKind: e.evidenceKind,
        storedName: e.storedName,
        mimeType: e.mimeType,
        sizeBytes: e.sizeBytes,
        originalName: e.originalName,
        sha256: e.sha256,
        note: evidenceExcused || null,
      })),
      items: claimedItems,
    }));
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Failed to create return request.",
    };
  }

  // The files were sent before the request existed. They are moved onto
  // it now, so the evidence lives with the claim from this moment on.
  await claimUploads({
    uploadIds,
    userId: user?.id ?? order.user_id,
    returnId,
  });

  return { ok: true, returnId };
}
