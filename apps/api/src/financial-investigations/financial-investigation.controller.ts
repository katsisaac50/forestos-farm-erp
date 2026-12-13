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
import { FinancialInvestigationService } from './financial-investigation.service';
import {
  CreateFinancialInvestigationDto,
  UpdateFinancialInvestigationDto,
} from './dto';

@Controller('financial-investigations')
export class FinancialInvestigationController {
  constructor(
    private readonly service: FinancialInvestigationService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private async context(req: any, organizationId?: string) {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;

    if (!userId) {
      throw new BadRequestException('Authenticated user ID is missing');
    }

    if (!organizationId) {
      throw new BadRequestException(
        'Set X-Organization-Id to an organization you belong to',
      );
    }

    return requireFinanceOrganizationAccess(await this.organizationAccess.resolveContext(
      String(userId),
      organizationId,
    ));
  }

  private actorIdentity(req: any): string {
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
    @Query('month') month?: string,
    @Query('status') status?: string,
    @Req() req?: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.list(
      month,
      status,
      await this.context(req, organizationId),
    );
  }

  @Post()
  async create(
    @Body() dto: CreateFinancialInvestigationDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    return this.service.create(dto, this.actorIdentity(req), context);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateFinancialInvestigationDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    return this.service.update(id, dto, this.actorIdentity(req), context);
  }
}
