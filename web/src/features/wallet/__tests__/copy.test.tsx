/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { act, render, screen } from '@testing-library/react'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { beforeEach, expect, it, vi } from 'vitest'

import { BillingHistoryDialog } from '@/features/wallet/components/dialogs/billing-history-dialog'
import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'

import { RechargeFormCard } from '../components/recharge-form-card'
import type { TopupInfo } from '../types'

const i18n = createInstance()

const shopTopupInfo: TopupInfo = {
  enable_online_topup: true,
  enable_stripe_topup: false,
  pay_methods: [],
  min_topup: 1,
  stripe_min_topup: 1,
  amount_options: [],
  discount: {},
  enable_redemption: true,
  topup_link: 'https://wzyp.cn/shop/TEL0QUI1',
}

function renderRechargeCard(topupInfo: TopupInfo) {
  render(
    <I18nextProvider i18n={i18n}>
      <RechargeFormCard
        topupInfo={topupInfo}
        presetAmounts={[]}
        selectedPreset={null}
        topupAmount={1}
        paymentAmount={1}
        calculating={false}
        paymentLoading={null}
        redemptionCode=''
        redeeming={false}
        topupLink={topupInfo.topup_link}
        onSelectPreset={vi.fn()}
        onTopupAmountChange={vi.fn()}
        onPaymentMethodSelect={vi.fn()}
        onRedemptionCodeChange={vi.fn()}
        onRedeem={vi.fn()}
      />
    </I18nextProvider>
  )
}

beforeEach(async () => {
  await i18n.use(initReactI18next).init({
    lng: 'zh',
    fallbackLng: false,
    nsSeparator: false,
    resources: { en, zh },
    interpolation: { escapeValue: false },
  })
})

it('translates billing history statuses and updates them when the language changes', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 3,
        items: ['success', 'pending', 'expired'].map((status, id) => ({
          id,
          status,
          amount: 10,
          money: 10,
          trade_no: `order-${id}`,
          payment_method: 'stripe',
          create_time: 1,
        })),
      },
    },
  })
  render(
    <I18nextProvider i18n={i18n}>
      <BillingHistoryDialog open onOpenChange={vi.fn()} />
    </I18nextProvider>
  )
  await screen.findByText('order-0')
  for (const label of ['成功', '待确认', '已过期']) {
    expect(screen.getByText(label)).toBeVisible()
  }
  await act(() => i18n.changeLanguage('en'))
  for (const label of ['Success', 'Pending', 'Expired']) {
    expect(screen.getByText(label)).toBeVisible()
  }
})

it.each([
  { priceRatio: 7.3, paid: '584', saved: '146', full: '146' },
  { priceRatio: 0.000123, paid: '0.0098', saved: '0.0025', full: '0.0025' },
])(
  'translates recharge presets and minimum amount without changing precision at price ratio $priceRatio',
  async ({ priceRatio, paid, saved, full }) => {
    render(
      <I18nextProvider i18n={i18n}>
        <RechargeFormCard
          topupInfo={{
            enable_online_topup: true,
            enable_stripe_topup: false,
            pay_methods: [],
            min_topup: 1,
            stripe_min_topup: 1,
            amount_options: [100, 20],
            discount: {},
          }}
          presetAmounts={[{ value: 100, discount: 0.8 }, { value: 20 }]}
          selectedPreset={null}
          topupAmount={1}
          paymentAmount={priceRatio}
          priceRatio={priceRatio}
          calculating={false}
          paymentLoading={null}
          redemptionCode=''
          redeeming={false}
          onSelectPreset={vi.fn()}
          onTopupAmountChange={vi.fn()}
          onPaymentMethodSelect={vi.fn()}
          onRedemptionCodeChange={vi.fn()}
          onRedeem={vi.fn()}
        />
      </I18nextProvider>
    )
    expect(screen.getByRole('button', { name: /^100 / })).toHaveTextContent(
      `优惠 20%支付 ${paid} • 节省 ${saved}`
    )
    expect(screen.getByRole('button', { name: /^20 / })).toHaveTextContent(
      `支付 ${full}`
    )
    expect(screen.getByPlaceholderText('最低 1')).toBeVisible()
    await act(() => i18n.changeLanguage('en'))
    expect(screen.getByRole('button', { name: /^100 / })).toHaveTextContent(
      `20% OFFPay ${paid} • Save ${saved}`
    )
    expect(screen.getByRole('button', { name: /^20 / })).toHaveTextContent(
      `Pay ${full}`
    )
    expect(screen.getByPlaceholderText('Minimum 1')).toBeVisible()
  }
)

it('shows the shop guidance for the configured top-up link and follows language changes', async () => {
  renderRechargeCard(shopTopupInfo)

  expect(screen.getByText('在线支付可能不稳定')).toBeVisible()
  expect(
    screen.getByText(
      '受支付渠道风控影响，在线支付可能失败或延迟到账。推荐前往小铺购买兑换码后在本页兑换。'
    )
  ).toBeVisible()

  const shopButton = screen.getByRole('link', { name: '前往小铺' })
  expect(shopButton).toHaveAttribute('href', 'https://wzyp.cn/shop/TEL0QUI1')
  expect(shopButton).toHaveAttribute('target', '_blank')
  expect(shopButton).toHaveAttribute('rel', 'noopener noreferrer')
  expect(screen.getByRole('link', { name: /点此获取/ })).toHaveAttribute(
    'href',
    'https://wzyp.cn/shop/TEL0QUI1'
  )

  await act(() => i18n.changeLanguage('en'))
  expect(screen.getByText('Online payment may be unstable')).toBeVisible()
  expect(screen.getByRole('link', { name: 'Visit shop' })).toHaveAttribute(
    'href',
    'https://wzyp.cn/shop/TEL0QUI1'
  )
})

it.each([
  { label: 'missing', topupLink: undefined },
  { label: 'unsafe', topupLink: 'javascript:alert(1)' },
])(
  'hides the shop guidance and links when the top-up link is $label',
  ({ topupLink }) => {
    renderRechargeCard({ ...shopTopupInfo, topup_link: topupLink })

    expect(screen.queryByText('在线支付可能不稳定')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: '前往小铺' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: /点此获取/ })
    ).not.toBeInTheDocument()
  }
)

it('hides the shop guidance when redemption codes are disabled', () => {
  renderRechargeCard({ ...shopTopupInfo, enable_redemption: false })

  expect(screen.queryByText('在线支付可能不稳定')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('link', { name: '前往小铺' })
  ).not.toBeInTheDocument()
})

it('shows the payment arrival hint when a standard payment method is available', async () => {
  renderRechargeCard({
    ...shopTopupInfo,
    pay_methods: [{ name: '支付宝', type: 'alipay' }],
  })

  expect(
    screen.getByText(
      '在线支付到账可能延迟 1-2 分钟。请保持本页打开，到账后余额会自动刷新；如仍未更新，请刷新页面。请勿重复支付。'
    )
  ).toBeVisible()

  await act(() => i18n.changeLanguage('en'))
  expect(
    screen.getByText(
      'Online payment may take 1-2 minutes to arrive. Keep this page open; your balance refreshes automatically. If it still does not update, refresh the page. Please do not pay twice.'
    )
  ).toBeVisible()
})

it('refreshes billing history when the dialog is reopened', async () => {
  const getSpy = vi.spyOn(api, 'get')
  getSpy
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          total: 1,
          items: [
            {
              id: 1,
              user_id: 6,
              status: 'pending',
              amount: 10,
              money: 10,
              trade_no: 'order-refresh',
              payment_method: 'alipay',
              create_time: 1,
            },
          ],
        },
      },
    })
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          total: 1,
          items: [
            {
              id: 1,
              user_id: 6,
              status: 'success',
              amount: 10,
              money: 10,
              trade_no: 'order-refresh',
              payment_method: 'alipay',
              create_time: 1,
              complete_time: 2,
            },
          ],
        },
      },
    })

  const renderDialog = (open: boolean) => (
    <I18nextProvider i18n={i18n}>
      <BillingHistoryDialog open={open} onOpenChange={vi.fn()} />
    </I18nextProvider>
  )
  const { rerender } = render(renderDialog(true))
  expect(await screen.findByText('待确认')).toBeVisible()
  expect(getSpy).toHaveBeenCalledTimes(1)

  rerender(renderDialog(false))
  rerender(renderDialog(true))
  expect(await screen.findByText('成功')).toBeVisible()
  expect(getSpy).toHaveBeenCalledTimes(2)
})
