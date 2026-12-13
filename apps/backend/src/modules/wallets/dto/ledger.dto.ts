import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString } from 'class-validator';
import {
  CursorPaginationQueryDto,
  PaginatedResponseDto,
  ReferenceType,
} from '../../../common';
import { LedgerBalanceType, LedgerEntryType } from '../../../generated/prisma';

export class LedgerItemDto {
  id!: string;
  entryType!: LedgerEntryType;
  balanceType!: string;
  amount!: string;
  beforeBalance!: string;
  afterBalance!: string;
  assetSymbol!: string;
  referenceType!: ReferenceType;
  referenceId!: string;
  operationId!: string;
  createdAt!: string;
}

export class LedgerPageDto extends PaginatedResponseDto<LedgerItemDto> {
  @ApiProperty({ type: () => [LedgerItemDto] })
  declare items: LedgerItemDto[];
}

export class LedgerQueryDto extends CursorPaginationQueryDto {
  @IsString()
  @IsOptional()
  asset?: string;

  @IsString()
  @IsOptional()
  assetSymbol?: string;

  @IsEnum(LedgerEntryType)
  @IsOptional()
  entryType?: LedgerEntryType;

  @IsEnum(LedgerBalanceType)
  @IsOptional()
  balanceType?: LedgerBalanceType;
}
