import { env, isLocalDevAuth } from '../env';

/**
 * A tiny script placed at the top of pages that need a signed-in customer. It runs as soon as the HTML
 * arrives, before any app code is downloaded: when this browser holds no sign-in at all (Cognito keeps
 * its "last signed-in user" marker in localStorage), it sends the visitor to /login/ straight away, so a
 * signed-out visitor never waits for the app to load just to be redirected. It cannot tell whether a stored
 * sign-in is still valid; the app checks that, and still redirects if it is not.
 */
export function earlySignInRedirect(): string | undefined {
  if (isLocalDevAuth || !env.customerClientId) return undefined;
  const key = `CognitoIdentityServiceProvider.${env.customerClientId}.LastAuthUser`;
  return `(function(){try{if(!localStorage.getItem(${JSON.stringify(key)})){location.replace('/login/?next='+encodeURIComponent(location.pathname));}}catch(e){}})();`;
}
