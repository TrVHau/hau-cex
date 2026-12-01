import { IsOptional, IsString, Matches } from 'class-validator';

export class AmendOrderDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d+)?$/, {
    message: 'Price must be a valid positive decimal string',
  })
  price?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d+)?$/, {
    message: 'Quantity must be a valid positive decimal string',
  })
  quantity?: string;
}
