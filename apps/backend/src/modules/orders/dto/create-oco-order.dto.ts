import {
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';
import { OrderSide, TimeInForce } from '../../../generated/prisma';
import { POSITIVE_DECIMAL_REGEX } from '../../../common';

export class CreateOcoOrderDto {
  @IsString()
  @IsNotEmpty()
  symbol!: string;

  @IsEnum(OrderSide)
  side!: OrderSide;

  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'Quantity must be a valid positive decimal string',
  })
  quantity!: string;

  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'Limit price must be a valid positive decimal string',
  })
  limitPrice!: string;

  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'Stop price must be a valid positive decimal string',
  })
  stopPrice!: string;

  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'Stop limit price must be a valid positive decimal string',
  })
  stopLimitPrice!: string;

  @IsOptional()
  @IsIn([TimeInForce.GTC, TimeInForce.POST_ONLY])
  timeInForce?: TimeInForce;
}
