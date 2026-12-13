import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AdminAuth } from '../admin-auth.decorator';
import { AdminAuditService } from '../services/admin-audit.service';
import { AdminAuditQueryDto } from '../dto/admin-audit-query.dto';

@ApiTags('Admin Audit')
@AdminAuth()
@Controller('admin/audit-logs')
export class AdminAuditController {
  constructor(private readonly adminAuditService: AdminAuditService) {}

  @Get()
  listLogs(@Query() query: AdminAuditQueryDto) {
    return this.adminAuditService.listLogs(query);
  }
}
