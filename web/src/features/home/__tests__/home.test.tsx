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
import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/stores/auth-store'

import { Home } from '../index'

const mocks = vi.hoisted(() => ({
  homeContent: '',
  status: {
    docs_link: 'https://docs.example.com/guide',
    server_address: 'https://api.example.com',
  },
}))

vi.mock('@tanstack/react-router', () => ({
  Link: (props: { children?: ReactNode; className?: string; to?: string }) => (
    <a href={props.to} className={props.className}>
      {props.children}
    </a>
  ),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))

vi.mock('@/components/layout', () => ({
  PublicLayout: (props: { children?: ReactNode }) => (
    <div>{props.children}</div>
  ),
}))

vi.mock('@/components/layout/components/footer', () => ({
  Footer: () => <footer>Footer</footer>,
}))

vi.mock('@/components/rich-content', () => ({
  RichContent: (props: { content: string }) => (
    <div data-testid='rich-content'>{props.content}</div>
  ),
}))

vi.mock('@/context/theme-provider', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}))

vi.mock('@/hooks/use-status', () => ({
  useStatus: () => ({ status: mocks.status }),
}))

vi.mock('../hooks/use-home-page-content', () => ({
  useHomePageContent: () => ({
    content: mocks.homeContent,
    isLoaded: true,
    isUrl: false,
  }),
}))

beforeEach(() => {
  mocks.homeContent = ''
  mocks.status = {
    docs_link: 'https://docs.example.com/guide',
    server_address: 'https://api.example.com',
  }
  useAuthStore.setState(useAuthStore.getInitialState(), true)
})

afterEach(() => {
  cleanup()
})

it('keeps admin-configured home content instead of rendering the default home', () => {
  mocks.homeContent = '<p>Configured manual</p>'

  render(<Home />)

  expect(screen.getByTestId('rich-content')).toHaveTextContent(
    'Configured manual'
  )
  expect(screen.queryByText('One key,')).not.toBeInTheDocument()
})

it('uses the configured docs link and server address in the default home', () => {
  render(<Home />)

  const guideLinks = screen.getAllByRole('link', {
    name: 'Getting started guide',
  })
  expect(guideLinks.length).toBeGreaterThan(0)
  for (const link of guideLinks) {
    expect(link).toHaveAttribute('href', 'https://docs.example.com/guide')
  }
  expect(
    screen.getAllByText('https://api.example.com/v1').length
  ).toBeGreaterThan(0)
  expect(screen.queryByText(/上游/)).not.toBeInTheDocument()
})
