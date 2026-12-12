import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Deposit } from '../../generated/prisma';
import {
  type BlockchainEnvConfig,
  formatDecimal,
  getBlockchainEnvConfig,
} from '../../common';
import { CreateDepositIntentDto } from './dto/create-deposit-intent.dto';
import { randomBytes } from 'node:crypto';

@Injectable()
export class DepositsService {
  constructor(private readonly prisma: PrismaService) {}

  private async findDepositableAssetOrThrow(assetSymbol: string) {
    const asset = await this.prisma.asset.findFirst({
      where: { symbol: assetSymbol.toUpperCase(), depositEnabled: true },
    });
    if (!asset) {
      throw new NotFoundException(
        `Asset ${assetSymbol} not found or deposit not enabled`,
      );
    }
    if (!asset.contractAddress) {
      throw new BadRequestException(
        `Asset ${assetSymbol} has no contract address configured`,
      );
    }
    return asset;
  }

  private toDepositDto(
    d: Deposit & { asset: { symbol: string } },
    env: BlockchainEnvConfig,
  ) {
    return {
      depositId: d.id,
      asset: d.asset.symbol,
      chainId: String(d.chainId),
      tokenAddress: d.tokenAddress,
      vaultAddress: env.vaultAddress,
      accountReference: d.accountReference,
      depositorAddress: d.depositorAddress,
      status: d.status,
      amount: formatDecimal(d.amount),
      txHash: d.txHash ?? null,
      blockNumber: d.blockNumber ? String(d.blockNumber) : null,
      confirmationCount: d.confirmationCount,
      expiresAt: d.expiresAt.toISOString(),
      creditedAt: d.creditedAt?.toISOString() ?? null,
      createdAt: d.createdAt.toISOString(),
    };
  }

  async getDepositConfig(assetSymbol: string) {
    const env = getBlockchainEnvConfig();
    const asset = await this.findDepositableAssetOrThrow(assetSymbol);
    return {
      asset: asset.symbol,
      chainId: String(env.chainId),
      tokenAddress: asset.contractAddress!.toLowerCase(),
      vaultAddress: env.vaultAddress,
      faucetAddress: env.faucetAddress,
      decimals: asset.decimals,
      requiredConfirmations: env.requiredConfirmations,
    };
  }

  async createIntent(userId: string, dto: CreateDepositIntentDto) {
    const env = getBlockchainEnvConfig();
    const asset = await this.findDepositableAssetOrThrow(dto.asset);

    const accountReference = '0x' + randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 24 * 3600 * 1000);
    const depositorAddress = dto.depositorAddress.toLowerCase();
    const tokenAddress = asset.contractAddress!.toLowerCase();

    const deposit = await this.prisma.deposit.create({
      data: {
        userId,
        assetId: asset.id,
        accountReference,
        depositorAddress,
        tokenAddress,
        chainId: env.chainId,
        status: 'PENDING',
        expiresAt,
      },
    });

    return {
      depositId: deposit.id,
      asset: asset.symbol,
      chainId: String(env.chainId),
      tokenAddress,
      vaultAddress: env.vaultAddress,
      faucetAddress: env.faucetAddress,
      decimals: asset.decimals,
      accountReference,
      depositorAddress,
      status: 'PENDING',
      amount: null,
      expiresAt: expiresAt.toISOString(),
      createdAt: deposit.createdAt.toISOString(),
    };
  }

  async getMyDeposits(userId: string, assetSymbol?: string) {
    const env = getBlockchainEnvConfig();
    const deposits = await this.prisma.deposit.findMany({
      where: {
        userId,
        ...(assetSymbol
          ? { asset: { symbol: assetSymbol.toUpperCase() } }
          : {}),
      },
      include: { asset: { select: { symbol: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    return deposits.map((d) => this.toDepositDto(d, env));
  }

  async getDepositById(userId: string, depositId: string) {
    const env = getBlockchainEnvConfig();
    const deposit = await this.prisma.deposit.findFirst({
      where: { id: depositId, userId },
      include: { asset: { select: { symbol: true } } },
    });
    if (!deposit) throw new NotFoundException('Deposit not found');

    return this.toDepositDto(deposit, env);
  }
}
