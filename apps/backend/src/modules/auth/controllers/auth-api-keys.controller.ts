import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthenticatedUser } from '../../../common';
import { AuthApiKeysService } from '../services/auth-api-keys.service';
import { CreateApiKeyDto } from '../dto/create-api-key.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';

@ApiTags('Auth API Keys')
@ApiBearerAuth('bearer')
@Controller('auth/api-keys')
@UseGuards(JwtAuthGuard)
export class AuthApiKeysController {
  constructor(private readonly apiKeysService: AuthApiKeysService) {}

  @Get()
  @ApiOperation({ summary: 'List user API keys (masked secrets)' })
  getApiKeys(@CurrentUser() user: AuthenticatedUser) {
    return this.apiKeysService.getApiKeys(user.userId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a scoped trading/read API key' })
  createApiKey(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateApiKeyDto,
  ) {
    return this.apiKeysService.createApiKey(user.userId, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Revoke an API key by ID' })
  revokeApiKey(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.apiKeysService.revokeApiKey(user.userId, id);
  }
}
