import { ApiProperty } from '@nestjs/swagger';

export class ApiResponse<T> {
  @ApiProperty({ type: 'object', additionalProperties: true })
  data!: T;
  requestId!: string; //uuidv7
}
