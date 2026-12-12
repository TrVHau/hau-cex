import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import * as bcrypt from 'bcrypt';
import { NotificationType } from '../../../generated/prisma';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { AuthSettingsService } from './auth-settings.service';
import { SessionSecurityService } from './session-security.service';
import { Disable2faDto } from '../dto/two-factor.dto';
import {
  buildOtpAuthUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateBase32Secret,
  verifyTotpCodeWithStep,
} from '../helpers/totp.helper';

const TOTP_REPLAY_TTL_SEC = 90;

@Injectable()
export class Auth2faService {
  private readonly logger = new Logger(Auth2faService.name);
  private readonly encryptionKey: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: AuthSettingsService,
    private readonly sessionSecurity: SessionSecurityService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    config: ConfigService,
  ) {
    this.encryptionKey =
      config.get<string>('TOTP_ENCRYPTION_KEY') ||
      config.getOrThrow<string>('JWT_ACCESS_SECRET');
  }

  async setup2fa(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, email: true, twoFactorEnabled: true },
    });

    if (user.twoFactorEnabled) {
      throw new ConflictException(
        '2FA is already enabled. Disable it first before generating a new secret.',
      );
    }

    const secret = generateBase32Secret();
    const encryptedSecret = encryptTotpSecret(secret, this.encryptionKey);
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorSecret: encryptedSecret },
    });

    return {
      secret,
      otpauthUrl: buildOtpAuthUri(secret, user.email),
    };
  }

  async verify2fa(userId: string, code: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, twoFactorEnabled: true, twoFactorSecret: true },
    });

    if (!user.twoFactorSecret) {
      throw new UnprocessableEntityException(
        'Please initialize 2FA setup first',
      );
    }

    await this.verifyUserTotpOrThrow(userId, user.twoFactorSecret, code);

    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorEnabled: true },
    });

    await this.settingsService.recordNotification(
      userId,
      NotificationType.SECURITY,
      'Đã bật xác thực 2 bước (2FA)',
      'Google Authenticator TOTP đã được kích hoạt để bảo vệ tài khoản của bạn.',
    );

    return { twoFactorEnabled: true };
  }

  async disable2fa(
    userId: string,
    dto: Disable2faDto,
    currentSessionId?: string,
  ) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });

    if (!user.twoFactorEnabled || !user.twoFactorSecret) {
      throw new UnprocessableEntityException('2FA is not currently enabled');
    }

    const passwordOk = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordOk) {
      throw new UnauthorizedException('Invalid password');
    }

    await this.verifyUserTotpOrThrow(userId, user.twoFactorSecret, dto.code);

    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorEnabled: false, twoFactorSecret: null },
    });

    await this.sessionSecurity.revokeOtherUserSessions(
      userId,
      currentSessionId,
    );

    await this.settingsService.recordNotification(
      userId,
      NotificationType.SECURITY,
      'Đã tắt xác thực 2 bước (2FA)',
      'Tài khoản của bạn đã tắt bảo mật 2FA TOTP và thu hồi các phiên đăng nhập khác.',
    );

    return { twoFactorEnabled: false };
  }

  async assertUser2faIfEnabled(
    userId: string,
    totpCode?: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { twoFactorEnabled: true, twoFactorSecret: true },
    });

    await this.verifyEnabled2faChallenge(
      {
        id: userId,
        twoFactorEnabled: user.twoFactorEnabled,
        twoFactorSecret: user.twoFactorSecret,
      },
      totpCode,
    );
  }

  async verifyEnabled2faChallenge(
    user: {
      id: string;
      twoFactorEnabled: boolean;
      twoFactorSecret: string | null;
    },
    totpCode?: string,
  ): Promise<void> {
    if (!user.twoFactorEnabled) return;

    if (!user.twoFactorSecret) {
      throw new ForbiddenException('2FA configuration is invalid');
    }
    if (!totpCode?.trim()) {
      throw new UnauthorizedException({
        code: 'TWO_FACTOR_REQUIRED',
        message: 'Two-factor authentication code is required',
      });
    }

    await this.verifyUserTotpOrThrow(user.id, user.twoFactorSecret, totpCode);
  }

  async verifyUserTotpOrThrow(
    userId: string,
    storedSecret: string,
    code: string,
  ): Promise<void> {
    let plainSecret: string;
    try {
      plainSecret = decryptTotpSecret(storedSecret, this.encryptionKey);
    } catch {
      throw new ForbiddenException('2FA configuration is invalid');
    }

    const { valid, matchedStep } = verifyTotpCodeWithStep(plainSecret, code);
    if (!valid || matchedStep === null) {
      throw new UnauthorizedException({
        code: 'INVALID_2FA_CODE',
        message: 'Invalid 2FA verification code',
      });
    }

    try {
      const replayKey = `auth:totp:used:${userId}:${matchedStep}`;
      const acquired = await this.redis.set(
        replayKey,
        '1',
        'EX',
        TOTP_REPLAY_TTL_SEC,
        'NX',
      );
      if (acquired !== 'OK') {
        throw new UnauthorizedException({
          code: 'INVALID_2FA_CODE',
          message:
            '2FA code has already been used; please wait for the next code',
        });
      }
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      this.logger.warn('Redis TOTP replay check skipped due to error', err);
    }
  }
}
