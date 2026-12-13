import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class ApiResponse<T> {
  @ApiProperty({ type: 'object', additionalProperties: true })
  data!: T;
  requestId!: string; //uuidv7
}

export class PaginatedResponseDto<T> {
  @ApiProperty({ type: 'array', items: { type: 'object' } })
  items!: T[];
  nextCursor!: string | null;
  hasMore!: boolean;
}

export class CursorPaginationQueryDto {
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @IsString()
  @IsOptional()
  cursor?: string;
}
