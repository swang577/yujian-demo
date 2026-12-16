'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useI18n } from './i18n-provider';

export function HomeBanner({ fencing = true, courts = true }: { fencing?: boolean; courts?: boolean }) {
  const { t, locale } = useI18n();
  const [index, setIndex] = useState(0);
  const en = locale === 'en';
  const slides = [
    { id: 'badminton', href: '/court', title: en ? 'Badminton' : '羽毛球', action: en ? 'Book a court' : '立即订场' },
    { id: 'fencing', href: '/sports/fencing', title: en ? 'Fencing' : '击剑', action: en ? 'Explore fencing' : '探索击剑' },
  ].filter(s => s.id === 'fencing' ? fencing : courts);
  const slide = slides[index] ?? slides[0];
  if (!slide) return <Link className="hy-hero" href="/sports">{t('landing.sportsTitle')} →</Link>;
  return <section className={`hy-hero hy-${slide.id}`}>
    <h2>{slide.title}</h2>
    <Link href={slide.href}>{slide.action}<span aria-hidden="true">→</span></Link>
    {slides.length > 1 && <div>{slides.map((s, i) => (
      <button key={s.id} type="button" aria-label={t('banner.go', { n: i + 1 })} aria-pressed={s === slide} onClick={() => setIndex(i)} />
    ))}</div>}
  </section>;
}
