/** Shared by the upload route and the picker. HEIC is accepted by the backend but not previewable here. */
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_IMAGE_BYTES = 10_485_760;

export function isImageType(value: string): boolean {
  return (IMAGE_TYPES as readonly string[]).includes(value);
}

export function imageProblem(file: { type: string; size: number }): 'UNSUPPORTED_MEDIA_TYPE' | 'IMAGE_TOO_LARGE' | null {
  if (!isImageType(file.type)) return 'UNSUPPORTED_MEDIA_TYPE';
  return file.size > MAX_IMAGE_BYTES ? 'IMAGE_TOO_LARGE' : null;
}
