
import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  Query,
  Req,
} from '@nestjs/common';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { requireFinanceOrganizationAccess } from '../organizations/organization-authorization';
import { OrganizationContext } from '../organizations/organization-context';
import { FinancialAuditTrailService } from './financial-audit-trail.service';

@Controller('financial-audit-trail')
export class FinancialAuditTrailController {
  constructor(
    private readonly service: FinancialAuditTrailService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private async context(
    req: any,
    organizationId?: string,
  ): Promise<OrganizationContext> {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;

    if (!userId) {
      throw new BadRequestException('Authenticated user ID is missing');
    }

    if (!organizationId) {
      throw new BadRequestException(
        'Set X-Organization-Id to an organization you belong to',
      );
    }

    return requireFinanceOrganizationAccess(
      await this.organizationAccess.resolveContext(
        String(userId),
        organizationId,
      ),
    );
  }

  @Get()
  async list(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
    @Query('month') month?: string,
    @Query('entityType') entityType?: string,
    @Query('entityReference') entityReference?: string,
  ) {
    return this.service.list(
      await this.context(req, organizationId),
      month,
      entityType,
      entityReference,
    );
  }
}
