import { openModulePage } from '@/components/page-gate';
import { pick } from '@/lib/labels';
import { GearView } from '@/modules/gear-catalog/components/gear-view';

export default async function GearCatalogPage() {
  const page = await openModulePage('gear-catalog');
  if (!page.venue) return page.blocked;
  const L = pick(page.locale);
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{L('装备库', 'Gear catalogue')}</h1>
          <p>{L('平台装备库，可查看和搜索；新增和修改由平台运营负责。', 'The platform catalogue, read only; the platform team edits it.')}</p>
        </div>
      </div>
      <GearView locale={page.locale} />
    </>
  );
}
