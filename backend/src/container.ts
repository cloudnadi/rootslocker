import { createHmac } from 'node:crypto';
import { createRepositories } from './data/repositories';
import { DynamoStore } from './data/dynamo-store';
import { MemoryStore } from './data/memory-store';
import type { Store } from './data/store';
import { CarrierRegistry } from './integrations/carriers';
import { EnvironmentEmailSender, OutboxEmailSender, SesEmailSender, parseAllowlist, senderAddress, type EmailSender } from './integrations/email';
import { FrankfurterFxProvider } from './integrations/fx';
import { AnthropicHsClassifier, KeywordHsClassifier, UnconfiguredHsClassifier, anthropicKeyLoader, type HsClassifier } from './integrations/hs-classifier';
import { HttpProductPageReader, OfflineProductPageReader } from './integrations/product-page';
import { InlineJobQueue, SqsJobQueue } from './integrations/job-queue';
import { processShipCheckJob } from './services/shopping-list';
import { ManualPaymentProvider, PaymentProviderRegistry } from './integrations/payments';
import { DisabledCaptcha, TurnstileCaptcha, captchaFailsClosed, turnstileSecretLoader, turnstileAllowedHostnames } from './integrations/captcha';
import { buildWhatsApp } from './integrations/whatsapp';
import { RazorpayPaymentProvider, razorpayCredentialLoader } from './integrations/razorpay';
import { CognitoCustomerIdentity, MemoryCustomerIdentity, UnconfiguredCustomerIdentity, poolIdFromIssuer, type CustomerIdentity } from './integrations/customer-identity';
import { CognitoStaffDirectory, MemoryStaffDirectory, UnconfiguredStaffDirectory, type StaffDirectory } from './integrations/staff-directory';
import { LocalFileStorage, S3FileStorage, type FileStorage } from './integrations/storage';
import { systemClock, type Clock } from './lib/clock';
import type { Deps } from './services/context';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export function localSigner(secret: string) {
  return (key: string, exp: number) => createHmac('sha256', secret).update(`${key}:${exp}`).digest('base64url');
}

/**
 * Wires dependencies from environment variables. In AWS every value comes from Terraform
 * (secrets via Secrets Manager/SSM, never in code). When STAGE is `local` or `test`,
 * in-memory/local adapters are used and clearly isolated.
 */
export function createDeps(overrides: Partial<Deps> & { store?: Store; clock?: Clock } = {}): Deps {
  const stage = process.env.STAGE ?? 'local';
  const isLocal = stage === 'local' || stage === 'test';
  const store = overrides.store ?? (isLocal ? new MemoryStore() : new DynamoStore(required('TABLE_NAME')));

  let storage: FileStorage;
  let email: EmailSender;
  if (isLocal) {
    const base = process.env.LOCAL_API_URL ?? 'http://localhost:4000';
    storage = new LocalFileStorage(base, localSigner(process.env.LOCAL_SIGNING_SECRET ?? 'local-dev-only'));
    email = new OutboxEmailSender();
  } else {
    // Only built when not supplied, so maintenance scripts that never upload or send need neither setting.
    storage = overrides.storage ?? new S3FileStorage(required('UPLOADS_BUCKET'));
    // Outside production every email is labelled with the environment and, when EMAIL_RECIPIENT_ALLOWLIST is set,
    // only goes to the addresses on it (integrations/email.ts). Production sends unchanged.
    email =
      overrides.email ??
      new EnvironmentEmailSender(
        new SesEmailSender(senderAddress(required('EMAIL_FROM'), stage), process.env.SES_CONFIGURATION_SET),
        stage,
        parseAllowlist(process.env.EMAIL_RECIPIENT_ALLOWLIST),
      );
  }

  // Only the admin API is given the admin pool id (and IAM access to it).
  const poolId = process.env.ADMIN_USER_POOL_ID;
  const staff: StaffDirectory = isLocal ? new MemoryStaffDirectory() : poolId ? new CognitoStaffDirectory(poolId) : new UnconfiguredStaffDirectory();
  // Customer sign-up (BUG-012): only the public API has IAM access to the customer pool; its id is in the issuer URL.
  const customerPoolId = process.env.CUSTOMER_USER_POOL_ID ?? poolIdFromIssuer(process.env.CUSTOMER_POOL_ISSUER);
  const identity: CustomerIdentity = isLocal ? new MemoryCustomerIdentity() : customerPoolId ? new CognitoCustomerIdentity(customerPoolId) : new UnconfiguredCustomerIdentity();

  // HS classification: Anthropic when a key is configured. Local/test runs without a key (or
  // with HS_CLASSIFIER=keyword) use the offline keyword matcher; AWS without a key sends
  // every search to "needs review".
  const anthropicKey = anthropicKeyLoader();
  const useKeywords = isLocal && (process.env.HS_CLASSIFIER === 'keyword' || !anthropicKey);
  const hsClassifier: HsClassifier = useKeywords
    ? new KeywordHsClassifier()
    : anthropicKey
      ? new AnthropicHsClassifier(anthropicKey, process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5')
      : new UnconfiguredHsClassifier();

  // Background checks: SQS in AWS (SHIP_CHECK_QUEUE_URL), in-process locally and in tests.
  // eslint-disable-next-line prefer-const -- assigned below; the inline queue needs the finished deps
  let deps: Deps;
  const queueUrl = process.env.SHIP_CHECK_QUEUE_URL;
  const jobs = overrides.jobs ?? (!isLocal && queueUrl ? new SqsJobQueue(queueUrl) : new InlineJobQueue((job) => processShipCheckJob(deps, job)));

  const whatsapp = buildWhatsApp(process.env, isLocal);
  deps = {
    repos: createRepositories(store),
    storage: overrides.storage ?? storage,
    email: overrides.email ?? email,
    extraChannels: overrides.extraChannels ?? (whatsapp ? [whatsapp] : []),
    whatsapp: overrides.whatsapp ?? whatsapp,
    // Razorpay is registered alongside MANUAL; until real keys replace the placeholders in the
    // payment-providers secret, payments fall back to MANUAL automatically.
    payments:
      overrides.payments ??
      new PaymentProviderRegistry(
        [new RazorpayPaymentProvider(
          razorpayCredentialLoader(),
          (process.env.RAZORPAY_CURRENCIES ?? 'INR').split(','),
          undefined,
          // Only local/E2E runs may point at a fake Razorpay API.
          (isLocal && process.env.RAZORPAY_API_URL) || undefined,
        ), new ManualPaymentProvider()],
        process.env.PAYMENT_PROVIDER ?? 'MANUAL',
      ),
    carriers: overrides.carriers ?? new CarrierRegistry(),
    staff: overrides.staff ?? staff,
    identity: overrides.identity ?? identity,
    fx: overrides.fx ?? new FrankfurterFxProvider(),
    hsClassifier: overrides.hsClassifier ?? hsClassifier,
    captcha: overrides.captcha ?? buildCaptcha(),
    productPages: overrides.productPages ?? (isLocal && process.env.PRODUCT_PAGES !== 'live' ? new OfflineProductPageReader() : new HttpProductPageReader()),
    clock: overrides.clock ?? systemClock,
    settings: overrides.settings ?? { stage, appUrl: process.env.APP_URL ?? 'http://localhost:3000' },
    jobs,
  };
  return deps;
}

let cached: Deps | undefined;
/** Reused across warm Lambda invocations. */
export function getDeps(): Deps {
  cached ??= createDeps();
  return cached;
}

/**
 * Turnstile when a secret is wired; otherwise disabled, except on staging and production, where a missing or
 * PLACEHOLDER secret blocks the public forms (503) rather than letting every submission through (BUG-021).
 */
export function buildCaptcha(env: NodeJS.ProcessEnv = process.env) {
  const failClosed = captchaFailsClosed(env);
  const loader = turnstileSecretLoader(env) ?? (failClosed ? async () => null : undefined);
  return loader ? new TurnstileCaptcha(loader, fetch, turnstileAllowedHostnames(env), failClosed) : new DisabledCaptcha();
}
