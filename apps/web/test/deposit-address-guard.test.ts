import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isSameEvmAddress } from '../src/lib/evmAddress.ts';

describe('Web3 deposit address guard', () => {
  it('matches EVM addresses case-insensitively with trimming', () => {
    assert.equal(
      isSameEvmAddress(
        ' 0xAbCdEf1234567890AbCdEf1234567890AbCdEf12 ',
        '0xabcdef1234567890abcdef1234567890abcdef12',
      ),
      true,
    );
  });

  it('rejects mismatched or missing EVM addresses', () => {
    assert.equal(
      isSameEvmAddress(
        '0x1111111111111111111111111111111111111111',
        '0x2222222222222222222222222222222222222222',
      ),
      false,
    );
    assert.equal(isSameEvmAddress(null, '0x1111111111111111111111111111111111111111'), false);
    assert.equal(isSameEvmAddress('0x1111111111111111111111111111111111111111', undefined), false);
  });
});
