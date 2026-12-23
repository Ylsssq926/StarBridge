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
import { render, screen, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { RedemptionsProvider } from '../redemptions-provider'
import { RedemptionsPrimaryButtons } from '../redemptions-primary-buttons'

const response=(data:unknown)=>({data:{success:true,data}})
afterEach(()=>{vi.restoreAllMocks();useAuthStore.getState().auth.setUser(null)})
function toolbar(role:number){useAuthStore.getState().auth.setUser({id:1,username:'operator',role});render(<QueryClientProvider client={new QueryClient()}><RedemptionsProvider><RedemptionsPrimaryButtons/></RedemptionsProvider></QueryClientProvider>)}
it('keeps normal code management but hides import from non-root administrators',()=>{
 toolbar(10)
 expect(screen.getByRole('button',{name:'Create Code'})).toBeVisible()
 expect(screen.queryByRole('button',{name:'Import sold codes'})).toBeNull()
})
it('previews mixed results without exposing codes and displays changes after confirmation',async()=>{
 const items=['matched','duplicate','unknown','conflict','redeemed'].map((status,index)=>({status,redemption_id:index+1,face_value_fen:2001,face_value_quota:10000000}))
 const post=vi.spyOn(api,'post').mockResolvedValueOnce(response({items,created:2,existing:1,rejected:2,snapshot:{price:'1',quota_per_unit:'500000'}})).mockResolvedValueOnce(response({items:[{...items[0],status:'rejected',reason:'Value changed'}],created:0,existing:1,rejected:4}))
 toolbar(100)
 const user=userEvent.setup()
 await user.click(screen.getByRole('button',{name:'Import sold codes'}))
 const dialog=within(screen.getByRole('dialog'))
 for(const [label,value] of [['Batch reference','batch-A'],['Face value (CNY)','20.01'],['Face value (quota)','10000000'],['Codes or IDs','private-code\n34\nunknown-key\n38\n42']])fireEvent.change(dialog.getByLabelText(label),{target:{value}})
 await user.click(dialog.getByRole('button',{name:'Preview'}))
 for(const label of ['Duplicate','Unknown code','Conflict','Redeemed']) expect(await dialog.findByText(label)).toBeVisible()
 expect(screen.getByRole('dialog')).not.toHaveTextContent('private-code')
 expect(post).toHaveBeenCalledTimes(1)
 const preview=post.mock.calls[0][1] as {items:unknown[]}
 expect(preview.items[0]).toEqual({code:'private-code',face_value_fen:2001,face_value_quota:10000000,batch_reference:'batch-A'})
 expect(preview.items[1]).toMatchObject({redemption_id:34})
 await user.click(dialog.getByRole('button',{name:'Confirm paid sales'}))
 expect(await dialog.findByText('Value changed')).toBeVisible()
 expect(post).toHaveBeenLastCalledWith('/api/affiliate/admin/sale-proofs/confirm',{...preview,snapshot:{price:'1',quota_per_unit:'500000'}})
 expect(dialog.queryByRole('button',{name:'Confirm paid sales'})).toBeNull()
})
it('returns to the editable list after preview without clearing input',async()=>{
 vi.spyOn(api,'post').mockResolvedValue(response({items:[{status:'matched',redemption_id:1,face_value_fen:2001,face_value_quota:10000000}],created:1,existing:0,rejected:0,snapshot:{price:'1',quota_per_unit:'500000'}}))
 toolbar(100)
 const user=userEvent.setup()
 await user.click(screen.getByRole('button',{name:'Import sold codes'}))
 const dialog=within(screen.getByRole('dialog'))
 for(const [label,value] of [['Batch reference','batch-A'],['Face value (CNY)','20.01'],['Face value (quota)','10000000'],['Codes or IDs','private-code']])fireEvent.change(dialog.getByLabelText(label),{target:{value}})
 await user.click(dialog.getByRole('button',{name:'Preview'}))
 expect(await dialog.findByText('Matched')).toBeVisible()
 await user.click(dialog.getByRole('button',{name:'Edit list'}))
 expect(dialog.getByLabelText('Batch reference')).toHaveValue('batch-A')
 expect(dialog.getByLabelText('Codes or IDs')).toHaveValue('private-code')
 expect(dialog.queryByText('Matched')).toBeNull()
 expect(dialog.getByRole('button',{name:'Confirm paid sales'})).toBeDisabled()
})
