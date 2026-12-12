import {
  formatWithdrawalBase,
  type WithdrawalWithUserAndAsset,
} from '../../wallets/helpers';
import { AdminWithdrawalItem } from '../types';

/** Maps a Withdrawal record with user email & asset symbol into AdminWithdrawalItem. */
export function toAdminWithdrawalItem(
  w: WithdrawalWithUserAndAsset,
): AdminWithdrawalItem {
  return {
    ...formatWithdrawalBase(w),
    userId: w.userId,
    userEmail: w.user.email,
    approvedAt: w.approvedAt?.toISOString() ?? null,
  };
}
