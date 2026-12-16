import { VenueAccounts } from '@/components/venue-accounts';
import { notFound } from 'next/navigation';
import { DecisionPanel } from '@/components/decision-panel';
import { LicenseViewer } from '@/components/license-viewer';
import { LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { formatShanghai } from '@/lib/format';
import { isUuid } from '@/lib/forms';
import { openSection } from '@/lib/section-gate';
import { STATUS_LABELS, type OnboardingDetail } from '@/lib/views';

export const dynamic = 'force-dynamic';

export default async function MerchantPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  if (!isUuid(tenantId)) notFound();
  const { locale, en, title, allowed, roles, read } = await openSection('merchants');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const result = await read<OnboardingDetail>(`/v1/admin/tenants/${tenantId}/onboarding`);
  if (!result.ok) {
    return (
      <>
        <PageHead title={title} />
        <div className="sec">
          <LoadError code={result.code} locale={locale} retry={`/merchants/${tenantId}`} />
        </div>
      </>
    );
  }
  const m = result.data;
  const legal = m.legalEntity;
  const place = m.primaryLocation;
  const status = STATUS_LABELS[m.status];
  const facts: Array<[string, string | null]> = [
    [en ? 'Legal name' : '主体名称', legal.legalName],
    [en ? 'Credit code' : '统一社会信用代码', legal.usccPresent ? (en ? 'On file' : '已登记') : en ? 'Missing' : '未登记'],
    [en ? 'Legal representative' : '法定代表人', legal.legalRepresentativeName],
    [en ? 'Contact phone' : '联系电话', legal.contactPhone],
    [en ? 'Bank account name' : '开户名称', legal.bankAccountName],
    [en ? 'Primary location' : '主营场地', place ? `${place.name} · ${place.addressLine}` : null],
    [en ? 'Owner account' : '负责人账号', m.submitter.userId],
    [en ? 'Submitted (Shanghai)' : '提交时间（上海）', m.submittedAt ? formatShanghai(m.submittedAt) : null],
  ];
  return (
    <>
      <PageHead title={m.displayName} sub={<a href="/merchants">{en ? '← Back to the queue' : '← 返回列表'}</a>}>
        <span className={`tag ${status?.tone ?? ''}`}>{status?.[locale] ?? m.status}</span>
      </PageHead>
      <section className="sec" aria-label={en ? 'Application' : '申请资料'}>
        <dl className="facts">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value ?? (en ? 'Not provided' : '未填写')}</dd>
            </div>
          ))}
        </dl>
        {legal.businessLicenseAssetId ? (
          <LicenseViewer assetId={legal.businessLicenseAssetId} locale={locale} />
        ) : (
          <p className="notice notice-warn">{en ? 'No business licence was uploaded.' : '未上传营业执照。'}</p>
        )}
      </section>
      <section className="sec" aria-labelledby="decide-h">
        <div className="sh">
          <h2 id="decide-h">{en ? 'Review decision' : '审核决定'}</h2>
        </div>
        {m.review?.notes ? (
          <p className="notice notice-info">
            <b>{en ? 'Latest review notes' : '最近的审核备注'}</b>
            {m.review.notes}
          </p>
        ) : null}
        {m.status === 'submitted' ? (
          <DecisionPanel tenantId={m.tenantId} name={m.displayName} locale={locale} />
        ) : (
          <p className="sub">
            {en
              ? 'Only applications awaiting review can be approved, rejected or suspended. The backend refuses decisions for other statuses.'
              : '只有待审核的申请可以通过、驳回或暂停，其他状态后端不接受审核决定。'}
          </p>
        )}
      </section>
      {m.status !== 'suspended' ? (
        <section className="sec" aria-labelledby="accounts-h">
          <div className="sh">
            <h2 id="accounts-h">{en ? 'Accounts on their behalf' : '代开账号'}</h2>
          </div>
          <VenueAccounts locale={locale} roles={roles} tenantId={m.tenantId} />
        </section>
      ) : null}
    </>
  );
}
