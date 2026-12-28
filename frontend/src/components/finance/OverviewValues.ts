import type { ChannelSummary as BaseChannel, Overview as BaseOverview } from '../../lib/types'

export type ChannelSummary = Omit<BaseChannel, 'profit' | 'profit_base' | 'ads'> & {
  net: number
  ads: number | null
  profit: number | null
  profit_base: number | null
  ads_incomplete: boolean
}

export type Totals = Pick<ChannelSummary, 'gmv' | 'net' | 'orders' | 'cogs' | 'fees' | 'other_direct' | 'ads' | 'profit' | 'profit_base' | 'additional_expense'>
export type Overview = Omit<BaseOverview, 'channels' | 'total'> & { channels: ChannelSummary[]; total: Totals }
