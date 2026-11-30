// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type {
  RateLimitedError as NetRateLimitedError,
  Net,
} from '@signalapp/libsignal-client';
import {
  ErrorCode as LibSignalErrorCode,
  LibSignalErrorBase,
} from '@signalapp/libsignal-client';
import pTimeout from 'p-timeout';
import { chunk } from 'lodash';
import type { CDSBaseOptionsType } from './CDSBase.node.ts';
import { CDSBase } from './CDSBase.node.ts';
import type { CDSRequestOptionsType, CDSResponseType } from './Types.d.ts';
import { sleep } from '../../util/sleep.std.ts';
import * as durations from '../../util/durations/index.std.ts';

export type CDSIOptionsType = CDSBaseOptionsType & { nitro?: boolean };

const REQUEST_TIMEOUT = 10 * durations.SECOND;

export class CDSI extends CDSBase {
  readonly #libsignalNet: Net.Net;
  readonly #nitro: boolean;
  #retryAfter?: number;

  constructor(libsignalNet: Net.Net, options: CDSIOptionsType) {
    super(options);
    this.#libsignalNet = libsignalNet;
    this.#nitro = options.nitro ?? false;
  }

  public async request(
    options: CDSRequestOptionsType
  ): Promise<CDSResponseType> {
    const limit = 5000;
    if (
      !this.#nitro ||
      (options.e164s.length <= limit &&
        options.acisAndAccessKeys.length <= limit)
    ) {
      return this.#lookup(options);
    }

    const result: CDSResponseType = { entries: new Map(), debugPermitsUsed: 0 };
    const keys = chunk(options.acisAndAccessKeys, limit);
    if (!keys.length) keys.push([]);
    for (const e164s of chunk([...new Set(options.e164s)], limit)) {
      for (const acisAndAccessKeys of keys) {
        const page = { ...options, e164s, acisAndAccessKeys };
        let response: CDSResponseType;
        try {
          response = await this.#lookup(page);
        } catch (error) {
          if (
            !(
              error instanceof LibSignalErrorBase &&
              error.code === LibSignalErrorCode.RateLimitedError
            )
          )
            throw error;
          // The next lookup observes Retry-After and resumes the interrupted page.
          response = await this.#lookup(page);
        }
        result.debugPermitsUsed += response.debugPermitsUsed;
        for (const [number, match] of response.entries) {
          if (match.aci || !result.entries.has(number))
            result.entries.set(number, match);
        }
      }
    }
    return result;
  }

  async #lookup(options: CDSRequestOptionsType): Promise<CDSResponseType> {
    const log = this.logger;

    if (this.#retryAfter !== undefined) {
      const delay = Math.max(0, this.#retryAfter - Date.now());

      log.info(`CDSSocketManager: waiting ${delay}ms before retrying`);
      await sleep(delay);
    }

    const { acisAndAccessKeys, e164s } = options;
    const auth = await this.getAuth();

    log.info('CDSSocketManager: making request via libsignal');
    try {
      log.info('CDSSocketManager: starting lookup request');

      const { timeout = REQUEST_TIMEOUT } = options;
      const response = await pTimeout(
        this.#libsignalNet.cdsiLookup(auth, {
          acisAndAccessKeys,
          e164s,
        }),
        { milliseconds: timeout }
      );

      log.info('CDSSocketManager: lookup request finished');
      return response as CDSResponseType;
    } catch (error) {
      if (
        error instanceof LibSignalErrorBase &&
        error.code === LibSignalErrorCode.RateLimitedError
      ) {
        const retryError = error as NetRateLimitedError;
        this.#retryAfter = Math.max(
          this.#retryAfter ?? Date.now(),
          Date.now() + retryError.retryAfterSecs * durations.SECOND
        );
      }
      throw error;
    }
  }
}
