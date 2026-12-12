import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles, RolesGuard } from '../../../common';
import { UserRole } from '../../../generated/prisma';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AdminAuditService } from '../services/admin-audit.service';
import { AdminAuditQueryDto } from '../dto/admin-audit-query.dto';

@ApiTags('Admin Audit')
@ApiBearerAuth('bearer')
@Controller('admin/audit-logs')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminAuditController {
  constructor(private readonly adminAuditService: AdminAuditService) {}

  @Get()
  listLogs(@Query() query: AdminAuditQueryDto) {
    return this.adminAuditService.listLogs(query);
  }
}
