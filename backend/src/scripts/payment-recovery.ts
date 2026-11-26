/**
 * Payment recovery from a terminal: the same actions as Admin → Payments → "Needs attention", for when the admin
 * screen is not deployed yet. Lists unpaid orders whose payment never started or whose last attempt failed, and
 * fixes one at a time. Changes nothing unless you pass --apply.
 *
 *   npm run payments:recover -- --by you@rootslocker.com                                          # list the orders that need attention
 *   npm run payments:recover -- --by you@rootslocker.com --order ORD-ABC123 --reopen --reason "…"  # dry run: what would change
 *   npm run payments:recover -- --by you@rootslocker.com --order ORD-ABC123 --reopen --reason "…" --apply
 *   npm run payments:recover -- --by you@rootslocker.com --order ORD-ABC123 --start --apply
 *
 * Options:
 *   --by <email>        who is doing this, recorded in the audit log (required)
 *   --order <ORD-…>     the order to fix; must be one of those listed
 *   --reopen            cancel the unpaid order and put its quotation back to "Awaiting approval" (needs --reason)
 *   --start             start a new payment for the customer (needs the payment provider settings, see below)
 *   --manual            with --start: a bank-transfer payment instead (no gateway call); record it as paid in
 *                       Admin → Payments when the money arrives
 *   --reason <text>     why, for --reopen (kept in the audit log)
 *   --apply             make the change (default: dry run). Asks you to type the order number to confirm.
 *   --yes               skip that question
 *
 * Uses the API's configuration: STAGE, TABLE_NAME and AWS credentials; for --start also PAYMENT_PROVIDER,
 * PAYMENT_SECRET_ARN and RAZORPAY_CURRENCIES, and APP_URL; EMAIL_FROM to e-mail the customer (otherwise they get
 * the in-app notification only). Copy them from the admin API function (see docs/admin-guide.md).
 */
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { formatMoney } from '@rootslocker/shared';
import { createDeps } from '../container';
import type { EmailSender } from '../integrations/email';
import type { FileStorage } from '../integrations/storage';
import type { AdminActor, Deps } from '../services/context';
import { adminReopenQuotation, adminStartPayment, listPaymentIssues } from '../services/payment-recovery';

export interface RecoveryIo {
  out: (line?: string) => void;
  /** Asks the question and returns the answer (the confirmation before --apply). */
  ask: (question: string) => Promise<string>;
  env: Record<string, string | undefined>;
}

/** The script itself, separate from the terminal so it can be tested. */
export async function run(deps: Deps, args: string[], io: RecoveryIo) {
  const opt = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1] : undefined;
  };
  const flag = (name: string) => args.includes(`--${name}`);
  const out = io.out;
  const by = opt('by');
  if (!by?.includes('@')) throw new Error('Pass --by <your staff e-mail>: it is recorded in the audit log.');
  const reopen = flag('reopen');
  const start = flag('start');
  const orderNumber = opt('order')?.toUpperCase();
  const reason = opt('reason');
  const apply = flag('apply');
  const manual = flag('manual');
  if (manual && !start) throw new Error('--manual goes with --start.');
  if (reopen && start) throw new Error('Choose one: --reopen or --start.');
  if ((reopen || start) && !orderNumber) throw new Error('Pass --order <ORD-…> with --reopen or --start.');
  if (reopen && !reason?.trim()) throw new Error('--reopen needs --reason "<why>" (kept in the audit log).');
  if (start && !manual && !io.env.PAYMENT_PROVIDER) {
    throw new Error('--start needs the payment provider settings (PAYMENT_PROVIDER, PAYMENT_SECRET_ARN, RAZORPAY_CURRENCIES). Add --manual for a bank-transfer payment instead.');
  }

  const actor: AdminActor = { type: 'ADMIN', id: `script:payments-recover:${by}`, email: by };

  out(`Stage: ${io.env.STAGE ?? 'local'}   Table: ${io.env.TABLE_NAME ?? '(in-memory)'}`);
  const { items } = await listPaymentIssues(deps);
  if (!orderNumber) {
    if (!items.length) return out('No unpaid orders need attention.');
    out(`${items.length} unpaid order(s) need attention:\n`);
    for (const i of items) {
      out(`  ${i.order.orderNumber}  ${formatMoney(i.order.amount).padStart(14)}  ${i.issue === 'NO_PAYMENT' ? 'NO PAYMENT' : 'FAILED    '}  ${i.customer.email ?? i.customer.userId}`);
      out(`      ${i.quotation ? `quotation ${i.quotation.quotationNumber}${i.canReopen ? ' (can reopen)' : ' (cannot reopen)'}` : 'no quotation (start payment only)'}${i.latest ? ` · last attempt ${i.latest.paymentId}: ${i.latest.failureReason ?? 'failed'}` : ''}`);
      if (i.reopenBlockedReason) out(`      ${i.reopenBlockedReason}`);
    }
    return out('\nFix one with --order <ORD-…> and --reopen --reason "…", --start, or --start --manual (add --apply to make the change).');
  }

  const issue = items.find((i) => i.order.orderNumber.toUpperCase() === orderNumber);
  if (!issue) throw new Error(`${orderNumber} is not an unpaid order that needs attention (run without --order to list them).`);
  if (reopen && !issue.canReopen) throw new Error(`${orderNumber} cannot be reopened. ${issue.reopenBlockedReason ?? 'It has no approved quotation. Use --start instead.'}`);
  const what = reopen
    ? `cancel order ${orderNumber} and reopen quotation ${issue.quotation!.quotationNumber} for ${issue.customer.email} (reason: ${reason})`
    : `start a new ${manual ? 'bank-transfer ' : ''}payment of ${formatMoney(issue.order.amount)} for order ${orderNumber} (${issue.customer.email})`;
  if (!apply) return out(`DRY RUN: would ${what}.\nAdd --apply to do it.`);
  if (!flag('yes')) {
    const answer = (await io.ask(`About to ${what} on stage ${io.env.STAGE ?? 'local'}.\nType ${orderNumber} to confirm: `)).trim().toUpperCase();
    if (answer !== orderNumber) return out('Not confirmed. Nothing was changed.');
  }

  if (reopen) {
    const r = await adminReopenQuotation(deps, issue.order.id, { reason }, actor);
    out(`DONE: quotation ${r.quotation.quotationNumber} is "Awaiting approval" again (valid until ${r.quotation.validUntil?.slice(0, 10)}); order ${r.order.orderNumber} is cancelled. The customer has been notified.`);
  } else {
    const p = await adminStartPayment(deps, issue.order.id, actor, { manual });
    out(p.status === 'FAILED'
      ? `NOT STARTED: payment ${p.paymentId} still could not be started (${p.failureReason}). Check the payment provider settings and try again, or use --manual.`
      : manual
        ? `DONE: bank-transfer payment ${p.paymentId} is waiting under Admin → Payments (Pending). When the money arrives, use Record → Paid there. The customer has been notified.`
        : `DONE: payment ${p.paymentId} (${p.provider}) is ready for the customer under Payments. They have been notified.`);
  }
}

async function cli() {
  const out = (line = '') => console.warn(line);
  const unused = (what: string) => new Proxy({}, { get: () => () => { throw new Error(`${what} is not available in this script`); } });
  // Without EMAIL_FROM the customer still gets the in-app notification; the e-mail is skipped (and said so).
  const quietEmail: EmailSender = { send: async (m) => out(`  (e-mail to ${m.to} not sent from this script: set EMAIL_FROM to send it)`) };
  const deps = createDeps({ storage: unused('File storage') as FileStorage, ...(process.env.EMAIL_FROM ? {} : { email: quietEmail }) });
  const ask = async (question: string) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return await rl.question(question);
    } finally {
      rl.close();
    }
  };
  await run(deps, process.argv.slice(2), { out, ask, env: process.env });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  cli().catch((err) => {
    console.error(`Error: ${(err as Error).message}`);
    process.exit(1);
  });
}
