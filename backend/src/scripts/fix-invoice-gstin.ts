/**
 * Corrects RootsLocker's own GSTIN where it was recorded wrongly: in the saved GST settings (so new invoices carry the
 * right one) and on every invoice already issued (the supplier block printed on it). Invoice numbers, amounts and
 * taxes are not touched. Each corrected invoice is audited. Shows what it would change unless you pass --apply.
 *
 *   npm run invoices:fix-gstin -- --by you@rootslocker.com --reason "GSTIN was entered wrongly"          # dry run
 *   npm run invoices:fix-gstin -- --by you@rootslocker.com --reason "…" --apply
 *   npm run invoices:fix-gstin -- --by you@rootslocker.com --reason "…" --gstin 32AAQCR4888L1ZJ --state-code 32 --apply
 *
 *   --gstin <GSTIN>      the correct GSTIN (default 32AAQCR4888L1ZJ); its format and check digit are verified
 *   --state-code <nn>    the GST state code it belongs to (default: the first two digits of the GSTIN)
 *   --by <email>         who is doing this, recorded in the audit log (required)
 *   --reason <text>      why (required with --apply; kept in the audit log)
 *   --apply              make the change (default: dry run). Asks you to type the GSTIN to confirm.
 *   --yes                skip that question
 *
 * Customers who already downloaded an invoice still hold the old copy: re-issue it to them if they need the corrected one.
 * Uses the API's configuration: STAGE, TABLE_NAME and AWS credentials (copy them from the admin API function, see
 * docs/admin-guide.md). Without TABLE_NAME it would use an empty in-memory table, so it stops instead (--local to run
 * against that on purpose). Run against staging first.
 */
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { isValidGstin, type Invoice } from '@rootslocker/shared';
import { createDeps } from '../container';
import type { EmailSender } from '../integrations/email';
import type { FileStorage } from '../integrations/storage';
import { audit } from '../services/audit';
import type { AdminActor, Deps } from '../services/context';
import { updateConfig } from '../services/config';

export const CORRECT_GSTIN = '32AAQCR4888L1ZJ';

export interface FixIo {
  out: (line?: string) => void;
  ask: (question: string) => Promise<string>;
  env: Record<string, string | undefined>;
}

async function allInvoices(deps: Deps) {
  const out: Invoice[] = [];
  let cursor: string | undefined;
  do {
    const page = await deps.repos.invoices.listAll({ limit: 200, cursor });
    out.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

export async function run(deps: Deps, args: string[], io: FixIo) {
  const opt = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1] : undefined;
  };
  const flag = (name: string) => args.includes(`--${name}`);
  const out = io.out;
  const by = opt('by');
  if (!by?.includes('@')) throw new Error('Pass --by <your staff e-mail>: it is recorded in the audit log.');
  const gstin = (opt('gstin') ?? CORRECT_GSTIN).trim().toUpperCase();
  if (!isValidGstin(gstin)) throw new Error(`${gstin} is not a valid GSTIN (15 characters, with its check digit).`);
  const stateCode = opt('state-code') ?? gstin.slice(0, 2);
  if (gstin.slice(0, 2) !== stateCode) throw new Error('The first two digits of the GSTIN must match the state code.');
  const apply = flag('apply');
  const reason = opt('reason')?.trim();
  if (apply && !reason) throw new Error('--apply needs --reason "<why>" (kept in the audit log).');
  const actor: AdminActor = { type: 'ADMIN', id: `script:invoice-gstin:${by}`, email: by };
  out(`Stage: ${io.env.STAGE ?? 'local'}   Table: ${io.env.TABLE_NAME ?? '(in-memory)'}`);
  out(`Correct GSTIN: ${gstin} (state ${stateCode})\n`);

  const config = await deps.repos.config.get();
  const configWrong = config.gst.gstin !== gstin || config.gst.stateCode !== stateCode;
  out(`GST settings:   ${config.gst.gstin || '(empty)'} / state ${config.gst.stateCode || '(empty)'}  →  ${configWrong ? 'will be corrected' : 'already correct'}`);
  const wrong = (await allInvoices(deps)).filter((i) => i.supplier.gstin !== gstin || i.supplier.stateCode !== stateCode);
  out(`Invoices:       ${wrong.length} with a different supplier GSTIN${wrong.length ? ':' : ''}`);
  for (const i of wrong) out(`  ${i.invoiceNumber}  ${i.orderNumber}  ${i.supplier.gstin || '(empty)'} / ${i.supplier.stateCode || '(empty)'}`);
  if (!configWrong && !wrong.length) return out('\nNothing to fix.');
  if (!apply) return out('\nDRY RUN: nothing was changed.\nAdd --apply --reason "…" to do it.');

  if (!flag('yes')) {
    const answer = (await io.ask(`About to correct the GSTIN to ${gstin} on stage ${io.env.STAGE ?? 'local'}.\nType the GSTIN to confirm: `)).trim().toUpperCase();
    if (answer !== gstin) return out('Not confirmed. Nothing was changed.');
  }
  if (configWrong) {
    await updateConfig(deps, { expectedVersion: config.version, gst: { ...config.gst, gstin, stateCode } }, actor);
    out('Corrected the GST settings.');
  }
  for (const i of wrong) {
    const saved = await deps.repos.invoices.save({ ...i, supplier: { ...i.supplier, gstin, stateCode } });
    await audit(deps, actor, 'invoice.supplier_gstin_corrected', { type: 'INVOICE', id: i.id, userId: i.userId }, { supplier: i.supplier }, { supplier: saved.supplier, reason });
  }
  out(`Corrected ${wrong.length} invoice(s).`);
}

async function cli() {
  const out = (line = '') => console.warn(line);
  const unused = (what: string) => new Proxy({}, { get: () => () => { throw new Error(`${what} is not available in this script`); } });
  const quietEmail: EmailSender = { send: async () => undefined as never };
  const deps = createDeps({ storage: unused('File storage') as FileStorage, email: quietEmail });
  if (!process.env.TABLE_NAME && !process.argv.includes('--local')) throw new Error('TABLE_NAME is not set: this would use an empty in-memory table. Set STAGE, TABLE_NAME and AWS credentials (docs/admin-guide.md), or pass --local to do that on purpose.');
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
