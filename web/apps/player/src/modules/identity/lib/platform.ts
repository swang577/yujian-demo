/**
 * The backend's `platform` enum is ios | android | web_merchant | web_admin; it has no `web_player` yet
 * (brief gap G3). Player sessions are therefore recorded as `web_merchant`. When the backend adds
 * `web_player`, this one constant is the only change needed.
 */
export const PLAYER_LOGIN_PLATFORM = 'web_merchant' as const;
export const PLAYER_DEVICE_LABEL = 'Player web';
