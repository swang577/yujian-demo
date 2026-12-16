import type { WebModule } from './types';

export function defineWebModule<T extends WebModule>(module: T): T {
  return module;
}
