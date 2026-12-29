import Decimal from 'decimal.js';
import { PaymentData, ServiceData } from '../connector.interface';
import type { OpenRouterActivityItem } from './openrouter.types';

export const OPENROUTER_CURRENCY = 'USD';

export type OpenRouterNameOptions = {
  useCatalogNames: boolean;
};

export function openRouterModelExternalId(model: string): string {
  return `openrouter:model:${model}`;
}

/** Drop leading vendor from catalog (`OpenAI: …`) or slug (`openai/…`) display names. */
export function stripOpenRouterVendorPrefix(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return trimmed;
  const afterColon = trimmed.replace(/^[^:/]+:\s*/, '').trim();
  if (afterColon && afterColon !== trimmed) return afterColon;
  const slash = trimmed.indexOf('/');
  if (slash > 0) {
    const afterSlash = trimmed.slice(slash + 1).trim();
    if (afterSlash) return afterSlash;
  }
  return trimmed;
}

export function openRouterVendorFromModel(model: string): string | null {
  const author = model.split('/')[0]?.replace(/^~/, '').trim().toLowerCase();
  return author || null;
}

export function formatOpenRouterModelName(
  slug: string,
  namesById: Map<string, string>,
  opts: OpenRouterNameOptions,
): string {
  const name = opts.useCatalogNames ? (namesById.get(slug) || '').trim() || slug : slug;
  return stripOpenRouterVendorPrefix(name);
}

type ModelAgg = {
  model: string;
  providerName?: string;
  requests: number;
  usageWindow: Decimal;
  usageThisMonth: Decimal;
};

export function mapOpenRouterModelServices(
  rows: OpenRouterActivityItem[],
  namesById: Map<string, string> = new Map(),
  opts: OpenRouterNameOptions = { useCatalogNames: true },
): ServiceData[] {
  const monthPrefix = new Date().toISOString().slice(0, 7);
  const byModel = new Map<string, ModelAgg>();

  for (const row of rows) {
    const model = (row.model || '').trim();
    if (!model) continue;
    const day = (row.date ?? '').slice(0, 10);
    const usage = new Decimal(String(row.usage ?? 0));
    const requests = row.requests ?? 0;
    let agg = byModel.get(model);
    if (!agg) {
      agg = {
        model,
        providerName: row.provider_name,
        requests: 0,
        usageWindow: new Decimal(0),
        usageThisMonth: new Decimal(0),
      };
      byModel.set(model, agg);
    }
    if (row.provider_name) agg.providerName = row.provider_name;
    agg.requests += requests;
    if (usage.gt(0)) {
      agg.usageWindow = agg.usageWindow.add(usage);
      if (day.startsWith(monthPrefix)) agg.usageThisMonth = agg.usageThisMonth.add(usage);
    }
  }

  return [...byModel.values()]
    .filter((a) => a.usageWindow.gt(0) || a.requests > 0)
    .sort((a, b) => b.usageWindow.cmp(a.usageWindow))
    .map((a) => {
      const cost = a.usageThisMonth.gt(0) ? a.usageThisMonth : a.usageWindow;
      const displayName = formatOpenRouterModelName(a.model, namesById, opts);
      const vendor = openRouterVendorFromModel(a.model);
      return {
        externalId: openRouterModelExternalId(a.model),
        name: displayName,
        type: 'llm',
        cost,
        currency: OPENROUTER_CURRENCY,
        period: 'monthly',
        nextBilling: null,
        meta: {
          model: a.model,
          vendor,
          displayName,
          providerName: a.providerName ?? null,
          requests: a.requests,
          usageThisMonth: a.usageThisMonth.toFixed(8),
          usageWindow: a.usageWindow.toFixed(8),
        },
      } satisfies ServiceData;
    });
}

export function mapOpenRouterActivityPayments(
  rows: OpenRouterActivityItem[],
  namesById: Map<string, string> = new Map(),
  opts: OpenRouterNameOptions = { useCatalogNames: true },
): PaymentData[] {
  // Activity splits a model-day by provider. Sync upserts by externalId, so sum before rounding.
  const charges = new Map<string, PaymentData>();
  for (const row of rows) {
    const model = (row.model || '').trim();
    const day = (row.date ?? '').slice(0, 10);
    if (!model || !day || (typeof row.usage !== 'number' && typeof row.usage !== 'string'))
      continue;
    let amount: Decimal;
    try {
      amount = new Decimal(String(row.usage));
    } catch {
      continue;
    }
    if (!amount.isFinite() || amount.lte(0)) continue;
    const externalId = `or:${day}:${model}`;
    const existing = charges.get(externalId);
    if (existing) {
      existing.amount = existing.amount.add(amount);
      continue;
    }
    const date = new Date(`${day}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) continue;
    charges.set(externalId, {
      externalId,
      type: 'charge',
      amount,
      currency: OPENROUTER_CURRENCY,
      date,
      description: formatOpenRouterModelName(model, namesById, opts),
      serviceExternalId: openRouterModelExternalId(model),
    });
  }
  return [...charges.values()];
}
