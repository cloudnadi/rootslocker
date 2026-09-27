import { customerRouter } from '../api/customer-routes';
import { resolveCustomerAuth } from '../auth/context';
import { assertNoLocalDevAuthInCloud } from '../auth/local-dev';
import { getDeps } from '../container';
import { createHttpHandler } from '../lib/http';

assertNoLocalDevAuthInCloud();
export const handler = createHttpHandler({ name: 'customer-api', router: customerRouter(getDeps), resolveAuth: resolveCustomerAuth });
