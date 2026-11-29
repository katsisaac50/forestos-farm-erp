import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Hive } from './hive.schema';
import { CreateHiveDto } from './dto';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';
import { organizationDocument, organizationFilter } from '../organizations/organization-scope';
import { ApiaryGlService, HiveLedgerSnapshot } from '../apiary/apiary-gl.service';

/** Errors from the ledger that must abort + roll back the hive write. */
const LEDGER_FATAL = new Set(['LOCKED_PERIOD', 'UNKNOWN_ACCOUNTS']);

/** Fallback only — the real per-hive fair value lives on the hive document. */
const DEFAULT_HONEY_FV_PER_KG = 15000;

@Injectable()
export class HivesService {
  private readonly logger = new Logger(HivesService.name);

  constructor(
    @InjectModel(Hive.name) private model: Model<Hive>,
    private readonly gl: ApiaryGlService,
  ) {}

  findAll(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    return this.model.find(organizationFilter(context)).sort({ hiveId: 1 }).lean();
  }

  async create(dto: CreateHiveDto, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const payload: any = organizationDocument(
      context,
      dto as unknown as Record<string, unknown>,
    );

    this.normaliseForCreate(payload);

    let hive: any;
    try {
      hive = await this.model.create(payload);
    } catch (e: any) {
      if (e?.code === 11000) {
        throw new ConflictException(
          `Hive "${(dto as any).hiveId}" already exists in this organization`,
        );
      }
      throw e;
    }

    try {
      await this.gl.postAcquisition(context, this.toSnapshot(hive));
      await this.gl.postHarvest(
        context,
        this.toSnapshot(hive),
        hive.honeyHarvestedKg,
        hive.honeyHarvestedKg,
      );
    } catch (e: any) {
      if (LEDGER_FATAL.has(e?.code)) {
        await this.model.findByIdAndDelete(hive._id);
        throw e;
      }
      this.logger.error(
        `Non-fatal GL failure for new hive ${hive.hiveId}: ${e.message}`,
        e.stack,
      );
    }

    return hive;
  }

  async update(id: string, dto: Partial<CreateHiveDto>, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid hive id');

    const before: any = await this.model
      .findOne(organizationFilter(context, { _id: id }))
      .lean();
    if (!before) throw new NotFoundException('Hive not found');

    const safeDto: any = { ...dto };
    delete safeDto.organizationId;
    delete safeDto.createdBy;
    delete safeDto.biologicalAssetValueUgx; // derived — never trust the client

    const oldKg = this.nonNeg(before.honeyHarvestedKg);
    const newKg =
      safeDto.honeyHarvestedKg !== undefined
        ? this.nonNeg(safeDto.honeyHarvestedKg)
        : oldKg;
    const fv =
      safeDto.fairValuePerKgUgx !== undefined
        ? this.nonNeg(safeDto.fairValuePerKgUgx)
        : this.nonNeg(before.fairValuePerKgUgx);

    if (safeDto.honeyHarvestedKg !== undefined) safeDto.honeyHarvestedKg = newKg;
    if (safeDto.fairValuePerKgUgx !== undefined) safeDto.fairValuePerKgUgx = fv;
    if (safeDto.purchaseCostUgx !== undefined) {
      safeDto.purchaseCostUgx = this.nonNeg(safeDto.purchaseCostUgx);
    }

    if (safeDto.honeyHarvestedKg !== undefined || safeDto.fairValuePerKgUgx !== undefined) {
      safeDto.biologicalAssetValueUgx = this.bioValue(fv, newKg);
      if (fv > 0) safeDto.lastValuedAt = new Date();
    }

    const after: any = await this.model
      .findOneAndUpdate(organizationFilter(context, { _id: id }), safeDto, {
        new: true,
        runValidators: true,
      })
      .lean();
    if (!after) throw new NotFoundException('Hive not found');

    const deltaKg = newKg - oldKg;
    if (deltaKg === 0 || fv <= 0) return after;

    try {
      await this.gl.postHarvest(context, this.toSnapshot(after), deltaKg, newKg);
    } catch (e: any) {
      if (LEDGER_FATAL.has(e?.code)) {
        await this.model.updateOne(
          organizationFilter(context, { _id: id }),
          { $set: { honeyHarvestedKg: before.honeyHarvestedKg } },
        );
        throw e;
      }
      this.logger.error(
        `Non-fatal GL failure for hive ${after.hiveId} Δ${deltaKg}kg: ${e.message}`,
        e.stack,
      );
    }

    return after;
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