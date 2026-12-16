import { handleBff } from '@/lib/bff';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export {
  handleBff as GET,
  handleBff as POST,
  handleBff as PUT,
  handleBff as PATCH,
  handleBff as DELETE,
};
