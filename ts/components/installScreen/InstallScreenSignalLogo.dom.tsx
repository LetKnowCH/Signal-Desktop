// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReactElement } from 'react';
import { tw } from '../../axo/tw.dom.tsx';

export function InstallScreenSignalLogo(): ReactElement {
  return (
    <div
      className={tw(
        'absolute inset-s-8 top-[calc(35px+var(--title-bar-drag-area-height))]'
      )}
    >
      <img
        src="build/icons/png/512x512.png"
        width={48}
        height={48}
        alt="LetKnow"
      />
    </div>
  );
}
