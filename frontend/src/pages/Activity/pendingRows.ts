import type { DepositTransfer } from '@/api/depositTransfers'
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
  incoming: readonly DepositTransfer[] = [],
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
  // the amounts reconcile. Older ledger entries may have no local scan history.
  const credits = new Map<string, bigint>()
  for (const tx of incoming) {
    if (tx.status !== 'credited' || !tx.deposit_id) continue
    const id = tx.deposit_id.toLowerCase()
    credits.set(id, (credits.get(id) ?? 0n) + BigInt(tx.amount))
  }
  const retained = entries.filter(
    e =>
      e.kind !== 'deposit' ||
      !e.entry.deposit_id ||
      !e.amount ||
      credits.get(e.entry.deposit_id.toLowerCase()) !== BigInt(e.amount),
  )
  const rows: HistoryRow[] = retained.map(row => {
    const pendingKey = pendingKeys.get(row.index)
    return {
      source: 'chain',
      timestamp: row.timestamp,
      row,
      ...(pendingKey && { pending: true, pendingKey }),
    }
  })

  const retainedIds = new Set(retained.map(e => e.entry.deposit_id?.toLowerCase()).filter(Boolean))
  const occurrences = new Map<string, number>()
  for (const tx of incoming) {
    if (tx.status === 'credited' && tx.deposit_id && retainedIds.has(tx.deposit_id.toLowerCase())) continue
    const timestamp = tx.timestamp ?? 0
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
    if (t.depositId && entries.some(e => sameId(e.entry.deposit_id, t.depositId))) continue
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
