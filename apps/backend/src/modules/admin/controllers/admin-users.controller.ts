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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  CursorPaginationQueryDto,
  Roles,
  RolesGuard,
  type AuthenticatedUser,
} from '../../../common';
import { UserRole } from '../../../generated/prisma';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AdminUsersService } from '../services/admin-users.service';
import { LockUserDto } from '../dto/lock-user.dto';

@ApiTags('Admin Users')
@ApiBearerAuth('bearer')
@Controller('admin/users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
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
    @Body() dto?: LockUserDto,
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
