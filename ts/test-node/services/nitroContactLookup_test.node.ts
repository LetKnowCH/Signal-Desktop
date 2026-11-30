// SPDX-License-Identifier: AGPL-3.0-only
import { assert } from 'chai';
import sinon from 'sinon';
import { Net, LibSignalErrorBase } from '@signalapp/libsignal-client';
import { CDSI } from '../../textsecure/cds/CDSI.node.ts';
import { createLogger } from '../../logging/log.std.ts';
import {
  generateAci,
  generatePni,
} from '../../test-helpers/serviceIdUtils.std.ts';

describe('Nitro contact discovery', () => {
  it('resumes the interrupted page and retains ACI matches across key batches', async () => {
    const net = sinon.createStubInstance(Net.Net);
    const numbers = Array.from({ length: 5001 }, (_, i) =>
      String(10000000000 + i)
    );
    const aci = generateAci();
    const pni = generatePni();
    const keys = Array.from({ length: 5001 }, () => ({
      aci,
      accessKey: 'test',
    }));
    net.cdsiLookup.callsFake(async (_auth, query) => {
      if (net.cdsiLookup.callCount === 3) {
        throw new LibSignalErrorBase(
          'Rate limited',
          'RateLimitedError',
          'lookup',
          { retryAfterSecs: 0 }
        );
      }
      return {
        entries: new Map(
          query.e164s.map(number => [
            number,
            {
              aci: query.acisAndAccessKeys.length === 5000 ? aci : undefined,
              pni,
            },
          ])
        ),
        debugPermitsUsed: 1,
      };
    });
    const discovery = new CDSI(net, {
      nitro: true,
      logger: createLogger('NitroTest'),
      getAuth: async () => ({ username: 'user', password: 'test' }),
    });
    const result = await discovery.request({
      e164s: numbers,
      acisAndAccessKeys: keys,
    });
    assert.deepEqual(
      net.cdsiLookup.args.map(([, query]) => [
        query.e164s.length,
        query.acisAndAccessKeys.length,
      ]),
      [
        [5000, 5000],
        [5000, 1],
        [1, 5000],
        [1, 5000],
        [1, 1],
      ]
    );
    assert.equal(result.entries.size, numbers.length);
    assert.deepEqual(result.entries.get(numbers[0]!), { aci, pni });
    assert.equal(result.debugPermitsUsed, 4);
  });
});
