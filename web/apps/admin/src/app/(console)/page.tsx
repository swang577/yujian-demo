import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { endedCode, loadDashboard, type MerchantCount, type Tile, AUDIT_LABELS } from '@/lib/dashboard';
import { sessionEndReason } from '@/lib/error-messages';
import { formatShanghai, shanghaiDate, shanghaiHour } from '@/lib/format';
import { CURRENT_PATH_HEADER } from '@/lib/cookies';
import { readLocale } from '@/lib/locale';
import { loginUrl } from '@/lib/login-url';
import { readAccessToken } from '@/lib/session';

export const dynamic = 'force-dynamic';

function Retry({ en }: { en: boolean }) {
  return (
    <>
      <b className="num">—</b>
      <small>
        {en ? 'Could not load. ' : '加载失败，'}
        <a href="/">{en ? 'Retry' : '点此重试'}</a>
      </small>
    </>
  );
}

function MerchantTile({ label, tile, empty, en }: { label: string; tile: Tile<MerchantCount>; empty?: string; en: boolean }) {
  if (tile.kind === 'hidden') return null;
  return (
    <a className="stat" href="/merchants">
      <span>{label}</span>
      {tile.kind === 'ok' ? (
        <>
          <b className="num">{tile.value.capped ? `${tile.value.count}+` : tile.value.count}</b>
          {tile.value.count === 0 && empty ? <small>{empty}</small> : null}
        </>
      ) : (
        <Retry en={en} />
      )}
    </a>
  );
}

export default async function DashboardPage() {
  const locale = await readLocale();
  const en = locale === 'en';
  const token = await readAccessToken();
  const current = (await headers()).get(CURRENT_PATH_HEADER);
  if (!token) redirect(loginUrl('expired', current));
  const data = await loadDashboard(token);
  const ended = endedCode(data);
  if (ended) redirect(loginUrl(sessionEndReason(ended), current));

  const now = new Date();
  const hour = shanghaiHour(now);
  const greet = en ? 'Platform overview' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{greet}</h1>
          <p>
            {en ? 'Platform operations overview' : '平台运营概览'} · <span className="num">{shanghaiDate(now)}</span>
          </p>
        </div>
      </div>

      <div className="stats">
        <MerchantTile en={en} label={en ? 'Merchants to review' : '待审核商户'} tile={data.submitted} empty={en ? 'No applications waiting' : '没有待审核的入驻申请'} />
        <MerchantTile en={en} label={en ? 'Verified merchants' : '已通过商户'} tile={data.verified} />
        <MerchantTile en={en} label={en ? 'Suspended merchants' : '已暂停商户'} tile={data.suspended} />
        {data.modules.kind !== 'hidden' ? (
          <a className="stat" href="/modules">
            <span>{en ? 'Running modules' : '运行中模块'}</span>
            {data.modules.kind === 'ok' ? (
              <>
                <b className="num">
                  {data.modules.value.running} / {data.modules.value.total}
                </b>
                {data.modules.value.requiresRestart ? (
                  <small>
                    <span className="tag a">{en ? 'Config changed, restart needed' : '配置已变更，需重启'}</span>
                  </small>
                ) : null}
              </>
            ) : (
              <Retry en={en} />
            )}
          </a>
        ) : null}
        {data.flags.kind !== 'hidden' ? (
          <a className="stat" href="/modules">
            <span>{en ? 'Feature flags on' : '已开启功能开关'}</span>
            {data.flags.kind === 'ok' ? (
              <>
                <b className="num">
                  {data.flags.value.enabled} / {data.flags.value.total}
                </b>
                <span className="flaglist">
                  {data.flags.value.flags.map((flag) => (
                    <span key={flag.key} className={`tag ${flag.enabled ? 'g' : 'm0'}`}>
                      <code>{flag.key}</code> · {flag.enabled ? (en ? 'on' : '开') : en ? 'off' : '关'}
                    </span>
                  ))}
                </span>
              </>
            ) : (
              <Retry en={en} />
            )}
          </a>
        ) : null}
        <a className="stat" href="/users">
          <span>{en ? 'Users' : '用户'}</span>
          <b className="stat-text">{en ? 'Look up a user' : '用户查询'}</b>
        </a>
      </div>

      {data.audit.kind !== 'hidden' ? (
        <section className="sec" aria-labelledby="audit-h">
          <div className="sh">
            <h2 id="audit-h">{en ? 'Recent audit entries' : '最近的审计记录'}</h2>
            <a href="/audit">{en ? 'View all' : '查看全部'}</a>
          </div>
          {data.audit.kind === 'error' ? (
            <div className="empty">
              <b>{en ? "Couldn't load the audit log" : '审计记录加载失败'}</b>
              <a href="/">{en ? 'Retry' : '点此重试'}</a>
            </div>
          ) : data.audit.kind === 'ok' && data.audit.value.length === 0 ? (
            <div className="empty">
              <b>{en ? 'No audit entries yet' : '还没有审计记录'}</b>
            </div>
          ) : data.audit.kind === 'ok' ? (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>{en ? 'Time (Shanghai)' : '时间（上海）'}</th>
                    <th>{en ? 'Action' : '操作'}</th>
                    <th>{en ? 'Actor' : '操作方'}</th>
                    <th>{en ? 'Target' : '对象'}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.audit.value.map((row) => {
                    const label = AUDIT_LABELS[row.action];
                    return (
                      <tr key={row.id || `${row.createdAt}-${row.action}`}>
                        <td className="num">{formatShanghai(row.createdAt)}</td>
                        <td>
                          <code>{row.action}</code>
                          {label ? <div className="sub">{label[locale]}</div> : null}
                        </td>
                        <td>{row.actorType}</td>
                        <td>{row.targetType}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
