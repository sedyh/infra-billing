import type { RateSource, Settings } from '@infra/shared';
import { IconLoader2 } from '@tabler/icons-react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { apiErrorMessage } from '@/api/client';
import { useSettings, useUpdateSettings } from '@/api/settings';
import { Combobox } from '@/components/Combobox';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CURRENCY_OPTIONS, useEnums } from '@/constants';
import { notifyError, notifySuccess } from '@/utils/notify';

interface SettingsForm {
  baseCurrency: string;
  showTableAmountsInBaseCurrency: boolean;
  syncIntervalHours: number;
  rateSource: string;
}

export function GeneralSettingsCard() {
  const { t } = useTranslation();
  const { data: settings, isPending } = useSettings();
  return (
    <Card>
      <CardHeader>
        <h2 className="text-[15px] leading-none font-medium">{t('settings.general')}</h2>
      </CardHeader>
      <CardContent>
        {settings ? (
          <GeneralSettingsForm settings={settings} />
        ) : (
          t(isPending ? 'common.loading' : 'common.errorTitle')
        )}
      </CardContent>
    </Card>
  );
}

function GeneralSettingsForm({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const enums = useEnums();
  const updateSettings = useUpdateSettings();

  const rateSourceOptions = [
    { value: 'cbr', label: enums.rateSourceLabel('cbr') },
    { value: 'manual', label: enums.rateSourceLabel('manual') },
  ];

  const { control, register, handleSubmit } = useForm<SettingsForm>({
    values: {
      baseCurrency: settings.baseCurrency,
      showTableAmountsInBaseCurrency: settings.showTableAmountsInBaseCurrency ?? true,
      syncIntervalHours: settings.syncIntervalHours,
      rateSource: settings.rateSource,
    },
  });

  const saveSettings = handleSubmit(async (v) => {
    try {
      await updateSettings.mutateAsync({
        baseCurrency: v.baseCurrency,
        showTableAmountsInBaseCurrency: v.showTableAmountsInBaseCurrency,
        syncIntervalHours: v.syncIntervalHours,
        rateSource: v.rateSource as RateSource,
      });
      notifySuccess(t('settings.settingsSaved'));
    } catch (e) {
      notifyError(apiErrorMessage(e));
    }
  });

  return (
    <form onSubmit={saveSettings} className="space-y-5">
      <div className="space-y-1.5">
        <Label htmlFor="settings-base-currency">{t('settings.baseCurrency')}</Label>
        <Controller
          control={control}
          name="baseCurrency"
          render={({ field }) => (
            <Combobox
              id="settings-base-currency"
              value={field.value}
              onChange={field.onChange}
              options={CURRENCY_OPTIONS}
            />
          )}
        />
        <div className="flex items-center gap-2 pt-1">
          <Controller
            control={control}
            name="showTableAmountsInBaseCurrency"
            render={({ field }) => (
              <Checkbox
                id="settings-table-currency"
                checked={field.value}
                onCheckedChange={field.onChange}
              />
            )}
          />
          <Label htmlFor="settings-table-currency">
            {t('settings.showTableAmountsInBaseCurrency')}
          </Label>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="settings-sync-interval">{t('settings.syncInterval')}</Label>
        <Input
          id="settings-sync-interval"
          type="number"
          inputMode="numeric"
          min={1}
          max={168}
          {...register('syncIntervalHours', { valueAsNumber: true })}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="settings-rate-source">{t('settings.rateSource')}</Label>
        <Controller
          control={control}
          name="rateSource"
          render={({ field }) => (
            <Combobox
              id="settings-rate-source"
              value={field.value}
              onChange={field.onChange}
              options={rateSourceOptions}
            />
          )}
        />
      </div>

      <div className="flex justify-end">
        <Button type="submit" disabled={updateSettings.isPending}>
          {updateSettings.isPending && <IconLoader2 className="size-4 animate-spin" />}
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}
