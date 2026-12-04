import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { Hive } from './hive.schema';
import { CreateHiveDto } from './dto';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';
import { organizationDocument, organizationFilter } from '../organizations/organization-scope';
import { ApiaryGlService, HiveLedgerSnapshot } from '../apiary/apiary-gl.service';
import { UnitOfWork } from '../common/unit-of-work';

const DEFAULT_HONEY_FV_PER_KG = 15000;

@Injectable()
export class HivesService {
  private readonly logger = new Logger(HivesService.name);

  constructor(
    @InjectModel(Hive.name) private model: Model<Hive>,
    private readonly gl: ApiaryGlService,
    private readonly uow: UnitOfWork,
  ) {}

  findAll(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    return this.model.find(organizationFilter(context)).sort({ hiveId: 1 }).lean();
  }

    async create(dto: CreateHiveDto, rawContext: OrganizationContext) {
    return this.uow.run((session) => this.createInTransaction(dto, rawContext, session));
  }

  /**
   * Transaction-aware hive creation — the caller owns the session.
   * Does not start/commit/end a transaction.
   */
  async createInTransaction(
    dto: CreateHiveDto,
    rawContext: OrganizationContext,
    session: ClientSession,
  ): Promise<any> {
    const context = requireOrganizationContext(rawContext);
    const payload: any = organizationDocument(
      context,
      dto as unknown as Record<string, unknown>,
    );
    this.normaliseForCreate(payload);

    let hive: any;
    try {
      const created = await this.model.create([payload], { session });
      hive = created[0];
    } catch (e: any) {
      if (e?.code === 11000) {
        throw new ConflictException(
          `Hive "${(dto as any).hiveId}" already exists in this organization`,
        );
      }
      throw e;
    }

    await this.gl.postAcquisitionInTransaction(context, this.toSnapshot(hive), session);
    await this.gl.postHarvestInTransaction(
      context,
      this.toSnapshot(hive),
      hive.honeyHarvestedKg,
      hive.honeyHarvestedKg,
      session,
    );

    return hive.toObject ? hive.toObject() : hive;
  }

  async update(id: string, dto: Partial<CreateHiveDto>, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid hive id');

    return this.uow.run(async (session) => {
      const before: any = await this.model
        .findOne(organizationFilter(context, { _id: id }))
        .session(session)
        .lean();
      if (!before) throw new NotFoundException('Hive not found');
      if (before.disposedAt) {
        throw new ConflictException(`Hive "${before.hiveId}" has been disposed and cannot be edited`);
      }

      const safeDto: any = { ...dto };
      delete safeDto.organizationId;
      delete safeDto.createdBy;
      delete safeDto.biologicalAssetValueUgx;
      delete safeDto.revalSeq;

      const oldKg = this.nonNeg(before.honeyHarvestedKg);
      const newKg =
        safeDto.honeyHarvestedKg !== undefined
          ? this.nonNeg(safeDto.honeyHarvestedKg)
          : oldKg;
      const fv =
        safeDto.fairValuePerKgUgx !== undefined
          ? this.nonNeg(safeDto.fairValuePerKgUgx)
          : this.nonNeg(before.fairValuePerKgUgx);
      const fvChanged =
        safeDto.fairValuePerKgUgx !== undefined &&
        fv !== this.nonNeg(before.fairValuePerKgUgx);

      if (safeDto.honeyHarvestedKg !== undefined) safeDto.honeyHarvestedKg = newKg;
      if (safeDto.fairValuePerKgUgx !== undefined) safeDto.fairValuePerKgUgx = fv;
      if (safeDto.purchaseCostUgx !== undefined) {
        safeDto.purchaseCostUgx = this.nonNeg(safeDto.purchaseCostUgx);
      }

      if (safeDto.honeyHarvestedKg !== undefined || safeDto.fairValuePerKgUgx !== undefined) {
        safeDto.biologicalAssetValueUgx = this.bioValue(fv, newKg);
        if (fv > 0) safeDto.lastValuedAt = new Date();
      }
      if (fvChanged) {
        safeDto.revalSeq = (before.revalSeq ?? 0) + 1;
      }

      const after: any = await this.model
        .findOneAndUpdate(organizationFilter(context, { _id: id }), safeDto, {
          new: true,
          runValidators: true,
          session,
        })
        .lean();
      if (!after) throw new NotFoundException('Hive not found');

      const deltaKg = newKg - oldKg;

      // 2. Harvest delta (same session)
      if (deltaKg !== 0 && fv > 0) {
        await this.gl.postHarvestInTransaction(context, this.toSnapshot(after), deltaKg, newKg, session);
      }

      // 3. Revaluation on FV change (same session)
      if (fvChanged && oldKg > 0) {
        const revalDelta = Math.round((fv - this.nonNeg(before.fairValuePerKgUgx)) * oldKg);
        if (revalDelta !== 0) {
          await this.gl.postRevaluationInTransaction(
            context,
            this.toSnapshot(after),
            revalDelta,
            safeDto.revalSeq,
            fv,
            session,
          );
        }
      }

      return after;
    });
  }

  async dispose(
    id: string,
    dto: { reason?: string },
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid hive id');
    if (!dto?.reason?.trim()) throw new BadRequestException('Disposal reason is required');

    return this.uow.run(async (session) => {
      const before: any = await this.model
        .findOne(organizationFilter(context, { _id: id }))
        .session(session)
        .lean();
      if (!before) throw new NotFoundException('Hive not found');
      if (before.disposedAt) {
        throw new ConflictException(
          `Hive "${before.hiveId}" was already disposed on ${before.disposedAt.toISOString().slice(0, 10)}`,
        );
      }

      const updated: any = await this.model
        .findOneAndUpdate(
          organizationFilter(context, { _id: id, disposedAt: { $exists: false } }),
          {
            $set: {
              disposedAt: new Date(),
              disposalReason: dto.reason,
              colonyStatus: 'Absconded',
            },
          },
          { new: true, session },
        )
        .lean();
      if (!updated) {
        throw new ConflictException('Hive was disposed by another request');
      }

      await this.gl.postDisposalInTransaction(context, this.toSnapshot(updated), dto.reason!, session);

      return updated;
    });
  }

  // ---------- private ----------

  private normaliseForCreate(payload: any): void {
    payload.purchaseCostUgx = this.nonNeg(payload.purchaseCostUgx);
    payload.honeyHarvestedKg = this.nonNeg(payload.honeyHarvestedKg);
    payload.fairValuePerKgUgx =
      this.nonNeg(payload.fairValuePerKgUgx) || DEFAULT_HONEY_FV_PER_KG;
    payload.biologicalAssetValueUgx = this.bioValue(
      payload.honeyHarvestedKg,
      payload.fairValuePerKgUgx,
    );
    if (payload.honeyHarvestedKg > 0) payload.lastValuedAt = new Date();
  }

  private toSnapshot(hive: any): HiveLedgerSnapshot {
    return {
      hiveObjectId: String(hive._id),
      hiveId: hive.hiveId,
      honeyHarvestedKg: this.nonNeg(hive.honeyHarvestedKg),
      fairValuePerKgUgx: this.nonNeg(hive.fairValuePerKgUgx),
      purchaseCostUgx: this.nonNeg(hive.purchaseCostUgx),
      biologicalAssetValueUgx: this.nonNeg(hive.biologicalAssetValueUgx),
      createdBy: hive.createdBy ?? 'system',
    };
  }

  private nonNeg(v: any): number {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  private bioValue(fvPerKg: number, kg: number): number {
    if (fvPerKg <= 0 || kg <= 0) return 0;
    return Math.round(fvPerKg * kg);
  }
}