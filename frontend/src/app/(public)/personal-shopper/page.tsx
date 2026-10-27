import { CheckList, CtaBand, SimplePage } from '@/components/marketing/Sections';
import { LinkButton } from '@/components/ui';
import { messages, t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('personalShopperPage.title'), description: t('personalShopperPage.intro'), path: '/personal-shopper/' });

export default function PersonalShopperPage() {
  return (
    <>
      <SimplePage title={t('personalShopperPage.title')} intro={t('personalShopperPage.intro')}>
        <CheckList items={messages<string[]>('personalShopperPage.steps')} />
        <div className="mt-10">
          <LinkButton href="/account/shopping-requests/new/" className="px-7 py-3">{t('personalShopperPage.cta')}</LinkButton>
        </div>
      </SimplePage>
      <CtaBand />
    </>
  );
}
