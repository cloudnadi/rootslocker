import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { assertNoLocalDevAuthInCloud } from '../auth/local-dev';
import { getDeps } from '../container';
import { createHttpHandler } from '../lib/http';

assertNoLocalDevAuthInCloud();
export const handler = createHttpHandler({ name: 'admin-api', router: adminRouter(getDeps), resolveAuth: resolveAdminAuth });
