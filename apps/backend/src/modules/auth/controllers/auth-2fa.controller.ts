import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  RateLimit,
  type AuthenticatedUser,
} from '../../../common';
import { Auth2faService } from '../services/auth-2fa.service';
import { Disable2faDto, Verify2faDto } from '../dto/two-factor.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';

@ApiTags('Auth 2FA')
@ApiBearerAuth('bearer')
@Controller('auth/2fa')
@UseGuards(JwtAuthGuard)
export class Auth2faController {
  constructor(private readonly twoFactorService: Auth2faService) {}

  @Post('setup')
  @ApiOperation({ summary: 'Generate TOTP secret & QR URI for 2FA setup' })
  setup2fa(@CurrentUser() user: AuthenticatedUser) {
    return this.twoFactorService.setup2fa(user.userId);
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ limit: 10, windowSeconds: 60, keyBy: 'user' })
  @ApiOperation({ summary: 'Verify TOTP token and enable 2FA' })
  verify2fa(@CurrentUser() user: AuthenticatedUser, @Body() dto: Verify2faDto) {
    return this.twoFactorService.verify2fa(user.userId, dto.code);
  }

  @Post('disable')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ limit: 10, windowSeconds: 60, keyBy: 'user' })
  @ApiOperation({ summary: 'Disable 2FA with password and TOTP check' })
  disable2fa(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: Disable2faDto,
  ) {
    return this.twoFactorService.disable2fa(user.userId, dto, user.sessionId);
  }
}
