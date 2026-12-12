import { BadRequestException } from '@nestjs/common';
import { Asset, Prisma } from '../../../generated/prisma';
import { formatDecimal } from '../../../common';
import { AdminAssetItem } from '../types';

/** Maps a Prisma Asset record into an AdminAssetItem DTO. */
export function toAdminAssetItem(a: Asset): AdminAssetItem {
  return {
    id: a.id,
    symbol: a.symbol,
    name: a.name,
    decimals: a.decimals,
    contractAddress: a.contractAddress ?? null,
    status: a.status,
    depositEnabled: a.depositEnabled,
    tradingEnabled: a.tradingEnabled,
    withdrawalEnabled: a.withdrawalEnabled,
    withdrawalFee: formatDecimal(a.withdrawalFee),
    minWithdrawal: formatDecimal(a.minWithdrawal),
    dailyWithdrawalLimit: formatDecimal(a.dailyWithdrawalLimit),
    createdAt: a.createdAt.toISOString(),
  };
}

/** Validates non-negative asset fees and ensures dailyWithdrawalLimit >= minWithdrawal. */
export function validateAssetFeesAndLimits(params: {
  withdrawalFee: Prisma.Decimal;
  minWithdrawal: Prisma.Decimal;
  dailyWithdrawalLimit: Prisma.Decimal | null;
}): void {
  const { withdrawalFee, minWithdrawal, dailyWithdrawalLimit } = params;
  if (
    withdrawalFee.lt(0) ||
    minWithdrawal.lt(0) ||
    dailyWithdrawalLimit?.lt(0)
  ) {
    throw new BadRequestException('Fee and limit amounts must be non-negative');
  }
  if (
    dailyWithdrawalLimit &&
    dailyWithdrawalLimit.gt(0) &&
    dailyWithdrawalLimit.lt(minWithdrawal)
  ) {
    throw new BadRequestException(
      'dailyWithdrawalLimit must be greater than or equal to minWithdrawal',
    );
  }
}
