import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { CheckCircle2, PlugZap, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { OLT_VENDORS, OLT_VENDOR_LABELS, SNMP_VERSIONS, oltCreateSchema, oltUpdateSchema, type Olt, type OltTestResult } from '@isp/shared';
import { errorMessage } from '@/lib/api';
import { useSaveOlt, useTestOlt } from '@/lib/queries';
import { Button, Field, Input, Modal, Select, Textarea } from '@/components/ui';

type Values = z.input<typeof oltCreateSchema>;
const INTERVALS = [
  [0, 'Only when I press Sync'],
  [5, 'Every 5 minutes'],
  [15, 'Every 15 minutes'],
  [30, 'Every 30 minutes'],
  [60, 'Every hour'],
  [360, 'Every 6 hours'],
  [1440, 'Once a day'],
] as const;

export function OltModal({ olt, open, onClose, onSaved }: { olt: Olt | null; open: boolean; onClose: () => void; onSaved?: (o: Olt) => void }) {
  const save = useSaveOlt(olt?.id);
  const test = useTestOlt();
  const [result, setResult] = useState<OltTestResult | { error: string } | null>(null);
  // Create and update schemas accept the same form; only the community is optional when editing.
  const { register, handleSubmit, reset, getValues, trigger, formState } = useForm<Values>({
    resolver: zodResolver(olt ? oltUpdateSchema : oltCreateSchema) as never,
  });
  const { errors } = formState;

  useEffect(() => {
    if (!open) return;
    setResult(null);
    reset({
      name: olt?.name ?? '',
      vendor: olt?.vendor ?? 'AUTO',
      host: olt?.host ?? '',
      snmpPort: olt?.snmpPort ?? 161,
      snmpVersion: olt?.snmpVersion ?? '2c',
      community: '',
      syncIntervalMin: olt?.syncIntervalMin ?? 15,
      updateCustomers: olt?.updateCustomers ?? true,
      notes: olt?.notes ?? '',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, olt?.id, reset]);

  const onTest = async () => {
    if (!(await trigger(['host', 'snmpPort', 'community']))) return;
    setResult(null);
    const { vendor, host, snmpPort, snmpVersion, community } = getValues();
    try {
      setResult(await test.mutateAsync({ id: olt?.id, vendor, host, snmpPort, snmpVersion, community }));
    } catch (e) {
      setResult({ error: errorMessage(e) });
    }
  };

  const onSubmit = handleSubmit(async (v) => {
    try {
      const saved = await save.mutateAsync(v);
      toast.success(olt ? 'OLT updated' : 'OLT added, reading its ONUs…');
      onClose();
      onSaved?.(saved);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={olt ? 'Edit OLT' : 'Add OLT'}
      subtitle="ONUs are read over SNMP. Nothing on the OLT is ever changed."
      footer={
        <>
          <Button variant="secondary" onClick={onTest} loading={test.isPending}>
            {!test.isPending && <PlugZap className="size-4" />} Test
          </Button>
          <Button onClick={onSubmit} loading={formState.isSubmitting}>Save</Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <Field label="Name" required error={errors.name?.message} hint="Use the OLT name saved on your customers" htmlFor="olt-name">
          <Input id="olt-name" {...register('name')} placeholder="e.g. OLT-MIR-01" />
        </Field>
        <Field label="Brand" hint="Not sure? Keep Auto-detect" htmlFor="olt-vendor">
          <Select id="olt-vendor" {...register('vendor')}>
            {OLT_VENDORS.map((v) => <option key={v} value={v}>{OLT_VENDOR_LABELS[v]}</option>)}
          </Select>
        </Field>
        <Field label="IP address or host name" required error={errors.host?.message} htmlFor="olt-host">
          <Input id="olt-host" {...register('host')} numeric placeholder="e.g. 203.0.113.10" autoCapitalize="none" spellCheck={false} />
        </Field>
        <Field label="SNMP port (UDP)" required error={errors.snmpPort?.message} hint="The forwarded port, usually 161" htmlFor="olt-port">
          <Input id="olt-port" {...register('snmpPort')} numeric inputMode="numeric" />
        </Field>
        <Field label="SNMP read community" required={!olt} error={errors.community?.message} hint={olt ? 'Leave blank to keep the saved one' : 'Set on the OLT under SNMP. Use a read-only one'} htmlFor="olt-community">
          <Input id="olt-community" type="password" autoComplete="new-password" {...register('community')} />
        </Field>
        <Field label="SNMP version" htmlFor="olt-version">
          <Select id="olt-version" {...register('snmpVersion')}>
            {SNMP_VERSIONS.map((v) => <option key={v} value={v}>v{v}</option>)}
          </Select>
        </Field>
        <Field label="Automatic sync" className="sm:col-span-2" htmlFor="olt-interval">
          <Select id="olt-interval" {...register('syncIntervalMin')}>
            {INTERVALS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
        </Field>
        <label className="flex items-start gap-2 text-sm text-muted-strong sm:col-span-2">
          <input type="checkbox" className="mt-0.5 size-4 accent-[#FCD535]" {...register('updateCustomers')} />
          <span>
            Update linked customers
            <span className="block text-xs text-muted">Saves RX / TX power, PON and ONU ID after each sync, OLT and PON port for customers not on the network map, and fills an empty ONU serial and model.</span>
          </span>
        </label>
        <Field label="Notes" className="sm:col-span-2" htmlFor="olt-notes">
          <Textarea id="olt-notes" {...register('notes')} />
        </Field>
      </form>
      {result && <TestResult result={result} />}
    </Modal>
  );
}

function TestResult({ result }: { result: OltTestResult | { error: string } }) {
  const failed = 'error' in result;
  const ok = !failed && result.detected.length > 0;
  return (
    <div ref={(el) => el?.scrollIntoView({ block: 'nearest' })} className="mt-4 flex gap-3 rounded-lg bg-surface-2 p-4 text-sm" role="status">
      {ok ? <CheckCircle2 className="size-5 shrink-0 text-up" /> : <TriangleAlert className="size-5 shrink-0 text-warn" />}
      <div className="min-w-0">
        <p className="font-semibold text-strong">
          {failed ? 'Connection failed' : ok ? `Connected: ${result.detected.join(' + ')} ONU table found` : 'Connected, but no known ONU table'}
        </p>
        <p className="mt-1 break-words text-muted-strong">
          {failed
            ? result.error
            : ok
              ? [result.sysName, result.sysDescr].filter(Boolean).join(' · ')
              : 'Save the OLT, then download the SNMP report from its page so that support for this model can be added.'}
        </p>
      </div>
    </div>
  );
}
