import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import { NotificationType, UserStatus } from '../../generated/prisma';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  JwtRefreshPayload,
  UserInfo,
  GeneratedTokens,
  TokensResponse,
} from './types';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { RegisterDto } from './dto/register.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { AuthSettingsService } from './auth-settings.service';
import { Auth2faService } from './auth-2fa.service';
import { SessionSecurityService } from './session-security.service';
import ms, { type StringValue } from 'ms';
import { v7 as uuidv7 } from 'uuid';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly accessTokenExpiresIn: StringValue;
  private readonly refreshTokenExpiresIn: StringValue;
  private readonly bcryptSaltRounds: number;
  private readonly jwtAccessSecret: string;
  private readonly jwtRefreshSecret: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly settingsService: AuthSettingsService,
    private readonly sessionSecurity: SessionSecurityService,
    private readonly auth2faService: Auth2faService,
  ) {
    this.accessTokenExpiresIn = this.config.getOrThrow<StringValue>(
      'JWT_ACCESS_EXPIRES_IN',
    );
    this.refreshTokenExpiresIn = this.config.getOrThrow<StringValue>(
      'JWT_REFRESH_EXPIRES_IN',
    );
    this.bcryptSaltRounds = Number(
      this.config.getOrThrow<string>('BCRYPT_SALT_ROUNDS'),
    );
    this.jwtAccessSecret = this.config.getOrThrow<string>('JWT_ACCESS_SECRET');
    this.jwtRefreshSecret =
      this.config.getOrThrow<string>('JWT_REFRESH_SECRET');

    const isProd = this.config.get<string>('NODE_ENV') === 'production';
    if (
      this.jwtAccessSecret === this.jwtRefreshSecret ||
      this.jwtAccessSecret === 'change-me' ||
      this.jwtRefreshSecret === 'change-me'
    ) {
      const msg =
        'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct and non-default values';
      if (isProd) {
        throw new Error(msg);
      }
      this.logger.warn(msg);
    }
  }

  async register(dto: RegisterDto): Promise<TokensResponse> {
    if (dto.password !== dto.confirmPassword) {
      throw new UnprocessableEntityException('Passwords do not match');
    }
    const email = dto.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({
      where: { email },
    });
    if (existing) {
      throw new ConflictException('Email already exists');
    }

    const passwordHash = await bcrypt.hash(dto.password, this.bcryptSaltRounds);
    const user = await this.prisma.user.create({
      data: { email, passwordHash, fullName: dto.fullName ?? null },
      select: {
        id: true,
        email: true,
        role: true,
        fullName: true,
        twoFactorEnabled: true,
      },
    });

    return this._createSessionAndIssueTokens(user);
  }

  async login(dto: LoginDto): Promise<TokensResponse> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    // Không phân biệt lỗi email/password để tránh user enumeration
    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.status === UserStatus.LOCKED) {
      throw new ForbiddenException('Account has been locked');
    }

    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.twoFactorEnabled) {
      if (!user.twoFactorSecret) {
        throw new ForbiddenException('2FA configuration is invalid');
      }
      if (!dto.totpCode?.trim()) {
        throw new UnauthorizedException({
          code: 'TWO_FACTOR_REQUIRED',
          message: 'Two-factor authentication code is required',
        });
      }
      await this.auth2faService.verifyUserTotpOrThrow(
        user.id,
        user.twoFactorSecret,
        dto.totpCode,
      );
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return this._createSessionAndIssueTokens({
      id: user.id,
      email: user.email,
      role: user.role,
      fullName: user.fullName,
      twoFactorEnabled: user.twoFactorEnabled,
    });
  }

  async refresh(dto: RefreshDto): Promise<TokensResponse> {
    let payload: JwtRefreshPayload;
    try {
      payload = this.jwtService.verify<JwtRefreshPayload>(dto.refreshToken, {
        secret: this.jwtRefreshSecret,
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (payload.type !== 'refresh') {
      throw new UnauthorizedException('Invalid refresh token type');
    }

    const session = await this.prisma.session.findUnique({
      where: { id: payload.sessionId },
    });
    if (!session) throw new UnauthorizedException('Session not found');
    if (session.revokedAt)
      throw new UnauthorizedException('Session has been revoked');
    if (session.expiresAt < new Date())
      throw new UnauthorizedException('Session expired');

    const isTokenValid = await this.verifyRefreshToken(
      dto.refreshToken,
      session.refreshTokenHash,
    );
    // thu hồi session nếu refresh token không hợp lệ (Refresh Token Rotation)
    if (!isTokenValid) {
      await this.prisma.session.update({
        where: { id: session.id },
        data: { revokedAt: new Date() },
      });
      await this.sessionSecurity.markSessionRevoked(session.id);
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        role: true,
        fullName: true,
        status: true,
        twoFactorEnabled: true,
      },
    });
    if (user.status === UserStatus.LOCKED) {
      throw new ForbiddenException('Account has been locked');
    }

    const tokens = await this._generateTokens(user);

    await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (revoked.count !== 1) {
        throw new UnauthorizedException('Session has been revoked');
      }

      await tx.session.create({
        data: {
          id: tokens.sessionId,
          userId: user.id,
          refreshTokenHash: tokens.refreshTokenHash,
          expiresAt: tokens.expiresAt,
        },
      });
    });

    await this.sessionSecurity.markSessionRevoked(session.id);

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        fullName: user.fullName,
        twoFactorEnabled: user.twoFactorEnabled,
      },
    };
  }

  async logout(sessionId: string): Promise<{ message: string }> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.sessionSecurity.markSessionRevoked(sessionId);
    return { message: 'Logged out successfully' };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        status: true,
        twoFactorEnabled: true,
        createdAt: true,
        lastLoginAt: true,
      },
    });
    return {
      userId: user.id,
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      status: user.status,
      twoFactorEnabled: user.twoFactorEnabled,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
    };
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    currentSessionId?: string,
  ): Promise<{ message: string }> {
    if (dto.confirmPassword && dto.newPassword !== dto.confirmPassword) {
      throw new UnprocessableEntityException('New passwords do not match');
    }

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });

    const isCurrentValid = await bcrypt.compare(
      dto.currentPassword,
      user.passwordHash,
    );
    if (!isCurrentValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    if (dto.currentPassword === dto.newPassword) {
      throw new UnprocessableEntityException(
        'New password must be different from current password',
      );
    }

    const passwordHash = await bcrypt.hash(
      dto.newPassword,
      this.bcryptSaltRounds,
    );

    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });

    await this.sessionSecurity.revokeOtherUserSessions(
      userId,
      currentSessionId,
    );

    await this.settingsService.recordNotification(
      userId,
      NotificationType.SECURITY,
      'Mật khẩu đã được thay đổi',
      'Mật khẩu tài khoản của bạn vừa được cập nhật thành công.',
    );

    return { message: 'Password changed successfully' };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        fullName: dto.fullName !== undefined ? dto.fullName : undefined,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        status: true,
        twoFactorEnabled: true,
        createdAt: true,
        lastLoginAt: true,
      },
    });

    return {
      userId: updated.id,
      id: updated.id,
      email: updated.email,
      fullName: updated.fullName,
      role: updated.role,
      status: updated.status,
      twoFactorEnabled: updated.twoFactorEnabled,
      createdAt: updated.createdAt,
      lastLoginAt: updated.lastLoginAt,
    };
  }

  private async _createSessionAndIssueTokens(
    user: UserInfo,
  ): Promise<TokensResponse> {
    const tokens = await this._generateTokens(user);

    await this.prisma.session.create({
      data: {
        id: tokens.sessionId,
        userId: user.id,
        refreshTokenHash: tokens.refreshTokenHash,
        expiresAt: tokens.expiresAt,
      },
    });

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user,
    };
  }

  private async _generateTokens(user: UserInfo): Promise<GeneratedTokens> {
    const expiresAt = new Date(Date.now() + ms(this.refreshTokenExpiresIn));

    const sessionId = uuidv7();

    const payload: Omit<JwtRefreshPayload, 'type'> = {
      sub: user.id,
      email: user.email,
      role: user.role,
      sessionId,
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(
        { ...payload, type: 'access' },
        {
          secret: this.jwtAccessSecret,
          expiresIn: this.accessTokenExpiresIn,
        },
      ),
      this.jwtService.signAsync(
        { ...payload, type: 'refresh' },
        {
          secret: this.jwtRefreshSecret,
          expiresIn: this.refreshTokenExpiresIn,
        },
      ),
    ]);

    const refreshTokenHash = await this.hashRefreshToken(refreshToken);

    return {
      accessToken,
      refreshToken,
      refreshTokenHash,
      sessionId,
      expiresAt,
    };
  }

  private async hashRefreshToken(token: string): Promise<string> {
    // Pre-hash with SHA-256 (64 hex chars < 72-byte bcrypt limit) so full token signature is verified
    const digest = createHash('sha256').update(token).digest('hex');
    return bcrypt.hash(digest, this.bcryptSaltRounds);
  }

  private async verifyRefreshToken(
    token: string,
    storedHash: string,
  ): Promise<boolean> {
    const digest = createHash('sha256').update(token).digest('hex');
    if (await bcrypt.compare(digest, storedHash)) {
      return true;
    }
    // Fallback once for legacy raw-hashed refresh tokens created prior to P1-3
    return bcrypt.compare(token, storedHash);
  }
}
