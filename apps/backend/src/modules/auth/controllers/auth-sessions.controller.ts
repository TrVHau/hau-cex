import {
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthenticatedUser } from '../../../common';
import { AuthSessionsService } from '../services/auth-sessions.service';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';

@ApiTags('Auth Sessions')
@ApiBearerAuth('bearer')
@Controller('auth/sessions')
@UseGuards(JwtAuthGuard)
export class AuthSessionsController {
  constructor(private readonly sessionsService: AuthSessionsService) {}

  @Get()
  @ApiOperation({ summary: 'List active login sessions' })
  getActiveSessions(@CurrentUser() user: AuthenticatedUser) {
    return this.sessionsService.getActiveSessions(user.userId, user.sessionId);
  }

  @Delete()
  @ApiOperation({ summary: 'Revoke all sessions except the current one' })
  revokeAllOtherSessions(@CurrentUser() user: AuthenticatedUser) {
    return this.sessionsService.revokeAllOtherSessions(
      user.userId,
      user.sessionId,
    );
  }

  @Delete(':sessionId')
  @ApiOperation({ summary: 'Revoke a specific session' })
  revokeSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ) {
    return this.sessionsService.revokeSession(user.userId, sessionId);
  }
}
