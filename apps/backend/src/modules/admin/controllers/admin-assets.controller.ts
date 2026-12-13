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
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  CursorPaginationQueryDto,
  type AuthenticatedUser,
} from '../../../common';
import { AdminAuth } from '../admin-auth.decorator';
import { AdminAssetsService } from '../services/admin-assets.service';
import { CreateAssetDto, UpdateAssetDto } from '../dto/admin-asset.dto';

@ApiTags('Admin Assets')
@AdminAuth()
@Controller('admin/assets')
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
