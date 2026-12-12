import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import ms, { type StringValue } from 'ms';
import { createHash } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  GeneratedTokens,
  JwtRefreshPayload,
  TokensResponse,
  UserInfo,
} from '../types';

@Injectable()
export class AuthTokenService {
  private readonly logger = new Logger(AuthTokenService.name);
  private readonly accessTokenExpiresIn: StringValue;
  private readonly refreshTokenExpiresIn: StringValue;
  private readonly bcryptSaltRounds: number;
  private readonly jwtAccessSecret: string;
  private readonly jwtRefreshSecret: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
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

  get saltRounds(): number {
    return this.bcryptSaltRounds;
  }

  verifyRefreshJwt(refreshToken: string): JwtRefreshPayload {
    return this.jwtService.verify<JwtRefreshPayload>(refreshToken, {
      secret: this.jwtRefreshSecret,
    });
  }

  async createSessionAndIssueTokens(user: UserInfo): Promise<TokensResponse> {
    const tokens = await this.generateTokens(user);

    await this.prisma.session.create({
      data: {
        id: tokens.sessionId,
        userId: user.id,
        refreshTokenHash: tokens.refreshTokenHash,
        expiresAt: tokens.expiresAt,
      },
    });

    return this.formatTokensResponse(tokens, user);
  }

  async generateTokens(user: UserInfo): Promise<GeneratedTokens> {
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

  async hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, this.bcryptSaltRounds);
  }

  async hashRefreshToken(token: string): Promise<string> {
    // Pre-hash with SHA-256 (64 hex chars < 72-byte bcrypt limit) so full token signature is verified
    const digest = createHash('sha256').update(token).digest('hex');
    return bcrypt.hash(digest, this.bcryptSaltRounds);
  }

  async verifyRefreshToken(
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

  formatTokensResponse(
    tokens: GeneratedTokens,
    user: UserInfo,
  ): TokensResponse {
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
}
