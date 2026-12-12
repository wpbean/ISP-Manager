import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Minus, Plus } from 'lucide-react';
import type { LedgerDirection } from '@isp/shared';
import { useAuth } from '@/lib/auth';
import { Button, PageHeader, Tabs } from '@/components/ui';
import { EntriesTab } from './EntriesTab';
import { ReportsTab } from './ReportsTab';
import { DuesTab } from './DuesTab';
import { SetupTab } from './SetupTab';
import { EntryModal } from './EntryModal';

type Tab = 'entries' | 'reports' | 'dues' | 'setup';
const TABS: Tab[] = ['entries', 'reports', 'dues', 'setup'];

/** Business income & expenses, reports, and partner dues (Expenses in the nav). */
export function LedgerPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.includes(params.get('tab') as Tab) ? params.get('tab') : 'entries') as Tab;
  const settlementId = params.get('settlement') ?? undefined;
  const [adding, setAdding] = useState<LedgerDirection | null>(null);

  const go = (t: Tab, extra?: Record<string, string>) => setParams({ ...(t === 'entries' ? {} : { tab: t }), ...extra });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Expenses & income"
        subtitle="Every taka in and out of the business, who handled it, and what partners owe each other."
        actions={
          can('ledger:write') && (
            <>
              <Button variant="secondary" onClick={() => setAdding('IN')}>
                <Plus className="size-4 text-up" /> Add income
              </Button>
              <Button onClick={() => setAdding('OUT')}>
                <Minus className="size-4" /> Add expense
              </Button>
            </>
          )
        }
      />

      <Tabs
        value={tab}
        onChange={(t) => go(t)}
        items={[
          { value: 'entries', label: 'Entries' },
          { value: 'reports', label: 'Reports' },
          { value: 'dues', label: 'Partner dues' },
          { value: 'setup', label: 'Partners & categories' },
        ]}
      />

      {tab === 'entries' && (
        <EntriesTab key={settlementId ?? 'all'} preset={settlementId ? { settlementId } : undefined} onClearPreset={() => go('entries')} />
      )}
      {tab === 'reports' && <ReportsTab />}
      {tab === 'dues' && <DuesTab onViewSettlement={(id) => go('entries', { settlement: id })} />}
      {tab === 'setup' && <SetupTab />}

      {adding && <EntryModal open initialDirection={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}
