import { EMPTY_CAPABILITIES, findModuleRoute, isModuleEnabled } from '@aiyundong/module-sdk';
import { PageHeader } from '@aiyundong/ui';
import { notFound } from 'next/navigation';
import { getCapabilities } from '@/lib/capabilities';
import { readLocale } from '@/lib/locale';
import { merchantModules } from '@/modules/register';

export default async function ModulePage({ params }: { params: Promise<{ moduleId: string }> }) {
  const { moduleId } = await params;
  const match = findModuleRoute(merchantModules(), `/${moduleId}`);
  if (!match || match.route.view !== 'under-construction') {
    notFound();
  }
  const loaded = await getCapabilities();
  const capabilities = loaded.ok ? loaded.capabilities : EMPTY_CAPABILITIES;
  if (!loaded.ok || !isModuleEnabled(match.module.id, capabilities)) {
    notFound();
  }
  const locale = await readLocale();
  const title = match.route.title[locale];
  return (
    <>
      <PageHeader title={title} />
      <div className="sheet">
        <div className="empty">
          <b>{locale === 'en' ? 'Coming soon' : '即将上线'}</b>
          {locale === 'en' ? 'The platform has no merchant API for this yet, so there is nothing to manage here.' : '平台暂未提供商户端接口，这里还没有可以管理的内容。'}
        </div>
      </div>
    </>
  );
}
