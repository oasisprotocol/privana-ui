import { useState } from 'react'
import {
  useDepositAddress,
  usePrivanaContext,
  useSiweAuth,
  type TokenConfig,
} from '@oasisprotocol/privana-sdk'
import { useQuery, useMutation } from '@tanstack/react-query'
import { useConnection, useConfig } from 'wagmi'
import { switchChain, writeContract } from 'wagmi/actions'
import { formatEther, formatUnits, type Address, type Hex } from 'viem'
import { Button } from '@/components/ui/button'
import { sameId } from '@/lib/utils'
import { DetailsRow, DetailsCard, IdValue } from './DetailsParts'
import { previewWithdrawal } from './emergency'

type Props = { token: TokenConfig; original: bigint }

export function EmergencyWithdraw(props: Props) {
  const [open, setOpen] = useState(false)
  const { address } = useConnection()
  const { session } = useSiweAuth()
  if (!address || !sameId(address, session?.address)) return null
  return open ? (
    <Preview key={address} {...props} owner={address} close={() => setOpen(false)} />
  ) : (
    <Button className="mt-6" variant="outline" onClick={() => setOpen(true)}>
      Withdraw
    </Button>
  )
}

function Preview({ token, original, owner, close }: Props & { owner: Address; close: () => void }) {
  const config = useConfig()
  const { networkConfig } = usePrivanaContext()
  const { response, isError } = useDepositAddress()
  const [sent, setSent] = useState<Hex>()
  const quote = useQuery({
    queryKey: [
      'emergency',
      networkConfig.accountingContract,
      owner,
      response?.deposit_address,
      token.id,
      original.toString(),
    ],
    queryFn: () => {
      if (!response || response.version !== 0) throw new Error('Missing deposit address')
      return previewWithdrawal(networkConfig, token, owner, response.deposit_address, original)
    },
    enabled: !!response,
    staleTime: 60_000,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const q = quote.data
  const withdraw = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!q || !q.amount || q.shortfall) throw new Error('Unavailable')
      await switchChain(config, { chainId: q.sapphire.id })
      const hash = await writeContract(config, { ...q.request, chainId: q.sapphire.id })
      const tx = await q.execute(hash)
      setSent(tx)
      const receipt = await q.wait(tx)
      if (receipt.status !== 'success') throw new Error('Withdrawal reverted')
    },
  })
  const cancel = (
    <Button variant="ghost" onClick={close}>
      Cancel
    </Button>
  )
  if (isError || quote.isError)
    return (
      <div role="alert" className="mt-6 text-sm">
        Couldn’t check the deposit balance or fees. Please try again.{cancel}
      </div>
    )
  if (!q)
    return (
      <div className="mt-6 text-sm" role="status">
        Checking balance and fees…{cancel}
      </div>
    )
  const unit = q.chain.nativeCurrency.symbol
  if (sent)
    return (
      <div role="status" className="mt-6 text-sm">
        {withdraw.isSuccess
          ? 'Withdrawal confirmed.'
          : withdraw.isError
            ? 'Check the transaction before trying again.'
            : 'Waiting for confirmation…'}{' '}
        <a
          className="underline"
          target="_blank"
          rel="noreferrer"
          href={q.chain.blockExplorers.default.url + '/tx/' + sent}
        >
          View transaction
        </a>
      </div>
    )
  return (
    <>
      <DetailsCard>
        <DetailsRow label="Deposit balance">
          {formatUnits(q.balance, token.decimals)} {token.symbol}
        </DetailsRow>
        <DetailsRow label="To your wallet">
          <IdValue value={owner} copyLabel="Copy wallet address" />
        </DetailsRow>
        <DetailsRow label="Sapphire request">≈ {formatEther(q.rose)} ROSE</DetailsRow>
        <DetailsRow label={q.chain.name + ' gas'}>
          ≈ {formatEther(q.fee)} {unit}
        </DetailsRow>
      </DetailsCard>
      <div className="mt-4 flex flex-col gap-3 text-sm">
        {quote.isStale && !withdraw.isPending ? (
          <Button disabled={quote.isFetching} onClick={() => void quote.refetch()}>
            Refresh balance and fees
          </Button>
        ) : !q.amount ? (
          <p>No funds available after gas.</p>
        ) : q.shortfall ? (
          <>
            <p>
              Send {formatEther(q.shortfall)} {unit} on {q.chain.name} to this deposit address for gas first.
            </p>
            <IdValue value={q.intake} copyLabel="Copy deposit address" />
            <Button disabled={quote.isFetching} onClick={() => void quote.refetch()}>
              Check balance again
            </Button>
          </>
        ) : (
          <>
            <p>
              This sends funds from your deposit address on {q.chain.name} to your connected wallet. Other
              pending deposits of this asset may become ineligible for credit. You pay the ROSE fee even if
              the transfer fails.
            </p>
            {withdraw.isError ? (
              <p role="alert">
                Withdrawal interrupted. Check your wallet and refresh the balance before retrying.
              </p>
            ) : (
              <Button disabled={withdraw.isPending || quote.isFetching} onClick={() => withdraw.mutate()}>
                {withdraw.isPending
                  ? 'Processing withdrawal…'
                  : 'Withdraw ' + formatUnits(q.amount, token.decimals) + ' ' + token.symbol}
              </Button>
            )}
          </>
        )}
        {!withdraw.isPending && cancel}
      </div>
    </>
  )
}
