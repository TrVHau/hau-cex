import { expect } from "chai";
import { AbiCoder, encodeBytes32String, keccak256, parseUnits } from "ethers";
import {
  deployMockERC20Fixture,
  getEthers,
  getFactory,
  getSigners,
  mine,
} from "./helpers/contract.js";

describe("Reorg & Multi-Confirmation Simulation (P4-6)", () => {
  it("reverts deposit state on chain reorg and cleanly supports re-inclusion with confirmation depth", async () => {
    const conn = (globalThis as any).__conn;
    const provider = conn.provider;
    const ethers = getEthers();

    const [admin, user] = await getSigners();
    const amount = parseUnits("250", 6);
    const { token: usdt, tokenAddress: usdtAddr } = await deployMockERC20Fixture({
      admin,
      mints: [{ to: user.address, amount: amount * 2n }],
    });

    const Vault = await getFactory("ExchangeVault");
    const vault = await Vault.deploy(admin.address);
    await vault.waitForDeployment();

    const vaultAddr = await vault.getAddress();
    const ref = encodeBytes32String("reorg-ref-001");
    const depositKey = keccak256(
      AbiCoder.defaultAbiCoder().encode(
        ["bytes32", "address"],
        [ref, user.address],
      ),
    );

    await (await vault.connect(admin).setSupportedToken(usdtAddr, true)).wait();
    await (await usdt.connect(user).approve(vaultAddr, amount * 2n)).wait();

    // Snapshot pre-deposit canonical height
    const snapshotId = (await provider.request({
      method: "evm_snapshot",
      params: [],
    })) as string;
    const baseBlock = await ethers.provider.getBlockNumber();

    // Branch A (later orphaned): deposit in block N+1, mine 1 block
    const orphanTx = await vault.connect(user).deposit(usdtAddr, amount, ref);
    const orphanReceipt = await orphanTx.wait();
    await mine(1);
    expect(await vault.usedDepositKeys(depositKey)).to.equal(true);
    expect(await usdt.balanceOf(vaultAddr)).to.equal(amount);

    // Simulate chain reorg back to snapshot
    const reverted = (await provider.request({
      method: "evm_revert",
      params: [snapshotId],
    })) as boolean;
    expect(reverted).to.equal(true);
    expect(await ethers.provider.getBlockNumber()).to.equal(baseBlock);
    expect(await vault.usedDepositKeys(depositKey)).to.equal(false);
    expect(await usdt.balanceOf(vaultAddr)).to.equal(0n);

    // Canonical Branch B: advance 1 empty block so blockHash differs even on re-inclusion, then re-include
    await mine(1);
    const canonicalTx = await vault.connect(user).deposit(usdtAddr, amount, ref);
    const canonicalReceipt = await canonicalTx.wait();
    await mine(2); // total 3 confirmations on canonical branch

    const latestBlock = await ethers.provider.getBlockNumber();
    const confirmations = latestBlock - canonicalReceipt!.blockNumber + 1;

    expect(canonicalReceipt!.blockHash).to.not.equal(orphanReceipt!.blockHash);
    expect(confirmations).to.be.greaterThanOrEqual(3);
    expect(await usdt.balanceOf(vaultAddr)).to.equal(amount);

    const logs = await vault.queryFilter(
      vault.filters.Deposited(ref),
      baseBlock,
      latestBlock,
    );
    expect(logs.length).to.equal(1);
    expect(logs[0]!.blockHash).to.equal(canonicalReceipt!.blockHash);
  });
});
