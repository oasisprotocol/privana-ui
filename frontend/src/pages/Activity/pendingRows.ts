import type { IncomingTx } from '@/api/deposits'
import { pendingDepositTxHash } from '@/hooks/usePendingTransfers'
import type { MergedRow } from '@/hooks/use-merged-activity'
import type { PendingTransfer } from '@/hooks/usePendingTransfers'
import { sameId } from '@/lib/utils'
import type { ClassifiedHistoryEntry } from './historyMapping'

export type HistoryRow = Extract<MergedRow, { source: 'chain' | 'pending' | 'incoming' }>

/**
 * History rows with the pending transfers folded in. A withdrawal is in history
 * from the moment it is requested, so its row is marked pending until it pays
 * out. A deposit reaches history only once credited, so until then it gets a row
 * of its own, dropped as soon as history lists the same deposit.
 */
export function chainRowsWithPending(
  entries: readonly ClassifiedHistoryEntry[],
  transfers: readonly PendingTransfer[],
  incoming: readonly IncomingTx[] = [],
): HistoryRow[] {
  // History has no withdrawal index, so token, amount and recipient identify the
  // request, newest first. Two identical pending withdrawals are both pending anyway.
  const newestFirst = [...entries].sort((a, b) => b.timestamp - a.timestamp || b.index - a.index)
  const pendingKeys = new Map<number, string>()
  for (const t of transfers) {
    if (t.kind !== 'withdraw') continue
    const match = newestFirst.find(
      e =>
        e.kind === 'withdraw' &&
        !pendingKeys.has(e.index) &&
        sameId(e.tokenId, t.tokenId) &&
        e.amount === t.amount &&
        sameId(e.counterparty, t.to),
    )
    if (match) pendingKeys.set(match.index, t.key)
  }

  // Replace a sweep's aggregate credit with its individual transfers only when
  // the amounts reconcile. Older ledger entries may have no local deposit history.
  const credits = new Map<string, bigint>()
  for (const tx of incoming) {
    if (tx.status !== 'credited' || !tx.deposit_id) continue
    const id = tx.deposit_id.toLowerCase()
    credits.set(id, (credits.get(id) ?? 0n) + BigInt(tx.amount))
  }
  const ledger = new Map<string, { timestamp: number; reconciled: boolean }>()
  const rows: HistoryRow[] = []
  for (const row of entries) {
    if (row.kind === 'deposit' && row.entry.deposit_id) {
      const id = row.entry.deposit_id.toLowerCase()
      const reconciled = !!row.amount && credits.get(id) === BigInt(row.amount)
      ledger.set(id, { timestamp: row.timestamp, reconciled })
      if (reconciled) continue
    }
    const pendingKey = pendingKeys.get(row.index)
    rows.push({
      source: 'chain',
      timestamp: row.timestamp,
      row,
      ...(pendingKey && { pending: true, pendingKey }),
    })
  }

  const occurrences = new Map<string, number>()
  for (const tx of incoming) {
    const credit = tx.deposit_id ? ledger.get(tx.deposit_id.toLowerCase()) : undefined
    // The ledger can refresh before the deposit status. Rejected transfers remain separate.
    if (credit && tx.status === 'pending') continue
    if (credit && !credit.reconciled && tx.status === 'credited') continue
    const timestamp = tx.timestamp ?? credit?.timestamp ?? 0
    const base = [tx.token_id, tx.tx_hash].join('-')
    const index = occurrences.get(base) ?? 0
    occurrences.set(base, index + 1)
    rows.push({
      source: 'incoming',
      timestamp,
      key: 'incoming-' + base + '-' + index,
      row: {
        kind: 'deposit',
        timestamp,
        tokenId: tx.token_id,
        amount: tx.amount,
        counterparty: null,
        pool: undefined,
        transfer: tx,
        entry: {
          kind: 'deposit',
          timestamp,
          token_id: tx.token_id,
          amount: tx.amount,
          deposit_id: tx.deposit_id,
        },
      },
    })
  }

  for (const t of transfers) {
    if (t.kind !== 'deposit') continue
    if (
      incoming.some(
        tx =>
          sameId(tx.tx_hash, pendingDepositTxHash(t.key)) && (!t.tokenId || sameId(tx.token_id, t.tokenId)),
      )
    )
      continue
    if (t.depositId && ledger.has(t.depositId.toLowerCase())) continue
    const timestamp = Math.floor(t.sentAt / 1000)
    const amount = t.amount.toString()
    rows.push({
      source: 'pending',
      timestamp,
      key: t.key,
      row: {
        kind: 'deposit',
        timestamp,
        tokenId: t.tokenId ?? null,
        amount,
        counterparty: null,
        pool: undefined,
        entry: { kind: 'deposit', timestamp, token_id: t.tokenId, amount },
      },
    })
  }
  return rows
}
