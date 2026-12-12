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
import { AdminAssetsService } from '../services/admin-assets.service';
import { CreateAssetDto, UpdateAssetDto } from '../dto/admin-asset.dto';

@ApiTags('Admin Assets')
@ApiBearerAuth('bearer')
@Controller('admin/assets')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminAssetsController {
  constructor(private readonly adminAssetsService: AdminAssetsService) {}

  @Get()
  listAssets(@Query() query: CursorPaginationQueryDto) {
    return this.adminAssetsService.listAssets(query.cursor, query.limit);
  }

  @Post()
  createAsset(
    @Body() dto: CreateAssetDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminAssetsService.createAsset(dto, user.userId);
  }

  @Patch(':assetId')
  updateAsset(
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: UpdateAssetDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminAssetsService.updateAsset(assetId, dto, user.userId);
  }

  @Post(':assetId/activate')
  @HttpCode(HttpStatus.OK)
  activateAsset(
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminAssetsService.activateAsset(assetId, user.userId);
  }

  @Post(':assetId/deactivate')
  @HttpCode(HttpStatus.OK)
  deactivateAsset(
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminAssetsService.deactivateAsset(assetId, user.userId);
  }
}
