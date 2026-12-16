import type { Locale } from '@aiyundong/ui';
import type { AttachedImage } from '@/lib/views';

/**
 * Attached images of content under moderation. The backend has no admin read endpoint for post or review
 * images (only identity documents), so each one is an explicit placeholder. `null` means unknown.
 */
export function Attachments({ images, locale }: { images: AttachedImage[] | null; locale: Locale }) {
  const en = locale === 'en';
  if (images === null) {
    return (
      <p className="notice notice-warn">
        {en ? 'Could not tell whether images are attached. Treat this content as not fully seen.' : '无法确认是否带有图片，请视为未完整查看。'}
      </p>
    );
  }
  if (images.length === 0) return null;
  return (
    <div className="notice notice-warn">
      <b>
        {en ? `${images.length} image(s) attached, not viewable here` : `附带 ${images.length} 张图片，后台无法查看`}
      </b>
      <ul>
        {images.map((image) => (
          <li key={image.assetId}>
            <code>{image.assetId}</code>
            {image.verdict ? ` · ${en ? 'machine check' : '机审'}: ${[image.verdict, ...image.labels].join(' ')}` : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
