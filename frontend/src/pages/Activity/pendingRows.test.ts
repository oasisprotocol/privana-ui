import { incomingTxes } from '@/api/deposits'
import { describe, expect, it } from 'vitest'
import type { PendingTransfer } from '@/hooks/usePendingTransfers'
import type { ClassifiedHistoryEntry } from './historyMapping'
import { chainRowsWithPending } from './pendingRows'
import { rowKey } from '@/hooks/use-merged-activity'
import { statusOf } from './filters'

const USDC = '0xusdc'
const RECIPIENT = '0xAbC0000000000000000000000000000000000001'

const entry = (index: number, overrides: Partial<ClassifiedHistoryEntry> = {}): ClassifiedHistoryEntry => ({
  source: 'chain',
  kind: 'withdraw',
  index,
  timestamp: 1_000 + index,
  tokenId: USDC,
  amount: '2500000',
  counterparty: RECIPIENT.toLowerCase(),
  pool: undefined,
  entry: { kind: 'withdraw', timestamp: 1_000 + index },
  ...overrides,
})

const pendingWithdrawal = (index: number): PendingTransfer => ({
  kind: 'withdraw',
  key: `withdraw:${index}`,
  amount: '2500000',
  tokenId: USDC,
  token: undefined,
  index,
  to: RECIPIENT,
})

const pendingDeposit = (depositId?: string): PendingTransfer => ({
  kind: 'deposit',
  key: 'deposit:0xabc',
  amount: 10_000_000n,
  tokenId: USDC,
  token: undefined,
  step: 1,
  sentAt: 2_000_500,
  depositId,
})

const pendingIndexes = (rows: ReturnType<typeof chainRowsWithPending>) =>
  rows.flatMap(r => (r.source === 'chain' && r.pending ? [r.row.index] : []))

describe('chainRowsWithPending', () => {
  it('marks the withdrawal row a pending withdrawal came from', () => {
    const rows = chainRowsWithPending([entry(1, { amount: '9' }), entry(2)], [pendingWithdrawal(40)])
    expect(pendingIndexes(rows)).toEqual([2])
    expect(rows[1]).toMatchObject({ pendingKey: 'withdraw:40' })
    expect(statusOf(rows[1])).toBe('in-progress')
    expect(statusOf(rows[0])).toBe('completed')
  })

  it('matches each pending withdrawal to its own row, newest first', () => {
    const rows = chainRowsWithPending(
      [entry(1), entry(2), entry(3)],
      [pendingWithdrawal(41), pendingWithdrawal(40)],
    )
    expect(pendingIndexes(rows)).toEqual([2, 3])
  })

  it('needs the same token, amount and recipient', () => {
    const rows = chainRowsWithPending(
      [entry(1, { tokenId: '0xeth' }), entry(2, { counterparty: '0xother' }), entry(3, { kind: 'deposit' })],
      [pendingWithdrawal(40)],
    )
    expect(pendingIndexes(rows)).toEqual([])
  })

  it('adds a row of its own for a deposit that has not reached history yet', () => {
    const rows = chainRowsWithPending([entry(1)], [pendingDeposit()])
    const deposit = rows.find(r => r.row.kind === 'deposit')
    expect(deposit).toMatchObject({
      source: 'pending',
      timestamp: 2_000,
      row: { amount: '10000000', tokenId: USDC },
    })
    // It has no history position, so nothing can key it by one.
    expect(deposit?.row).not.toHaveProperty('index')
    expect(statusOf(deposit!)).toBe('in-progress')
    expect(rowKey(deposit!)).toBe('deposit:0xabc')
  })

  it('drops that row once history lists the same deposit', () => {
    const credited = entry(5, {
      kind: 'deposit',
      entry: { kind: 'deposit', timestamp: 2_001, deposit_id: '0xD1' },
    })
    const rows = chainRowsWithPending([credited], [pendingDeposit('0xd1')])
    expect(rows).toHaveLength(1)
    expect(rows[0].source).toBe('chain')
    expect(statusOf(rows[0])).toBe('completed')
  })
})

describe('incoming deposit history', () => {
  const tx = {
    tx_hash: '0xabc',
    from_address: RECIPIENT,
    block: 10,
    amount: '10',
    kyt: 'clean',
  } as const
  const deposit = {
    token_id: USDC,
    deposit_id: '0xddd',
    timestamp: 1_710_000_000,
    status: 'credited',
  } as const
  const credit = entry(1, {
    kind: 'deposit',
    amount: '20',
    timestamp: 1_710_000_050,
    entry: { kind: 'deposit', timestamp: 1_710_000_050, deposit_id: '0xDDD' },
  })
  it('replaces one sweep and a local deposit with the actual transfers, preserving repeated logs', () => {
    const rows = chainRowsWithPending(
      [credit],
      [pendingDeposit()],
      incomingTxes([
        {
          ...deposit,
          incoming_txes: [tx, tx, { ...tx, tx_hash: '0xccc', kyt: 'review' }],
        },
      ]),
    )
    expect(rows.map(statusOf)).toEqual(['completed', 'completed', 'failed'])
    expect(rows.map(r => r.timestamp)).toEqual([deposit.timestamp, deposit.timestamp, deposit.timestamp])
    expect(new Set(rows.map(rowKey)).size).toBe(3)
  })
  it('uses the ledger date when the transfers replace a credit with no sweep time', () => {
    const rows = chainRowsWithPending(
      [credit],
      [],
      incomingTxes([{ ...deposit, timestamp: null, incoming_txes: [tx, tx] }]),
    )
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row).toMatchObject({
        source: 'incoming',
        timestamp: credit.timestamp,
        row: { timestamp: credit.timestamp, entry: { timestamp: credit.timestamp } },
      })
    }
  })
  it('keeps the date unavailable when neither the sweep nor the ledger has one', () => {
    const [row] = chainRowsWithPending(
      [],
      [],
      incomingTxes([{ ...deposit, timestamp: null, incoming_txes: [tx] }]),
    )
    expect(row.timestamp).toBe(0)
  })
  it('shows the ledger credit while the deposit response is still pending', () => {
    const rows = chainRowsWithPending(
      [credit],
      [pendingDeposit(deposit.deposit_id)],
      incomingTxes([{ ...deposit, status: 'pending', incoming_txes: [{ ...tx, kyt: 'pending' }] }]),
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ source: 'chain', row: credit })
    expect(statusOf(rows[0])).toBe('completed')
  })
  it('keeps rejected transfers and a separate pending deposit when a credit lands first', () => {
    const rows = chainRowsWithPending(
      [credit],
      [],
      incomingTxes([
        {
          ...deposit,
          status: 'pending',
          incoming_txes: [tx, tx, { ...tx, tx_hash: '0xccc', kyt: 'flagged' }],
        },
        { ...deposit, deposit_id: '0xeee', status: 'pending', incoming_txes: [{ ...tx, kyt: 'pending' }] },
      ]),
    )
    expect(rows.map(statusOf)).toEqual(['completed', 'failed', 'in-progress'])
    expect(rows[1]).toMatchObject({ row: { transfer: { tx_hash: '0xccc', status: 'rejected' } } })
    expect(rows[2]).toMatchObject({ row: { transfer: { deposit_id: '0xeee' } } })
  })
  it('distinguishes a processing error from a KYT rejection', () => {
    const rows = incomingTxes([
      {
        ...deposit,
        timestamp: null,
        status: 'error',
        incoming_txes: [tx, { ...tx, kyt: 'flagged' }],
      },
    ])
    expect(rows.map(row => row.status)).toEqual(['error', 'rejected'])
    expect(rows.map(row => row.timestamp)).toEqual([null, null])
  })
  it('keeps an unreconciled ledger credit and a separate pending security check', () => {
    const rows = chainRowsWithPending(
      [credit],
      [],
      incomingTxes([
        { ...deposit, incoming_txes: [tx] },
        { ...deposit, deposit_id: null, status: 'pending', incoming_txes: [{ ...tx, kyt: null }] },
      ]),
    )
    expect(rows.map(r => r.source)).toEqual(['chain', 'incoming'])
    expect(rows.map(statusOf)).toEqual(['completed', 'in-progress'])
  })
})
