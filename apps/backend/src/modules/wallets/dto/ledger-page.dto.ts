import { ApiProperty } from '@nestjs/swagger';
import { PaginatedResponseDto } from '../../../common';
import { LedgerItemDto } from './ledger-item.dto';

export class LedgerPageDto extends PaginatedResponseDto<LedgerItemDto> {
  @ApiProperty({ type: () => [LedgerItemDto] })
  declare items: LedgerItemDto[];
}
