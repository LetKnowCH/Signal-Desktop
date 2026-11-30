// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, type JSX } from 'react';
import QR from 'qrcode-generator';

export type PropsType = Readonly<{
  size: number;
  link: string;
  color: string;
}>;

const LOGO_PATH =
  'M31.2395367,2.42609333 L26.8789367,1.30789333 C26.5697367,1.22859333 26.2431367,1.26849333 25.9604367,1.42049333 L19.5318367,4.87459333 L18.0005367,5.69739333 L17.6464367,5.03189333 C17.3902367,4.50619333 16.9229367,4.12179333 16.3675367,3.97919333 L1.87835665,0.0226933268 C1.51897665,-0.0752066732 1.15243665,0.153093327 1.07170665,0.525693327 L1.07077665,0.530693327 L0.891546654,1.35779333 L0.00790665362,5.43589333 C-0.0397733464,5.65679333 0.134766654,5.86179333 0.354506654,5.84309333 L4.96283665,5.44899333 L6.12483665,7.55819333 L10.2621367,15.0670933 C10.3357367,15.2005933 10.3625367,15.3562933 10.3376367,15.5078933 L9.77563665,18.9673933 L9.50853665,20.6121933 L9.45213665,20.9594933 C9.42903665,21.1004933 9.57463665,21.2056933 9.69463665,21.1347933 L15.9820367,17.4260933 L21.8190367,13.9831933 C22.2413367,13.7341933 22.5580367,13.3329933 22.7079367,12.8580933 L24.6348367,6.74819333 L26.0720367,5.88079333 L28.1026367,4.65559333 L30.9421367,2.94209333 L30.9421367,2.94209333 L31.2825367,2.73679333 C31.4093367,2.66009333 31.3822367,2.46259333 31.2395367,2.42609333';

const AUTODETECT_TYPE_NUMBER = 0;
const ERROR_CORRECTION_LEVEL = 'H';
const CENTER_CUTAWAY_PERCENTAGE = 30 / 184;
const CENTER_LOGO_PERCENTAGE = 38 / 184;
const QR_NATIVE_SIZE = 36;

type ComputeResultType = Readonly<{
  path: string;
  moduleCount: number;
  radius: number;
}>;

function compute(link: string): ComputeResultType {
  const qr = QR(AUTODETECT_TYPE_NUMBER, ERROR_CORRECTION_LEVEL);
  qr.addData(link);
  qr.make();

  const moduleCount = qr.getModuleCount();
  const center = moduleCount / 2;
  const radius = CENTER_CUTAWAY_PERCENTAGE * moduleCount;

  function hasPixel(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= moduleCount || y >= moduleCount) {
      return false;
    }

    const distanceFromCenter = Math.sqrt(
      (x - center + 0.5) ** 2 + (y - center + 0.5) ** 2
    );

    // Center and 1 dot away should remain clear for the logo placement.
    if (Math.ceil(distanceFromCenter) <= radius + 3) {
      return false;
    }

    return qr.isDark(x, y);
  }

  const path = [];
  for (let y = 0; y < moduleCount; y += 1) {
    for (let x = 0; x < moduleCount; x += 1) {
      if (!hasPixel(x, y)) {
        continue;
      }

      const onTop = hasPixel(x, y - 1);
      const onBottom = hasPixel(x, y + 1);
      const onLeft = hasPixel(x - 1, y);
      const onRight = hasPixel(x + 1, y);

      const roundTL = !onLeft && !onTop;
      const roundTR = !onTop && !onRight;
      const roundBR = !onRight && !onBottom;
      const roundBL = !onBottom && !onLeft;

      path.push(
        `M${2 * x} ${2 * y + 1}`,
        roundTL ? 'a1 1 0 0 1 1 -1' : 'v-1h1',
        roundTR ? 'a1 1 0 0 1 1 1' : 'h1v1',
        roundBR ? 'a1 1 0 0 1 -1 1' : 'v1h-1',
        roundBL ? 'a1 1 0 0 1 -1 -1' : 'h-1v-1',
        'z'
      );
    }
  }

  return {
    path: path.join(''),
    moduleCount,
    radius,
  };
}

export function BrandedQRCode({ size, link, color }: PropsType): JSX.Element {
  const { path, moduleCount, radius } = useMemo(() => compute(link), [link]);

  const QR_SCALE = size / 2 / moduleCount;

  const CENTER_X = size / 2;
  const CENTER_Y = size / 2;
  const LOGO_SIZE = CENTER_LOGO_PERCENTAGE * size;
  const LOGO_X = CENTER_X - LOGO_SIZE / 2;
  const LOGO_Y = CENTER_Y - LOGO_SIZE / 2;
  const LOGO_SCALE = LOGO_SIZE / QR_NATIVE_SIZE;

  return (
    <>
      <g transform={`scale(${QR_SCALE} ${QR_SCALE})`}>
        <path d={path} fill={color} />

        <circle
          cx={moduleCount}
          cy={moduleCount}
          r={radius * 2}
          stroke={color}
          strokeWidth={2}
        />
      </g>

      <g
        transform={`translate(${LOGO_X} ${LOGO_Y}) scale(${LOGO_SCALE} ${LOGO_SCALE})`}
      >
        <path transform="translate(2 7)" fill={color} d={LOGO_PATH} />
      </g>
    </>
  );
}
