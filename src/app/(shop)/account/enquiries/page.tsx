import type { Metadata } from "next";
import Link from "next/link";
import { MessageSquare, Mail, Phone, Package, ArrowRight, LifeBuoy } from "lucide-react";
import { requireUser } from "@/lib/guard";
import { getEnquiriesForUser } from "@/lib/customer-enquiries";
import { CONTACT_SUBJECT_LABEL, type ContactSubject } from "@/lib/contact";
import { formatDate, formatDateTime } from "@/lib/format";

export const metadata: Metadata = {
  title: "My enquiries",
  description: "The messages you have written to us, and our answers.",
};

/**
 * The customer's own enquiries, and the shop's answers.
 *
 * Everything written here is the customer's: the enquiries their
 * account wrote, and the ones written to the address on their account.
 * The shop's reply is shown in full, because it is the shop's own
 * words to them.
 */
export default async function AccountEnquiriesPage() {
  const user = await requireUser("/account/enquiries");
  const enquiries = await getEnquiriesForUser({
    id: user.id,
    email: user.email,
  });

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-bold text-ink">My enquiries</h1>
          <p className="mt-1 text-[13px] text-gray-500">
            {enquiries.length === 0
              ? "The messages you have written to us, and our answers."
              : `${enquiries.length} message${enquiries.length === 1 ? "" : "s"} you have written to us, and our answers.`}
          </p>
        </div>
        <Link href="/contact" className="btn btn-outline btn-sm">
          <MessageSquare className="h-3.5 w-3.5" />
          Write to us
        </Link>
      </header>

      {enquiries.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white px-6 py-16 text-center shadow-xs">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-gray-100 text-gray-400">
            <LifeBuoy className="h-5 w-5" />
          </span>
          <h2 className="mt-4 text-[16px] font-semibold text-ink">
            Nothing here yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-[13.5px] text-gray-500">
            If you write to us from the contact page while you are signed in,
            the message and our answer to it will be kept here.
          </p>
          <Link href="/contact" className="btn btn-primary btn-sm mt-5">
            Write to us
          </Link>
        </div>
      ) : (
        <ul className="space-y-4">
          {enquiries.map((e) => (
            <li
              key={e.id}
              className="rounded-xl border border-gray-200 bg-white p-5 shadow-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[14.5px] font-bold text-ink">
                    {CONTACT_SUBJECT_LABEL[e.subject as ContactSubject] ??
                      e.subject}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-gray-500">
                    <span className="inline-flex items-center gap-1">
                      <Mail className="h-3 w-3" />
                      {e.email}
                    </span>
                    {e.phone && (
                      <span className="inline-flex items-center gap-1">
                        <Phone className="h-3 w-3" />
                        {e.phone}
                      </span>
                    )}
                    {e.order_id && (
                      <span className="inline-flex items-center gap-1">
                        <Package className="h-3 w-3" />
                        {e.order_id}
                      </span>
                    )}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[11.5px] text-gray-400">
                    {formatDateTime(e.created_at)}
                  </p>
                  <p className="mt-0.5 text-[11.5px] font-semibold text-gray-500">
                    {e.status === "answered"
                      ? "Answered"
                      : e.status === "closed"
                        ? "Closed"
                        : e.status === "in_progress"
                          ? "Being looked at"
                          : "With the shop"}
                  </p>
                </div>
              </div>

              {/* What the customer wrote. */}
              <p className="mt-3 whitespace-pre-line rounded-lg bg-gray-50 p-3.5 text-[13px] leading-relaxed text-gray-700">
                {e.message}
              </p>

              {/* The shop's answer. */}
              {e.replies.length > 0 ? (
                <div className="mt-3 space-y-2.5">
                  {e.replies.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-lg border border-brand/20 bg-brand-tint/20 p-3.5"
                    >
                      <p className="text-[12px] font-bold text-brand">
                        {r.sent_by_name ?? "ConsoleSeller"}
                        {r.sent_at ? ` · ${formatDate(r.sent_at)}` : ""}
                      </p>
                      <p className="mt-1.5 whitespace-pre-line text-[13px] leading-relaxed text-ink">
                        {r.body}
                      </p>
                      {r.status === "failed" && (
                        <p className="mt-1.5 text-[11.5px] text-amber-600">
                          We could not send this to your inbox, so it is shown
                          here instead.
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-[12.5px] text-gray-500">
                  We have not answered this yet. We reply to every enquiry
                  within one working day.
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className="pt-2 text-[12.5px] text-gray-400">
        Something else about an order?{" "}
        <Link
          href="/contact"
          className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"
        >
          Write to us
          <ArrowRight className="h-3 w-3" />
        </Link>
      </p>
    </div>
  );
}
