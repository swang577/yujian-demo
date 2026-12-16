import Link from 'next/link';
import type { Translate } from '@/lib/i18n';
import type { TodoItem } from '../lib/todo';

/** The demo's "待办提醒" card, built only from live data. Empty means all clear. */
export function TodoStrip({ items, t }: { items: TodoItem[]; t: Translate }) {
  return (
    <section aria-label={t('todo.title')} className="sec todo">
      <h2>
        {t('todo.title')}
        {items.length > 0 ? <span className="badge wn count">{items.length}</span> : null}
      </h2>
      {items.length === 0 ? (
        <p className="todo-empty">{t('todo.empty')}</p>
      ) : (
        <ul className="todo-list">
          {items.map((item) => {
            const body = (
              <>
                <span className={`dot ${item.urgent ? 'r' : item.disabled ? 'i' : 'a'}`} aria-hidden="true" />
                <b>{t(item.labelKey, item.vars)}</b>
                <em>{item.disabled ? t('todo.soon') : t('todo.go')}</em>
              </>
            );
            return (
              <li key={item.id}>
                {item.disabled ? (
                  <span className="al" aria-disabled="true">
                    {body}
                  </span>
                ) : (
                  <Link href={item.href} className="al">
                    {body}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
