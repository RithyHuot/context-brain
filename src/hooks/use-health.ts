import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { API_BASE, QUERY_KEYS } from '@/lib/constants';
import type { HealthCheck, ReadinessCheck } from '@/lib/types';

export function useHealth() {
  return useQuery({
    queryKey: QUERY_KEYS.health,
    queryFn: () => apiClient.get<HealthCheck>(`${API_BASE}/health`),
    refetchInterval: 30_000,
  });
}

export function useHealthReady() {
  return useQuery({
    queryKey: QUERY_KEYS.healthReady,
    queryFn: () => apiClient.get<ReadinessCheck>(`${API_BASE}/health/ready`),
    refetchInterval: 30_000,
    retry: false,
  });
}
