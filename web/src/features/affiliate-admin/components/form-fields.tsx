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
import { useFormContext } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

export function AffiliateField(props: {
  name: string
  label: string
  type?: 'datetime-local' | 'decimal' | 'numeric' | 'multiline'
  readOnly?: boolean
}) {
  const { control } = useFormContext()
  return (
    <FormField
      control={control}
      name={props.name}
      render={({ field }) => (
        <FormItem className='min-w-0 content-start'>
          <FormLabel>{props.label}</FormLabel>
          <FormControl>
            {props.type === 'multiline' ? (
              <Textarea
                {...field}
                value={field.value ?? ''}
                autoComplete='off'
                spellCheck={false}
                className='min-h-24'
              />
            ) : (
              <Input
                {...field}
                value={field.value ?? ''}
                type={props.type === 'datetime-local' ? 'datetime-local' : 'text'}
                readOnly={props.readOnly} step={props.type==='datetime-local'?1:undefined}
                inputMode={
                  props.type === 'decimal' || props.type === 'numeric'
                    ? props.type
                    : undefined
                }
              />
            )}
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

export function PeriodFields() {
  const { t } = useTranslation()
  return (
    <fieldset className='col-span-full grid gap-3 sm:grid-cols-2'>
      <legend className='mb-2 text-xs text-muted-foreground'>
        {t('Shanghai time. Leave blank for immediate start or no end date.')}
      </legend>
      <AffiliateField name='starts_at' label={t('Start time')} type='datetime-local' />
      <AffiliateField name='ends_at' label={t('End time')} type='datetime-local' />
    </fieldset>
  )
}
