import { useTranslation } from 'react-i18next'
import { SectionPageLayout } from '@/components/layout'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CommissionTable } from './components/commission-table'
import { PartnersTable } from './components/partners-table'
import { PlansPanel } from './components/plans-panel'

export function AffiliateAdmin(){
 const {t}=useTranslation()
 return <SectionPageLayout fixedContent>
 <SectionPageLayout.Title>{t('Affiliate partners')}</SectionPageLayout.Title>
 <SectionPageLayout.Content>
 <Tabs defaultValue='partners' className='flex h-full min-w-0 flex-col gap-3'>
 <TabsList className='max-w-full overflow-x-auto'>
 <TabsTrigger value='partners'>{t('Partners')}</TabsTrigger>
 <TabsTrigger value='plans'>{t('Plans')}</TabsTrigger>
 <TabsTrigger value='commissions'>{t('Commissions')}</TabsTrigger>
 </TabsList>
 <TabsContent value='partners' className='min-h-0 flex-1 overflow-auto'><PartnersTable/></TabsContent>
 <TabsContent value='plans' className='min-h-0 flex-1 overflow-auto'><PlansPanel/></TabsContent>
 <TabsContent value='commissions' className='min-h-0 flex-1 overflow-auto'><CommissionTable/></TabsContent>
 </Tabs>
 </SectionPageLayout.Content>
 </SectionPageLayout>
}
