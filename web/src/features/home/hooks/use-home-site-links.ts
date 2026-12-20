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
import { useStatus } from '@/hooks/use-status'

const FALLBACK_DOCS_HREF = '/brand/quickstart.html'

function normalizeBaseUrl(serverAddress: string): string {
  const trimmed = serverAddress.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (trimmed.endsWith('/v1')) return trimmed
  return `${trimmed}/v1`
}

export function useHomeSiteLinks() {
  const { status } = useStatus()
  const configuredDocs = (status?.docs_link as string | undefined)?.trim() ?? ''
  const docsHref = configuredDocs || FALLBACK_DOCS_HREF
  const docsIsExternal = /^https?:\/\//i.test(docsHref)

  const configuredAddress =
    typeof status?.server_address === 'string'
      ? status.server_address.trim()
      : ''
  const serverAddress =
    configuredAddress ||
    (typeof window !== 'undefined' ? window.location.origin : '')
  const baseUrl = normalizeBaseUrl(serverAddress)

  return { docsHref, docsIsExternal, baseUrl }
}
