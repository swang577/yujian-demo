import { afterEach } from 'vitest';

// Component tests opt into jsdom with `// @vitest-environment jsdom`; node tests skip all of this.
if (typeof window !== 'undefined') {
  const { cleanup } = await import('@testing-library/react');
  await import('@testing-library/jest-dom/vitest');
  afterEach(() => cleanup());
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
  }
}

// the refresh single-flight lives on globalThis; tests reuse token strings
afterEach(() => (globalThis as { __aydRefreshFlight?: { clear(): void } }).__aydRefreshFlight?.clear());
