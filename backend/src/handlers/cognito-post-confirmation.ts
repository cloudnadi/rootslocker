import { getDeps } from '../container';
import { logger } from '../lib/logger';
import { ensureProfile } from '../services/profile';

interface PostConfirmationEvent {
  triggerSource: string;
  userName: string;
  request: { userAttributes: Record<string, string> };
}

/**
 * Cognito (customer pool) post-confirmation trigger: once the e-mail is verified, create the
 * customer profile and allocate a locker ID. Registration attributes are passed as custom
 * attributes (custom:country, custom:currency). Failures are logged but never block sign-up —
 * the frontend calls POST /auth/profile as a fallback.
 */
export const handler = async (event: PostConfirmationEvent) => {
  if (event.triggerSource !== 'PostConfirmation_ConfirmSignUp') return event;
  const a = event.request.userAttributes;
  // Without the onboarding attributes the frontend completes the profile via POST /auth/profile.
  if (!a['custom:country'] || !a['custom:currency']) return event;
  try {
    await ensureProfile(getDeps(), { userId: a.sub!, email: a.email! }, {
      fullName: a.name ?? a.email,
      phone: a.phone_number || undefined,
      country: a['custom:country'],
      preferredCurrency: a['custom:currency'],
      preferredLanguage: a.locale ?? 'en',
    });
  } catch (err) {
    logger.error('post-confirmation profile creation failed', { err });
  }
  return event;
};
