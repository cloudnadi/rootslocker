import { publicRouter } from '../api/public-routes';
import { resolveAnonymous } from '../auth/context';
import { getDeps } from '../container';
import { createHttpHandler } from '../lib/http';

export const handler = createHttpHandler({ name: 'public-api', router: publicRouter(getDeps), resolveAuth: resolveAnonymous });
