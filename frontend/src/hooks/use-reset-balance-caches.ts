import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useConnection } from 'wagmi'
import {
  useRefreshBalanceCaches as useRefreshSdkBalanceCaches,
  useResetBalanceCaches as useResetSdkBalanceCaches,
} from '@oasisprotocol/privana-sdk'
import { earnKeys } from '@/api/earn'
import { historyKeys } from '@/api/portfolio'

export const useResetBalanceCaches = () => {
  const queryClient = useQueryClient()
  const { address } = useConnection()
  const resetSdkBalanceCaches = useResetSdkBalanceCaches()
  return useCallback(() => {
    resetSdkBalanceCaches()
    if (address) void queryClient.resetQueries({ queryKey: earnKeys.balance(address) })
    // History and pool totals moved too, but they are slow and a chart already
    // ends on the live balance: refresh them in the background, keeping the old data.
    void queryClient.invalidateQueries({ queryKey: historyKeys.all })
    void queryClient.invalidateQueries({ queryKey: earnKeys.pools() })
  }, [queryClient, address, resetSdkBalanceCaches])
}

/**
 * Refetches balances while the old figures stay on screen, so the dashboard
 * updates in place instead of blanking. Only for money arriving or moving
 * within the account (swap, earn); money leaving it resets.
 */
export const useRefreshBalanceCaches = () => {
  const queryClient = useQueryClient()
  const { address } = useConnection()
  const refreshSdkBalanceCaches = useRefreshSdkBalanceCaches()
  return useCallback(() => {
    refreshSdkBalanceCaches()
    if (address) void queryClient.invalidateQueries({ queryKey: earnKeys.balance(address) })
    void queryClient.invalidateQueries({ queryKey: historyKeys.all })
    void queryClient.invalidateQueries({ queryKey: earnKeys.pools() })
  }, [queryClient, address, refreshSdkBalanceCaches])
}
