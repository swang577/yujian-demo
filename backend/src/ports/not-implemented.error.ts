export class NotImplementedError extends Error {
  readonly code = 'NOT_IMPLEMENTED';

  constructor(feature: string) {
    super(`${feature} is not implemented`);
    this.name = 'NotImplementedError';
  }
}
