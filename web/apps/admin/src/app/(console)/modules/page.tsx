import { FlagToggle } from '@/components/flag-toggle';
import { LoadError, NoAccess, PageHead } from '@/components/page-parts';
import { formatShanghai } from '@/lib/format';
import { canDo } from '@/lib/roles';
import { openSection } from '@/lib/section-gate';
import type { FlagList, ModuleList } from '@/lib/views';

export const dynamic = 'force-dynamic';

export default async function ModulesPage() {
  const { locale, en, title, allowed, roles, read } = await openSection('modules');
  if (!allowed) return <NoAccess title={title} locale={locale} />;
  const [flags, modules] = await Promise.all([read<FlagList>('/v1/admin/feature-flags'), read<ModuleList>('/v1/admin/modules')]);
  const canToggle = canDo(roles, 'toggleFlag');
  return (
    <>
      <PageHead title={title} sub={en ? 'Feature flags change at run time; modules change only at deploy' : '功能开关可运行时切换；模块只能随部署变更'} />
      <section className="sec" aria-labelledby="flags-h">
        <div className="sh">
          <h2 id="flags-h">{en ? 'Feature flags' : '功能开关'}</h2>
          {canToggle ? null : <span className="sub">{en ? 'Only a super admin can change flags' : '仅超级管理员可修改开关'}</span>}
        </div>
        {!flags.ok ? (
          <LoadError code={flags.code} locale={locale} retry="/modules" />
        ) : (
          <ul className="rows">
            {flags.data.flags.map((flag) => (
              <li key={flag.key}>
                <div>
                  <code>{flag.key}</code>
                  <div className="sub">{flag.description}</div>
                  <div className="sub">
                    {en ? 'Updated ' : '更新于 '}
                    <span className="num">{formatShanghai(flag.updatedAt)}</span>
                  </div>
                </div>
                <span className={`tag ${flag.enabled ? 'g' : ''}`}>{flag.enabled ? (en ? 'On' : '已开启') : en ? 'Off' : '已关闭'}</span>
                {canToggle ? <FlagToggle flagKey={flag.key} enabled={flag.enabled} locale={locale} /> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="sec" aria-labelledby="modules-h">
        <div className="sh">
          <h2 id="modules-h">{en ? 'Modules' : '模块'}</h2>
        </div>
        <p className="notice notice-info">
          {en
            ? 'The backend has no API to switch a module on or off. Change ENABLED_MODULES in the deployment and restart.'
            : '后端没有启停模块的接口。请修改部署配置 ENABLED_MODULES 后重启服务。'}
        </p>
        {!modules.ok ? (
          <LoadError code={modules.code} locale={locale} retry="/modules" />
        ) : (
          <>
            {modules.data.requiresRestart ? <p className="notice notice-warn">{en ? 'Configuration changed; a restart is needed.' : '配置已变更，需要重启。'}</p> : null}
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>{en ? 'Module' : '模块'}</th>
                    <th>{en ? 'Version' : '版本'}</th>
                    <th>{en ? 'Kind' : '类型'}</th>
                    <th>{en ? 'Running' : '运行状态'}</th>
                    <th>{en ? 'Configured' : '配置'}</th>
                  </tr>
                </thead>
                <tbody>
                  {modules.data.modules.map((mod) => (
                    <tr key={mod.id}>
                      <td>
                        <code>{mod.id}</code>
                      </td>
                      <td className="num">{mod.version}</td>
                      <td>{mod.kind}</td>
                      <td>
                        <span className={`tag ${mod.running ? 'g' : ''}`}>{mod.running ? (en ? 'Running' : '运行中') : en ? 'Stopped' : '未运行'}</span>
                      </td>
                      <td>{mod.configured ? (en ? 'Enabled' : '启用') : en ? 'Disabled' : '停用'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </>
  );
}
