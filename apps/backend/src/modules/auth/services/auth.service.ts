import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { NotificationType, UserStatus } from '../../../generated/prisma';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { ChangePasswordDto } from '../dto/change-password.dto';
import { LoginDto } from '../dto/login.dto';
import { RefreshDto } from '../dto/refresh.dto';
import { RegisterDto } from '../dto/register.dto';
import { UpdateProfileDto } from '../dto/update-profile.dto';
import { JwtRefreshPayload, TokensResponse, UserInfo } from '../types';
import { Auth2faService } from './auth-2fa.service';
import { AuthSettingsService } from './auth-settings.service';
import { AuthTokenService } from './auth-token.service';
import { SessionSecurityService } from './session-security.service';

@Injectable()
export class AuthService {
  private static readonly USER_PROFILE_SELECT = {
    id: true,
    email: true,
    fullName: true,
    role: true,
    status: true,
    twoFactorEnabled: true,
    createdAt: true,
    lastLoginAt: true,
  } as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokenService: AuthTokenService,
    private readonly settingsService: AuthSettingsService,
    private readonly sessionSecurity: SessionSecurityService,
    private readonly auth2faService: Auth2faService,
  ) {}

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

    const passwordHash = await this.tokenService.hashPassword(dto.password);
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

    return this.tokenService.createSessionAndIssueTokens(user);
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

    await this.auth2faService.verifyEnabled2faChallenge(user, dto.totpCode);

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return this.tokenService.createSessionAndIssueTokens({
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
      payload = this.tokenService.verifyRefreshJwt(dto.refreshToken);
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
    if (session.revokedAt) {
      throw new UnauthorizedException('Session has been revoked');
    }
    if (session.expiresAt < new Date()) {
      throw new UnauthorizedException('Session expired');
    }

    const isTokenValid = await this.tokenService.verifyRefreshToken(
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

    const tokens = await this.tokenService.generateTokens(user);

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

    return this.tokenService.formatTokensResponse(tokens, user);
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
      select: AuthService.USER_PROFILE_SELECT,
    });
    return this.toUserProfile(user);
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

    const passwordHash = await this.tokenService.hashPassword(dto.newPassword);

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
      select: AuthService.USER_PROFILE_SELECT,
    });

    return this.toUserProfile(updated);
  }

  private toUserProfile(user: {
    id: string;
    email: string;
    fullName: string | null;
    role: UserInfo['role'];
    status: UserStatus;
    twoFactorEnabled: boolean;
    createdAt: Date;
    lastLoginAt: Date | null;
  }) {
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
}
