import type { WelcomeCampaign } from '@rootslocker/shared';
import { EntityRepository } from '../data/repository';
import type { Store } from '../data/store';

/**
 * Welcome-offer series, owned by the benefits module. One per customer (id = the customer's id):
 *
 *   PK = WELCOME#<userId>  SK = META   the series: status, code, reminders sent (optimistic version)
 *   GSI2PK = WELCOME_CAMPAIGN#STATUS#<status>  lists the active series for the daily job
 */
export class WelcomeCampaignRepository extends EntityRepository<WelcomeCampaign> {
  constructor(store: Store) {
    super(store, { type: 'WELCOME_CAMPAIGN', prefix: 'WELCOME', owner: (c) => c.userId, status: (c) => c.status });
  }

  /** Every series in a status (paged through). */
  async listAllByStatus(status: WelcomeCampaign['status']): Promise<WelcomeCampaign[]> {
    const out: WelcomeCampaign[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.listByStatus(status, { limit: 500, cursor });
      out.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  }
}
