import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const DECIMAL_STR_REGEX = /^\d+(\.\d+)?$/;
const EVM_ADDR_REGEX = /^0x[a-fA-F0-9]{40}$/;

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
  @Matches(EVM_ADDR_REGEX, {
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
  @Matches(DECIMAL_STR_REGEX, { message: 'withdrawalFee must be >= 0 decimal' })
  withdrawalFee?: string;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_STR_REGEX, { message: 'minWithdrawal must be >= 0 decimal' })
  minWithdrawal?: string;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_STR_REGEX, {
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
  @Matches(EVM_ADDR_REGEX, {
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
  @Matches(DECIMAL_STR_REGEX, { message: 'withdrawalFee must be >= 0 decimal' })
  withdrawalFee?: string;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_STR_REGEX, { message: 'minWithdrawal must be >= 0 decimal' })
  minWithdrawal?: string;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_STR_REGEX, {
    message: 'dailyWithdrawalLimit must be >= 0 decimal',
  })
  dailyWithdrawalLimit?: string | null;
}
