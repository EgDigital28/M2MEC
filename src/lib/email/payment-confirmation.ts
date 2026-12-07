import { formatCurrency } from "@/lib/bets/calculations";
import {
  EMAIL_COLORS,
  renderEmailParagraph,
  renderEmailSection,
  renderEmailShell,
} from "@/lib/email/layout";
import { escapeHtml } from "@/lib/email/utils";
import { CONFIDENTIALITY_NOTICE } from "@/lib/reports/confidentiality";

type PaymentConfirmationParams = {
  /** "Sam Bennett (I4-SB)" */
  person: string;
  amount: number;
  /** YYYY-MM-DD: the deposit's date. */
  receivedOn: string;
  /** "Cash App" */
  method: string;
  description: string | null;
  attachmentName: string;
};

export function paymentConfirmationSubject() {
  return "Payment Received";
}

/** "Sunday, December 6, 2026" */
function formatReceivedOn(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(year, month - 1, day));
}

function detailRow(label: string, value: string) {
  return `
    <tr>
      <td style="padding:10px 16px;font-size:13px;color:${EMAIL_COLORS.muted};border-top:1px solid ${EMAIL_COLORS.border};white-space:nowrap;">${escapeHtml(label)}</td>
      <td style="padding:10px 16px;font-size:13px;color:${EMAIL_COLORS.foreground};border-top:1px solid ${EMAIL_COLORS.border};font-weight:600;">${value}</td>
    </tr>
  `;
}

/**
 * Confirms one deposit line: its amount, date and method, plus its description
 * when it has one, with the person's current summary attached.
 */
export function paymentConfirmationHtml({ person, amount, receivedOn, method, description, attachmentName }: PaymentConfirmationParams) {
  const money = escapeHtml(formatCurrency(amount));
  const when = escapeHtml(formatReceivedOn(receivedOn));

  return renderEmailShell(`
    ${renderEmailSection({ eyebrow: "M2MEC", title: "Payment Received", subtitle: person })}
    <p style="margin:20px 0 0;font-size:14px;line-height:1.6;color:${EMAIL_COLORS.foreground};">
      This confirms that we received your payment of <strong>${money}</strong> on <strong>${when}</strong>. Thank you.
    </p>
    <table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:20px;border:1px solid ${EMAIL_COLORS.border};border-radius:12px;border-collapse:separate;border-spacing:0;background:${EMAIL_COLORS.surfaceElevated};">
      ${detailRow("Amount received", `<span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">${money}</span>`)}
      ${detailRow("Date received", when)}
      ${detailRow("Method", escapeHtml(method))}
      ${description ? detailRow("Description", escapeHtml(description)) : ""}
    </table>
    ${renderEmailParagraph(escapeHtml(`Your current summary is attached (${attachmentName}), with your full position and payment schedule.`))}
    ${renderEmailParagraph("— M2MEC")}
  `);
}

export function paymentConfirmationText({ person, amount, receivedOn, method, description, attachmentName }: PaymentConfirmationParams) {
  return `
Payment Received
${person}

This confirms that we received your payment of ${formatCurrency(amount)} on ${formatReceivedOn(receivedOn)}. Thank you.

Amount received: ${formatCurrency(amount)}
Date received: ${formatReceivedOn(receivedOn)}
Method: ${method}${description ? `\nDescription: ${description}` : ""}

Your current summary is attached (${attachmentName}), with your full position and payment schedule.

— M2MEC

${CONFIDENTIALITY_NOTICE}
  `.trim();
}
