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
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { AffiliateAdmin } from '..'
import { hundredths } from '../lib/plan-form'

const response=(data:unknown)=>({data:{success:true,data}})
const volume={id:7,plan_key:'volume',version:2,revision:4,status:'published',mode:'volume_first_funding',release_key:'test-only',release_ready:true,open_for_selection:true,starts_at:1,ends_at:null,rules_json: JSON.stringify({mode:'volume_first_funding',volume:{minimum_fen:2000,rate_bps:1500,per_invitee_cap_fen:1000,window_seconds:2592000}})}
afterEach(()=>{vi.restoreAllMocks();useAuthStore.getState().auth.setUser(null)})
function openAdmin(plans:unknown[],partners:unknown[]=[]){
 useAuthStore.getState().auth.setUser({id:1,username:'root',role:100})
 vi.spyOn(api,'get').mockImplementation(async (url:string)=>{const items=url.endsWith('/plans')?plans:partners;return response({items,total:items.length})})
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})}><AffiliateAdmin/></QueryClientProvider>)
 return userEvent.setup()
}
it.each(['','0.001','2e3','-1','90071992547409.92'])('rejects invalid or unsafe money %s',value=>expect(hundredths.safeParse(value).success).toBe(false))
it('converts decimals to fen without rounding',()=>{expect(hundredths.parse('19.99')).toBe(1999);expect(hundredths.parse('90071992547409.91')).toBe(Number.MAX_SAFE_INTEGER)})
it('submits one mode with exact basis points and no fields from another mode',async()=>{
 const post=vi.spyOn(api,'post').mockResolvedValue(response({}))
 const user=openAdmin([])
 await user.click(screen.getByRole('tab',{name:'Plans'}))
 await user.click(await screen.findByRole('button',{name:'New draft'}))
 expect(screen.getByLabelText('Upper rate (%)')).toHaveValue('10')
 await user.selectOptions(screen.getByLabelText('Mode'),'consumption_window')
 expect(screen.queryByLabelText('Upper rate (%)')).toBeNull()
 expect(screen.getByLabelText('Days after activation')).toHaveValue('30')
 expect(screen.getByLabelText('Rate (%)')).toHaveValue('5')
 await user.selectOptions(screen.getByLabelText('Mode'),'volume_first_funding')
 expect(screen.getByLabelText('Days after registration')).toHaveValue('30')
 expect(screen.getByLabelText('Rate (%)')).toHaveValue('15')
 fireEvent.change(screen.getByLabelText('Rate (%)'),{target:{value:'15.01'}})
 await user.type(screen.getByLabelText('Release key'),'test-only')
 await user.click(screen.getByRole('button',{name:'Save draft'}))
 await waitFor(()=>expect(post).toHaveBeenCalledWith('/api/affiliate/admin/plans',expect.objectContaining({expected_revision:0,release_key:'test-only',rules:{mode:'volume_first_funding',volume:{rate_bps:1501,minimum_fen:2000,per_invitee_cap_fen:1000,window_seconds:2592000}}})))
})
it('locks publishing until all evidence is confirmed and never sends pass flags', async()=>{
 const post=vi.spyOn(api,'post').mockResolvedValue(response({}))
 const user=openAdmin([{...volume,status:'draft',release_ready:false,open_for_selection:false}])
 await user.click(screen.getByRole('tab',{name:'Plans'}))
 expect(await screen.findByRole('button',{name:'Publish'})).toBeDisabled()
 await user.click(screen.getByRole('button',{name:'Review evidence'}))
 const dialog=within(await screen.findByRole('dialog'))
 const submit=dialog.getByRole('button',{name:'Confirm acceptance'})
 expect(submit).toBeDisabled()
 const fields=dialog.getAllByRole('textbox')
 expect(fields).toHaveLength(12)
 for (const input of fields) fireEvent.change(input,{target:{value:'report'}})
 await user.click(submit)
 const evidence={reference:'report',digest:'report'}
 await waitFor(()=>expect(post).toHaveBeenCalledWith('/api/affiliate/admin/release-gates/test-only/confirm',{quality:evidence,volume:evidence,consumption:evidence,database:evidence,browser:evidence,matrix_version:'report',evidence_summary:'report'}))
})
it('publishes a confirmed draft only after confirmation using its revision',async()=>{
 const post=vi.spyOn(api,'post').mockResolvedValue(response({}))
 const user=openAdmin([{...volume,status:'draft',open_for_selection:false}])
 await user.click(screen.getByRole('tab',{name:'Plans'}))
 await user.click(await screen.findByRole('button',{name:'Publish'}))
 expect(post).not.toHaveBeenCalled()
 await user.click(within(screen.getByRole('alertdialog')).getByRole('button',{name:'Publish'}))
 await waitFor(()=>expect(post).toHaveBeenCalledWith('/api/affiliate/admin/plans/7/publish',{expected_revision:4}))
})
it('only permits changing selection availability on published versions',async()=>{
 const post=vi.spyOn(api,'post').mockResolvedValue(response({}))
 const user=openAdmin([volume])
 await user.click(screen.getByRole('tab',{name:'Plans'}))
 await user.click(await screen.findByRole('button',{name:'Close selection'}))
 expect(screen.queryByRole('button',{name:'Edit'})).toBeNull()
 await user.click(within(screen.getByRole('alertdialog')).getByRole('button',{name:'Close selection'}))
 await waitFor(()=>expect(post).toHaveBeenCalledWith('/api/affiliate/admin/plans/7/selection-open',{expected_revision:4,open:false}))
})
it('requires an explicit budget and shows the assignment before posting it',async()=>{
 const post=vi.spyOn(api,'post').mockResolvedValue(response({}))
 const user=openAdmin([volume])
 await user.click(await screen.findByRole('button',{name:'Add partner'}))
 await user.type(screen.getByLabelText('User ID'),'42')
 const budget=screen.getByLabelText('Monthly budget (CNY)')
 expect(budget).toHaveValue('')
 await user.click(screen.getByRole('button',{name:'Review changes'}))
 await waitFor(()=>expect(budget).toBeInvalid())
 await user.type(budget,'12.34')
 await user.click(screen.getByRole('button',{name:'Review changes'}))
 const dialog=within(await screen.findByRole('alertdialog'))
 expect(dialog.getByText(/12.34/)).toBeVisible()
 await user.click(dialog.getByRole('button',{name:'Save'}))
 await waitFor(()=>expect(post).toHaveBeenCalledWith('/api/affiliate/admin/partners',expect.objectContaining({monthly_budget_fen:1234,user_id:42,allowed_plan_version_ids:[7],expected_version:0,status:'active'})))
})
it('uses the dedicated status endpoint when only partner status changes',async()=>{
 const post=vi.spyOn(api,'post').mockResolvedValue(response({}))
 const partner={id:1,user_id:42,version:3,allowed_plan_version_ids:'[7]',current_plan_version_id:null,status:'active',status_reason:'',monthly_budget_fen:10000,next_monthly_budget_fen:null,budget_effective_month:'',starts_at:1,ends_at:null}
 const user=openAdmin([volume],[partner])
 await user.click(await screen.findByRole('button',{name:'Edit'}))
 await user.selectOptions(screen.getByLabelText('Status'),'paused')
 await user.type(screen.getByLabelText('Reason'),'review')
 await user.click(screen.getByRole('button',{name:'Review changes'}))
 const dialog=within(await screen.findByRole('alertdialog'))
 await user.click(dialog.getByRole('button',{name:'Save'}))
 await waitFor(()=>expect(post).toHaveBeenCalledWith('/api/affiliate/admin/partners/42/status',{expected_version:3,status:'paused',reason:'review'}))
})
it('blocks adding a partner until a published plan exists and links to Plans',async()=>{
 const user=openAdmin([])
 expect(screen.getByRole('list',{name:'Usage guide'})).toBeVisible()
 await user.click(screen.getByRole('tab',{name:'Partners'}))
 expect(await screen.findByRole('button',{name:'Add partner'})).toBeDisabled()
 expect(screen.getByRole('alert')).toHaveTextContent('No published plan is available yet. Publish a plan first, then add partners.')
 await user.click(screen.getByRole('button',{name:'Go to Plans'}))
 expect(await screen.findByRole('button',{name:'Create default plans'})).toBeVisible()
})
it('creates the three default plans with one shared release key',async()=>{
 const post=vi.spyOn(api,'post').mockResolvedValue(response({}))
 const user=openAdmin([])
 await user.click(await screen.findByRole('button',{name:'Create default plans'}))
 await waitFor(()=>expect(post).toHaveBeenCalledTimes(3))
 const drafts=post.mock.calls.map(([,body])=>body as {plan_key:string;release_key:string;version:number;rules:{mode:string}})
 expect(drafts.map((draft)=>draft.plan_key)).toEqual(['quality_first_funding','volume_first_funding','consumption_window'])
 expect(new Set(drafts.map((draft)=>draft.release_key))).toEqual(new Set(['starbridge-affiliate-v1']))
 expect(drafts.map((draft)=>draft.rules.mode)).toEqual(['quality_first_funding','volume_first_funding','consumption_window'])
})
