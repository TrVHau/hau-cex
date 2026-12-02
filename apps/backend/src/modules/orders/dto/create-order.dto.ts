import {
  IsString,
  IsNotEmpty,
  IsEnum,
  IsOptional,
  Matches,
  ValidateIf,
} from 'class-validator';
import { OrderSide, TimeInForce } from '../../../generated/prisma';
import { OrderType } from '../../../common';

export class CreateOrderDto {
  @IsString()
  @IsNotEmpty()
  symbol!: string;

  @IsEnum(OrderSide)
  side!: OrderSide;

  @IsEnum(OrderType)
  type!: OrderType;

  @IsOptional()
  @IsEnum(TimeInForce)
  timeInForce?: TimeInForce;

  @ValidateIf(
    (o: CreateOrderDto) =>
      o.type === OrderType.LIMIT ||
      o.type === OrderType.STOP_LIMIT ||
      (o.price !== undefined && o.price !== ''),
  )
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d+)?$/, {
    message: 'Price must be a valid positive decimal string',
  })
  price?: string;

  @ValidateIf(
    (o: CreateOrderDto) =>
      o.type === OrderType.STOP_LIMIT ||
      (o.stopPrice !== undefined && o.stopPrice !== ''),
  )
  @IsString()
  @Matches(/^\d+(\.\d+)?$/, {
    message: 'Stop price must be a valid positive decimal string',
  })
  stopPrice?: string;

  @ValidateIf(
    (o: CreateOrderDto) =>
      o.type === OrderType.LIMIT ||
      o.type === OrderType.STOP_LIMIT ||
      o.side !== OrderSide.BUY ||
      o.quoteAmount === undefined ||
      o.quoteAmount === '' ||
      (o.quantity !== undefined && o.quantity !== ''),
  )
  @IsString()
  @Matches(/^\d+(\.\d+)?$/, {
    message: 'Quantity must be a valid positive decimal string',
  })
  quantity?: string;

  @ValidateIf(
    (o: CreateOrderDto) => o.quoteAmount !== undefined && o.quoteAmount !== '',
  )
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d+)?$/, {
    message: 'Quote amount must be a valid positive decimal string',
  })
  quoteAmount?: string;

  @ValidateIf(
    (o: CreateOrderDto) =>
      o.type === OrderType.TRAILING_STOP ||
      (o.callbackRate !== undefined && o.callbackRate !== ''),
  )
  @IsString()
  @Matches(/^\d+(\.\d{1,4})?$/, {
    message: 'Callback rate must be a positive percentage (e.g. 1.5)',
  })
  callbackRate?: string;

  @ValidateIf(
    (o: CreateOrderDto) =>
      o.activationPrice !== undefined && o.activationPrice !== '',
  )
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d+)?$/, {
    message: 'Activation price must be a valid positive decimal string',
  })
  activationPrice?: string;
}
