import { Button, Picker, Section, Text } from '@expo/ui/swift-ui';
import { disabled, listRowBackground, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';

import { PushRow } from '@/components/push-row';
import { ResetProblems } from '@/components/reset-problems';
import { SectionHeader } from '@/components/section-header';
import { SettingsPage } from '@/components/settings-page';
import { useSettings } from '@/settings/settings-context';
import { catalogue, features, type LinkFault, type TestSettings } from '@/ssh/link-faults/catalogue';
import { menu, useProblemMenu } from '@/ssh/link-faults/menu';
import { deviceHostStore } from '@/storage/device-store';
import { enabledHosts, type Host } from '@/storage/records';

export default function LinkFaultsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ feature?: string; problem?: string }>();
  const { palette } = useSettings();
  const { active } = useProblemMenu();
  const feature = features.find(name => name === params.feature);
  const problem = catalogue.find(item => item.id === params.problem);
  const section = [listRowBackground(palette.rowSurface)];
  const open = (params: { feature: string } | { problem: string }) => router.push({ pathname: '/link-faults', params });
  const title = problem ? 'Problem' : feature ?? 'Test a problem';
  return (
    <>
      <Stack.Screen options={{ title }} />
      <SettingsPage>
        {problem ? <Problem fault={problem} /> : feature ? (
          <Section modifiers={section}>
            {catalogue.filter(item => item.feature === feature).map(item => (
              <PushRow key={item.id} title={item.name} palette={palette}
                value={active.some(test => test.id === item.id) ? 'On' : undefined}
                onPress={() => open({ problem: item.id })} />
            ))}
          </Section>
        ) : (
          <>
            <Section modifiers={section}>
              {features.map(name => {
                const count = catalogue.filter(item => item.feature === name && active.some(t => t.id === item.id)).length;
                return <PushRow key={name} title={name} palette={palette} value={count ? `${count} on` : undefined}
                  onPress={() => open({ feature: name })} />;
              })}
            </Section>
            <Section modifiers={section}><ResetProblems /></Section>
          </>
        )}
      </SettingsPage>
    </>
  );
}

function Problem({ fault }: { fault: LinkFault }) {
  const { palette } = useSettings();
  const [hosts, setHosts] = useState<Host[]>([]);
  useEffect(() => {
    let left = false;
    void deviceHostStore().load().then(records => {
      if (!left) setHosts(enabledHosts(records));
    });
    return () => { left = true; };
  }, []);
  const { active } = useProblemMenu();
  const on = active.some(test => test.id === fault.id);
  const settings = menu.settings(fault.id);
  const section = [listRowBackground(palette.rowSurface)];
  const needsServer = fault.feature !== 'Whole connection' && fault.feature !== 'Terminal View';
  function pick<K extends keyof TestSettings>(key: K, label: string, values: [TestSettings[K], string][]) {
    if (!fault.settings.includes(key)) return null;
    return (
      <Picker label={label} selection={String(settings[key])} modifiers={[pickerStyle('menu'), disabled(on)]}
        onSelectionChange={next => {
          const choice = values.find(([value]) => String(value) === next);
          if (choice && !on) menu.change(fault.id, { [key]: choice[0] });
        }}>
        {values.map(([value, name]) => <Text key={value} modifiers={[tag(String(value))]}>{name}</Text>)}
      </Picker>
    );
  }
  return (
    <>
      <Section modifiers={section} header={<SectionHeader palette={palette}>{fault.feature}</SectionHeader>}>
        <Text>{fault.name}</Text>
        <Text>{fault.expect}</Text>
        {needsServer && <Text>This problem has no effect on a Host with Sessions only.</Text>}
      </Section>
      <Section modifiers={section}>
        {pick('host', 'Host', [['all', 'All Hosts'], ...hosts.map((host): [string, string] => [host.id, host.displayName])])}
        {pick('times', 'When', [['next', 'Next time only'], ['every', 'Every time']])}
        {pick('waitMs', 'Wait', [[1000, '1 s'], [3000, '3 s'], [6000, '6 s']])}
        {pick('downMs', 'Down for', [[10000, '10 s'], [30000, '30 s'], ['until-end', 'Until the test ends']])}
        {pick('endsAfterMs', 'Ends after', [[30000, '30 s'], [120000, '2 min'], [600000, '10 min']])}
      </Section>
      <Section modifiers={section}>
        <Button onPress={() => on ? menu.stop(fault.id) : menu.start(fault.id)} label={on ? 'Stop' : 'Start'} />
      </Section>
    </>
  );
}
