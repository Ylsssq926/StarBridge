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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'

import { STATUS_QUERY_KEY } from '@/lib/status-query'

import { UserAuthForm } from '../sign-in/components/user-auth-form'
import type { SystemStatus } from '../types'

async function renderSignInForm(status: SystemStatus) {
  const client = new QueryClient()
  client.setQueryData(STATUS_QUERY_KEY, status)
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <UserAuthForm />,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByRole('button', { name: 'Sign in' })
}

it('places the legal consent before the sign-in button and blocks submission until checked', async () => {
  const user = userEvent.setup()
  await renderSignInForm({
    user_agreement_enabled: true,
    privacy_policy_enabled: true,
    password_login_enabled: true,
    turnstile_check: false,
  })

  const consent = screen.getByRole('checkbox', {
    name: /This service is not offered in mainland China/,
  })
  const submit = screen.getByRole('button', { name: 'Sign in' })

  expect(consent).not.toBeChecked()
  expect(submit).toBeDisabled()
  expect(
    consent.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  expect(screen.getByRole('link', { name: 'User Agreement' })).toHaveAttribute(
    'href',
    '/user-agreement'
  )
  expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute(
    'href',
    '/privacy-policy'
  )

  await user.click(consent)
  expect(consent).toBeChecked()
  expect(submit).toBeEnabled()

  await user.click(consent)
  expect(consent).not.toBeChecked()
  expect(submit).toBeDisabled()
})
