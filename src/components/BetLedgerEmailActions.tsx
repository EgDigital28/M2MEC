"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  filterEntriesByEventDate,
  filterEntriesByEventDateRange,
  filterOpenPlaysToday,
  formatCurrency,
  formatCurrencyWhole,
  formatEventDate,
  formatWeekRangeShort,
  getCurrentWeekRange,
  getTodayDateString,
  getYesterdayDateString,
  type BetEntryComputed,
} from "@/lib/bets/calculations";
import {
  BET_EMAIL_TYPE_LABELS,
  mapLedgerEmailAction,
  type BetEmailSendBatch,
  type BetEmailType,
} from "@/lib/bets/email-sends-types";

type BetLedgerEmailActionsProps = {
  entries: BetEntryComputed[];
};

type LedgerEmailAction = "upcoming" | "yesterday" | "weekly" | "reminder" | "pastDue";

const fieldClassName =
  "h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm outline-none focus:border-accent";

const primaryButtonClassName =
  "rounded-full bg-foreground px-3.5 py-1.5 text-xs font-semibold text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60";

const secondaryButtonClassName =
  "rounded-full border border-border bg-surface-elevated px-3.5 py-1.5 text-xs font-semibold text-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60";

function formatSentTime(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

/** "Thursday, November 12" for the reminder's success message. */
function formatReminderDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric" }).format(
    new Date(year, month - 1, day),
  );
}

function duplicateConfirmMessage(emailType: BetEmailType, duplicates: { email: string; sentAt: string }[]) {
  const label = BET_EMAIL_TYPE_LABELS[emailType];
  const lines = duplicates.map(
    (duplicate) => `- ${duplicate.email} (${formatSentTime(duplicate.sentAt)})`,
  );

  return `${label} was already sent today to:\n${lines.join("\n")}\n\nSend again anyway?`;
}

type OwedSummary = {
  totalDue: number;
  nextInstallment: { date: string; amount: number } | null;
  text: string | null;
};

const wholeDollars = (value: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);

export function BetLedgerEmailActions({ entries }: BetLedgerEmailActionsProps) {
  const [to, setTo] = useState("");
  const [sendingAction, setSendingAction] = useState<LedgerEmailAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [history, setHistory] = useState<BetEmailSendBatch[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminderAmount, setReminderAmount] = useState("");
  const [reminderDate, setReminderDate] = useState("");
  const [reminderPastDue, setReminderPastDue] = useState(false);
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [owed, setOwed] = useState<OwedSummary | "loading" | "error">("loading");
  const [migrationRequired, setMigrationRequired] = useState(false);

  const openPlays = useMemo(
    () => filterOpenPlaysToday(entries),
    [entries],
  );

  const yesterdayDate = useMemo(() => getYesterdayDateString(), []);
  const yesterdayPlays = useMemo(
    () => filterEntriesByEventDate(entries, yesterdayDate),
    [entries, yesterdayDate],
  );

  const weekRange = useMemo(() => getCurrentWeekRange(), []);
  const weekPlays = useMemo(
    () => filterEntriesByEventDateRange(entries, weekRange.weekStart, weekRange.weekEnd),
    [entries, weekRange],
  );

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);

    try {
      const response = await fetch("/api/bets/email/history");
      const data = (await response.json()) as {
        history?: BetEmailSendBatch[];
        error?: string;
      };

      if (!response.ok) {
        if (response.status === 503) {
          setMigrationRequired(true);
        }
        setHistory([]);
        setHistoryLoading(false);
        return;
      }

      setHistory(data.history ?? []);
      setMigrationRequired(false);
    } catch {
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  async function checkDuplicates(action: LedgerEmailAction) {
    const emailType = mapLedgerEmailAction(action);
    const params = new URLSearchParams({
      type: emailType,
      to: to.trim(),
    });
    const response = await fetch(`/api/bets/email/duplicates?${params.toString()}`);
    const data = (await response.json()) as {
      duplicates?: { email: string; sentAt: string }[];
      error?: string;
    };

    if (!response.ok) {
      return [];
    }

    return data.duplicates ?? [];
  }

  async function sendEmail(
    action: LedgerEmailAction,
    endpoint: string,
    successMessage: (data: { playCount?: number; recipientCount?: number }) => string,
  ) {
    setSendingAction(action);
    setError(null);
    setSuccess(null);

    try {
      const duplicates = await checkDuplicates(action);

      if (duplicates.length > 0) {
        const confirmed = window.confirm(
          duplicateConfirmMessage(mapLedgerEmailAction(action), duplicates),
        );

        if (!confirmed) {
          setSendingAction(null);
          return;
        }
      }

      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to }),
      });

      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        recipientCount?: number;
        playCount?: number;
      };

      if (!response.ok) {
        setError(data.error ?? "Could not send email.");
        setSendingAction(null);
        return;
      }

      setSuccess(successMessage(data));
      void loadHistory();
    } catch {
      setError("Network error while sending email.");
    } finally {
      setSendingAction(null);
    }
  }

  function sendUpcomingPlays() {
    return sendEmail("upcoming", "/api/bets/email/todays-plays", (data) =>
      `Sent today's plays (${data.playCount ?? openPlays.length} plays) to ${data.recipientCount ?? 0} recipient(s).`,
    );
  }

  function sendYesterdaysResults() {
    return sendEmail("yesterday", "/api/bets/email/yesterdays-results", (data) =>
      `Sent yesterday's results (${data.playCount ?? yesterdayPlays.length} plays) to ${data.recipientCount ?? 0} recipient(s).`,
    );
  }

  function sendWeeklySummary() {
    return sendEmail("weekly", "/api/bets/email/weekly-summary", (data) =>
      `Sent weekly summary (${data.playCount ?? weekPlays.length} plays) to ${data.recipientCount ?? 0} recipient(s).`,
    );
  }

  const sending = sendingAction !== null;

  /**
   * Payment reminder: the amount and due date are entered at send time, then
   * the email goes out with I4-SB's summary built fresh and attached. With
   * "Past due" ticked it is a past due notice for a date already passed.
   */
  async function sendPaymentReminder() {
    const amount = Number.parseFloat(reminderAmount.replace(/[$,\s]/g, ""));

    if (!Number.isFinite(amount) || amount <= 0) {
      setReminderError("Enter the amount due.");
      return;
    }

    const today = getTodayDateString();

    if (!reminderDate) {
      setReminderError("Enter the due date.");
      return;
    }

    if (reminderPastDue ? reminderDate > today : reminderDate < today) {
      setReminderError(reminderPastDue ? "A past due date can't be in the future." : "The due date can't be in the past.");
      return;
    }

    const action: LedgerEmailAction = reminderPastDue ? "pastDue" : "reminder";
    const label = reminderPastDue ? "past due notice" : "payment reminder";

    setReminderError(null);
    setSendingAction(action);
    setError(null);
    setSuccess(null);

    try {
      const duplicates = await checkDuplicates(action);

      if (duplicates.length > 0 && !window.confirm(duplicateConfirmMessage(mapLedgerEmailAction(action), duplicates))) {
        return;
      }

      const response = await fetch("/api/bets/email/payment-reminder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to, amount, dueDate: reminderDate, pastDue: reminderPastDue }),
      });
      const data = (await response.json()) as { error?: string; recipientCount?: number; attachment?: string };

      if (!response.ok) {
        setReminderError(data.error ?? `Could not send the ${label}.`);
        return;
      }

      setReminderOpen(false);
      setReminderAmount("");
      setReminderPastDue(false);
      setSuccess(
        `Sent the ${label} (${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount)} ${reminderPastDue ? "was " : ""}due ${reminderDate === today ? "today" : formatReminderDate(reminderDate)}, ${data.attachment ?? "summary"} attached) to ${data.recipientCount ?? 0} recipient(s).`,
      );
      void loadHistory();
    } catch {
      setReminderError(`Network error while sending the ${label}.`);
    } finally {
      setSendingAction(null);
    }
  }

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-border bg-surface-elevated p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 flex-1">
            <label htmlFor="bet-email-to" className="text-xs font-medium uppercase tracking-widest text-muted">
              To
            </label>
            <input
              id="bet-email-to"
              type="text"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              placeholder="email@example.com, another@example.com"
              className={`${fieldClassName} mt-2`}
            />
            <p className="mt-2 text-xs text-muted">
              Comma-separated recipients. {openPlays.length} open today{" "}
              {openPlays.length === 1 ? "play" : "plays"} · {yesterdayPlays.length}{" "}
              {yesterdayPlays.length === 1 ? "play" : "plays"} yesterday (
              {formatEventDate(yesterdayDate)}) · {weekPlays.length}{" "}
              {weekPlays.length === 1 ? "play" : "plays"} this week (
              {formatWeekRangeShort(weekRange.weekStart, weekRange.weekEnd)}).
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={sendUpcomingPlays}
              disabled={sending || !to.trim()}
              className={primaryButtonClassName}
            >
              {sendingAction === "upcoming" ? "Sending..." : "Send today's plays"}
            </button>
            <button
              type="button"
              onClick={sendYesterdaysResults}
              disabled={sending || !to.trim()}
              className={secondaryButtonClassName}
            >
              {sendingAction === "yesterday" ? "Sending..." : "Yesterday\u2019s results"}
            </button>
            <button
              type="button"
              onClick={sendWeeklySummary}
              disabled={sending || !to.trim()}
              className={secondaryButtonClassName}
            >
              {sendingAction === "weekly" ? "Sending..." : "Weekly summary"}
            </button>
            <button
              type="button"
              onClick={() => {
                setReminderError(null);
                setReminderDate(getTodayDateString());
                setReminderOpen(true);
                setOwed("loading");
                fetch("/api/bets/email/payment-reminder")
                  .then((response) => (response.ok ? response.json() : Promise.reject()))
                  .then((data: OwedSummary) => setOwed(data))
                  .catch(() => setOwed("error"));
              }}
              disabled={sending || !to.trim()}
              className={secondaryButtonClassName}
            >
              Payment reminder
            </button>
          </div>
        </div>

        {reminderOpen ? (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="payment-reminder-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            onClick={(event) => {
              if (event.target === event.currentTarget && !sending) setReminderOpen(false);
            }}
          >
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void sendPaymentReminder();
              }}
              className="w-full max-w-sm rounded-2xl border border-border bg-surface-elevated p-5 shadow-xl"
            >
              <h3 id="payment-reminder-title" className="text-sm font-semibold">
                {reminderPastDue ? "Past due notice" : "Payment reminder"}
              </h3>
              <p className="mt-1 text-xs text-muted">
                To {to.trim()}. I4-SB&apos;s summary is built and attached as a PDF.{" "}
                {reminderPastDue ? "Was due by 5:00 PM ET on the date below." : "Due by 5:00 PM ET on the date below."}
              </p>

              <div className="mt-4 rounded-xl border border-border bg-surface px-3 py-2.5 text-xs">
                {owed === "loading" ? (
                  <p className="text-muted">Loading what&apos;s due…</p>
                ) : owed === "error" ? (
                  <p className="text-red-300">Could not load what&apos;s due.</p>
                ) : owed.totalDue <= 0 ? (
                  <p className="text-muted">Nothing is due on I4-SB&apos;s summary.</p>
                ) : (
                  <>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted">Total due</span>
                      <span className="font-mono font-semibold">{wholeDollars(owed.totalDue)}</span>
                    </div>
                    {owed.nextInstallment ? (
                      <div className="mt-1 flex justify-between gap-3">
                        <span className="text-muted">Next installment</span>
                        <span className="font-mono font-semibold">
                          {wholeDollars(owed.nextInstallment.amount)} · {formatReminderDate(owed.nextInstallment.date)}
                        </span>
                      </div>
                    ) : null}
                    {owed.text ? <p className="mt-2 text-muted">{owed.text}</p> : null}
                    {owed.nextInstallment && !reminderPastDue ? (
                      <button
                        type="button"
                        onClick={() => {
                          setReminderAmount(owed.nextInstallment!.amount.toLocaleString("en-US"));
                          setReminderDate(owed.nextInstallment!.date);
                          setReminderError(null);
                        }}
                        className="mt-2 font-semibold text-accent hover:underline"
                      >
                        Use next installment
                      </button>
                    ) : null}
                  </>
                )}
              </div>

              <label htmlFor="payment-reminder-amount" className="mt-4 block text-xs font-medium text-muted">
                {reminderPastDue ? "Amount past due" : "Amount due"}
              </label>
              <div className="relative mt-1.5">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted">$</span>
                <input
                  id="payment-reminder-amount"
                  inputMode="decimal"
                  autoFocus
                  value={reminderAmount}
                  onChange={(event) => {
                    setReminderAmount(event.target.value);
                    setReminderError(null);
                  }}
                  placeholder="1,539.00"
                  className={`${fieldClassName} pl-7 font-mono`}
                />
              </div>

              <label htmlFor="payment-reminder-date" className="mt-4 block text-xs font-medium text-muted">
                {reminderPastDue ? "Originally due" : "Due date"}
              </label>
              <input
                id="payment-reminder-date"
                type="date"
                min={reminderPastDue ? undefined : getTodayDateString()}
                max={reminderPastDue ? getTodayDateString() : undefined}
                value={reminderDate}
                onChange={(event) => {
                  setReminderDate(event.target.value);
                  setReminderError(null);
                }}
                className={`${fieldClassName} mt-1.5 [color-scheme:dark]`}
              />
              <label className="mt-3 flex items-center gap-2 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={reminderPastDue}
                  onChange={(event) => {
                    setReminderPastDue(event.target.checked);
                    setReminderError(null);
                  }}
                  className="h-4 w-4 accent-accent"
                />
                Past due
              </label>
              {reminderError ? <p className="mt-2 text-xs text-red-300">{reminderError}</p> : null}

              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReminderOpen(false)}
                  disabled={sending}
                  className={secondaryButtonClassName}
                >
                  Cancel
                </button>
                <button type="submit" disabled={sending} className={primaryButtonClassName}>
                  {sendingAction === "reminder" || sendingAction === "pastDue"
                    ? "Sending..."
                    : reminderPastDue
                      ? "Send past due notice"
                      : "Send reminder"}
                </button>
              </div>
            </form>
          </div>
        ) : null}

        {error && (
          <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {error}
          </p>
        )}

        {success && (
          <p className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
            {success}
          </p>
        )}
      </div>

      <div className="rounded-2xl border border-border bg-surface-elevated p-5">
        {/* Collapsed by default: it is a record to check now and then, not
            something to read every visit. The summary says whether it is
            worth opening. */}
        <button
          type="button"
          onClick={() => setHistoryOpen((open) => !open)}
          aria-expanded={historyOpen}
          className="flex w-full items-center justify-between gap-4 text-left"
        >
          <span>
            <span className="block text-sm font-semibold">Send history</span>
            <span className="mt-1 block text-xs text-muted">
              {historyLoading
                ? "Loading…"
                : history.length === 0
                  ? "No emails sent today or yesterday."
                  : `${history.length} ${history.length === 1 ? "email" : "emails"} today and yesterday · last ${formatSentTime(history[0].sent_at)}`}
            </span>
          </span>
          <svg aria-hidden="true" viewBox="0 0 16 16" className={`h-4 w-4 shrink-0 text-muted transition-transform ${historyOpen ? "rotate-180" : ""}`}>
            <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        {historyOpen ? (
        <>
        <p className="mt-3 text-xs text-muted">
          Today’s and yesterday’s ledger emails by type, recipient, and time. Resending the same
          type to a recipient today will prompt a warning.
        </p>

        {migrationRequired && (
          <p className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            Run <code className="text-foreground">018_bet_email_sends.sql</code> in Supabase to
            enable send history and duplicate warnings.
          </p>
        )}

        <div className="mt-4 overflow-hidden rounded-xl border border-border">
          <div className="overflow-x-auto">
            <table className="min-w-[720px] w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-surface text-left text-muted">
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">To</th>
                  <th className="px-4 py-3 font-medium">Sent</th>
                  <th className="px-4 py-3 font-medium text-right">Plays</th>
                </tr>
              </thead>
              <tbody>
                {historyLoading ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-muted">
                      Loading send history...
                    </td>
                  </tr>
                ) : history.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-muted">
                      No emails sent today or yesterday.
                    </td>
                  </tr>
                ) : (
                  history.map((batch) => (
                    <tr key={batch.batch_id} className="border-b border-border/60">
                      <td className="px-4 py-3 font-medium">
                        {BET_EMAIL_TYPE_LABELS[batch.email_type]}
                        {batch.amount !== null &&
                          ` ${Number.isInteger(batch.amount) ? formatCurrencyWhole(batch.amount) : formatCurrency(batch.amount)}`}
                        {batch.is_automated && (
                          <span
                            className="ml-2 rounded border border-cyan-400/40 px-1 text-[10px] font-normal text-cyan-300"
                            title="Sent automatically by the scheduled job"
                          >
                            Auto
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-muted">{batch.recipients.join(", ")}</td>
                      <td className="px-4 py-3 text-muted">{formatSentTime(batch.sent_at)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {batch.play_count}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
        </>
        ) : null}
      </div>
    </section>
  );
}
