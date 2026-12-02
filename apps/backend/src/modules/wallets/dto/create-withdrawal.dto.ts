import {
  IsEthereumAddress,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';
import { POSITIVE_DECIMAL_REGEX, TOTP_CODE_REGEX } from '../../../common';

export class CreateWithdrawalDto {
  @IsString()
  @IsNotEmpty()
  assetSymbol!: string;

  @IsString()
  @IsEthereumAddress({
    message: 'toAddress must be a valid 0x EVM address',
  })
  toAddress!: string;

  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'amount must be a positive decimal string',
  })
  amount!: string;

  @IsOptional()
  @IsString()
  @Matches(TOTP_CODE_REGEX, { message: 'totpCode must be exactly 6 digits' })
  totpCode?: string;
}
