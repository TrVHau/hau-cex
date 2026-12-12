import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Auth2faController } from './controllers/auth-2fa.controller';
import { AuthApiKeysController } from './controllers/auth-api-keys.controller';
import { AuthSessionsController } from './controllers/auth-sessions.controller';
import { AuthSettingsController } from './controllers/auth-settings.controller';
import { AuthController } from './controllers/auth.controller';
import { Auth2faService } from './services/auth-2fa.service';
import { AuthApiKeysService } from './services/auth-api-keys.service';
import { AuthSessionsService } from './services/auth-sessions.service';
import { AuthSettingsService } from './services/auth-settings.service';
import { AuthTokenService } from './services/auth-token.service';
import { AuthService } from './services/auth.service';
import { SessionSecurityService } from './services/session-security.service';
import { JwtAccessStrategy } from './strategies/jwt-access.strategy';

@Module({
  imports: [PassportModule, JwtModule.register({})],
  controllers: [
    AuthController,
    AuthSessionsController,
    Auth2faController,
    AuthSettingsController,
    AuthApiKeysController,
  ],
  providers: [
    AuthService,
    AuthTokenService,
    AuthSessionsService,
    Auth2faService,
    AuthSettingsService,
    AuthApiKeysService,
    SessionSecurityService,
    JwtAccessStrategy,
  ],
  exports: [
    AuthService,
    AuthTokenService,
    Auth2faService,
    AuthApiKeysService,
    SessionSecurityService,
    JwtModule,
  ],
})
export class AuthModule {}
