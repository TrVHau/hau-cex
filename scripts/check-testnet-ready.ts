/**
 * scripts/check-testnet-ready.ts
 *
 * Pre-flight readiness check for deploying and operating HAU-CEX contracts
 * on Ethereum Sepolia (11155111), BSC Testnet (97), or localhost (31337).
 *
 * Usage:
 *   pnpm contracts:check-testnet
 *   pnpm contracts:check-testnet --network sepolia
 *   pnpm contracts:check-testnet --network bscTestnet
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ethers } from 'ethers';

const rootEnvPath = resolve(__dirname, '../.env');
if (existsSync(rootEnvPath)) {
  process.loadEnvFile(rootEnvPath);
}

type TargetNetwork = 'sepolia' | 'bscTestnet' | 'localhost';

interface NetworkSpec {
  name: TargetNetwork;
  expectedChainId: bigint;
  nativeSymbol: string;
  rpcEnvKeys: string[];
  defaultRpcUrl: string;
  explorerBaseUrl: string;
}

const NETWORK_SPECS: Record<TargetNetwork, NetworkSpec> = {
  sepolia: {
    name: 'sepolia',
    expectedChainId: 11155111n,
    nativeSymbol: 'SepoliaETH',
    rpcEnvKeys: ['SEPOLIA_RPC_URL', 'RPC_URL'],
    defaultRpcUrl: 'https://rpc.sepolia.org',
    explorerBaseUrl: 'https://sepolia.etherscan.io',
  },
  bscTestnet: {
    name: 'bscTestnet',
    expectedChainId: 97n,
    nativeSymbol: 'tBNB',
    rpcEnvKeys: ['BSC_TESTNET_RPC_URL'],
    defaultRpcUrl: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
    explorerBaseUrl: 'https://testnet.bscscan.com',
  },
  localhost: {
    name: 'localhost',
    expectedChainId: 31337n,
    nativeSymbol: 'ETH',
    rpcEnvKeys: ['LOCALHOST_RPC_URL', 'BLOCKCHAIN_RPC_URL'],
    defaultRpcUrl: 'http://127.0.0.1:8545',
    explorerBaseUrl: '',
  },
};

function cleanEnv(raw?: string): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '');
}

function maskRpcUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.pathname.length > 16) {
      return `${parsed.origin}${parsed.pathname.slice(0, 8)}***`;
    }
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return '<invalid-url>';
  }
}

function parseNetworkFlag(): TargetNetwork {
  const idx = process.argv.indexOf('--network');
  const raw = idx >= 0 ? process.argv[idx + 1] : undefined;
  if (raw === 'bscTestnet' || raw === 'localhost' || raw === 'sepolia') {
    return raw;
  }
  return 'sepolia';
}

async function main(): Promise<void> {
  const target = parseNetworkFlag();
  const spec = NETWORK_SPECS[target];

  let rpcUrl = '';
  for (const k of spec.rpcEnvKeys) {
    const candidate = cleanEnv(process.env[k]);
    if (candidate) {
      rpcUrl = candidate;
      break;
    }
  }
  if (!rpcUrl) rpcUrl = spec.defaultRpcUrl;

  const privateKey =
    cleanEnv(process.env['PRIVATE_KEY']) ||
    cleanEnv(process.env['DEPLOYER_PRIVATE_KEY']);

  console.log('═══════════════════════════════════════════════════════');
  console.log(` HAU-CEX Testnet Readiness Check (${spec.name})`);
  console.log('═══════════════════════════════════════════════════════');
  console.log(`RPC Endpoint : ${maskRpcUrl(rpcUrl)}`);

  const provider = new ethers.JsonRpcProvider(rpcUrl, undefined, {
    staticNetwork: undefined,
  });

  try {
    const [network, latestBlock] = await Promise.all([
      provider.getNetwork(),
      provider.getBlockNumber(),
    ]);

    const chainOk = network.chainId === spec.expectedChainId;
    console.log(
      `Chain ID     : ${network.chainId} (expected ${spec.expectedChainId}) ${chainOk ? 'OK' : 'MISMATCH'}`,
    );
    console.log(`Latest Block : ${latestBlock}`);

    if (!chainOk) {
      process.exitCode = 1;
    }

    if (!privateKey) {
      console.log('Deployer Key : MISSING (set PRIVATE_KEY or DEPLOYER_PRIVATE_KEY in .env)');
      process.exitCode = 1;
    } else {
      const wallet = new ethers.Wallet(privateKey, provider);
      const balance = await provider.getBalance(wallet.address);
      const formatted = ethers.formatEther(balance);
      console.log(`Deployer     : ${wallet.address}`);
      console.log(`Gas Balance  : ${formatted} ${spec.nativeSymbol}`);
      if (balance === 0n && spec.name !== 'localhost') {
        console.log(
          `Action Needed: Fund ${wallet.address} with ${spec.nativeSymbol} before running deploy:${spec.name}.`,
        );
      }
    }

    const deploymentPath = resolve(
      __dirname,
      `../contracts/deployments/${spec.name}.json`,
    );
    if (existsSync(deploymentPath)) {
      const parsed = JSON.parse(readFileSync(deploymentPath, 'utf8')) as {
        contracts?: {
          ExchangeVault?: string;
          TokenFaucet?: string;
          tokens?: Record<string, string>;
        };
        startBlock?: number;
      };
      const vaultAddr = parsed.contracts?.ExchangeVault;
      console.log(`Deployment   : found contracts/deployments/${spec.name}.json (startBlock=${parsed.startBlock ?? 'n/a'})`);
      if (vaultAddr) {
        const code = await provider.getCode(vaultAddr);
        console.log(
          `Vault Code   : ${vaultAddr} -> ${code !== '0x' ? 'DEPLOYED ON-CHAIN' : 'NO CODE ON CURRENT CHAIN'}`,
        );
      }
    } else {
      console.log(`Deployment   : contracts/deployments/${spec.name}.json not created yet`);
    }

    const dockerOverride = cleanEnv(process.env['DOCKER_BLOCKCHAIN_RPC_URL']);
    if (
      spec.name !== 'localhost' &&
      dockerOverride.includes('hardhat-node')
    ) {
      console.log(
        `Warning      : DOCKER_BLOCKCHAIN_RPC_URL="${dockerOverride}" overrides BLOCKCHAIN_RPC_URL inside Docker containers. Clear it in .env when pointing Docker worker to ${spec.name}.`,
      );
    }
  } finally {
    provider.destroy();
  }
}

main().catch((err) => {
  console.error('Readiness check failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
