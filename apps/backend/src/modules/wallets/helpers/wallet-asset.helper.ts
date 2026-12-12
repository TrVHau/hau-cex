import { BadRequestException } from '@nestjs/common';
import { type Asset, AssetStatus, Prisma } from '../../../generated/prisma';
import { formatDecimal, InvalidAmountException } from '../../../common';
import type { PrismaService } from '../../../core/prisma/prisma.service';

export type WithdrawalWithAsset = Prisma.WithdrawalGetPayload<{
  include: { asset: { select: { symbol: true } } };
}>;

export type WithdrawalWithUserAndAsset = Prisma.WithdrawalGetPayload<{
  include: {
    user: { select: { email: true } };
    asset: { select: { symbol: true; contractAddress: true } };
  };
}>;

/** Validates symbol availability, decimal precision, and optional withdrawal enablement for an asset amount. */
export async function validateActiveAssetAmount(
  prisma: PrismaService,
  rawSymbol: string,
  rawAmount: string,
  options: {
    actionLabel: string;
    requireWithdrawalEnabled?: boolean;
  },
): Promise<{ symbol: string; amount: Prisma.Decimal; asset: Asset }> {
  const symbol = rawSymbol.trim().toUpperCase();
  const amount = new Prisma.Decimal(rawAmount);
  if (amount.lessThanOrEqualTo(0)) {
    throw new InvalidAmountException();
  }

  const asset = await prisma.asset.findUnique({ where: { symbol } });
  if (
    !asset ||
    asset.status !== AssetStatus.ACTIVE ||
    (options.requireWithdrawalEnabled && !asset.withdrawalEnabled)
  ) {
    throw new BadRequestException(
      `Asset ${symbol} is not available for ${options.actionLabel}`,
    );
  }
  if (amount.decimalPlaces() > asset.decimals) {
    throw new BadRequestException(
      `Amount exceeds max ${asset.decimals} decimals for ${symbol}`,
    );
  }

  return { symbol, amount, asset };
}

/** Formats a Withdrawal record for API responses, computing netAmount = amount - fee. */
export function formatWithdrawalBase(w: WithdrawalWithAsset) {
  return {
    id: w.id,
    assetSymbol: w.asset.symbol,
    toAddress: w.toAddress,
    amount: formatDecimal(w.amount),
    fee: formatDecimal(w.fee),
    netAmount: formatDecimal(w.amount.minus(w.fee)),
    status: w.status,
    txHash: w.txHash,
    failureReason: w.failureReason,
    processedAt: w.processedAt?.toISOString() ?? null,
    createdAt: w.createdAt.toISOString(),
  };
}
