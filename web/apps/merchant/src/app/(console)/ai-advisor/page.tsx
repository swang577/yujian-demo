import { openModulePage } from '@/components/page-gate';
import { pick } from '@/lib/labels';
import { AdvisorView } from '@/modules/ai-advisor/components/advisor-view';

export default async function AiAdvisorPage() {
  const page = await openModulePage('ai-advisor');
  if (!page.venue) return page.blocked;
  const L = pick(page.locale);
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{L('AI 顾问', 'AI advisor')}</h1>
          <p>{L('装备问答。对话记在你的个人账号下。', 'Gear questions. The chat belongs to your own account.')}</p>
        </div>
      </div>
      <AdvisorView locale={page.locale} />
    </>
  );
}
