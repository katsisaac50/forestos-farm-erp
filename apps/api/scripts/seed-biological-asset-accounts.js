"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const dotenv = __importStar(require("dotenv"));
dotenv.config({ path: '.env' });
const core_1 = require("@nestjs/core");
const mongoose_1 = require("@nestjs/mongoose");
const app_module_1 = require("../apps/api/src/app.module");
const accounting_schema_1 = require("../apps/api/src/accounting/accounting.schema");
const NEW_ACCOUNTS = [
    { code: '1010', name: 'Cash and Cash Equivalents', type: 'asset', normalSide: 'debit' },
    { code: '1210', name: 'Inventory: Honey', type: 'asset', normalSide: 'debit' },
    { code: '1310', name: 'Biological Assets: Bee Colonies', type: 'asset', normalSide: 'debit' },
    { code: '2010', name: 'Accounts Payable', type: 'liability', normalSide: 'credit' },
    { code: '6100', name: 'Biological Asset Loss', type: 'expense', normalSide: 'debit' },
];
async function run() {
    const app = await core_1.NestFactory.createApplicationContext(app_module_1.AppModule, { logger: ['error', 'warn'] });
    const model = app.get((0, mongoose_1.getModelToken)(accounting_schema_1.ChartOfAccount.name));
    const orgs = await model.distinct('organizationId');
    console.log(`Seeding ${NEW_ACCOUNTS.length} accounts for ${orgs.length} org(s).`);
    let added = 0;
    let skipped = 0;
    for (const organizationId of orgs) {
        for (const acc of NEW_ACCOUNTS) {
            const exists = await model.findOne({ organizationId, code: acc.code });
            if (exists) {
                skipped++;
                continue;
            }
            await model.create({ ...acc, organizationId, active: true, isSystem: true });
            added++;
            console.log(`  + ${acc.code} ${acc.name}  (org ${organizationId})`);
        }
    }
    console.log(`Done. added=${added} skipped=${skipped}`);
    await app.close();
}
run().catch((e) => { console.error(e); process.exit(1); });
//# sourceMappingURL=seed-biological-asset-accounts.js.map