import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEthereumAddress,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { POSITIVE_DECIMAL_REGEX } from '../../../common';

export class CreateAssetDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  @Transform(({ value }: { value: string }) => value?.trim().toUpperCase())
  symbol!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Transform(({ value }: { value: string }) => value?.trim())
  name!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(18)
  decimals?: number;

  @IsOptional()
  @IsString()
  @IsEthereumAddress({
    message: 'contractAddress must be a valid 0x EVM address',
  })
  contractAddress?: string | null;

  @IsOptional()
  @IsBoolean()
  depositEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  tradingEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  withdrawalEnabled?: boolean;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'withdrawalFee must be >= 0 decimal',
  })
  withdrawalFee?: string;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'minWithdrawal must be >= 0 decimal',
  })
  minWithdrawal?: string;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'dailyWithdrawalLimit must be >= 0 decimal',
  })
  dailyWithdrawalLimit?: string | null;
}

export class UpdateAssetDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Transform(({ value }: { value: string }) => value?.trim())
  name?: string;

  @IsOptional()
  @IsString()
  @IsEthereumAddress({
    message: 'contractAddress must be a valid 0x EVM address',
  })
  contractAddress?: string | null;

  @IsOptional()
  @IsBoolean()
  depositEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  tradingEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  withdrawalEnabled?: boolean;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'withdrawalFee must be >= 0 decimal',
  })
  withdrawalFee?: string;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'minWithdrawal must be >= 0 decimal',
  })
  minWithdrawal?: string;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'dailyWithdrawalLimit must be >= 0 decimal',
  })
  dailyWithdrawalLimit?: string | null;
}
