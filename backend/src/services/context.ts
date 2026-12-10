import type { AdminAuth, AuthContext } from '../auth/context';
import type { Repositories } from '../data/repositories';
import type { CarrierRegistry } from '../integrations/carriers';
import type { CaptchaVerifier } from '../integrations/captcha';
import type { EmailSender } from '../integrations/email';
import type { FxProvider } from '../integrations/fx';
import type { HsClassifier } from '../integrations/hs-classifier';
import type { JobQueue } from '../integrations/job-queue';
import type { PaymentProviderRegistry } from '../integrations/payments';
import type { ProductPageReader } from '../integrations/product-page';
import type { StaffDirectory } from '../integrations/staff-directory';
import type { CustomerIdentity } from '../integrations/customer-identity';
import type { FileStorage } from '../integrations/storage';
import type { Clock } from '../lib/clock';
import type { NotificationChannelSender } from './notifications';
import type { WhatsAppTemplateSender } from '../integrations/whatsapp';

export interface Deps {
  repos: Repositories;
  storage: FileStorage;
  email: EmailSender;
  extraChannels: NotificationChannelSender[];
  /** WhatsApp template sending for promotions and the inbound webhook; absent until WhatsApp is configured. */
  whatsapp?: WhatsAppTemplateSender;
  payments: PaymentProviderRegistry;
  carriers: CarrierRegistry;
  /** Exchange-rate source for the daily update. */
  fx: FxProvider;
  /** Staff accounts and roles (admin user pool). */
  staff: StaffDirectory;
  /** Customer sign-in accounts, for sign-up (public API only has access). */
  identity: CustomerIdentity;
  /** "Can I ship this?": HS-code suggestions and shop product pages. */
  hsClassifier: HsClassifier;
  productPages: ProductPageReader;
  /** Bot check for the public forms (Turnstile); disabled until its secret is configured. */
  captcha: CaptchaVerifier;
  /** Background "Can I ship this?" checks (SQS in AWS, in-process locally). */
  jobs: JobQueue;
  clock: Clock;
  settings: {
    stage: string;
    appUrl: string;
  };
}

/** Who is performing an action — recorded in audit logs. */
export interface Actor {
  type: 'ADMIN' | 'CUSTOMER' | 'SYSTEM';
  id: string;
  email?: string;
  ip?: string;
}

export const SYSTEM_ACTOR: Actor = { type: 'SYSTEM', id: 'system' };

export function actorFrom(auth: AuthContext, ip?: string): Actor {
  if (auth.kind === 'admin') return { type: 'ADMIN', id: auth.userId, email: auth.email, ip };
  if (auth.kind === 'customer') return { type: 'CUSTOMER', id: auth.userId, ip };
  return { type: 'SYSTEM', id: 'anonymous', ip };
}

export type AdminActor = Actor & { type: 'ADMIN' };
export const adminActor = (auth: AdminAuth, ip?: string) => actorFrom(auth, ip) as AdminActor;
