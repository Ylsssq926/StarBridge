import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SectionPageLayout } from '@/components/layout'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { plansQuery } from './api'
import { CommissionTable } from './components/commission-table'
import { PartnersTable } from './components/partners-table'
import { PlansPanel } from './components/plans-panel'
import { selectable } from './lib/plan-form'

export function AffiliateAdmin(){
 const {t}=useTranslation()
 const plans=useQuery(plansQuery)
 const [now]=useState(()=>Math.floor(Date.now()/1000))
 const [tab,setTab]=useState<string>()
 const hasSelectablePlan=Boolean(plans.data?.some(plan=>selectable(plan,now)))
 const activeTab=tab??(hasSelectablePlan?'partners':'plans')
 return <SectionPageLayout fixedContent>
 <SectionPageLayout.Title>{t('Affiliate partners')}</SectionPageLayout.Title>
 <SectionPageLayout.Content>
 <ol aria-label={t('Usage guide')} className='grid shrink-0 gap-1 rounded-lg border bg-muted/20 p-3 text-xs text-muted-foreground sm:grid-cols-2'>
 <li>{t('1. Publish plans: create the three default plans, confirm the release evidence once, then publish each plan.')}</li>
 <li>{t('2. Add partners: set the monthly budget and select at least one published plan.')}</li>
 <li>{t('3. Partner selection: the partner signs in to Wallet and selects an allowed plan before sharing the link.')}</li>
 <li>{t('4. Referrals and rewards: new users register through the link; qualifying top-ups or imported sold codes create commissions.')}</li>
 </ol>
 <Tabs value={activeTab} onValueChange={setTab} className='flex min-h-0 min-w-0 flex-1 flex-col gap-3'>
 <TabsList className='max-w-full overflow-x-auto'>
 <TabsTrigger value='plans'>{t('Plans')}</TabsTrigger>
 <TabsTrigger value='partners'>{t('Partners')}</TabsTrigger>
 <TabsTrigger value='commissions'>{t('Commissions')}</TabsTrigger>
 </TabsList>
 <TabsContent value='plans' className='min-h-0 flex-1 overflow-auto'><PlansPanel/></TabsContent>
 <TabsContent value='partners' className='min-h-0 flex-1 overflow-auto'><PartnersTable onGoToPlans={()=>setTab('plans')}/></TabsContent>
 <TabsContent value='commissions' className='min-h-0 flex-1 overflow-auto'><CommissionTable/></TabsContent>
 </Tabs>
 </SectionPageLayout.Content>
 </SectionPageLayout>
}
