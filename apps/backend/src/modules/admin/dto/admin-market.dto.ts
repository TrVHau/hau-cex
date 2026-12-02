import { Transform } from 'class-transformer';
import {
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

export class CreateMarketDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  @Transform(({ value }: { value: string }) => value?.trim().toUpperCase())
  baseAssetSymbol!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  @Transform(({ value }: { value: string }) => value?.trim().toUpperCase())
  quoteAssetSymbol!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(18)
  pricePrecision?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(18)
  quantityPrecision?: number;

  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, { message: 'tickSize must be > 0 decimal' })
  tickSize!: string;

  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, { message: 'stepSize must be > 0 decimal' })
  stepSize!: string;

  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'minQuantity must be > 0 decimal',
  })
  minQuantity!: string;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'minNotional must be >= 0 decimal',
  })
  minNotional?: string;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'makerFeeRate must be >= 0 decimal',
  })
  makerFeeRate?: string;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'takerFeeRate must be >= 0 decimal',
  })
  takerFeeRate?: string;
}

export class UpdateMarketDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(18)
  pricePrecision?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(18)
  quantityPrecision?: number;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'minQuantity must be > 0 decimal',
  })
  minQuantity?: string;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'minNotional must be >= 0 decimal',
  })
  minNotional?: string;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'makerFeeRate must be >= 0 decimal',
  })
  makerFeeRate?: string;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'takerFeeRate must be >= 0 decimal',
  })
  takerFeeRate?: string;
}
