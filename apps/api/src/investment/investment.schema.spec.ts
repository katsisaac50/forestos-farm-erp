import {
  InvestmentScenarioSchema,
  InvestmentDecisionSchema,
} from './investment.schema';

describe('Investment tenant-scoped index governance', () => {
  describe('InvestmentScenarioSchema', () => {
    it('disables automatic index creation', () => {
      expect(InvestmentScenarioSchema.options.autoIndex).toBe(false);
    });

    it('declares a unique organization-scoped scenario code index', () => {
      expect(InvestmentScenarioSchema.indexes()).toEqual(
        expect.arrayContaining([
          [
            { organizationId: 1, scenarioCode: 1 },
            expect.objectContaining({
              unique: true,
              name: 'organizationId_1_scenarioCode_1',
            }),
          ],
        ]),
      );
    });
  });

  describe('InvestmentDecisionSchema', () => {
    it('disables automatic index creation', () => {
      expect(InvestmentDecisionSchema.options.autoIndex).toBe(false);
    });

    it('declares a unique organization-scoped decision code index', () => {
      expect(InvestmentDecisionSchema.indexes()).toEqual(
        expect.arrayContaining([
          [
            { organizationId: 1, decisionCode: 1 },
            expect.objectContaining({
              unique: true,
              name: 'organizationId_1_decisionCode_1',
            }),
          ],
        ]),
      );
    });
  });
});
