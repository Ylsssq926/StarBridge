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
import { render, screen, waitFor, within, renderHook, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { getI18n, I18nextProvider, initReactI18next, setI18n } from 'react-i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import zh from '@/i18n/locales/zh.json'
import tw from '@/i18n/locales/zh-TW.json'
import { api } from '@/lib/api'
import { AffiliateRewardsCard } from '../components/affiliate-rewards-card'
import { useAffiliate } from '../hooks/use-affiliate'

const response=(data:unknown)=>({data:{success:true,data}})
const wrap=(children:React.ReactNode)=>render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})}>{children}</QueryClientProvider>)
// A local instance initialized with initReactI18next replaces the default one,
// so later tests would otherwise render in the last language used here.
let defaultI18n:ReturnType<typeof getI18n>
beforeEach(()=>{defaultI18n=getI18n()})
afterEach(()=>{vi.restoreAllMocks();if(defaultI18n)setI18n(defaultI18n)})
const volume={id:7,plan_key:'volume',version:2,revision:4,status:'published',mode:'volume_first_funding',release_key:'test-only',release_ready:true,open_for_selection:true,starts_at:1,ends_at:null,rules_json: JSON.stringify({mode:'volume_first_funding',volume:{minimum_fen:2000,rate_bps:1500,per_invitee_cap_fen:1000,window_seconds:2592000}})}
const info={partner:{id:1,user_id:2,status:'active' as const,allowed_plan_version_ids:'[7]',starts_at:1,ends_at:null,current_plan_version_id:null},plan:null,selection_version:8,invites:4,pending_fen:101,net_reward_fen:233,available_quota:500000,receivable_quota:0,blocked_reason:''}
const props={user:null,affiliateLink:'https://example.com/sign-up?aff=123',onTransfer:vi.fn()}
it('does not promise a bonus or request plans for ordinary users',()=>{
 const get=vi.spyOn(api,'get')
 wrap(<AffiliateRewardsCard {...props} summary={{...info,partner:null}}/>)
 expect(screen.queryByText(/Earn rewards when users join/)).toBeNull()
 expect(screen.queryByRole('button',{name:'Select plan'})).toBeNull()
 expect(get).not.toHaveBeenCalled()
})
it('shows the eligibility window and posts only the confirmed version for new referrals',async()=>{
 vi.spyOn(api,'get').mockResolvedValue(response({items:[volume]}))
 const post=vi.spyOn(api,'post').mockResolvedValue(response({}))
 const user=userEvent.setup()
 wrap(<AffiliateRewardsCard {...props} summary={info}/>)
 expect(screen.getByText(/no commission/i)).toBeVisible()
 expect(await screen.findByText(/30 days after registration/)).toHaveTextContent(/¥20/)
 expect(screen.getByText(/¥20.*¥3/)).toBeVisible()
 await user.click(screen.getByRole('button',{name:'Select plan'}))
 const dialog=within(await screen.findByRole('alertdialog'))
 expect(dialog.getByText(/new registrations/i)).toBeVisible()
 expect(post).not.toHaveBeenCalled()
 await user.click(dialog.getByRole('button',{name:'Confirm'}))
 await waitFor(()=>expect(post).toHaveBeenCalledWith('/api/affiliate/self/selection',{plan_version_id:7,expected_version:8}))
})
it('keeps a stale selection from silently replacing a concurrent choice',async()=>{
 vi.spyOn(api,'get').mockResolvedValue(response({items:[volume]}))
 vi.spyOn(api,'post').mockResolvedValue({data:{success:false,message:'affiliate version conflict'}})
 const user=userEvent.setup()
 wrap(<AffiliateRewardsCard {...props} summary={info}/>)
 await user.click(await screen.findByRole('button',{name:'Select plan'}))
 await user.click(screen.getByRole('button',{name:'Confirm'}))
 expect(await screen.findByRole('alert')).toHaveTextContent(/conflict/i)
})
it.each([{open_for_selection:false},{release_ready:false},{status:'draft'},{ends_at:2},{id:9}])('blocks unavailable plan %j',async override=>{
 vi.spyOn(api,'get').mockResolvedValue(response({items:[{...volume,...override}]}))
 wrap(<AffiliateRewardsCard {...props} summary={info}/>)
 await screen.findByText('Volume first top-up')
 expect(screen.queryByRole('button',{name:'Select plan'})).toBeNull()
})
it('separates CNY amounts from available credit and updates both Chinese labels',async()=>{
 const instance=createInstance()
 await instance.use(initReactI18next).init({lng:'zhCN',resources:{zhCN:zh,zhTW:tw},fallbackLng:false,nsSeparator:false})
 vi.spyOn(api,'get').mockResolvedValue(response({items:[]}))
 wrap(<I18nextProvider i18n={instance}><AffiliateRewardsCard {...props} summary={{...info,blocked_reason:'paused'}}/></I18nextProvider>)
 expect(screen.getByText('可转奖励')).toBeVisible()
 expect(screen.getByText(/¥1.01/)).toBeVisible()
 expect(screen.getByText(/¥2.33/)).toBeVisible()
 await act(()=>instance.changeLanguage('zhTW'))
 expect(screen.getByText('可轉獎勵')).toBeVisible()
 expect(screen.getByRole('button',{name:tw.translation['Transfer to Balance']})).toBeDisabled()
})
it('hides private commission fields even if present in the response',async()=>{
 vi.spyOn(api,'get').mockImplementation(async(url:string)=>response({total:1,items:url.includes('commissions')?[{id:55,mode:volume.mode,status:'released',target_reward_fen:159,email:'hidden@example.com',source_id:'private-payment'}]:[]}))
 const user=userEvent.setup()
 wrap(<AffiliateRewardsCard {...props} summary={info}/>)
 await user.click(screen.getByRole('button',{name:'Commissions'}))
 const dialog=await screen.findByRole('dialog')
 await within(dialog).findByText(/¥1.59/)
 expect(dialog).not.toHaveTextContent(/hidden@example.com|private-payment/)
})
it('pages through older commissions',async()=>{
 const get=vi.spyOn(api,'get').mockImplementation(async(url:string)=>{
  if(url.includes('/commissions')){
   const page=Number(url.match(/[?&]p=(\d+)/)?.[1]??1)
   return response({total:25,items:[{id:page===1?21:1,mode:volume.mode,status:'released',target_reward_fen:page===1?159:200,budget_month:'2026-12'}]})
  }
  return response({items:[],total:0})
 })
 const user=userEvent.setup()
 wrap(<AffiliateRewardsCard {...props} summary={info}/>)
 await user.click(screen.getByRole('button',{name:'Commissions'}))
 const dialog=await screen.findByRole('dialog')
 await within(dialog).findByText(/¥1.59/)
 expect(within(dialog).getByText('Page 1 of 2')).toBeVisible()
 expect(within(dialog).getByRole('button',{name:'Previous'})).toBeDisabled()
 await user.click(within(dialog).getByRole('button',{name:'Next'}))
 await within(dialog).findByText(/¥2.00/)
 expect(within(dialog).getByText('Page 2 of 2')).toBeVisible()
 expect(within(dialog).getByRole('button',{name:'Next'})).toBeDisabled()
 expect(get).toHaveBeenCalledWith('/api/affiliate/self/commissions?p=2&page_size=20')
})
it('reuses a transfer key on lost replies and rotates it only for a new transfer',async()=>{
 vi.spyOn(api,'get').mockImplementation(async(url:string)=>response(url==='/api/user/aff'?'abc':info))
 const post=vi.spyOn(api,'post').mockRejectedValueOnce(new Error('offline')).mockResolvedValue(response({}))
 const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})
 const {result}=renderHook(()=>useAffiliate(),{wrapper:({children})=><QueryClientProvider client={client}>{children}</QueryClientProvider>})
 await waitFor(()=>expect(result.current.loading).toBe(false))
 await act(async()=>{expect(await result.current.transferQuota(500000)).toBe(false)})
 expect(post).toHaveBeenCalledWith('/api/user/aff_transfer',{quota:500000,idempotency_key:expect.any(String)})
 await act(async()=>{expect(await result.current.transferQuota(500000)).toBe(true)})
 await act(async()=>{expect(await result.current.transferQuota(500000)).toBe(true)})
 expect(post.mock.calls[1]).toEqual(post.mock.calls[0])
 expect(post.mock.calls[2]).not.toEqual(post.mock.calls[0])
})
