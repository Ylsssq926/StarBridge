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
import type {AffiliatePartner,AffiliatePlanVersion,Application,Assignment,Commission,Draft,Envelope,ListData,Page,PlanCard,Rules,Mode} from './types'

const admin='/api/affiliate/admin'
export const plansQuery={queryKey:['affiliate','admin','plans'],queryFn:async()=>{
 const response=await api.get<Envelope<ListData<AffiliatePlanVersion>>>(`${admin}/plans`)
 return requireServerSuccess(response.data).data.items??[]
}}
export const planCardsQuery={queryKey:['affiliate','admin','plan-cards'],queryFn:async()=>{
 const response=await api.get<Envelope<{items:PlanCard[]}>>(`${admin}/plan-cards`)
 return requireServerSuccess(response.data).data.items??[]
}}
export async function getApplications(page:Page){
 const response=await api.get<Envelope<ListData<Application>>>(`${admin}/applications`,{params:{...page,status:'pending'}})
 return requireServerSuccess(response.data).data
}
export async function getPartners(page:Page){
 const response=await api.get<Envelope<ListData<AffiliatePartner>>>(`${admin}/partners`,{params:page})
 return requireServerSuccess(response.data).data
}
export async function getCommissions(params:Page & {partner_id?:number;status?:string}){
 const response=await api.get<Envelope<ListData<Commission>>>(`${admin}/commissions`,{params})
 return requireServerSuccess(response.data).data
}
async function submit(path:string,body:unknown,method:'post'|'put'|'patch'='post'){
 if(method==='put'){requireServerSuccess((await api.put<Envelope<unknown>>(admin+path,body)).data);return}
 if(method==='patch'){requireServerSuccess((await api.patch<Envelope<unknown>>(admin+path,body)).data);return}
 requireServerSuccess((await api.post<Envelope<unknown>>(admin+path,body)).data)
}
export const savePlanCard=(mode:Mode,rules:Rules,expected_revision:number)=>submit(`/plan-cards/${mode}`,{rules,expected_revision},'put')
export const approveApplication=(id:number,monthly_budget_fen:number,expected_version:number,reason='')=>submit(`/applications/${id}/approve`,{monthly_budget_fen,expected_version,reason})
export const rejectApplication=(id:number,reason:string,expected_version:number)=>submit(`/applications/${id}/reject`,{reason,expected_version})
export const createPartnerDirect=(user_id:number,mode:Mode,monthly_budget_fen:number)=>submit('/partners/direct',{user_id,mode,monthly_budget_fen})
export const updatePartnerBudget=(id:number,monthly_budget_fen:number,expected_version:number)=>submit(`/partners/${id}/budget`,{monthly_budget_fen,expected_version},'patch')
export const rebindPartnerPlan=(id:number,mode:Mode,expected_version:number)=>submit(`/partners/${id}/plan`,{mode,expected_version})
export const changePartnerStatus=(id:number,status:string,reason:string,expected_version:number)=>submit(`/partners/${id}/status`,{status,reason,expected_version})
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
