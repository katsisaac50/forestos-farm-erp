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
import { CreateInvestigationCaseDto, UpdateInvestigationCaseDto } from './dto';
import { FinancialInvestigationCasesService } from './financial-investigation-cases.service';

@Controller('financial-investigation-cases')
export class FinancialInvestigationCasesController {
  constructor(
    private readonly service: FinancialInvestigationCasesService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  @Get()
  async list(
    @Query('status') status: string | undefined,
    @Query('severity') severity: string | undefined,
    @Req() req: any,
    @Headers('x-organization-id') organizationId: string,
  ) {
    const context = await this.resolveContext(req, organizationId);
    return this.service.list(status, severity, context);
  }

  @Get(':id')
  async get(
    @Param('id') id: string,
    @Req() req: any,
    @Headers('x-organization-id') organizationId: string,
  ) {
    const context = await this.resolveContext(req, organizationId);
    return this.service.get(id, context);
  }

  @Post()
  async create(
    @Body() dto: CreateInvestigationCaseDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId: string,
  ) {
    const context = await this.resolveContext(req, organizationId);
    return this.service.create(dto, this.actorIdentity(req), context);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateInvestigationCaseDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId: string,
  ) {
    const context = await this.resolveContext(req, organizationId);
    return this.service.update(id, dto, this.actorIdentity(req), context);
  }

  @Post(':id/second-review')
  async secondReview(
    @Param('id') id: string,
    @Body('reason') reason: string,
    @Req() req: any,
    @Headers('x-organization-id') organizationId: string,
  ) {
    const context = await this.resolveContext(req, organizationId);
    return this.service.secondReview(id, this.actorIdentity(req), reason, context);
  }

  @Post(':id/reopen')
  async reopen(
    @Param('id') id: string,
    @Body('reason') reason: string,
    @Req() req: any,
    @Headers('x-organization-id') organizationId: string,
  ) {
    const context = await this.resolveContext(req, organizationId);
    return this.service.reopen(id, this.actorIdentity(req), reason, context);
  }

  private async resolveContext(req: any, organizationId: string) {
    const user = req?.user || {};
    const userId = String(user.sub || user.userId || user.id || '').trim();
    const requestedOrganization = String(organizationId || '').trim();

    if (!userId) {
      throw new BadRequestException('Authenticated user ID is missing');
    }

    if (!requestedOrganization) {
      throw new BadRequestException('Set X-Organization-Id to an active organization.');
    }

    return requireFinanceOrganizationAccess(await this.organizationAccess.resolveContext(userId, requestedOrganization));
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
}
