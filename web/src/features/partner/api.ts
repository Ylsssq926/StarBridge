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
import type { AffiliateListResponse, AffiliatePlanCard } from '@/features/wallet/types'
import { api } from '@/lib/api'

/** Public, read-only: the plans currently open for new applications. */
export async function getPublicAffiliatePlans(): Promise<
  AffiliateListResponse<AffiliatePlanCard>
> {
  const res = await api.get('/api/affiliate/plans')
  return res.data
}
