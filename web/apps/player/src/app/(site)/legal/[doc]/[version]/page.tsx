import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Banner } from '@/components/ui';
import { loadLegalDocument } from '@/lib/data';
import { getI18n } from '@/lib/i18n/server';
import type { DictKey } from '@/lib/i18n';

const DOCS = ['user_agreement', 'privacy_policy', 'children_privacy'] as const;
const SEMVER = /^\d+\.\d+\.\d+$/;

export async function generateMetadata({ params }: { params: Promise<{ doc: string }> }) {
  const { doc } = await params;
  if (!(DOCS as readonly string[]).includes(doc)) return {};
  const { t } = await getI18n();
  return { title: t(`legal.doc.${doc}` as DictKey) };
}

export default async function LegalPage({ params, searchParams }: { params: Promise<{ doc: string; version: string }>; searchParams: Promise<{ lang?: string }> }) {
  const { doc, version } = await params;
  const { lang } = await searchParams;
  if (!(DOCS as readonly string[]).includes(doc) || !SEMVER.test(version)) notFound();
  const { t, locale } = await getI18n();
  const shown = lang === 'en' || lang === 'zh-CN' ? lang : locale;
  const title = t(`legal.doc.${doc}` as DictKey);
  const result = await loadLegalDocument(doc, version);

  if (!result.ok) {
    return (
      <div className="wrap page-narrow page-end">
        <h1 className="h1">{title}</h1>
        <Banner tone="warn">
          <strong>{t('legal.unpublished')}</strong>
          <br />
          {t('legal.unpublished.hint')}
        </Banner>
        <Link href="/" className="btn o">
          {t('common.home')}
        </Link>
      </div>
    );
  }
  // The body shape is UNVERIFIED (brief G1/G17): accept bodyZh/bodyEn, or a single `body`, and render text only.
  const d = result.data;
  const text = (shown === 'en' ? d.bodyEn : d.bodyZh) ?? d.body ?? '';
  return (
    <div className="wrap page-narrow page-end">
      <p className="eyebrow">{t('legal.version', { v: d.version })}</p>
      <h1 className="h1">{d.title ?? title}</h1>
      <div className="langswitch">
        <Link href={`?lang=zh-CN`} aria-current={shown === 'zh-CN' ? 'true' : undefined}>
          中文
        </Link>
        <Link href={`?lang=en`} aria-current={shown === 'en' ? 'true' : undefined}>
          English
        </Link>
      </div>
      <article className="legal">
        {text.split(/\n{2,}/).map((para, i) => (
          <p key={i}>{para}</p>
        ))}
      </article>
    </div>
  );
}
