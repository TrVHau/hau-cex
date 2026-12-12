import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthenticatedUser } from '../../../common';
import { AuthSettingsService } from '../services/auth-settings.service';
import { UpdatePreferencesDto } from '../dto/preferences.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';

@ApiTags('Auth Settings')
@ApiBearerAuth('bearer')
@Controller('auth')
@UseGuards(JwtAuthGuard)
export class AuthSettingsController {
  constructor(private readonly settingsService: AuthSettingsService) {}

  @Get('preferences')
  @ApiOperation({ summary: 'Get user UI/trading preferences' })
  getPreferences(@CurrentUser() user: AuthenticatedUser) {
    return this.settingsService.getPreferences(user.userId);
  }

  @Patch('preferences')
  @ApiOperation({ summary: 'Update user UI/trading preferences' })
  updatePreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdatePreferencesDto,
  ) {
    return this.settingsService.updatePreferences(user.userId, dto);
  }

  @Get('notifications')
  @ApiOperation({ summary: 'List user notifications' })
  getNotifications(@CurrentUser() user: AuthenticatedUser) {
    return this.settingsService.getNotifications(user.userId);
  }

  @Post('notifications/read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark all notifications as read' })
  markAllNotificationsRead(@CurrentUser() user: AuthenticatedUser) {
    return this.settingsService.markAllNotificationsRead(user.userId);
  }

  @Patch('notifications/:id/read')
  @ApiOperation({ summary: 'Mark one notification as read' })
  markNotificationRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.settingsService.markNotificationRead(user.userId, id);
  }
}
