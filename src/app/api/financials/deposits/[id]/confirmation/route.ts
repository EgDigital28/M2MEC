import { NextResponse } from "next/server";
import { requireMinimumTier } from "@/lib/auth/profile";
import {
  DEPOSIT_COLUMNS,
  DEPOSIT_CONFIRMATION_COLUMNS,
  depositMethodLabel,
  type CapitalDeposit,
  type DepositConfirmationSend,
} from "@/lib/financials/deposits";
import {
  paymentConfirmationHtml,
  paymentConfirmationSubject,
  paymentConfirmationText,
} from "@/lib/email/payment-confirmation";
import { getResendClient, getResendFromEmail, parseEmailRecipients } from "@/lib/email/utils";
import { buildIndividualPdf } from "@/lib/reports/individual-pdf-file";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Sends a payment confirmation for one deposit. The amount, date, method and
 * description are read from the stored row, never from the request, so the
 * email always matches the line on the Deposits page. The person's current
 * summary is built fresh and attached, and each send is recorded against the
 * deposit (it can be confirmed more than once).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireMinimumTier("admin");

  if ("error" in auth) {
    return NextResponse.json(
      { error: auth.error === "unauthenticated" ? "Sign in required." : "Admin access required." },
      { status: auth.error === "unauthenticated" ? 401 : 403 },
    );
  }

  let body: { to?: string };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  let recipients: string[];

  try {
    recipients = parseEmailRecipients(body.to ?? "");
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid recipients." }, { status: 400 });
  }

  if (recipients.length === 0) {
    return NextResponse.json({ error: "At least one recipient is required." }, { status: 400 });
  }

  const resend = getResendClient();

  if (!resend) {
    console.error("RESEND_API_KEY is not configured");
    return NextResponse.json({ error: "Email service is not configured." }, { status: 503 });
  }

  const { id } = await params;
  const supabase = await createClient();
  const { data, error: depositError } = await supabase
    .from("capital_deposits")
    .select(DEPOSIT_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  const deposit = data as unknown as CapitalDeposit | null;

  if (depositError || !deposit) {
    console.error("payment-confirmation.deposit_lookup_failed", depositError?.message);
    return NextResponse.json({ error: "Could not find that deposit." }, { status: 404 });
  }

  let pdf;

  try {
    pdf = await buildIndividualPdf(deposit.profile_id);
  } catch (error) {
    const message = error instanceof Error ? error.message : "PDF rendering failed.";
    console.error("payment-confirmation.render_failed", message);
    return NextResponse.json({ error: `Could not build the summary PDF: ${message}` }, { status: 500 });
  }

  if (!pdf) {
    return NextResponse.json({ error: "Could not find the person for that deposit." }, { status: 404 });
  }

  const details = {
    person: pdf.alias ? `${pdf.name} (${pdf.alias})` : pdf.name,
    amount: Number(deposit.amount),
    receivedOn: deposit.deposited_on,
    method: depositMethodLabel(deposit.method),
    description: deposit.description?.trim() || null,
    attachmentName: pdf.fileName,
  };

  const { error: emailError } = await resend.emails.send({
    from: getResendFromEmail(),
    to: recipients,
    subject: paymentConfirmationSubject(),
    html: paymentConfirmationHtml(details),
    text: paymentConfirmationText(details),
    attachments: [{ filename: pdf.fileName, content: pdf.buffer }],
  });

  if (emailError) {
    console.error("payment-confirmation.send_failed", emailError);
    return NextResponse.json({ error: "Could not send email." }, { status: 502 });
  }

  // The email has gone; a failed record is logged rather than reported as a failed send.
  const { data: send, error: recordError } = await supabase
    .from("deposit_confirmation_sends")
    .insert({ deposit_id: deposit.id, recipients, attachment: pdf.fileName, sent_by: auth.profile.id })
    .select(DEPOSIT_CONFIRMATION_COLUMNS)
    .single();

  if (recordError) {
    console.error("payment-confirmation.record_failed", recordError.message);
  }

  return NextResponse.json({
    ok: true,
    recipientCount: recipients.length,
    attachment: pdf.fileName,
    send: (send as unknown as DepositConfirmationSend | null) ?? null,
  });
}
