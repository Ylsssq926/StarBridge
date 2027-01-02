import { render, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { Wallet } from '../index'

vi.mock('@/components/layout', () => {
  const Layout = (props: { children?: ReactNode }) => <div>{props.children}</div>
  Layout.Title = (props: { children?: ReactNode }) => <h1>{props.children}</h1>
  Layout.Content = (props: { children?: ReactNode }) => <main>{props.children}</main>
  return { SectionPageLayout: Layout }
})

vi.mock('@/hooks/use-status', () => ({
  useStatus: () => ({ status: {} }),
}))

vi.mock('@/hooks/use-system-config', () => ({
  useSystemConfig: () => ({ currency: {} }),
}))

vi.mock('@/lib/api', () => ({
  getSelf: () => Promise.resolve({ success: true, data: { quota: 0 } }),
}))

vi.mock('../components/wallet-stats-card', () => ({
  WalletStatsCard: () => <div data-testid='stats' />,
}))
vi.mock('../components/recharge-form-card', () => ({
  RechargeFormCard: () => <div style={{ height: 600 }} />,
}))
vi.mock('../components/subscription-plans-card', () => ({
  SubscriptionPlansCard: () => null,
}))
vi.mock('../components/affiliate-rewards-card', () => ({
  AffiliateRewardsCard: () => <div data-testid='affiliate-card'>Application</div>,
}))
vi.mock('../components/dialogs/billing-history-dialog', () => ({
  BillingHistoryDialog: () => null,
}))
vi.mock('../components/dialogs/creem-confirm-dialog', () => ({
  CreemConfirmDialog: () => null,
}))
vi.mock('../components/dialogs/payment-confirm-dialog', () => ({
  PaymentConfirmDialog: () => null,
}))
vi.mock('../components/dialogs/transfer-dialog', () => ({
  TransferDialog: () => null,
}))

vi.mock('../hooks', () => ({
  useTopupInfo: () => ({ topupInfo: {}, presetAmounts: [], loading: false }),
  usePayment: () => ({
    amount: 0,
    calculating: false,
    processing: false,
    calculatePaymentAmount: vi.fn(),
    processPayment: vi.fn(),
    lastOrderTradeNoRef: { current: null },
  }),
  usePaymentRefresh: () => undefined,
  useAffiliate: () => ({
    affiliateLink: '',
    loading: false,
    transferQuota: vi.fn(),
    transferring: false,
    summary: undefined,
    affiliateError: null,
    retryAffiliate: vi.fn(),
  }),
  useRedemption: () => ({ redeeming: false, redeemCode: vi.fn() }),
  useCreemPayment: () => ({ processing: false, processCreemPayment: vi.fn() }),
  useWaffoPayment: () => ({ processing: false, processWaffoPayment: vi.fn() }),
  useWaffoPancakePayment: () => ({
    processing: false,
    processWaffoPancakePayment: vi.fn(),
  }),
}))

afterEach(() => {
  window.history.replaceState({}, '', '/wallet')
  vi.restoreAllMocks()
})

it('scrolls to the application card when arriving from a plan link', async () => {
  const scrolled: string[] = []
  const scrollSpy = vi.fn(function (this: HTMLElement) {
    scrolled.push(this.id)
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollSpy,
  })

  render(<Wallet initialAffiliatePlan='volume_first_funding' />)
  await waitFor(() => expect(scrollSpy).toHaveBeenCalled())
  expect(scrolled).toContain('affiliate-rewards')
})

it('scrolls to the application card for the header entry hash too', async () => {
  window.history.replaceState({}, '', '/wallet#affiliate-rewards')
  const scrolled: string[] = []
  const scrollSpy = vi.fn(function (this: HTMLElement) {
    scrolled.push(this.id)
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollSpy,
  })

  render(<Wallet />)
  await waitFor(() => expect(scrollSpy).toHaveBeenCalled())
  expect(scrolled).toContain('affiliate-rewards')
})

it('stays at the top of the wallet during an ordinary visit', async () => {
  const scrollSpy = vi.fn()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollSpy,
  })

  render(<Wallet />)
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(scrollSpy).not.toHaveBeenCalled()
})
