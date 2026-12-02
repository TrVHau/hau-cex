import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ethers } from 'ethers';

export const ERC20_BALANCE_OF_ABI = [
  'function balanceOf(address owner) view returns (uint256)',
];

export interface DeploymentManifest {
  network?: string;
  chainId?: number;
  startBlock?: number;
  contracts?: {
    ExchangeVault?: string;
    TokenFaucet?: string;
    tokens?: Record<string, string>;
  };
}

export function getDeploymentPath(network: string): string {
  return resolve(__dirname, `../../contracts/deployments/${network}.json`);
}

export function loadDeploymentManifest(network: string): DeploymentManifest | null {
  const deploymentPath = getDeploymentPath(network);
  if (!existsSync(deploymentPath)) return null;
  return JSON.parse(readFileSync(deploymentPath, 'utf8')) as DeploymentManifest;
}

export async function withJsonRpcProvider<T>(
  rpcUrl: string,
  fn: (provider: ethers.JsonRpcProvider) => Promise<T>,
): Promise<T> {
  const provider = new ethers.JsonRpcProvider(rpcUrl);
  try {
    return await fn(provider);
  } finally {
    provider.destroy();
  }
}
