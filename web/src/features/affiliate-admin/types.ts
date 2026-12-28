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
import { z } from 'zod'

export const modes=['quality_first_funding','volume_first_funding','consumption_window'] as const
export type Mode=typeof modes[number]
const rate=z.int().min(0).max(10000)
const terms={per_invitee_cap_fen:z.int().nonnegative(),window_seconds:z.int().positive()}
export const rulesSchema=z.discriminatedUnion('mode',[
 z.strictObject({mode:z.literal('quality_first_funding'),quality:z.object({...terms,minimum_fen:z.int().positive(),base_rate_bps:rate,upper_rate_bps:rate,upper_tier_minimum_fen:z.int().positive()})}),
 z.strictObject({mode:z.literal('volume_first_funding'),volume:z.object({...terms,minimum_fen:z.int().positive(),rate_bps:rate})}),
 z.strictObject({mode:z.literal('consumption_window'),consumption:z.object({...terms,activation_minimum_fen:z.int().positive(),rate_bps:rate})}),
])
export type Rules=z.infer<typeof rulesSchema>
export type Period={starts_at:number; ends_at:number|null}
export type AffiliatePlanVersion=Period & {
 id:number; plan_key:string;version:number;revision:number;status:'draft'|'published';mode:Mode
 rules_json?:string;rules?:Rules;release_key:string|null;open_for_selection:boolean;release_ready?:boolean
}
export type PlanCard={mode:Mode;plan_key:string;version:number;revision:number;enabled:boolean;rules_json:string;plan_version_id:number}
export type Application={id:number;user_id:number;username?:string;email?:string;mode:Mode;status:'pending'|'approved'|'rejected';version:number;budget_fen:number;reason:string;created_at:number}
export type Draft=Period & {id?:number;expected_revision:number;plan_key:string;version:number;rules:Rules;release_key:string}
export const statuses=['active','paused','stopped','terminated'] as const
export type PartnerStatus=typeof statuses[number]
export type Assignment=Period & {user_id:number;expected_version:number;allowed_plan_version_ids:number[];monthly_budget_fen:number;status:typeof statuses[number];reason:string}
export type AffiliatePartner=Omit<Assignment,'expected_version'|'reason'|'allowed_plan_version_ids'> & {
 id:number;version:number;allowed_plan_version_ids:string|number[];current_plan_version_id:number|null;status_reason?:string
 username?:string;email?:string
 next_monthly_budget_fen?:number|null;budget_effective_month?:string;used_fen?:number;pending_fen?:number;net_reward_fen?:number;invites?:number
}
export type Commission={id:number;mode:Mode;status:string;plan_version_id?:number;target_reward_fen:number;approved_reward_fen:number;released_reward_fen:number;reclaimed_reward_fen:number;budget_month:string;budget_truncated_fen?:number;blocked_reason?:string;partner_id?:number;invitee_id?:number;source_id?:string;source_type?:string;cash_basis_fen?:number;face_value_fen?:number;activation_funding_id?:number;rule_snapshot?:string;created_at?:number}
export type ListData<T>={items:T[];total:number}
export type Page={p:number;page_size:number}
export type Envelope<T>={success:boolean;message:string;data:T}
