// SPDX-License-Identifier: AGPL-3.0-only
import type { LocaleMessagesType } from '../types/I18N.std.ts';

// These messages identify the upstream publisher, its services or an external destination.
const upstreamKey =
  /donat|badge|sustainer|nonprofit|whatsnew|release.?notes|blessedpacks|signal.?login|privacy.?policy|copyright|license|crashreport|reportandmaybeblock|signal-confirm-body|signal-official-chat|supportpage/i;
const upstreamCopy =
  /Signal (?:Support|Foundation|Messenger, LLC|Protocol|Login|Secure Backups)|501c3|signal\.org|signal-desktop/i;
const brand =
  /(?<![A-Za-z])Signal(?![A-Za-z])|Сигнал(?:ом|ем|е|а|у)?(?!\p{L})|سیگنال|سيجنال|سيغنال|시그널|シグナル/gu;

export function brandMessages(
  messages: LocaleMessagesType,
  english: LocaleMessagesType
): void {
  for (const [key, message] of Object.entries(messages)) {
    const source = english[key];
    if (
      !source ||
      !('messageformat' in source) ||
      !source.messageformat?.includes('Signal') ||
      upstreamKey.test(key) ||
      upstreamCopy.test(source.messageformat) ||
      !('messageformat' in message) ||
      !message.messageformat
    )
      continue;
    // Leave URLs, addresses and ICU argument names intact in each translation.
    message.messageformat = message.messageformat.replace(
      /https?:\/\/[^\s<>]+|[\w.+-]+@[\w.-]+|\{[\w-]+(?=[,}])|<\/?[\w-]+>|[^\s<>{}]+/gu,
      token =>
        /^(?:https?:\/\/|[<{])|@/.test(token)
          ? token
          : token.replace(brand, 'LetKnow')
    );
  }
}
