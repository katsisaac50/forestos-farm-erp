import { BadRequestException, ForbiddenException, Body, Controller, Get, Headers, Param, Post, Req } from '@nestjs/common';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { hasOrganizationRole, OrganizationContext } from '../organizations/organization-context';
import { FieldInspectionsService } from './field-inspections.service';
import { CreateFieldInspectionDto, ReviewFieldInspectionDto, SubmitFieldInspectionDto } from './dto';

@Controller('field-inspections')
export class FieldInspectionsController {
  constructor(
    private readonly service: FieldInspectionsService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}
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
    const context = await this.context(req, orgId);
    return this.service.list(context, req.user);
  }
  @Post()
  async create(@Body() dto: CreateFieldInspectionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId);
    this.authorize(context, ['owner','admin','manager','field_worker']);
    return this.service.create(dto, req.user, context);
  }
  @Post(':id/submit')
  async submit(@Param('id') id: string, @Body() dto: SubmitFieldInspectionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId);
    return this.service.submit(id, dto, req.user, context);
  }
  @Post(':id/review')
  async review(@Param('id') id: string, @Body() dto: ReviewFieldInspectionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId);
    this.authorize(context, ['owner','admin','manager']);
    return this.service.review(id, dto, req.user, context);
  }
}
