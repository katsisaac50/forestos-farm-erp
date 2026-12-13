import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { requireFinanceOrganizationAccess } from '../organizations/organization-authorization';
import { OrganizationContext } from '../organizations/organization-context';
import { StatementMatchingService } from './statement-matching.service';
import { ImportStatementDto, MatchDecisionDto } from './dto';

@Controller('statement-matching')
export class StatementMatchingController {
  constructor(
    private readonly service: StatementMatchingService,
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
      throw new BadRequestException('X-Organization-Id header required');
    }

    return requireFinanceOrganizationAccess(await this.organizationAccess.resolveContext(
      String(userId),
      organizationId,
    ));
  }

  private actorEmail(req: any): string {
    const email = typeof req.user?.email === 'string'
      ? req.user.email.trim().toLowerCase()
      : '';

    if (!email) {
      throw new BadRequestException('Authenticated actor email is required');
    }

    return email;
  }

  @Get('imports')
  async list(
    @Query('month') month: string | undefined,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.listImports(
      month,
      await this.context(req, organizationId),
    );
  }

  @Get('imports/:importId')
  async get(
    @Param('importId') importId: string,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.getImport(
      importId,
      await this.context(req, organizationId),
    );
  }

  @Post('imports')
  async create(
    @Body() dto: ImportStatementDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    return this.service.importCsv(dto, this.actorEmail(req), context);
  }

  @Get('imports/:importId/rows/:rowId/candidates')
  async candidates(
    @Param('importId') importId: string,
    @Param('rowId') rowId: string,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.candidates(
      importId,
      rowId,
      await this.context(req, organizationId),
    );
  }

  @Post('imports/:importId/rows/:rowId/decision')
  async decide(
    @Param('importId') importId: string,
    @Param('rowId') rowId: string,
    @Body() dto: MatchDecisionDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);

    return this.service.decide(
      importId,
      rowId,
      dto.decision,
      dto.transactionId,
      this.actorEmail(req),
      context,
    );
  }
}