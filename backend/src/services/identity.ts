import { z } from 'zod';
import {
  ID_DOCUMENT_EXPIRES,
  ID_DOCUMENT_HAS_BACK,
  ID_EXPIRY_REMINDER_DAYS,
  ID_DOCUMENT_LABELS,
  ID_DOCUMENT_TYPES,
  ID_FILE_SIDES,
  ID_VERIFICATION_STATUSES,
  INDIA_ONLY_ID_DOCUMENTS,
  getCountry,
  idNumberProblem,
  maskIdNumber,
  type IdDocumentFile,
  type IdentityVerification,
  type ProfileIdentityVerification,
  type UserProfile,
} from '@rootslocker/shared';
import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES } from '../integrations/storage';
import { AppError, badRequest, conflict } from '../lib/errors';
import { logger } from '../lib/logger';
import { humanRef, newId } from '../lib/ids';
import { countryCode, isoDate, parse, requiredText } from '../lib/validation';
import { audit } from './audit';
import type { Actor, AdminActor, Deps } from './context';
import { notify } from './notifications';
import { getActiveProfile } from './profile';
import { REJECTED_MESSAGE, safeDownload, verifyStoredUpload } from './uploads';

/**
 * Profile verification with a government ID (see shared/src/identity.ts for the privacy rules).
 *
 * Files go under customers/identity/<userId>/ so that the S3 upload verifier (customers/ prefix) checks their bytes,
 * and so that a lifecycle rule on that one prefix can drop deleted versions quickly instead of after 90 days.
 */
export const identityPrefix = (userId: string) => `customers/identity/${userId}/`;

/** Staff get links that live just long enough to open the document. */
const DOCUMENT_LINK_SECONDS = 120;

/** Today's date in India (YYYY-MM-DD): expiry dates are printed as calendar days. */
const todayIst = (deps: Deps) => new Date(deps.clock.now().getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** A verified ID may be renewed from ID_EXPIRY_REMINDER_DAYS before it expires. */
const inRenewalWindow = (summary: ProfileIdentityVerification | undefined, today: string) =>
  summary?.status === 'VERIFIED' && !!summary.expiresOn && summary.expiresOn <= addDays(today, ID_EXPIRY_REMINDER_DAYS);

// ---------------------------------------------------------------------------
// Customer
// ---------------------------------------------------------------------------

/** What the customer sees of a submission: never the storage keys. */
function forCustomer(v: IdentityVerification) {
  return {
    id: v.id,
    verificationNumber: v.verificationNumber,
    status: v.status,
    documentType: v.documentType,
    issuingCountry: v.issuingCountry,
    nameOnDocument: v.nameOnDocument,
    documentNumberMasked: v.documentNumberMasked,
    expiresOn: v.expiresOn,
    fileCount: v.files.length,
    submittedAt: v.createdAt,
    decidedAt: v.decidedAt,
    rejectionReason: v.rejectionReason,
  };
}

/** GET /me/identity: the latest submission, if any. */
export async function myIdentityVerification(deps: Deps, userId: string) {
  const latest = await latestOf(deps, userId);
  const profile = await deps.repos.users.get(userId);
  // While a renewal is checked, the profile stays verified with the earlier document: say so too.
  const current = profile?.identityVerification;
  const verifiedWith = current?.status === 'VERIFIED' && latest && current.verificationId !== latest.id ? await deps.repos.identityVerifications.get(current.verificationId) : undefined;
  return {
    verification: latest ? forCustomer(latest) : null,
    ...(verifiedWith ? { verifiedWith: forCustomer(verifiedWith) } : {}),
    canRenew: inRenewalWindow(current, todayIst(deps)),
  };
}

const latestOf = async (deps: Deps, userId: string) => (await deps.repos.identityVerifications.listByOwner(userId, { limit: 1 })).items[0];

const presignInput = z.object({
  contentType: z.string().refine((t) => !!ALLOWED_UPLOAD_TYPES[t], 'Use a JPEG, PNG, WebP or PDF file.'),
  contentLength: z.number().int().positive('The file is empty.').max(MAX_UPLOAD_BYTES, 'The file is larger than 10 MB.'),
});

/** POST /me/identity/uploads: a pre-signed PUT for one side of the document. */
export async function presignIdDocument(deps: Deps, userId: string, input: unknown) {
  const data = parse(presignInput, input);
  const profile = await getActiveProfile(deps, userId);
  await assertCanSubmit(deps, profile);
  const key = `${identityPrefix(userId)}${newId()}.${ALLOWED_UPLOAD_TYPES[data.contentType]}`;
  return deps.storage.presignUpload(key, data.contentType, data.contentLength);
}

async function assertCanSubmit(deps: Deps, profile: UserProfile) {
  if ((await latestOf(deps, profile.userId))?.status === 'PENDING') throw conflict('Your ID is already waiting for review. Withdraw it first if you want to upload a different one.');
  if (profile.identityVerification?.status === 'VERIFIED' && !inRenewalWindow(profile.identityVerification, todayIst(deps))) {
    throw conflict('Your profile is already verified. Contact support if your details have changed.');
  }
}

const submitInput = z
  .object({
    documentType: z.enum(ID_DOCUMENT_TYPES),
    issuingCountry: countryCode.default('IN'),
    nameOnDocument: requiredText(120),
    documentNumber: requiredText(40),
    /** YYYY-MM-DD; required for a passport or driving licence. */
    expiresOn: isoDate.optional(),
    files: z.array(z.object({ key: z.string().min(1).max(300), side: z.enum(ID_FILE_SIDES) })).min(1, 'Upload a photo or scan of the document.').max(2),
    /** The customer confirms the document is theirs and agrees to staff checking it. */
    consent: z.literal(true, { message: 'Please confirm that this is your own document and that we may check it.' }),
  })
  .superRefine((d, ctx) => {
    const problem = idNumberProblem(d.documentType, d.documentNumber);
    if (problem) ctx.addIssue({ code: 'custom', path: ['documentNumber'], message: problem });
    if (INDIA_ONLY_ID_DOCUMENTS.includes(d.documentType) && d.issuingCountry !== 'IN') ctx.addIssue({ code: 'custom', path: ['issuingCountry'], message: `A ${ID_DOCUMENT_LABELS[d.documentType]} is issued in India.` });
    if (ID_DOCUMENT_EXPIRES[d.documentType] && !d.expiresOn) ctx.addIssue({ code: 'custom', path: ['expiresOn'], message: 'Enter the expiry date printed on the document.' });
    const sides = d.files.map((f) => f.side);
    if (new Set(sides).size !== sides.length) ctx.addIssue({ code: 'custom', path: ['files'], message: 'Upload each side once.' });
    if (!sides.includes('FRONT')) ctx.addIssue({ code: 'custom', path: ['files'], message: 'Upload the front of the document.' });
    if (sides.includes('BACK') && !ID_DOCUMENT_HAS_BACK[d.documentType]) ctx.addIssue({ code: 'custom', path: ['files'], message: 'This document has only a front side.' });
  });

/** POST /me/identity: submits the uploaded document for review. */
export async function submitIdentityVerification(deps: Deps, userId: string, input: unknown, actor: Actor) {
  const data = parse(submitInput, input);
  if (!getCountry(data.issuingCountry)) throw badRequest('Choose the country that issued the document', { issuingCountry: 'unsupported' });
  const profile = await getActiveProfile(deps, userId);
  await assertCanSubmit(deps, profile);
  const now = deps.clock.now().toISOString();
  const expiresOn = ID_DOCUMENT_EXPIRES[data.documentType] ? data.expiresOn!.slice(0, 10) : undefined;
  if (expiresOn && expiresOn <= todayIst(deps)) throw badRequest('This document has expired. Please upload a current one.', [{ path: 'expiresOn', message: 'This document has expired. Please upload a current one.' }]);

  const files: IdDocumentFile[] = [];
  for (const f of data.files) {
    if (!f.key.startsWith(identityPrefix(userId))) throw badRequest('This file does not belong to your account');
    const verdict = await verifyStoredUpload(deps.storage, f.key);
    if (!verdict) throw badRequest('A file was not uploaded. Please upload it again.');
    if (!verdict.ok) throw new AppError(400, 'UPLOAD_REJECTED', REJECTED_MESSAGE);
    files.push({ id: newId(), side: f.side, s3Key: f.key, contentType: verdict.contentType, uploadedAt: now });
  }

  const verification: IdentityVerification = {
    id: newId(),
    verificationNumber: humanRef('IDV'),
    userId,
    customerName: profile.fullName,
    customerEmail: profile.email,
    documentType: data.documentType,
    issuingCountry: data.issuingCountry,
    nameOnDocument: data.nameOnDocument,
    // The full number is checked above and then dropped: only the masked form is stored.
    documentNumberMasked: maskIdNumber(data.documentType, data.documentNumber),
    ...(expiresOn ? { expiresOn } : {}),
    files,
    status: 'PENDING',
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  // A renewal leaves the profile verified with the current document until the new one is approved.
  const renewing = profile.identityVerification?.status === 'VERIFIED';
  const summary: ProfileIdentityVerification = renewing ? profile.identityVerification! : { status: 'PENDING', verificationId: verification.id, documentType: verification.documentType, submittedAt: now };
  // One write, and the profile is always saved (version-checked): a second submission racing this one fails instead of making two.
  await deps.repos.identityVerifications.writeWithProfile([deps.repos.identityVerifications.createOp(verification), deps.repos.users.saveOp({ ...profile, identityVerification: summary }, now).op]);
  await audit(deps, actor, 'identity.submitted', { type: 'ID_VERIFICATION', id: verification.id, userId }, undefined, {
    verificationNumber: verification.verificationNumber,
    documentType: verification.documentType,
    issuingCountry: verification.issuingCountry,
    files: files.length,
  });
  return forCustomer(verification);
}

/** POST /me/identity/withdraw: the customer takes back a submission that has not been reviewed. Its files are deleted. */
export async function withdrawIdentityVerification(deps: Deps, userId: string, actor: Actor) {
  const profile = await getActiveProfile(deps, userId);
  const v = await latestOf(deps, userId);
  if (v?.status !== 'PENDING') throw badRequest('There is no ID waiting for review');
  const now = deps.clock.now().toISOString();
  const next: IdentityVerification = { ...v, status: 'WITHDRAWN', decidedAt: now };
  // A withdrawn renewal leaves the profile verified with the earlier document.
  const { identityVerification: current, ...rest } = profile;
  const nextProfile = (current?.verificationId === v.id ? rest : profile) as UserProfile;
  await deps.repos.identityVerifications.writeWithProfile([deps.repos.identityVerifications.saveOp(next, now).op, deps.repos.users.saveOp(nextProfile, now).op]);
  const cleaned = await deleteFiles(deps, { ...next, version: next.version + 1, updatedAt: now });
  await audit(deps, actor, 'identity.withdrawn', { type: 'ID_VERIFICATION', id: v.id, userId }, { status: 'PENDING' }, { status: 'WITHDRAWN' });
  return forCustomer(cleaned);
}

/** Deletes a submission's files and records when. Failures are logged; the S3 verifier never re-creates them. */
async function deleteFiles(deps: Deps, v: IdentityVerification): Promise<IdentityVerification> {
  if (v.filesDeletedAt) return v;
  for (const f of v.files) {
    try {
      await deps.storage.remove(f.s3Key);
    } catch (err) {
      logger.error('identity.file_delete_failed', { verificationId: v.id, error: (err as Error).message });
      return v;
    }
  }
  return deps.repos.identityVerifications.save({ ...v, filesDeletedAt: deps.clock.now().toISOString() });
}

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

/** The queue: no document links here, so listing does not count as viewing anyone's ID. */
function forStaffList(v: IdentityVerification) {
  const { files, ...rest } = v;
  return { ...rest, files: files.map(({ id, side, contentType }) => ({ id, side, contentType })) };
}

/** GET /admin/identity-verifications?status=PENDING */
export async function listIdentityVerifications(deps: Deps, q: { status?: string; customerId?: string }) {
  const status = q.status && (ID_VERIFICATION_STATUSES as readonly string[]).includes(q.status) ? q.status : undefined;
  let items: IdentityVerification[];
  if (q.customerId) items = (await deps.repos.identityVerifications.listByOwner(q.customerId, { limit: 100 })).items.filter((v) => !status || v.status === status);
  else if (status) items = (await deps.repos.identityVerifications.listByStatus(status, { limit: 500, descending: status !== 'PENDING' })).items;
  else items = (await deps.repos.identityVerifications.listAll({ limit: 500 })).items;
  const pending = q.customerId || status === 'PENDING' ? undefined : await deps.repos.identityVerifications.countByStatus('PENDING');
  return { items: items.map(forStaffList), ...(pending !== undefined ? { pendingCount: pending } : {}) };
}

/** GET /admin/identity-verifications/{id}: the record with short-lived document links. Every call is audited. */
export async function getIdentityVerification(deps: Deps, id: string, actor: AdminActor) {
  const v = await deps.repos.identityVerifications.getOrThrow(id, 'Verification');
  const profile = await deps.repos.users.get(v.userId);
  const files = v.filesDeletedAt
    ? []
    : await Promise.all(
        v.files.map(async (f) => ({
          id: f.id,
          side: f.side,
          contentType: f.contentType,
          // Images are shown in an <img>; a PDF is downloaded. Either way the browser never renders it as a page.
          url: await deps.storage.presignDownload(f.s3Key, DOCUMENT_LINK_SECONDS, safeDownload(f.s3Key)),
        })),
      );
  if (files.length) await audit(deps, actor, 'identity.documents.viewed', { type: 'ID_VERIFICATION', id, userId: v.userId });
  return {
    ...forStaffList(v),
    files,
    linkExpiresInSeconds: DOCUMENT_LINK_SECONDS,
    profile: profile ? { fullName: profile.fullName, email: profile.email, country: profile.country, phone: profile.phone, lockerId: profile.lockerId, status: profile.status } : undefined,
  };
}

const decisionInput = (decision: 'VERIFIED' | 'REJECTED') =>
  decision === 'REJECTED'
    ? z.object({ reason: requiredText(300) })
    : z.object({ reason: z.string().max(0).optional(), /** Staff may correct the expiry date to what the document shows. */ expiresOn: isoDate.optional() });

/** POST /admin/identity-verifications/{id}/approve | /reject */
export async function decideIdentityVerification(deps: Deps, id: string, decision: 'VERIFIED' | 'REJECTED', input: unknown, actor: AdminActor) {
  const body = parse(decisionInput(decision), input ?? {}) as { reason?: string; expiresOn?: string };
  const reason = body.reason;
  const v = await deps.repos.identityVerifications.getOrThrow(id, 'Verification');
  if (v.status !== 'PENDING') throw badRequest('Only an ID awaiting review can be approved or rejected');
  const profile = await deps.repos.users.getOrThrow(v.userId, 'Customer');
  const now = deps.clock.now().toISOString();
  const expiresOn = ID_DOCUMENT_EXPIRES[v.documentType] ? (body.expiresOn?.slice(0, 10) ?? v.expiresOn) : undefined;
  if (decision === 'VERIFIED' && ID_DOCUMENT_EXPIRES[v.documentType]) {
    if (!expiresOn) throw badRequest('Enter the expiry date shown on the document');
    if (expiresOn <= todayIst(deps)) throw badRequest('This document has expired. Reject it and ask for a current one.');
  }
  const next: IdentityVerification = {
    ...v,
    ...(expiresOn ? { expiresOn } : {}),
    status: decision,
    decidedBy: actor.id,
    decidedByEmail: actor.email,
    decidedAt: now,
    ...(decision === 'REJECTED' ? { rejectionReason: reason } : {}),
  };
  // Approving always makes this the profile's document (a renewal replaces the earlier one). Rejecting moves the
  // profile only when it points at this submission: a rejected renewal leaves the earlier verification in place.
  const ops = [deps.repos.identityVerifications.saveOp(next, now).op];
  if (decision === 'VERIFIED') {
    const summary: ProfileIdentityVerification = { status: 'VERIFIED', verificationId: v.id, documentType: v.documentType, submittedAt: v.createdAt, verifiedAt: now, ...(expiresOn ? { expiresOn } : {}) };
    ops.push(deps.repos.users.saveOp({ ...profile, identityVerification: summary }, now).op);
  } else if (profile.identityVerification?.verificationId === v.id) {
    ops.push(deps.repos.users.saveOp({ ...profile, identityVerification: { ...profile.identityVerification, status: 'REJECTED' } }, now).op);
  }
  await deps.repos.identityVerifications.writeWithProfile(ops);
  let saved: IdentityVerification = { ...next, version: next.version + 1, updatedAt: now };
  // Once decided, the document is of no further use: only the masked record is kept.
  saved = await deleteFiles(deps, saved);
  await audit(deps, actor, decision === 'VERIFIED' ? 'identity.approved' : 'identity.rejected', { type: 'ID_VERIFICATION', id, userId: v.userId }, { status: 'PENDING', expiresOn: v.expiresOn }, { status: decision, reason, expiresOn });
  const document = ID_DOCUMENT_LABELS[v.documentType];
  if (decision === 'VERIFIED') await notify(deps, v.userId, 'ID_VERIFIED', { document }, '/account/profile/');
  else await notify(deps, v.userId, 'ID_REJECTED', { document, reason }, '/account/profile/');
  return forStaffList(saved);
}

// ---------------------------------------------------------------------------
// Daily job
// ---------------------------------------------------------------------------

/**
 * Daily (09:00 IST): reminds customers ID_EXPIRY_REMINDER_DAYS before the document they verified with expires, and
 * once it has expired marks the verification EXPIRED and asks for a current document. Idempotent: the reminder is
 * recorded on the record, and an expired record leaves the VERIFIED list.
 */
export async function expireIdentityVerifications(deps: Deps) {
  const today = todayIst(deps);
  const now = deps.clock.now().toISOString();
  let reminded = 0;
  let expired = 0;
  let cursor: string | undefined;
  const due: IdentityVerification[] = [];
  do {
    const page = await deps.repos.identityVerifications.listByStatus('VERIFIED', { limit: 100, cursor });
    due.push(...page.items.filter((v) => v.expiresOn && v.expiresOn <= addDays(today, ID_EXPIRY_REMINDER_DAYS)));
    cursor = page.nextCursor;
  } while (cursor);
  for (const v of due) {
    const profile = await deps.repos.users.get(v.userId);
    // An older document that a renewal already replaced: retire it quietly.
    const current = profile?.identityVerification?.verificationId === v.id;
    const vars = { document: ID_DOCUMENT_LABELS[v.documentType], expires: v.expiresOn };
    if (v.expiresOn! < today) {
      const ops = [deps.repos.identityVerifications.saveOp({ ...v, status: 'EXPIRED' }, now).op];
      if (profile && current) ops.push(deps.repos.users.saveOp({ ...profile, identityVerification: { ...profile.identityVerification!, status: 'EXPIRED' } }, now).op);
      await deps.repos.identityVerifications.writeWithProfile(ops);
      await audit(deps, { type: 'SYSTEM', id: 'system' }, 'identity.expired', { type: 'ID_VERIFICATION', id: v.id, userId: v.userId }, { status: 'VERIFIED' }, { status: 'EXPIRED', expiresOn: v.expiresOn });
      if (current) await notify(deps, v.userId, 'ID_EXPIRED', vars, '/account/profile/');
      expired++;
    } else if (current && !v.expiryReminderSentAt) {
      const renewing = (await latestOf(deps, v.userId))?.status === 'PENDING';
      await deps.repos.identityVerifications.save({ ...v, expiryReminderSentAt: now });
      if (!renewing) {
        await notify(deps, v.userId, 'ID_EXPIRING', vars, '/account/profile/');
        reminded++;
      }
    }
  }
  return { reminded, expired };
}
