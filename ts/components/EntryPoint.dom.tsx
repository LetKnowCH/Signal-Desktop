// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';

import { tw } from '../axo/tw.dom.tsx';
import { TitlebarDragArea } from './TitlebarDragArea.dom.tsx';
import { ThemeType } from '../types/Util.std.ts';

import type { LocalizerType } from '../types/Util.std.ts';
import { AxoButton } from '../axo/AxoButton.dom.tsx';
import {
  InputContainer,
  Spacer,
} from './standaloneRegistration/util/StepComponents.dom.tsx';
import { AxoSymbol } from '../axo/AxoSymbol.dom.tsx';

export type Props = {
  i18n: LocalizerType;
  theme: ThemeType;
  startLinkProcess: () => void;
  startStandaloneRegistration: () => void;
};

export function EntryPoint({
  i18n,
  startLinkProcess,
  theme,
}: Props): JSX.Element {
  return (
    <div
      className={tw(
        'relative flex size-full flex-col overflow-hidden bg-surface-secondary'
      )}
    >
      <TitlebarDragArea />
      <div className={tw('min-h-10')} />
      <div className={tw('grow p-4')}>
        <div className={tw('@container/card relative size-full')}>
          <div
            className={tw(
              // oxlint-disable-next-line better-tailwindcss/no-restricted-classes
              'left-1/2',
              'absolute top-1/2 flex max-h-full w-143 max-w-full -translate-1/2 transform flex-col',
              'overflow-hidden rounded-[26px] border-[0.5px] border-secondary bg-material-dialog p-3',
              'shadow-elevation-1 shadow-no-outline'
            )}
          >
            <div
              className={tw(
                'flex size-full grow flex-col items-center overflow-x-hidden overflow-y-auto'
              )}
            >
              <Spacer className={tw('h-5')} />
              <img
                className={tw('size-80 min-h-20 min-w-20 shrink')}
                src={
                  theme === ThemeType.light
                    ? 'images/splash--light.svg'
                    : 'images/splash--dark.svg'
                }
                alt=""
              />
              <div
                className={tw(
                  'text-center type-title-large @max-sm/card:type-title-small'
                )}
              >
                LetKnow Desktop Staging
              </div>
              <div
                className={tw(
                  'text-center type-title-large @max-sm/card:type-title-small'
                )}
              >
                Link your staging phone to use chats and your wallet.
              </div>
              <Spacer className={tw('h-12')} />
              <InputContainer className={tw('w-43.75')}>
                <AxoButton.Root
                  variant="strong-primary"
                  size="lg"
                  width="full"
                  onClick={() => startLinkProcess()}
                >
                  <AxoSymbol.InlineGlyph symbol="qrcode" label={null} />
                  &nbsp;{i18n('icu:EntryPoint--link-button')}
                </AxoButton.Root>
              </InputContainer>
              <Spacer className={tw('h-5')} />
            </div>
          </div>
        </div>
      </div>
      <Spacer className={tw('h-8')} />
    </div>
  );
}
