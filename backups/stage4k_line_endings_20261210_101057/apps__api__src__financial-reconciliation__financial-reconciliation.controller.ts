import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { requireFinanceOrganizationAccess } from '../organizations/organization-authorization';
import { FinancialReconciliationService } from './financial-reconciliation.service';
import { CreateReconciliationDto } from './dto';

@Controller('financial-reconciliation')
export class FinancialReconciliationController {
  constructor(
    private readonly service: FinancialReconciliationService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private async context(req: any, organizationId?: string) {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;

    if (!userId) {
      throw new BadRequestException('Authenticated user ID is missing');
    }
    if (!organizationId) {
      throw new BadRequestException('Set X-Organization-Id to an organization you belong to');
    }

    return requireFinanceOrganizationAccess(await this.organizationAccess.resolveContext(String(userId), organizationId));
  }

  @Get()
  async list(
    @Query('month') month: string | undefined,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.list(month, await this.context(req, organizationId));
  }

  @Post()
  async create(
    @Body() dto: CreateReconciliationDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.create(dto, req.user, await this.context(req, organizationId));
  }

  @Patch(':id/review')
  async review(
    @Param('id') id: string,
    @Body('notes') notes: string,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.review(id, req.user, notes, await this.context(req, organizationId));
  }
}