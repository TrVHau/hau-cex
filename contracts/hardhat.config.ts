import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { HardhatUserConfig } from "hardhat/config";
import hardhatEthers from "@nomicfoundation/hardhat-ethers";

// Load root .env when present while preserving CLI env overrides.
const rootEnvPath = resolve(dirname(fileURLToPath(import.meta.url)), "..", ".env");
if (existsSync(rootEnvPath)) {
  process.loadEnvFile(rootEnvPath);
}

function cleanEnv(val?: string): string {
  return (val ?? "").trim().replace(/^["']|["']$/g, "");
}

const PRIVATE_KEY =
  cleanEnv(process.env["PRIVATE_KEY"]) ||
  cleanEnv(process.env["DEPLOYER_PRIVATE_KEY"]);
const SEPOLIA_URL =
  cleanEnv(process.env["SEPOLIA_RPC_URL"]) ||
  cleanEnv(process.env["RPC_URL"]) ||
  "https://rpc.sepolia.org";
const BSC_TEST_URL =
  cleanEnv(process.env["BSC_TESTNET_RPC_URL"]) ||
  "https://data-seed-prebsc-1-s1.bnbchain.org:8545";

const config: HardhatUserConfig = {
  plugins: [hardhatEthers],

  solidity: {
    version: "0.8.28",
    settings: {
      optimizer: { enabled: true, runs: 200 },
    },
  },

  networks: {
    // ── Cục bộ ──────────────────────────────────────────────────────────────
    hardhat: {
      type: "edr-simulated",
      chainId: 31337,
    },
    localhost: {
      type: "http",
      url: process.env["LOCALHOST_RPC_URL"] || "http://127.0.0.1:8545",
      chainId: 31337,
    },

    // ── Testnets ─────────────────────────────────────────────────────────────
    sepolia: {
      type: "http",
      url: SEPOLIA_URL,
      chainId: 11155111,
      accounts: PRIVATE_KEY ? [PRIVATE_KEY] : [],
    },
    bscTestnet: {
      type: "http",
      url: BSC_TEST_URL,
      chainId: 97,
      accounts: PRIVATE_KEY ? [PRIVATE_KEY] : [],
    },
  },
};

export default config;
