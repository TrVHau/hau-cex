import type { Eip1193Provider } from 'ethers';

export interface NetworkMetadata {
  name: string;
  explorerTxPrefix: string | null;
  addParams?: {
    chainId: string;
    chainName: string;
    nativeCurrency: { name: string; symbol: string; decimals: number };
    rpcUrls: string[];
    blockExplorerUrls: string[];
  };
}

export const EVM_NETWORKS: Record<string, NetworkMetadata> = {
  '31337': {
    name: 'Hardhat Local',
    explorerTxPrefix: null,
  },
  '11155111': {
    name: 'Sepolia Testnet',
    explorerTxPrefix: 'https://sepolia.etherscan.io/tx/',
    addParams: {
      chainId: '0xaa36a7',
      chainName: 'Ethereum Sepolia',
      nativeCurrency: { name: 'Sepolia ETH', symbol: 'ETH', decimals: 18 },
      rpcUrls: ['https://rpc.sepolia.org'],
      blockExplorerUrls: ['https://sepolia.etherscan.io'],
    },
  },
  '97': {
    name: 'BSC Testnet',
    explorerTxPrefix: 'https://testnet.bscscan.com/tx/',
    addParams: {
      chainId: '0x61',
      chainName: 'BNB Smart Chain Testnet',
      nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
      rpcUrls: ['https://data-seed-prebsc-1-s1.bnbchain.org:8545'],
      blockExplorerUrls: ['https://testnet.bscscan.com'],
    },
  },
};

export const ERC20_ABI = [
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
];

export const FAUCET_ABI = ['function claim(address token) external'];

export const VAULT_ABI = [
  'function deposit(address token, uint256 amount, bytes32 accountReference) external',
];

export interface EthereumWindow extends Window {
  ethereum?: Eip1193Provider & {
    request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
    on?: (event: string, listener: (...args: unknown[]) => void) => void;
    removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
  };
}
