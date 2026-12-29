import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateRate, Rate, RateBackfill } from '@infra/shared';
import { api } from './client';
import { API_PATH } from '@infra/shared';

export function invalidateCurrencyQueries(qc: QueryClient) {
  for (const key of ['rates', 'analytics', 'payments', 'duplicate-payments']) {
    qc.invalidateQueries({ queryKey: [key] });
  }
}

export function useRates() {
  return useQuery({
    queryKey: ['rates'],
    queryFn: async () => (await api.get<Rate[]>(API_PATH.RATES.ROOT)).data,
  });
}

export function useAddRate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (dto: CreateRate) => (await api.post<Rate>(API_PATH.RATES.ROOT, dto)).data,
    onSuccess: () => invalidateCurrencyQueries(qc),
  });
}

export function useRefreshRates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.post<{ updated: number }>(API_PATH.RATES.REFRESH)).data,
    onSuccess: () => invalidateCurrencyQueries(qc),
  });
}

export function useBackfillRates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.post<RateBackfill>(API_PATH.RATES.BACKFILL)).data,
    // Past spend is derived from this archive, so analytics must be refetched.
    onSuccess: () => invalidateCurrencyQueries(qc),
  });
}
