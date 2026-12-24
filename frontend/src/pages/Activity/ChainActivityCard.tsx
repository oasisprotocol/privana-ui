import { usePrivanaContext } from '@oasisprotocol/privana-sdk'
import { cn, shortenAddress } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { DisplayEntry } from './historyMapping'
import { depositLabel, amountText, historyRowCopy, swapCopy } from './labels'
import { useSwapChains } from './useSwapChains'
import { activityIcon } from './activityVisuals'
import { ActivityAmount, ActivityCard, ActivityIcon, ActivityRowBody, SwapAmounts } from './ActivityCardParts'
import { DepositDelayHelp } from './DepositDelayHelp'
import { VenueBadge } from './VenueBadge'

const depositTime = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })

type Props = {
  row: DisplayEntry
  /** A withdrawal not yet paid out, or a deposit not yet credited. */
  pending?: boolean
  divider?: boolean
  href?: string
}

export const ChainActivityCard = ({ row, pending, divider, href }: Props) => {
  const { getTokenById } = usePrivanaContext()
  const token = row.tokenId ? getTokenById(row.tokenId) : undefined
  const toToken = row.toTokenId ? getTokenById(row.toTokenId) : undefined
  const incoming = row.entry.kind === 'transferBalanceIn'
  const icon = (
    <ActivityIcon Icon={activityIcon(row.kind, incoming)} status={pending ? 'in-progress' : undefined} />
  )
  const chains = useSwapChains(row.tokenId, row.toTokenId)

  if (row.kind === 'swap' && token && row.amount && toToken && row.toAmount) {
    const { title, subtitle } = swapCopy('completed', toToken.symbol)
    return (
      <ActivityCard
        divider={divider}
        href={href}
        label={`${title}, ${amountText(row.amount, token)} to ${amountText(row.toAmount, toToken)}`}
      >
        <ActivityRowBody
          icon={icon}
          title={title}
          subtitle={subtitle}
          amount={
            <SwapAmounts
              from={token}
              fromAmount={row.amount}
              fromChain={chains.from}
              to={toToken}
              toAmount={row.toAmount}
              toChain={chains.to}
            />
          }
        />
      </ActivityCard>
    )
  }

  const date = row.kind === 'deposit' && row.timestamp ? new Date(row.timestamp * 1000) : null
  const time = date && depositTime.format(date)
  const clock = date && (
    <time dateTime={date.toISOString()} className="shrink-0 text-xs tabular-nums text-muted-foreground">
      {time}
    </time>
  )
  if (row.transfer) {
    const tx = row.transfer
    const status = depositLabel(tx)
    const title = token ? `Deposit · ${amountText(tx.amount, token)}` : 'Deposit'
    const sender = tx.from_address && `From ${shortenAddress(tx.from_address)}`
    const source = [sender, chains.from].filter(Boolean).join(' · ')
    return (
      <ActivityCard
        divider={divider}
        href={href}
        label={[title, status, source, time].filter(Boolean).join(', ')}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span className="text-sm font-semibold text-foreground">{title}</span>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium',
              tx.status === 'pending' && 'bg-primary/25 text-foreground',
              (tx.status === 'rejected' || tx.status === 'error') &&
                'bg-destructive/10 text-destructive dark:text-red-300',
              tx.status === 'credited' && 'bg-success/10 text-success dark:text-green-300',
            )}
          >
            {tx.status === 'pending' && (
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-amber-600 motion-safe:animate-blink"
              />
            )}
            {status}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-muted-foreground">
          <span title={tx.from_address}>{source}</span>
          {clock}
        </div>
        {tx.status === 'pending' && date && (
          <DepositDelayHelp key={row.timestamp} timestamp={row.timestamp} />
        )}
      </ActivityCard>
    )
  }

  const { title, subtitle } = historyRowCopy(row, pending ? 'in-progress' : 'completed')
  return (
    <ActivityCard
      divider={divider}
      href={href}
      label={[title, token && row.amount && amountText(row.amount, token), time].filter(Boolean).join(', ')}
    >
      <ActivityRowBody
        icon={icon}
        title={title}
        subtitle={
          !pending && row.kind === 'withdraw' && row.counterparty ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className="relative z-10 cursor-help">
                  {subtitle}: {shortenAddress(row.counterparty)}
                </span>
              </TooltipTrigger>
              <TooltipContent>{row.counterparty}</TooltipContent>
            </Tooltip>
          ) : (
            subtitle
          )
        }
        amount={token && row.amount ? <ActivityAmount token={token} amount={row.amount} /> : undefined}
        aside={clock ?? <VenueBadge strategy={row.pool?.strategy} counterparty={row.counterparty} />}
      />
      {pending && date && <DepositDelayHelp key={row.timestamp} timestamp={row.timestamp} />}
    </ActivityCard>
  )
}
