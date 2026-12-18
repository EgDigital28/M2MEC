import { NextResponse } from "next/server";
import { requireMinimumTier } from "@/lib/auth/profile";
import { getTodayDateString } from "@/lib/bets/calculations";
import { logBetEmailSends } from "@/lib/bets/email-sends";
import {
  paymentPastDueHtml,
  paymentPastDueSubject,
  paymentPastDueText,
  paymentReminderHtml,
  paymentReminderSubject,
  paymentReminderText,
} from "@/lib/email/payment-reminder";
import { getResendClient, getResendFromEmail, parseEmailRecipients } from "@/lib/email/utils";
import { buildIndividualPdf } from "@/lib/reports/individual-pdf-file";
import { loadIndividualReport } from "@/lib/reports/individual-report";
import { describeAmountDue } from "@/lib/reports/payment-schedule";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Whose report a payment reminder carries. One person for now; widening this
 * means choosing who from the button, not changing how the email is built.
 */
const REMINDER_REPORT_ALIAS = "I4-SB";

/**
 * What the person's summary says is owed, for the reminder box: the total due
 * by year end, the next suggested instalment, and the summary's own sentence.
 * Figures come from the same report the attached PDF is built from.
 */
export async function GET() {
  const auth = await requireMinimumTier("admin");

  if ("error" in auth) {
    return NextResponse.json(
      { error: auth.error === "unauthenticated" ? "Sign in required." : "Admin access required." },
      { status: auth.error === "unauthenticated" ? 401 : 403 },
    );
  }

  const supabase = await createClient();
  const { data: person, error: personError } = await supabase
    .from("profiles")
    .select("id")
    .eq("report_alias", REMINDER_REPORT_ALIAS)
    .maybeSingle();

  if (personError || !person) {
    return NextResponse.json({ error: `Could not find ${REMINDER_REPORT_ALIAS}.` }, { status: 404 });
  }

  const report = await loadIndividualReport(person.id);

  if (!report) {
    return NextResponse.json({ error: `Could not find ${REMINDER_REPORT_ALIAS}.` }, { status: 404 });
  }

  const totalDue = report.netPosition < 0 ? -report.netPosition : 0;
  const next = report.paymentSchedule[0] ?? null;

  return NextResponse.json({
    totalDue,
    nextInstallment: next ? { date: next.date, amount: next.amount } : null,
    text: totalDue > 0 ? describeAmountDue(totalDue, report.fin.expenses.currentYear, report.paymentSchedule) : null,
  });
}

/**
 * Sends a payment reminder: the amount due by 5pm ET on the chosen date (today
 * or later), or a past due notice for a date already passed (today or earlier,
 * with pastDue set), with the person's
 * current summary built fresh and attached as a PDF.
 */
export async function POST(request: Request) {
  const auth = await requireMinimumTier("admin");

  if ("error" in auth) {
    return NextResponse.json(
      { error: auth.error === "unauthenticated" ? "Sign in required." : "Admin access required." },
      { status: auth.error === "unauthenticated" ? 401 : 403 },
    );
  }

  let body: { to?: string; amount?: unknown; dueDate?: unknown; pastDue?: unknown };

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

  const amount = typeof body.amount === "number" ? Math.round(body.amount * 100) / 100 : Number.NaN;

  if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) {
    return NextResponse.json({ error: "Enter the amount due." }, { status: 400 });
  }

  const today = getTodayDateString();
  const dueDate = typeof body.dueDate === "string" && body.dueDate ? body.dueDate : today;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || Number.isNaN(Date.parse(`${dueDate}T00:00:00Z`))) {
    return NextResponse.json({ error: "Enter the due date." }, { status: 400 });
  }

  const pastDue = body.pastDue === true;

  if (pastDue ? dueDate > today : dueDate < today) {
    return NextResponse.json(
      { error: pastDue ? "A past due date can't be in the future." : "The due date can't be in the past." },
      { status: 400 },
    );
  }

  const resend = getResendClient();

  if (!resend) {
    console.error("RESEND_API_KEY is not configured");
    return NextResponse.json({ error: "Email service is not configured." }, { status: 503 });
  }

  const supabase = await createClient();
  const { data: person, error: personError } = await supabase
    .from("profiles")
    .select("id")
    .eq("report_alias", REMINDER_REPORT_ALIAS)
    .maybeSingle();

  if (personError || !person) {
    console.error("payment-reminder.person_lookup_failed", personError?.message);
    return NextResponse.json({ error: `Could not find ${REMINDER_REPORT_ALIAS}.` }, { status: 404 });
  }

  let pdf;

  try {
    pdf = await buildIndividualPdf(person.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : "PDF rendering failed.";
    console.error("payment-reminder.render_failed", message);
    return NextResponse.json({ error: `Could not build the summary PDF: ${message}` }, { status: 500 });
  }

  if (!pdf) {
    return NextResponse.json({ error: `Could not find ${REMINDER_REPORT_ALIAS}.` }, { status: 404 });
  }

  const params = {
    person: pdf.alias ? `${pdf.name} (${pdf.alias})` : pdf.name,
    amount,
    dueDate,
    today,
    attachmentName: pdf.fileName,
  };

  const { error: emailError } = await resend.emails.send({
    from: getResendFromEmail(),
    to: recipients,
    subject: pastDue ? paymentPastDueSubject() : paymentReminderSubject(params),
    html: pastDue ? paymentPastDueHtml(params) : paymentReminderHtml(params),
    text: pastDue ? paymentPastDueText(params) : paymentReminderText(params),
    attachments: [{ filename: pdf.fileName, content: pdf.buffer }],
  });

  if (emailError) {
    console.error("payment-reminder.send_failed", emailError);
    return NextResponse.json({ error: "Could not send email." }, { status: 502 });
  }

  try {
    await logBetEmailSends({
      emailType: pastDue ? "payment_past_due" : "payment_reminder",
      recipients,
      sentById: auth.profile.id,
      playCount: 0,
      amount,
      contextDate: dueDate,
    });
  } catch (logError) {
    console.error("payment-reminder.log_failed", logError);
  }

  return NextResponse.json({ ok: true, recipientCount: recipients.length, amount, dueDate, pastDue, attachment: pdf.fileName });
}
