export interface BlockchainEnvConfig {
  rpcUrl: string;
  chainId: bigint;
  vaultAddress: string;
  faucetAddress: string;
  requiredConfirmations: number;
  logChunkSize: number;
  pollIntervalMs: number;
  startBlock?: bigint;
}

export function getBlockchainEnvConfig(options?: {
  defaultChunkSize?: number;
  defaultPollIntervalMs?: number;
}): BlockchainEnvConfig {
  const defaultChunkSize = options?.defaultChunkSize ?? 500;
  const defaultPollIntervalMs = options?.defaultPollIntervalMs ?? 5000;

  const rawConfirmations = Number(
    process.env['BLOCKCHAIN_CONFIRMATIONS'] ?? '1',
  );
  const requiredConfirmations =
    Number.isFinite(rawConfirmations) && rawConfirmations >= 1
      ? Math.floor(rawConfirmations)
      : 1;

  const rawChunk = Number(
    process.env['BLOCKCHAIN_LOG_CHUNK_SIZE'] ?? String(defaultChunkSize),
  );
  const logChunkSize =
    Number.isFinite(rawChunk) && rawChunk >= 10
      ? Math.floor(rawChunk)
      : defaultChunkSize;

  const rawPoll = Number(
    process.env['BLOCKCHAIN_POLL_INTERVAL_MS'] ?? String(defaultPollIntervalMs),
  );
  const pollIntervalMs =
    Number.isFinite(rawPoll) && rawPoll >= 1000
      ? Math.floor(rawPoll)
      : defaultPollIntervalMs;

  const rawStartBlock = process.env['BLOCKCHAIN_START_BLOCK']?.trim();

  return {
    rpcUrl: process.env['BLOCKCHAIN_RPC_URL']?.trim() ?? '',
    chainId: BigInt(process.env['BLOCKCHAIN_CHAIN_ID'] ?? '31337'),
    vaultAddress: (process.env['EXCHANGE_VAULT_ADDRESS'] ?? '')
      .trim()
      .toLowerCase(),
    faucetAddress: (process.env['TOKEN_FAUCET_ADDRESS'] ?? '')
      .trim()
      .toLowerCase(),
    requiredConfirmations,
    logChunkSize,
    pollIntervalMs,
    startBlock: rawStartBlock ? BigInt(rawStartBlock) : undefined,
  };
}
