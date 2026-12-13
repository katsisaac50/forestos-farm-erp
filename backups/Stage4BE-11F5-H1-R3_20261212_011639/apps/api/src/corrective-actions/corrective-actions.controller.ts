import { BadRequestException, ForbiddenException, Body, Controller, Get, Headers, Param, Post, Req } from '@nestjs/common';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { hasOrganizationRole, OrganizationContext } from '../organizations/organization-context';
import { CorrectiveActionsService } from './corrective-actions.service';
import { CreateCorrectiveActionDto, CreateFromInspectionDto, ReviewCorrectiveActionDto, UpdateCorrectiveActionDto } from './dto';

@Controller('corrective-actions')
export class CorrectiveActionsController {
  constructor(private readonly service: CorrectiveActionsService, private readonly organizationAccess: OrganizationAccessService) {}
  private async context(req: any, organizationId?: string): Promise<OrganizationContext> {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;
    if (!userId) throw new BadRequestException('Authenticated user ID is missing');
    if (!organizationId) throw new BadRequestException('Set X-Organization-Id to an organization you belong to');
    return this.organizationAccess.resolveContext(userId, organizationId);
  }
  private authorize(context: OrganizationContext, roles: string[]) {
    if (!hasOrganizationRole(context, roles)) throw new ForbiddenException('Your organization membership does not permit this operation');
  }
  @Get()
  async list(@Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId); return this.service.list(req.user, context);
  }
  @Get('analytics')
  async analytics(@Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId); return this.service.analytics(req.user, context);
  }
  @Post()
  async create(@Body() dto: CreateCorrectiveActionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId); return this.service.create(dto, req.user, context);
  }
  @Post('from-inspection/:inspectionId')
  async createFromInspection(@Param('inspectionId') inspectionId: string, @Body() dto: CreateFromInspectionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId); return this.service.createFromInspection(inspectionId, dto, req.user, context);
  }
  @Post(':id/update')
  async update(@Param('id') id: string, @Body() dto: UpdateCorrectiveActionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId); return this.service.update(id, dto, req.user, context);
  }
  @Post(':id/review')
  async review(@Param('id') id: string, @Body() dto: ReviewCorrectiveActionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId); this.authorize(context, ['owner','admin','manager']);
    return this.service.review(id, dto, req.user, context);
  }
}
