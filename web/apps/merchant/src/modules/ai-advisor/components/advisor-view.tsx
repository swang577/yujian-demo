'use client';

import { useState } from 'react';
import { ErrorNotice } from '@/components/error-notice';
import { LoadState } from '@/components/load-state';
import { bff } from '@/lib/bff-client';
import type { Locale } from '@/lib/i18n';
import { pick } from '@/lib/labels';
import { useAction } from '@/lib/use-action';
import { useLoad } from '@/lib/use-load';

type Disclosure = { modelName: string; filingNumber: string; environmentLabel: string | null };
export type Message = { id: string; role: 'user' | 'assistant' | 'system'; content: string; createdAt: string; citations: Array<{ source: string; snippet: string }> | null };

export const advisorApi = {
  disclosure: () => bff<Disclosure>('GET', 'ai-advisor/disclosure'),
  start: (key: string) => bff<{ id: string }>('POST', 'ai-advisor/sessions', { body: {}, idempotencyKey: key }),
  send: (id: string, content: string, key: string) => bff<Message>('POST', `ai-advisor/sessions/${id}/messages`, { body: { content }, idempotencyKey: key }),
  history: (id: string) => bff<{ items: Message[] }>('GET', `ai-advisor/sessions/${id}/messages`),
};

export function AdvisorView({ locale, api = advisorApi }: { locale: Locale; api?: typeof advisorApi }) {
  const L = pick(locale);
  const disclosure = useLoad('disclosure', api.disclosure);
  const [session, setSession] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const act = useAction();

  async function send() {
    const content = text.trim();
    if (!content) return;
    const res = await act.run(`${session ?? 'new'}|${content}`, async (key) => {
      let id = session;
      if (!id) {
        id = (await api.start(crypto.randomUUID())).id;
        setSession(id);
      }
      await api.send(id, content, key);
      return (await api.history(id)).items;
    });
    if (res) {
      // a question and its answer are saved together and share a timestamp: question first
      setMessages([...res.value].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || Number(a.role !== 'user') - Number(b.role !== 'user')));
      setText('');
    }
  }

  const d = disclosure.data;
  return (
    <section className="panel">
      <LoadState locale={locale} loading={disclosure.loading} error={disclosure.error} onRetry={disclosure.reload} has={!!d} />
      {d ? (
        <p className="notice notice-info">
          {L('回答由 AI 生成，仅供参考。', 'Answers are AI generated; check them.')} {L('模型', 'Model')}: {d.modelName}
          {d.filingNumber ? ` · ${L('备案号', 'Filing')} ${d.filingNumber}` : ''}
          {d.environmentLabel ? ` · ${d.environmentLabel}` : ''}
        </p>
      ) : null}
      <div className="chat" aria-live="polite">
        {messages.length === 0 ? <p className="help-text">{L('问一个装备问题，例如“新手羽毛球拍怎么选”。', 'Ask a gear question, for example how to choose a first racket.')}</p> : null}
        {messages.filter((m) => m.role !== 'system').map((m) => (
          <div key={m.id} className={`bubble${m.role === 'user' ? ' me' : ''}`}>
            <p className="prose">{m.content}</p>
            {m.citations?.map((x, i) => <small key={i} className="help">{x.source}: {x.snippet}</small>)}
          </div>
        ))}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <label className="field"><span>{L('你的问题', 'Your question')}</span><textarea rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} /></label>
        <button type="submit" className="btn btn-primary" disabled={!text.trim() || act.busy}>{act.busy ? L('回答中…', 'Answering…') : L('发送', 'Send')}</button>
      </form>
      {act.error ? <ErrorNotice error={act.error} locale={locale} /> : null}
    </section>
  );
}
