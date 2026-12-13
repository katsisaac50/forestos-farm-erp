import {Body,Controller,Get,Param,Post,Patch,Query,Req,Headers,UploadedFile,UseInterceptors,Res,BadRequestException,ForbiddenException} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {memoryStorage} from 'multer';
import type {Response} from 'express';
import {Roles} from '../auth/roles.decorator';
import {CaseEvidenceService} from './case-evidence.service';
import {OrganizationAccessService} from '../organizations/organization-access.service';
import {OrganizationContext} from '../organizations/organization-context';
import {QuarantineEvidenceDto,ReviewEvidenceDto} from './dto';
@Controller('case-evidence') @Roles('owner')
export class CaseEvidenceController {
 constructor(private service:CaseEvidenceService,private organizationAccess:OrganizationAccessService){}
 @Post('upload')
 @UseInterceptors(FileInterceptor('file',{storage:memoryStorage(),limits:{fileSize:10*1024*1024,files:1}}))
 async upload(@UploadedFile() file:any,@Body() body:any,@Req() req:any,@Headers('x-organization-id') organizationId?:string){
  if(!file)throw new BadRequestException('A file is required');
  const context=await this.evidenceContext(req,organizationId);
  return this.service.uploadFile(String(body.caseId||''),String(body.evidenceCode||''),body.description,this.evidenceActor(req),file,context);
 }
 @Get(':id/download')
 async download(@Param('id') id:string,@Res({passthrough:true}) res:Response,@Req() req:any,@Headers('x-organization-id') organizationId?:string){
  const context=await this.evidenceContext(req,organizationId);
  const result=await this.service.downloadFile(id,context);
  res.setHeader('Content-Type',result.mimeType);
  res.setHeader('Content-Disposition','attachment; filename="'+result.fileName.replace(/["\\\\\\r\\n]/g,'_')+'"');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cache-Control','no-store');
  return result.stream;
 }
 @Get('recovery-escalations/provider-health')
 async recoveryProviderHealth(@Req() req:any,@Headers('x-organization-id') organizationId?:string){
  const context=await this.evidenceContext(req,organizationId);
  return this.service.getNotificationProviderHealth(context);
 }
 @Post('recovery-escalations/events/:id/replay')
 async replayRecoveryNotification(@Param('id') id:string,@Body() body:any,@Req() req:any,@Headers('x-organization-id') organizationId?:string){
  const context=await this.evidenceContext(req,organizationId);
  return this.service.replayFailedNotification(context,id,this.evidenceActor(req),body?.reason);
 }
 @Get('recovery-escalations/scheduler-status')
  async recoverySchedulerStatus(@Req() req:any,@Headers('x-organization-id') organizationId?:string){
   const context=await this.evidenceContext(req,organizationId);
   return this.service.getRecoverySchedulerStatus(context);
  }
 @Post('recovery-escalations/run')
 async runRecoveryEscalations(@Body() body:any,@Req() req:any,@Headers('x-organization-id') organizationId?:string){
  const context=await this.evidenceContext(req,organizationId);
  return this.service.runRecoveryEscalationEvaluation(context,this.evidenceActor(req),body?.daysAhead===undefined?7:Number(body.daysAhead));
 }
 @Get('recovery-escalations/events')
 async recoveryEscalationEvents(@Req() req:any,@Headers('x-organization-id') organizationId?:string,@Query('limit') limit?:string,@Query('status') status?:string,@Query('incidentCode') incidentCode?:string,@Query('from') from?:string,@Query('to') to?:string){
  const context=await this.evidenceContext(req,organizationId);
  return this.service.listEscalationEvents(context,limit===undefined?100:Number(limit),{status,incidentCode,from,to});
 }
 @Get('recovery-escalations/audit-summary')
 async recoveryNotificationAuditSummary(@Req() req:any,@Headers('x-organization-id') organizationId?:string){
  const context=await this.evidenceContext(req,organizationId);
  return this.service.getNotificationAuditSummary(context);
 }
 @Get('recovery-escalations/delivery-status')
 async recoveryDeliveryStatus(@Req() req:any,@Headers('x-organization-id') organizationId?:string){
  const context=await this.evidenceContext(req,organizationId);
  return this.service.getNotificationDeliveryStatus(context);
 }
 @Post('recovery-escalations/deliver')
 async deliverRecoveryNotifications(@Body() body:any,@Req() req:any,@Headers('x-organization-id') organizationId?:string){
  const context=await this.evidenceContext(req,organizationId);
  return this.service.processQueuedNotifications(context,this.evidenceActor(req),body?.limit===undefined?25:Number(body.limit));
 }
 @Post('recovery-escalations/retry-failed')
 async retryFailedRecoveryNotifications(@Body() body:any,@Req() req:any,@Headers('x-organization-id') organizationId?:string){
  const context=await this.evidenceContext(req,organizationId);
  return this.service.retryFailedNotifications(context,body?.limit===undefined?25:Number(body.limit));
 }
 @Get('recovery-alerts')
 async recoveryAlerts(@Req() req:any,@Headers('x-organization-id') organizationId?:string,@Query('daysAhead') daysAhead?:string){
  const context=await this.evidenceContext(req,organizationId);
  return this.service.getRecoveryAlerts(context,daysAhead===undefined?7:Number(daysAhead));
 }
 @Get('recovery-incidents')
 async recoveryIncidents(@Req() req:any,@Headers('x-organization-id') organizationId?:string,@Query('status') status?:string){const context=await this.evidenceContext(req,organizationId);return this.service.listRecoveryIncidents(status,context)}
 @Post('recovery-incidents')
 async createRecoveryIncident(@Body() body:any,@Req() req:any,@Headers('x-organization-id') organizationId?:string){const context=await this.evidenceContext(req,organizationId);return this.service.createRecoveryIncident(body,this.evidenceActor(req),context)}
 @Patch('recovery-incidents/:id')
 async updateRecoveryIncident(@Param('id') id:string,@Body() body:any,@Req() req:any,@Headers('x-organization-id') organizationId?:string){const context=await this.evidenceContext(req,organizationId);return this.service.updateRecoveryIncident(id,body,this.evidenceActor(req),context)}
 @Post('recovery-incidents/:id/approve')
 async approveRecoveryIncident(@Param('id') id:string,@Body('reason') reason:string,@Req() req:any,@Headers('x-organization-id') organizationId?:string){const context=await this.evidenceContext(req,organizationId);return this.service.approveRecoveryIncident(id,this.evidenceActor(req),reason,context)}
 @Post('recovery-incidents/:id/close')
 async closeRecoveryIncident(@Param('id') id:string,@Body() body:any,@Req() req:any,@Headers('x-organization-id') organizationId?:string){const context=await this.evidenceContext(req,organizationId);return this.service.closeRecoveryIncident(id,this.evidenceActor(req),body.reason,body.resolutionSummary,context)}
 @Get('operations/health')
 async storageHealth(@Req() req:any,@Headers('x-organization-id') organizationId?:string){
  const context=await this.evidenceContext(req,organizationId);
  return this.service.storageHealth(context);
 }
 @Post('operations/reconcile')
 async reconcile(@Body() body:any,@Req() req:any,@Headers('x-organization-id') organizationId?:string){
  const context=await this.evidenceContext(req,organizationId);
  const apply=body?.apply===true;
  return this.service.reconcileStorage(apply,this.evidenceActor(req),context);
 } @Get() async list(@Query('caseId') caseId:string,@Req() req:any,@Headers('x-organization-id') organizationId?:string){const context=await this.evidenceContext(req,organizationId);return this.service.list(caseId,context)}
 @Get(':id/history') async history(@Param('id') id:string,@Req() req:any,@Headers('x-organization-id') organizationId?:string){const context=await this.evidenceContext(req,organizationId);return this.service.history(id,context)}
 @Post(':id/review') async review(@Param('id') id:string,@Body() dto:ReviewEvidenceDto,@Req() req:any,@Headers('x-organization-id') organizationId?:string){const context=await this.evidenceContext(req,organizationId);return this.service.review(id,this.evidenceActor(req),dto.reason,dto.description,context)}
 @Post(':id/quarantine') async quarantine(@Param('id') id:string,@Body() dto:QuarantineEvidenceDto,@Req() req:any,@Headers('x-organization-id') organizationId?:string){const context=await this.evidenceContext(req,organizationId);return this.service.quarantine(id,this.evidenceActor(req),dto.reason,context)}
 private async evidenceContext(req:any,organizationId?:string):Promise<OrganizationContext>{
  const user=req.user||{};
  const userId=user.sub||user.userId||user.id;
  if(!userId)throw new BadRequestException('Authenticated user ID is missing');
  if(!organizationId?.trim())throw new BadRequestException('Set X-Organization-Id to an organization you belong to');
  const context=await this.organizationAccess.resolveContext(String(userId),organizationId.trim());
  if(!context.roles?.includes('owner'))throw new ForbiddenException('Owner membership is required in the selected organization');
  return context;
 }
 private evidenceActor(req:any):string{
  const email=String(req.user?.email||'').trim().toLowerCase();
  if(!email)throw new BadRequestException('Authenticated user email is missing');
  return email;
 }
 private actor(req:any){const u=req.user||{};return String(u.email||u.username||u.sub||'unknown').toLowerCase()}
}
