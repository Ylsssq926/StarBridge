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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'
import type { Evidence } from './lib/plan-form'
import type {AffiliatePartner,AffiliatePlanVersion,Assignment,Commission,Draft,Envelope,ListData,Page} from './types'

const admin='/api/affiliate/admin'
export const plansQuery={queryKey:['affiliate','admin','plans'],queryFn:async()=>{
 const response=await api.get<Envelope<ListData<AffiliatePlanVersion>>>(`${admin}/plans`)
 return requireServerSuccess(response.data).data.items??[]
}}
export async function getPartners(page:Page){
 const response=await api.get<Envelope<ListData<AffiliatePartner>>>(`${admin}/partners`,{params:page})
 return requireServerSuccess(response.data).data
}
export async function getCommissions(params:Page & {partner_id?:number;status?:string}){
 const response=await api.get<Envelope<ListData<Commission>>>(`${admin}/commissions`,{params})
 return requireServerSuccess(response.data).data
}
async function submit(path:string,body:unknown){
 const response=await api.post<Envelope<unknown>>(admin+path,body)
 requireServerSuccess(response.data)
}
export const savePartner=(data:Assignment)=>submit('/partners',data)
export const updatePartnerStatus=(userID:number,data:{expected_version:number;status:string;reason:string})=>submit(`/partners/${userID}/status`,data)
export const saveDraft=(data:Draft)=>submit('/plans',data)
export const confirmRelease=(key:string,evidence:Evidence)=>submit(`/release-gates/${encodeURIComponent(key)}/confirm`,evidence)
export const processCommissions=()=>submit('/process',{})
export function changePlan(plan:AffiliatePlanVersion){
 const path=`/plans/${plan.id}`
 const expected_revision=plan.revision
 if(plan.status==='draft')return submit(`${path}/publish`,{expected_revision})
 return submit(`${path}/selection-open`,{expected_revision,open:!plan.open_for_selection})
}
