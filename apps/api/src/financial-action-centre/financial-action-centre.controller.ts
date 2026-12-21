
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Query,
  Req,
} from '@nestjs/common';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { requireFinanceOrganizationAccess } from '../organizations/organization-authorization';
import { OrganizationContext } from '../organizations/organization-context';
import { FinancialActionCentreService } from './financial-action-centre.service';
import { UpdateActionDto } from './update-action.dto';

@Controller('financial-action-centre')
export class FinancialActionCentreController {
  constructor(
    private readonly service: FinancialActionCentreService,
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

  private actor(req: any): string {
    const user = req?.user || {};
    const identity = [user.email, user.username, user.sub].find(
      (value) => typeof value === 'string' && value.trim().length > 0,
    );

    if (!identity) {
      throw new BadRequestException('Authenticated user identity is missing');
    }

    return identity.trim().toLowerCase();
  }

  @Get()
  async list(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
    @Query('month') month?: string,
    @Query('status') status?: string,
  ) {
    return this.service.list(
      await this.context(req, organizationId),
      month,
      status,
    );
  }

  @Patch(':actionId')
  async update(
    @Param('actionId') actionId: string,
    @Body() dto: UpdateActionDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.update(
      await this.context(req, organizationId),
      actionId,
      dto,
      this.actor(req),
    );
  }
}
