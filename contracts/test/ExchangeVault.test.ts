import { expect } from "chai";
import { encodeBytes32String, parseEther, parseUnits, ZeroAddress, ZeroHash } from "ethers";
import {
  assertEmitted,
  assertReverts,
  deployMockERC20Fixture,
  getFactory,
  getSigners,
} from "./helpers/contract.js";

const DEPOSIT_AMOUNT = parseUnits("500", 6); // 500 USDT (6 decimals)

// accountReference là bytes32 do Backend cung cấp — one-time per depositor
const REF_1    = encodeBytes32String("deposit-ref-001");
const REF_2    = encodeBytes32String("deposit-ref-002");
const ZERO_REF = ZeroHash; // bytes32(0) — invalid

describe("ExchangeVault", () => {
  // ─── Deploy helper ──────────────────────────────────────────────────────────
  async function deploy() {
    const [admin, user1, user2, attacker] = await getSigners();
    const { token: usdt, tokenAddress: usdtAddr } = await deployMockERC20Fixture({
      admin,
      mints: [
        { to: user1.address, amount: DEPOSIT_AMOUNT * 10n },
        { to: user2.address, amount: DEPOSIT_AMOUNT * 10n },
        { to: attacker.address, amount: DEPOSIT_AMOUNT * 10n },
      ],
    });

    const Vault = await getFactory("ExchangeVault");
    const vault = await Vault.deploy(admin.address);
    await vault.waitForDeployment();

    const vaultAddr = await vault.getAddress();
    await (await vault.connect(admin).setSupportedToken(usdtAddr, true)).wait();

    return { vault, usdt, admin, user1, user2, attacker, usdtAddr, vaultAddr };
  }

  // ─── deposit() happy path ───────────────────────────────────────────────────
  describe("deposit() — happy path", () => {
    it("deposit sau approve — vault nhận đúng token", async () => {
      const { vault, usdt, user1, vaultAddr, usdtAddr } = await deploy();
      await (await usdt.connect(user1).approve(vaultAddr, DEPOSIT_AMOUNT)).wait();
      await (await vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1)).wait();
      expect(await usdt.balanceOf(vaultAddr)).to.equal(DEPOSIT_AMOUNT);
      expect(await usdt.balanceOf(user1.address)).to.equal(DEPOSIT_AMOUNT * 9n);
    });

    it("emit Deposited(accountReference, depositor, token, amount)", async () => {
      const { vault, usdt, user1, vaultAddr, usdtAddr } = await deploy();
      await (await usdt.connect(user1).approve(vaultAddr, DEPOSIT_AMOUNT)).wait();
      const receipt = await (await vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1)).wait();
      assertEmitted(receipt, vault, "Deposited", [REF_1, user1.address, usdtAddr, DEPOSIT_AMOUNT]);
    });

    it("hai user khác dùng cùng REF → OK (depositKey khác nhau)", async () => {
      const { vault, usdt, user1, user2, vaultAddr, usdtAddr } = await deploy();
      await (await usdt.connect(user1).approve(vaultAddr, DEPOSIT_AMOUNT)).wait();
      await (await usdt.connect(user2).approve(vaultAddr, DEPOSIT_AMOUNT)).wait();
      await (await vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1)).wait();
      await (await vault.connect(user2).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1)).wait();
      expect(await usdt.balanceOf(vaultAddr)).to.equal(DEPOSIT_AMOUNT * 2n);
    });
  });

  // ─── accountReference one-time per depositor ────────────────────────────────
  describe("accountReference là one-time per depositor", () => {
    it("cùng user dùng lại REF → DepositReferenceAlreadyUsed", async () => {
      const { vault, usdt, user1, vaultAddr, usdtAddr } = await deploy();
      await (await usdt.connect(user1).approve(vaultAddr, DEPOSIT_AMOUNT * 2n)).wait();
      await (await vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1)).wait();
      await assertReverts(
        vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1),
        "DepositReferenceAlreadyUsed",
      );
    });

    it("cùng user dùng REF khác → OK (cần tạo Deposit Intent mới)", async () => {
      const { vault, usdt, user1, vaultAddr, usdtAddr } = await deploy();
      await (await usdt.connect(user1).approve(vaultAddr, DEPOSIT_AMOUNT * 2n)).wait();
      await (await vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1)).wait();
      await (await vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_2)).wait();
      expect(await usdt.balanceOf(vaultAddr)).to.equal(DEPOSIT_AMOUNT * 2n);
    });
  });

  // ─── deposit() reverts ──────────────────────────────────────────────────────
  describe("deposit() — reverts", () => {
    it("token không supported → UnsupportedToken", async () => {
      const { vault, user1, admin } = await deploy();
      await assertReverts(
        vault.connect(user1).deposit(admin.address, DEPOSIT_AMOUNT, REF_1),
        "UnsupportedToken",
      );
    });

    it("amount = 0 → InvalidAmount", async () => {
      const { vault, user1, usdtAddr } = await deploy();
      await assertReverts(vault.connect(user1).deposit(usdtAddr, 0n, REF_1), "InvalidAmount");
    });

    it("accountReference = bytes32(0) → InvalidAccountReference", async () => {
      const { vault, usdt, user1, vaultAddr, usdtAddr } = await deploy();
      await (await usdt.connect(user1).approve(vaultAddr, DEPOSIT_AMOUNT)).wait();
      await assertReverts(
        vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, ZERO_REF),
        "InvalidAccountReference",
      );
    });

    it("không approve ERC20 → revert (ERC20InsufficientAllowance)", async () => {
      const { vault, user1, usdtAddr } = await deploy();
      // Không gọi approve
      await assertReverts(
        vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1),
        "ERC20InsufficientAllowance",
      );
    });

    it("vault đang paused → EnforcedPause", async () => {
      const { vault, usdt, user1, admin, vaultAddr, usdtAddr } = await deploy();
      await (await usdt.connect(user1).approve(vaultAddr, DEPOSIT_AMOUNT)).wait();
      await (await vault.connect(admin).pause()).wait();
      await assertReverts(
        vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1),
        "EnforcedPause",
      );
    });

    it("gửi native ETH vào vault → revert (không có receive())", async () => {
      const { vault, user1 } = await deploy();
      await assertReverts(
        user1.sendTransaction({ to: await vault.getAddress(), value: parseEther("1") }),
        "",
      );
    });
  });

  // ─── Reentrancy protection ──────────────────────────────────────────────────
  describe("Reentrancy protection", () => {
    it("nonReentrant: sequential deposits với REFs khác nhau đều thành công", async () => {
      // Standard ERC20 không có reentrancy callback → test verify contract không bị stuck
      const { vault, usdt, user1, vaultAddr, usdtAddr } = await deploy();
      await (await usdt.connect(user1).approve(vaultAddr, DEPOSIT_AMOUNT * 2n)).wait();
      await (await vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1)).wait();
      await (await vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_2)).wait();
      expect(await usdt.balanceOf(vaultAddr)).to.equal(DEPOSIT_AMOUNT * 2n);
    });
  });

  // ─── recoverERC20() ─────────────────────────────────────────────────────────
  describe("recoverERC20()", () => {
    async function deployWithStray() {
      const base = await deploy();
      const { admin, vault } = base;

      const { token: strayToken } = await deployMockERC20Fixture({
        name: "Stray Token",
        symbol: "STR",
        decimals: 18,
        admin,
        // Mint trực tiếp vào vault (giả lập token bị gửi nhầm)
        mints: [{ to: await vault.getAddress(), amount: parseEther("100") }],
      });

      return { ...base, strayToken };
    }

    it("admin recover stray token (unsupported) → thành công", async () => {
      const { vault, admin, strayToken } = await deployWithStray();
      const amount     = parseEther("100");
      const strayAddr  = await strayToken.getAddress();
      await (await vault.connect(admin).recoverERC20(strayAddr, admin.address, amount)).wait();
      expect(await strayToken.balanceOf(admin.address)).to.equal(amount);
      expect(await strayToken.balanceOf(await vault.getAddress())).to.equal(0n);
    });

    it("emit ERC20Recovered(token, to, amount)", async () => {
      const { vault, admin, strayToken } = await deployWithStray();
      const amount    = parseEther("100");
      const strayAddr = await strayToken.getAddress();
      const receipt   = await (await vault.connect(admin).recoverERC20(strayAddr, admin.address, amount)).wait();
      assertEmitted(receipt, vault, "ERC20Recovered", [strayAddr, admin.address, amount]);
    });

    it("recover supported token → CannotRecoverSupportedToken", async () => {
      const { vault, admin, usdtAddr } = await deploy();
      await assertReverts(
        vault.connect(admin).recoverERC20(usdtAddr, admin.address, 1n),
        "CannotRecoverSupportedToken",
      );
    });

    it("recover to address(0) → ZeroAddress", async () => {
      const { vault, admin, strayToken } = await deployWithStray();
      await assertReverts(
        vault.connect(admin).recoverERC20(await strayToken.getAddress(), ZeroAddress, 1n),
        "ZeroAddress",
      );
    });

    it("non-admin recover → AccessControlUnauthorizedAccount", async () => {
      const { vault, attacker, strayToken } = await deployWithStray();
      await assertReverts(
        vault.connect(attacker).recoverERC20(await strayToken.getAddress(), attacker.address, 1n),
        "AccessControlUnauthorizedAccount",
      );
    });

    it("setSupportedToken(false) trước → recover thành công", async () => {
      const { vault, usdt, admin, usdtAddr } = await deploy();
      // Mint trực tiếp vào vault
      await (await usdt.connect(admin).mint(await vault.getAddress(), 1_000n)).wait();
      // Unsupport trước
      await (await vault.connect(admin).setSupportedToken(usdtAddr, false)).wait();
      // Giờ recover được
      await (await vault.connect(admin).recoverERC20(usdtAddr, admin.address, 1_000n)).wait();
      expect(await usdt.balanceOf(admin.address)).to.equal(1_000n);
    });
  });

  // ─── Admin permissions ──────────────────────────────────────────────────────
  describe("Admin permissions", () => {
    it("non-admin setSupportedToken → revert", async () => {
      const { vault, attacker, usdtAddr } = await deploy();
      await assertReverts(
        vault.connect(attacker).setSupportedToken(usdtAddr, false),
        "AccessControlUnauthorizedAccount",
      );
    });

    it("non-admin pause → revert", async () => {
      const { vault, attacker } = await deploy();
      await assertReverts(vault.connect(attacker).pause(), "AccessControlUnauthorizedAccount");
    });

    it("admin pause → deposit revert, unpause → deposit OK", async () => {
      const { vault, usdt, user1, admin, vaultAddr, usdtAddr } = await deploy();
      await (await vault.connect(admin).pause()).wait();
      await (await usdt.connect(user1).approve(vaultAddr, DEPOSIT_AMOUNT)).wait();
      await assertReverts(
        vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1),
        "EnforcedPause",
      );
      await (await vault.connect(admin).unpause()).wait();
      await (await vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1)).wait();
      expect(await usdt.balanceOf(vaultAddr)).to.equal(DEPOSIT_AMOUNT);
    });

    it("setSupportedToken emits TokenSupportUpdated", async () => {
      const { vault, admin, usdtAddr } = await deploy();
      const receipt = await (await vault.connect(admin).setSupportedToken(usdtAddr, false)).wait();
      assertEmitted(receipt, vault, "TokenSupportUpdated", [usdtAddr, false]);
    });

    it("constructor(address(0)) → ZeroAddress", async () => {
      const Vault = await getFactory("ExchangeVault");
      await assertReverts(Vault.deploy(ZeroAddress), "ZeroAddress");
    });

    it("setSupportedToken(address(0)) → ZeroAddress", async () => {
      const { vault, admin } = await deploy();
      await assertReverts(
        vault.connect(admin).setSupportedToken(ZeroAddress, true),
        "ZeroAddress",
      );
    });
  });

  // ─── withdraw() (RELAYER_ROLE) ─────────────────────────────────────────────
  describe("withdraw() — RELAYER_ROLE", () => {
    const WITHDRAW_ID_1 = encodeBytes32String("withdraw-001");

    it("relayer rút tiền on-chain thành công và emit Withdrawn", async () => {
      const { vault, usdt, user1, user2, vaultAddr, usdtAddr } = await deploy();
      await (await usdt.connect(user1).approve(vaultAddr, DEPOSIT_AMOUNT)).wait();
      await (await vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1)).wait();

      const withdrawAmt = parseUnits("200", 6);
      const beforeUser2 = await usdt.balanceOf(user2.address);
      const receipt = await (
        await vault.withdraw(usdtAddr, user2.address, withdrawAmt, WITHDRAW_ID_1)
      ).wait();

      assertEmitted(receipt, vault, "Withdrawn", [
        WITHDRAW_ID_1,
        user2.address,
        usdtAddr,
        withdrawAmt,
      ]);
      expect(await usdt.balanceOf(user2.address)).to.equal(beforeUser2 + withdrawAmt);
      expect(await usdt.balanceOf(vaultAddr)).to.equal(DEPOSIT_AMOUNT - withdrawAmt);
    });

    it("replay cùng withdrawalId → WithdrawalAlreadyProcessed", async () => {
      const { vault, usdt, user1, user2, vaultAddr, usdtAddr } = await deploy();
      await (await usdt.connect(user1).approve(vaultAddr, DEPOSIT_AMOUNT)).wait();
      await (await vault.connect(user1).deposit(usdtAddr, DEPOSIT_AMOUNT, REF_1)).wait();

      await (await vault.withdraw(usdtAddr, user2.address, 100n, WITHDRAW_ID_1)).wait();
      await assertReverts(
        vault.withdraw(usdtAddr, user2.address, 100n, WITHDRAW_ID_1),
        "WithdrawalAlreadyProcessed",
      );
    });

    it("non-relayer gọi withdraw → AccessControlUnauthorizedAccount", async () => {
      const { vault, attacker, user2, usdtAddr } = await deploy();
      await assertReverts(
        vault.connect(attacker).withdraw(usdtAddr, user2.address, 100n, WITHDRAW_ID_1),
        "AccessControlUnauthorizedAccount",
      );
    });

    it("vượt số dư Vault → InsufficientVaultBalance", async () => {
      const { vault, user2, usdtAddr } = await deploy();
      await assertReverts(
        vault.withdraw(usdtAddr, user2.address, 100n, WITHDRAW_ID_1),
        "InsufficientVaultBalance",
      );
    });
  });
});
