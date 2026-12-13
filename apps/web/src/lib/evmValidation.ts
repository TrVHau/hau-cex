import { isAddress } from 'ethers';

export function isValidEvmAddress(value: string): boolean {
  return isAddress(value.trim());
}
