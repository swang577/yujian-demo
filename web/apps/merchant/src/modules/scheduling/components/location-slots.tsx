import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';

export type LocationResource = { id: string; type: string; name: string; slots: Array<{ status: string }> };

const TYPES: Record<string, [string, string]> = { court: ['场地', 'Court'], piste: ['剑道', 'Piste'], coach: ['教练', 'Coach'], room: ['教室', 'Room'] };

/** Today's slot counts for every bookable resource at the location, coaches and rooms included. */
export function LocationSlots({ locale, resources }: { locale: Locale; resources: LocationResource[] | null }) {
  const L = pick(locale);
  const count = (r: LocationResource, s: string[]) => r.slots.filter((x) => s.includes(x.status)).length;
  return (
    <section className="panel" style={{ marginTop: 16 }}>
      <h2>{L('今日全部可订资源', 'All bookable resources today')}</h2>
      {resources === null ? (
        <p className="notice notice-err" role="alert">{L('加载失败，请刷新页面。', "Couldn't load; reload the page.")}</p>
      ) : resources.length === 0 ? (
        <p className="help-text">{L('这个门店还没有可订资源。', 'No bookable resources at this location.')}</p>
      ) : (
        <div className="sheet table-scroll">
          <table>
            <thead><tr><th>{L('名称', 'Name')}</th><th>{L('类型', 'Type')}</th><th>{L('空闲', 'Free')}</th><th>{L('已订/占用', 'Booked')}</th><th>{L('停用', 'Blocked')}</th></tr></thead>
            <tbody>
              {resources.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.name}</th>
                  <td>{TYPES[r.type] ? L(...TYPES[r.type]!) : r.type}</td>
                  <td className="num">{count(r, ['free'])}</td>
                  <td className="num">{count(r, ['booked', 'held'])}</td>
                  <td className="num">{count(r, ['blocked'])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
