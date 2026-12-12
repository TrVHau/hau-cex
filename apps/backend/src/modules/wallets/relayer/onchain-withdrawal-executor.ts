import type { Logger } from '@nestjs/common';
import { ethers } from 'ethers';
import { getBlockchainEnvConfig, queryLogsChunked } from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { persistBroadcastTxHash } from './withdrawal-settlement.helper';

const LOW_ETH_WARN_THRESHOLD = ethers.parseEther('0.05');

export interface RelayerExecutionState {
  broadcastTxHash: string | null;
  alreadyOnChain: boolean;
  explicitRevert: boolean;
}

/** Resolves an already-broadcast withdrawal transaction or checks Vault replay state on-chain. */
export async function checkExistingBroadcastTx(
  provider: ethers.JsonRpcProvider,
  vault: ethers.Contract,
  onChainId: string,
  broadcastTxHash: string,
  state: RelayerExecutionState,
): Promise<string | null> {
  const existingReceipt = await provider.getTransactionReceipt(broadcastTxHash);
  if (existingReceipt) {
    if (existingReceipt.status === 1) {
      return existingReceipt.hash;
    }
    state.explicitRevert = true;
    throw new Error(`On-chain tx reverted: ${broadcastTxHash}`);
  }

  // Transaction is already in-flight on-chain; check processedWithdrawals or leave PROCESSING
  const done = (await vault.processedWithdrawals(onChainId)) as boolean;
  if (!done) {
    throw new Error(
      `Pending broadcast tx ${broadcastTxHash} has no receipt yet; skipping re-broadcast and refund`,
    );
  }
  state.alreadyOnChain = true;
  return broadcastTxHash;
}

/**
 * Broadcasts a fresh `ExchangeVault.withdraw()` transaction under signer nonce lock,
 * or recovers the historical `Withdrawn` txHash if `onChainId` was already settled.
 */
export async function broadcastOrRecoverWithdrawalTx(params: {
  prisma: PrismaService;
  logger: Logger;
  provider: ethers.JsonRpcProvider;
  signer: ethers.Wallet;
  vault: ethers.Contract;
  withdrawalId: string;
  contractAddress: string;
  toAddress: string;
  rawAmount: bigint;
  onChainId: string;
  state: RelayerExecutionState;
}): Promise<string | null> {
  const {
    prisma,
    logger,
    provider,
    signer,
    vault,
    withdrawalId,
    contractAddress,
    toAddress,
    rawAmount,
    onChainId,
    state,
  } = params;

  const ethBalance = await provider.getBalance(signer.address);
  if (ethBalance < LOW_ETH_WARN_THRESHOLD) {
    logger.warn(
      `Low ETH gas balance on relayer ${signer.address}: ${ethers.formatEther(ethBalance)} ETH`,
    );
  }

  const alreadyProcessed = (await vault.processedWithdrawals(
    onChainId,
  )) as boolean;

  if (alreadyProcessed) {
    state.alreadyOnChain = true;
    const latestBlock = await provider.getBlockNumber();
    const env = getBlockchainEnvConfig();
    const fromBlock =
      env.startBlock !== undefined && env.startBlock >= 0n
        ? Number(env.startBlock)
        : Math.max(0, latestBlock - 5000);
    const filter = vault.filters.Withdrawn(onChainId);
    const logs = await queryLogsChunked(
      vault,
      filter,
      fromBlock,
      latestBlock,
      env.logChunkSize,
    );
    const matched = logs[logs.length - 1];
    const foundHash =
      (matched as { transactionHash?: string } | undefined)?.transactionHash ??
      null;
    if (foundHash) {
      await persistBroadcastTxHash(prisma, withdrawalId, foundHash);
    }
    return foundHash;
  }

  const nonce = await signer.getNonce('pending');
  const tx = (await vault.withdraw(
    contractAddress,
    toAddress,
    rawAmount,
    onChainId,
    { nonce },
  )) as ethers.TransactionResponse;
  state.broadcastTxHash = tx.hash;
  await persistBroadcastTxHash(prisma, withdrawalId, tx.hash);

  const receipt = await tx.wait();
  if (!receipt) {
    throw new Error(
      `Receipt missing after broadcast for tx ${tx.hash}; awaiting confirmation`,
    );
  }
  if (receipt.status !== 1) {
    state.explicitRevert = true;
    throw new Error(`On-chain tx reverted: ${tx.hash}`);
  }
  return receipt.hash;
}
