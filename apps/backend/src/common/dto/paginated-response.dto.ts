import { ApiProperty } from '@nestjs/swagger';

export class PaginatedResponseDto<T> {
  @ApiProperty({ type: 'array', items: { type: 'object' } })
  items!: T[];
  nextCursor!: string | null;
  hasMore!: boolean;
}
