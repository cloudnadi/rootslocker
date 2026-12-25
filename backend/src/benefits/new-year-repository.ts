import type { NewYearSend } from '@rootslocker/shared';
import { EntityRepository } from '../data/repository';
import type { Store } from '../data/store';

/**
 * Who was sent the New Year offer e-mail, owned by the benefits module (id = `<campaign>:<userId>`):
 *
 *   PK = NEWYEAR#<campaign>:<userId>  SK = META
 *   GSI2PK = NEW_YEAR_SEND#STATUS#<status>  lists them for the admin page
 */
export class NewYearSendRepository extends EntityRepository<NewYearSend> {
  constructor(store: Store) {
    super(store, { type: 'NEW_YEAR_SEND', prefix: 'NEWYEAR', owner: (s) => s.userId, status: (s) => s.status });
  }

  /** Every customer sent (or being sent) one campaign's e-mail. */
  async listCampaign(campaign: string): Promise<NewYearSend[]> {
    const out: NewYearSend[] = [];
    for (const status of ['SENT', 'SENDING'] as const) {
      let cursor: string | undefined;
      do {
        const page = await this.listByStatus(status, { limit: 500, cursor });
        out.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor);
    }
    return out.filter((s) => s.campaign === campaign);
  }
}
