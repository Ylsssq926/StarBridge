import { useTranslation } from 'react-i18next'
import { SectionPageLayout } from '@/components/layout'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CommissionTable } from './components/commission-table'
import { PartnersPanel } from './components/partners-panel'
import { PlanCardsPanel } from './components/plan-cards-panel'

export function AffiliateAdmin() {
  const { t } = useTranslation()
  return <SectionPageLayout fixedContent>
    <SectionPageLayout.Title>{t('Affiliate partners')}</SectionPageLayout.Title>
    <SectionPageLayout.Content>
      <Tabs defaultValue='plans' className='flex h-full min-w-0 flex-col gap-3'>
        <TabsList className='max-w-full overflow-x-auto'>
          <TabsTrigger value='plans'>{t('Plans')}</TabsTrigger>
          <TabsTrigger value='partners'>{t('Partners')}</TabsTrigger>
          <TabsTrigger value='commissions'>{t('Commissions')}</TabsTrigger>
        </TabsList>
        <TabsContent value='plans' className='min-h-0 flex-1 overflow-auto'><PlanCardsPanel /></TabsContent>
        <TabsContent value='partners' className='min-h-0 flex-1 overflow-auto'><PartnersPanel /></TabsContent>
        <TabsContent value='commissions' className='min-h-0 flex-1 overflow-auto'><CommissionTable /></TabsContent>
      </Tabs>
    </SectionPageLayout.Content>
  </SectionPageLayout>
}
