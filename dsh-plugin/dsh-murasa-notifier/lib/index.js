/**
 * dsh-murasa-notifier — Host-side DeepSeek Harness Cordis plugin.
 *
 * Deliberately zero-dependency and import-free against DSH internals so it
 * stays compatible across DeepSeek Harness releases. Subscribes globally to
 * `session/event` and writes atomic updates to
 * `~/.gemini/murasa-widget/sources/dsh.json`.
 */
import { createDshMurasaBridge } from './bridge.js';

export const name = 'murasa-notifier';
export const inject = [];

export function apply(ctx) {
  const bridge = createDshMurasaBridge();
  const disposeEvent = ctx.on(
    'session/event',
    (session, event) => {
      try {
        bridge.handleSessionEvent(session, event);
      } catch {
        // Fail-open: never disrupt DeepSeek Harness sessions
      }
    },
    { global: true },
  );

  if (typeof ctx.on === 'function') {
    ctx.on('dispose', () => {
      try {
        if (typeof disposeEvent === 'function') disposeEvent();
      } catch {}
    });
  }
}
