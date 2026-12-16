import { bff } from '@/lib/bff-client';

export type Post = {
  id: string;
  authorAccountId: string;
  sportId: string | null;
  type: string;
  title: string | null;
  body: string;
  likeCount: number;
  commentCount: number;
  publishedAt: string | null;
  createdAt: string;
  pinned: boolean;
  status?: string;
  liked?: boolean;
  saved?: boolean;
  saveCount?: number;
  assetIds?: string[];
};
export type NewPost = { type: string; sportId?: string; title?: string; body: string; assetIds?: string[] };
export type Comment = { id: string; authorAccountId: string; parentCommentId: string | null; body: string; createdAt: string };
export type PostDetail = Post & { comments: Comment[] };

export const communityApi = {
  create: (body: NewPost, key: string) => bff<Post>('POST', 'community/posts', { body, idempotencyKey: key }),
  remove: (id: string, key: string) => bff<unknown>('DELETE', `community/posts/${id}`, { idempotencyKey: key }),
  like: (id: string, key: string) => bff<unknown>('POST', `community/posts/${id}/like`, { body: {}, idempotencyKey: key }),
  save: (id: string, key: string) => bff<unknown>('POST', `community/posts/${id}/save`, { body: {}, idempotencyKey: key }),
  post: (id: string) => bff<PostDetail>('GET', `community/posts/${id}`),
  comment: (id: string, body: string, key: string) =>
    bff<Comment>('POST', `community/posts/${id}/comments`, { body: { body }, idempotencyKey: key }),
  report: (body: { targetKind: 'post' | 'comment'; targetId: string; reasonCode: string; note?: string }, key: string) =>
    bff<{ id: string }>('POST', 'community/reports', { body, idempotencyKey: key }),
};
