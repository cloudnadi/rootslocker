/**
 * Profile verification with a government-issued ID. The customer uploads a photo or scan of one ID document; staff
 * compare it with the profile and approve or reject it. Verification is optional and does not gate any order.
 *
 * Privacy rules (see docs/security.md, "Identity documents"):
 * - The full document number is never stored. Aadhaar: the customer gives only the last 4 digits and is asked to
 *   upload a masked Aadhaar (first 8 digits hidden), as UIDAI asks of anyone keeping a copy. Other documents: the
 *   number is checked for format and only a masked form (last 4 characters) is kept.
 * - Files live under customers/identity/<userId>/ in the private uploads bucket only until staff decide: they are
 *   deleted once a submission is approved, rejected or withdrawn. What stays is the masked record.
 *
 * Expiry: a passport or driving licence has an expiry date. When it passes, the verification expires and the customer
 * is asked to upload a current document (reminded 30 days before). Aadhaar, PAN and voter ID do not expire.
 */
import type { BaseEntity } from './types';

export const ID_DOCUMENT_TYPES = ['AADHAAR', 'PAN', 'PASSPORT', 'DRIVING_LICENCE', 'VOTER_ID'] as const;
export type IdDocumentType = (typeof ID_DOCUMENT_TYPES)[number];

export const ID_DOCUMENT_LABELS: Record<IdDocumentType, string> = {
  AADHAAR: 'Aadhaar card (masked)',
  PAN: 'PAN card',
  PASSPORT: 'Passport',
  DRIVING_LICENCE: 'Driving licence',
  VOTER_ID: 'Voter ID (EPIC)',
};

/** Documents only India issues. A passport or driving licence may be from any country. */
export const INDIA_ONLY_ID_DOCUMENTS: readonly IdDocumentType[] = ['AADHAAR', 'PAN', 'VOTER_ID'];

/** Whether the document normally has information on both sides, so the back is asked for too. */
export const ID_DOCUMENT_HAS_BACK: Record<IdDocumentType, boolean> = { AADHAAR: true, PAN: false, PASSPORT: true, DRIVING_LICENCE: true, VOTER_ID: true };

/** Documents with an expiry date, which the customer enters and staff check. */
export const ID_DOCUMENT_EXPIRES: Record<IdDocumentType, boolean> = { AADHAAR: false, PAN: false, PASSPORT: true, DRIVING_LICENCE: true, VOTER_ID: false };

/** Days before the expiry date when the customer is reminded, and may already upload a current document. */
export const ID_EXPIRY_REMINDER_DAYS = 30;

export const ID_VERIFICATION_STATUSES = ['PENDING', 'VERIFIED', 'REJECTED', 'WITHDRAWN', 'EXPIRED'] as const;
export type IdVerificationStatus = (typeof ID_VERIFICATION_STATUSES)[number];
export const ID_VERIFICATION_STATUS_LABELS: Record<IdVerificationStatus, string> = {
  PENDING: 'Awaiting review',
  VERIFIED: 'Verified',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
  EXPIRED: 'Expired',
};

export const ID_FILE_SIDES = ['FRONT', 'BACK'] as const;
export type IdFileSide = (typeof ID_FILE_SIDES)[number];

export interface IdDocumentFile {
  id: string;
  side: IdFileSide;
  s3Key: string;
  contentType: string;
  uploadedAt: string;
}

export interface IdentityVerification extends BaseEntity {
  /** Human reference such as IDV-7K3M9Q. */
  verificationNumber: string;
  userId: string;
  /** Snapshot for the review queue. */
  customerName: string;
  customerEmail: string;
  documentType: IdDocumentType;
  /** ISO 3166-1 alpha-2. Always IN for Aadhaar, PAN and voter ID. */
  issuingCountry: string;
  /** The name as printed on the document, for staff to compare with the profile. */
  nameOnDocument: string;
  /** Only the last 4 characters are kept, e.g. "XXXX XXXX 1234". */
  documentNumberMasked: string;
  /** YYYY-MM-DD, for documents that expire (passport, driving licence). Entered by the customer; staff may correct it. */
  expiresOn?: string;
  /** When the "your ID expires soon" reminder went out, so it is sent once. */
  expiryReminderSentAt?: string;
  files: IdDocumentFile[];
  /** Set when the files were deleted from storage (after the decision, or on withdrawal); the record itself is kept. */
  filesDeletedAt?: string;
  status: IdVerificationStatus;
  decidedBy?: string;
  decidedByEmail?: string;
  decidedAt?: string;
  /** Shown to the customer when rejected. */
  rejectionReason?: string;
}

/** The summary kept on the profile: what the customer, staff and order screens show. */
export interface ProfileIdentityVerification {
  status: Exclude<IdVerificationStatus, 'WITHDRAWN'>;
  verificationId: string;
  documentType: IdDocumentType;
  submittedAt: string;
  verifiedAt?: string;
  /** YYYY-MM-DD: the verification lapses after this day. */
  expiresOn?: string;
}

export const isProfileVerified = (p: { identityVerification?: ProfileIdentityVerification }) => p.identityVerification?.status === 'VERIFIED';

/** Reasons staff pick from when rejecting, so the customer knows what to fix. */
export const ID_REJECTION_REASONS = [
  'The photo is blurred, cropped or too dark to read.',
  'The name does not match the name on your profile.',
  'The document has expired.',
  'The expiry date you entered does not match the document.',
  'Part of the document is missing (for example the back side).',
  'The Aadhaar number is not masked. Please upload a masked Aadhaar.',
  'The document type does not match the one you selected.',
] as const;

/** Uppercase, without spaces or hyphens. */
export const normaliseIdNumber = (raw: string) => raw.toUpperCase().replace(/[\s-]/g, '');

const ID_PATTERNS: Record<IdDocumentType, { pattern: RegExp; hint: string }> = {
  // Only the last 4 digits are collected for Aadhaar.
  AADHAAR: { pattern: /^\d{4}$/, hint: 'Enter only the last 4 digits of your Aadhaar number.' },
  PAN: { pattern: /^[A-Z]{5}\d{4}[A-Z]$/, hint: 'A PAN has 10 characters: 5 letters, 4 digits and a letter (for example ABCDE1234F).' },
  PASSPORT: { pattern: /^[A-Z0-9]{6,12}$/, hint: 'Enter the passport number as printed (6 to 12 letters and digits).' },
  DRIVING_LICENCE: { pattern: /^[A-Z0-9]{6,20}$/, hint: 'Enter the licence number as printed (6 to 20 letters and digits).' },
  VOTER_ID: { pattern: /^[A-Z]{3}\d{7}$/, hint: 'A voter ID (EPIC) number has 3 letters and 7 digits (for example ABC1234567).' },
};

/** The problem with an entered document number, or undefined when it has the right format. */
export function idNumberProblem(type: IdDocumentType, raw: string): string | undefined {
  const { pattern, hint } = ID_PATTERNS[type];
  return pattern.test(normaliseIdNumber(raw)) ? undefined : hint;
}

export const idNumberHint = (type: IdDocumentType) => ID_PATTERNS[type].hint;

/** What is stored: every character but the last 4 replaced. Aadhaar keeps its usual 4-4-4 grouping. */
export function maskIdNumber(type: IdDocumentType, raw: string): string {
  const n = normaliseIdNumber(raw);
  const last4 = n.slice(-4);
  if (type === 'AADHAAR') return `XXXX XXXX ${last4}`;
  return `${'X'.repeat(Math.max(n.length - 4, 0))}${last4}`;
}
