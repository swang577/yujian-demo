import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CommComments } from '@/components/comm-comments';
import { CommPost } from '@/components/comm-post';
import { ServerError } from '@/components/server-error';
import { getI18n, pageTitle } from '@/lib/i18n/server';
import type { Comment, Post } from '@/lib/comm-types';
import { loadViewer, openGet } from '@/lib/svc-data';
import { isUuid } from '@/lib/uuid';

export const generateMetadata = pageTitle('comm.post');

export default async function PostPage({ params }: { params: Promise<{ postId: string }> }) {
  const { postId } = await params;
  if (!isUuid(postId)) notFound();
  const { t } = await getI18n();
  const viewer = await loadViewer(`/community/posts/${postId}`);
  const read = await openGet<Post & { comments: Comment[] }>(`community/posts/${postId}`);
  if (!read.ok) {
    if (read.status === 404) notFound();
    return <div className="wrap"><ServerError error={read.error} /></div>;
  }
  const post = read.data;
  return (
    <div className="wrap page-narrow page-end">
      <div className="crumb">
        <Link href="/">{t('tab.home')}</Link> / <Link href="/community">{t('comm.title')}</Link> / {t('comm.post')}
      </div>
      <div style={{ marginBottom: 12 }}>
        <CommPost post={post} viewerId={viewer.accountId} detail />
      </div>
      <CommComments postId={post.id} comments={post.comments ?? []} total={post.commentCount} viewerId={viewer.accountId} />
    </div>
  );
}
