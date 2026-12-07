export const KAEL_PLANS = {
  essential: {
    key: "essential",
    name: "Essencial",
    priceBrlCents: 9700,
    maxOrganizations: 1,
    maxUsersPerOrganization: 1,
    monthlyAiOperations: 50,
  },
  professional: {
    key: "professional",
    name: "Profissional",
    priceBrlCents: 24700,
    maxOrganizations: 1,
    maxUsersPerOrganization: 5,
    monthlyAiOperations: 200,
  },
  enterprise: {
    key: "enterprise",
    name: "Empresarial",
    priceBrlCents: 59700,
    maxOrganizations: 3,
    maxUsersPerOrganization: 15,
    monthlyAiOperations: 600,
  },
} as const;

export type KaelPlanKey = keyof typeof KAEL_PLANS;
export type KaelPlan = (typeof KAEL_PLANS)[KaelPlanKey];

export function isKaelPlanKey(value: string): value is KaelPlanKey {
  return Object.prototype.hasOwnProperty.call(KAEL_PLANS, value);
}

export function formatPlanPrice(priceBrlCents: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  }).format(priceBrlCents / 100);
}
