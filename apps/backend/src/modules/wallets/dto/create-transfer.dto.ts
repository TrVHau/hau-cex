import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { POSITIVE_DECIMAL_REGEX, TOTP_CODE_REGEX } from '../../../common';

export class CreateTransferDto {
  @IsString()
  @IsNotEmpty()
  assetSymbol!: string;

  @IsEmail()
  recipientEmail!: string;

  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'amount must be a positive decimal string',
  })
  amount!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;

  @IsOptional()
  @IsString()
  @Matches(TOTP_CODE_REGEX, { message: 'totpCode must be exactly 6 digits' })
  totpCode?: string;
}
