import {
  usePrivanaContext,
  useSiweAuth,
  type Bytes32,
  type DepositCheckResponse,
} from '@oasisprotocol/privana-sdk'
import { useQuery } from '@tanstack/react-query'
import { useConnection } from 'wagmi'
import { sameId } from '@/lib/utils'

// Keep the app compatible with the published SDK until useDeposits ships.
type Deposit = DepositCheckResponse & {
  deposit_id: Bytes32 | null
  timestamp: number | null
  incoming_txes: {
    tx_hash: string
    from_address: string
    amount: string
    block: number
    kyt: 'clean' | 'flagged' | 'review' | 'pending' | null
  }[]
}

export function incomingTxes(deposits: Deposit[]) {
  return deposits.flatMap(({ token_id, deposit_id, timestamp, status, incoming_txes }) => {
    if (!token_id || status === 'none') return []
    return incoming_txes.map(tx => ({
      ...tx,
      token_id,
      deposit_id,
      timestamp,
      // A credited deposit can still contain individual txes that failed KYT.
      status: tx.kyt === 'flagged' || tx.kyt === 'review' ? ('rejected' as const) : status,
    }))
  })
}

export type IncomingTx = ReturnType<typeof incomingTxes>[number]

export function useDeposits() {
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
      'deposits',
    ],
    enabled: ready,
    gcTime: 0,
    queryFn: async ({ signal }): Promise<Deposit[]> => {
      if (!ready) throw new Error('Sign in to view deposits')
      const response = await fetch(networkConfig.apiUrl.replace(/\/$/, '') + '/v1/accounting/deposits', {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal,
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('Deposit history unavailable')
      return response.json()
    },
    select: incomingTxes,
    refetchInterval: pollingInterval,
    retry: 1,
  })
}
