import { IsOptional, IsString, Matches } from 'class-validator';
import { POSITIVE_DECIMAL_REGEX } from '../../../common';

export class AmendOrderDto {
  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'Price must be a valid positive decimal string',
  })
  price?: string;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_DECIMAL_REGEX, {
    message: 'Quantity must be a valid positive decimal string',
  })
  quantity?: string;
}
