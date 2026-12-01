import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { HardhatUserConfig } from "hardhat/config";
import hardhatEthers from "@nomicfoundation/hardhat-ethers";

// ─── Env ─────────────────────────────────────────────────────────────────────
// Đọc từ .env ở root workspace (../../.env) nhưng giữ nguyên biến CLI truyền vào
function loadRootEnv(): void {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const envPath = resolve(__dirname, "..", "..", ".env");
  if (!existsSync(envPath)) return;

  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const rawVal = line.slice(eqIdx + 1).trim();
    const cleaned = rawVal.replace(/^["']|["']$/g, "");
    if (!process.env[key] && cleaned) {
      process.env[key] = cleaned;
    }
  }
}

loadRootEnv();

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
