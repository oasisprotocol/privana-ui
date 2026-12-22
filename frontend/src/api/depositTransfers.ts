import { usePrivanaContext, useSiweAuth, type Bytes32 } from '@oasisprotocol/privana-sdk'
import { useQuery } from '@tanstack/react-query'
import { useConnection } from 'wagmi'
import { sameId } from '@/lib/utils'

// Keep the app compatible with the published SDK until useDepositTransfers ships.
export interface DepositTransfer {
  token_id: Bytes32
  deposit_id: Bytes32 | null
  tx_hash: string
  from_address: string
  amount: string
  block: number
  timestamp: number | null
  kyt: 'clean' | 'flagged' | 'review' | 'pending' | null
  status: 'pending' | 'credited' | 'rejected'
}

export function useDepositTransfers() {
  const { networkConfig, pollingInterval } = usePrivanaContext()
  const { address } = useConnection()
  const { session, accessToken } = useSiweAuth()
  const ready = sameId(session?.address, address) && !!accessToken
  return useQuery({
    queryKey: [
      'accounting-history',
      networkConfig.apiUrl,
      networkConfig.chainId,
      ready ? address : null,
      'transfers',
    ],
    enabled: ready,
    gcTime: 0,
    queryFn: async ({ signal }): Promise<DepositTransfer[]> => {
      if (!ready) throw new Error('Sign in to view deposits')
      const response = await fetch(
        networkConfig.apiUrl.replace(/\/$/, '') + '/v1/accounting/deposits/transfers',
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal,
          cache: 'no-store',
        },
      )
      if (!response.ok) throw new Error('Deposit history unavailable')
      return response.json()
    },
    refetchInterval: pollingInterval,
    retry: 1,
  })
}
