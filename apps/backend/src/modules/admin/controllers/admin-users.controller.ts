import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  CursorPaginationQueryDto,
  type AuthenticatedUser,
} from '../../../common';
import { AdminAuth } from '../admin-auth.decorator';
import { AdminUsersService } from '../services/admin-users.service';
import { OptionalReasonDto } from '../dto/process-withdrawal.dto';

@ApiTags('Admin Users')
@AdminAuth()
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly adminUsersService: AdminUsersService) {}

  @Get()
  listUsers(@Query() query: CursorPaginationQueryDto) {
    return this.adminUsersService.listUsers(query.cursor, query.limit);
  }

  @Post(':userId/lock')
  @HttpCode(HttpStatus.OK)
  lockUser(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto?: OptionalReasonDto,
  ) {
    return this.adminUsersService.lockUser(userId, dto?.reason, user.userId);
  }

  @Post(':userId/unlock')
  @HttpCode(HttpStatus.OK)
  unlockUser(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminUsersService.unlockUser(userId, user.userId);
  }
}
