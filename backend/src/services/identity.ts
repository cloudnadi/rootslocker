import { z } from 'zod';
import {
  ID_DOCUMENT_HAS_BACK,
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
import { countryCode, parse, requiredText } from '../lib/validation';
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
    fileCount: v.files.length,
    submittedAt: v.createdAt,
    decidedAt: v.decidedAt,
    rejectionReason: v.rejectionReason,
  };
}

/** GET /me/identity: the latest submission, if any. */
export async function myIdentityVerification(deps: Deps, userId: string) {
  const { items } = await deps.repos.identityVerifications.listByOwner(userId, { limit: 1 });
  return { verification: items[0] ? forCustomer(items[0]) : null };
}

const presignInput = z.object({
  contentType: z.string().refine((t) => !!ALLOWED_UPLOAD_TYPES[t], 'Use a JPEG, PNG, WebP or PDF file.'),
  contentLength: z.number().int().positive('The file is empty.').max(MAX_UPLOAD_BYTES, 'The file is larger than 10 MB.'),
});

/** POST /me/identity/uploads: a pre-signed PUT for one side of the document. */
export async function presignIdDocument(deps: Deps, userId: string, input: unknown) {
  const data = parse(presignInput, input);
  const profile = await getActiveProfile(deps, userId);
  assertCanSubmit(profile);
  const key = `${identityPrefix(userId)}${newId()}.${ALLOWED_UPLOAD_TYPES[data.contentType]}`;
  return deps.storage.presignUpload(key, data.contentType, data.contentLength);
}

function assertCanSubmit(profile: UserProfile) {
  const s = profile.identityVerification?.status;
  if (s === 'PENDING') throw conflict('Your ID is already waiting for review. Withdraw it first if you want to upload a different one.');
  if (s === 'VERIFIED') throw conflict('Your profile is already verified. Contact support if your details have changed.');
}

const submitInput = z
  .object({
    documentType: z.enum(ID_DOCUMENT_TYPES),
    issuingCountry: countryCode.default('IN'),
    nameOnDocument: requiredText(120),
    documentNumber: requiredText(40),
    files: z.array(z.object({ key: z.string().min(1).max(300), side: z.enum(ID_FILE_SIDES) })).min(1, 'Upload a photo or scan of the document.').max(2),
    /** The customer confirms the document is theirs and agrees to staff checking it. */
    consent: z.literal(true, { message: 'Please confirm that this is your own document and that we may check it.' }),
  })
  .superRefine((d, ctx) => {
    const problem = idNumberProblem(d.documentType, d.documentNumber);
    if (problem) ctx.addIssue({ code: 'custom', path: ['documentNumber'], message: problem });
    if (INDIA_ONLY_ID_DOCUMENTS.includes(d.documentType) && d.issuingCountry !== 'IN') ctx.addIssue({ code: 'custom', path: ['issuingCountry'], message: `A ${ID_DOCUMENT_LABELS[d.documentType]} is issued in India.` });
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
  assertCanSubmit(profile);
  const now = deps.clock.now().toISOString();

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
    files,
    status: 'PENDING',
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  const summary: ProfileIdentityVerification = { status: 'PENDING', verificationId: verification.id, documentType: verification.documentType, submittedAt: now };
  // One write: a second submission racing this one fails on the profile's version instead of making two.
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
  const current = profile.identityVerification;
  if (current?.status !== 'PENDING') throw badRequest('There is no ID waiting for review');
  const v = await deps.repos.identityVerifications.getOwned(current.verificationId, userId, 'Verification');
  if (v.status !== 'PENDING') throw badRequest('There is no ID waiting for review');
  const now = deps.clock.now().toISOString();
  const next: IdentityVerification = { ...v, status: 'WITHDRAWN', decidedAt: now };
  const { identityVerification: _dropped, ...rest } = profile;
  await deps.repos.identityVerifications.writeWithProfile([deps.repos.identityVerifications.saveOp(next, now).op, deps.repos.users.saveOp(rest as UserProfile, now).op]);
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

const decisionInput = (decision: 'VERIFIED' | 'REJECTED') => z.object({ reason: decision === 'REJECTED' ? requiredText(300) : z.string().max(0).optional() });

/** POST /admin/identity-verifications/{id}/approve | /reject */
export async function decideIdentityVerification(deps: Deps, id: string, decision: 'VERIFIED' | 'REJECTED', input: unknown, actor: AdminActor) {
  const { reason } = parse(decisionInput(decision), input ?? {});
  const v = await deps.repos.identityVerifications.getOrThrow(id, 'Verification');
  if (v.status !== 'PENDING') throw badRequest('Only an ID awaiting review can be approved or rejected');
  const profile = await deps.repos.users.getOrThrow(v.userId, 'Customer');
  const now = deps.clock.now().toISOString();
  const next: IdentityVerification = {
    ...v,
    status: decision,
    decidedBy: actor.id,
    decidedByEmail: actor.email,
    decidedAt: now,
    ...(decision === 'REJECTED' ? { rejectionReason: reason } : {}),
  };
  // Only the submission the profile points at moves the profile (an older one never overwrites a newer status).
  const ops = [deps.repos.identityVerifications.saveOp(next, now).op];
  if (profile.identityVerification?.verificationId === v.id) {
    const summary: ProfileIdentityVerification = { ...profile.identityVerification, status: decision, ...(decision === 'VERIFIED' ? { verifiedAt: now } : {}) };
    ops.push(deps.repos.users.saveOp({ ...profile, identityVerification: summary }, now).op);
  }
  await deps.repos.identityVerifications.writeWithProfile(ops);
  let saved: IdentityVerification = { ...next, version: next.version + 1, updatedAt: now };
  // A rejected document is of no further use to us: delete it straight away.
  if (decision === 'REJECTED') saved = await deleteFiles(deps, saved);
  await audit(deps, actor, decision === 'VERIFIED' ? 'identity.approved' : 'identity.rejected', { type: 'ID_VERIFICATION', id, userId: v.userId }, { status: 'PENDING' }, { status: decision, reason });
  const document = ID_DOCUMENT_LABELS[v.documentType];
  if (decision === 'VERIFIED') await notify(deps, v.userId, 'ID_VERIFIED', { document }, '/account/profile/');
  else await notify(deps, v.userId, 'ID_REJECTED', { document, reason }, '/account/profile/');
  return forStaffList(saved);
}
