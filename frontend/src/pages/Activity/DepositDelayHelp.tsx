import { useEffect, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const HOUR_MS = 60 * 60 * 1000
const question = 'Why is it taking so long?'

export function DepositDelayHelp({ timestamp }: { timestamp: number }) {
  const showAt = timestamp * 1000 + HOUR_MS
  const [visible, setVisible] = useState(() => Date.now() >= showAt)

  useEffect(() => {
    if (visible) return
    const timer = window.setTimeout(() => setVisible(true), Math.max(0, showAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [showAt, visible])

  if (!visible) return null
  return (
    <Popover>
      <PopoverTrigger className="relative z-10 min-h-6 self-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
        {question}
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={16} aria-label={question} className="text-sm">
        Deposits can take longer when the network is busy or a security check is still in progress. You don’t
        need to send the funds again. If you contact support, include the transaction hash from the deposit
        details.
      </PopoverContent>
    </Popover>
  )
}
