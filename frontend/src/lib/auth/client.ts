import { env, isLocalDevAuth } from '../env';
import { CognitoAuthClient } from './cognito';
import { LocalDevAuthClient } from './local-dev';
import type { AuthClient, Realm } from './types';

const clients: Partial<Record<Realm, AuthClient>> = {};

export function authClient(realm: Realm): AuthClient {
  if (!clients[realm]) {
    clients[realm] = isLocalDevAuth
      ? new LocalDevAuthClient(realm)
      : realm === 'admin'
        ? new CognitoAuthClient('admin', env.adminPoolId, env.adminClientId)
        : new CognitoAuthClient('customer', env.customerPoolId, env.customerClientId);
  }
  return clients[realm]!;
}
