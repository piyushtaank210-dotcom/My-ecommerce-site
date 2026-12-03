import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { logoutAction } from "@/lib/actions";
import { getCurrentUser } from "@/lib/auth";
import { can, isStaff } from "@/lib/roles";
import { AdminShell } from "@/components/admin/AdminShell";
import { ADMIN_NAV } from "@/components/admin/nav";
import "./admin.css";

export const metadata: Metadata = {
  title: "Admin",
  description: "ConsoleSeller back office.",
};

/**
 * The back office. Its own chrome — no site header or footer — and a guard
 * that keeps members out. What each role can reach inside is decided by
 * the nav items, not by the pages.
 *
 * Why the sign-in redirect is not here
 * -----------------------------------
 *
 * This layout wraps every page in the back office, and it does not know
 * which one was asked for. When it sent a visitor to the sign-in page it
 * could only say "somewhere in the back office", so a person who had
 * followed a link to one page — `/admin/products`, say — was sent to the
 * sign-in page and then to the dashboard, and the page they wanted was
 * lost.
 *
 * So each page guards itself, with its own address, and this layout only
 * keeps out the people who are signed in but have no business here. Every
 * page in the back office has a guard of its own; the two that did not
 * — the refunds and the replacements — have one now.
 */
export default async function AdminLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const user = await getCurrentUser();

  // Signed in, but not somebody who works here.
  if (user && !isStaff(user.role)) {
    redirect("/account?denied=admin");
  }

  // Not signed in. There is no account to build the back office around,
  // and the page itself knows the address to come back to, so it sends
  // the visitor to the sign-in page with that address carried over.
  if (!user) {
    return <>{children}</>;
  }

  const items = ADMIN_NAV.filter((item) => can(user.role, item.permission));

  return (
    <AdminShell
      user={{ name: user.name, email: user.email, role: user.role }}
      items={items}
      signOut={logoutAction}
    >
      {children}
    </AdminShell>
  );
}
