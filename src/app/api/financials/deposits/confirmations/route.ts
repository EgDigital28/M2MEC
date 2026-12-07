import { NextResponse } from "next/server";
import { requireMinimumTier } from "@/lib/auth/profile";
import { DEPOSIT_CONFIRMATION_COLUMNS, type DepositConfirmationSend } from "@/lib/financials/deposits";
import { createClient } from "@/lib/supabase/server";

/** Every payment confirmation sent, newest first; the Deposits page groups them by deposit. */
export async function GET() {
  const auth = await requireMinimumTier("admin");

  if ("error" in auth) {
    return NextResponse.json(
      { error: auth.error === "unauthenticated" ? "Sign in required." : "Admin access required." },
      { status: auth.error === "unauthenticated" ? 401 : 403 },
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("deposit_confirmation_sends")
    .select(DEPOSIT_CONFIRMATION_COLUMNS)
    .order("sent_at", { ascending: false });

  if (error) {
    console.error("Deposit confirmations fetch failed:", error.message);
    return NextResponse.json({ error: "Could not load payment confirmations." }, { status: 500 });
  }

  return NextResponse.json({ sends: (data ?? []) as unknown as DepositConfirmationSend[] });
}
