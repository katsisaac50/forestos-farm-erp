import { BadRequestException, Body, Controller, Headers, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { RegistryBatchDto } from './dto';
import { RegistryPersistenceService } from './registry-persistence.service';

@Controller('registry-persistence')
export class RegistryPersistenceController {
  constructor(
    private readonly service: RegistryPersistenceService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  @Post('batches')
  async commit(
    @Req() req: Request & { user?: Record<string, any> },
    @Headers('x-organization-id') organizationId: string | undefined,
    @Body() body: RegistryBatchDto,
  ) {
    if (!organizationId) {
      throw new BadRequestException('X-Organization-Id header required');
    }

    const context = await this.organizationAccess.resolveContext(
      req.user?.sub,
      organizationId,
    );

    return this.service.commit(context.organizationId, body);
  }
}