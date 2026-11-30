// SPDX-License-Identifier: AGPL-3.0-only
export function isLetKnow(): boolean {
  return (
    window.SignalContext.config.serverUrl === 'https://chat.stage.letknow.info'
  );
}
