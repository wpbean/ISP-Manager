import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, Moon, Palette, Smartphone, Sun, User } from 'lucide-react';
import { toast } from 'sonner';
import { changePasswordSchema, ROLE_LABELS, type DeviceSession } from '@isp/shared';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';
import { api, errorMessage } from '@/lib/api';
import { useDeviceSessions, useRevokeSession } from '@/lib/queries';
import { fmtDateTime } from '@/lib/format';
import { Button, Card, CardHeader, ConfirmDialog, DataItem, Field, Input, PageHeader } from '@/components/ui';

/** Phones logged in with the Android app; a lost one can be logged out here. */
function PhonesCard() {
  const { data, error } = useDeviceSessions();
  const revoke = useRevokeSession();
  const [target, setTarget] = useState<DeviceSession | null>(null);

  const onConfirm = async () => {
    if (!target) return;
    try {
      await revoke.mutateAsync(target.id);
      toast.success(`${target.name} logged out`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
    setTarget(null);
  };

  return (
    <Card>
      <CardHeader title="Signed-in phones" subtitle="Phones using your account in the Android app." icon={<Smartphone className="size-[18px]" />} />
      <div className="px-6 pb-6">
        {error ? (
          <p className="text-sm text-down">{errorMessage(error)}</p>
        ) : !data ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : data.length === 0 ? (
          <p className="text-sm text-muted">No phone is signed in.</p>
        ) : (
          <ul className="divide-y divide-hairline">
            {data.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-strong">{s.name}</p>
                  <p className="text-[13px] text-muted">
                    Last used <span className="num">{fmtDateTime(s.lastUsedAt)}</span>
                  </p>
                </div>
                <Button variant="secondary" onClick={() => setTarget(s)}>Log out</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={!!target}
        onClose={() => setTarget(null)}
        onConfirm={() => void onConfirm()}
        title="Log out this phone?"
        message={`${target?.name ?? ''} will need the email and password to sign in again.`}
        confirmLabel="Log out"
        danger
        loading={revoke.isPending}
      />
    </Card>
  );
}

export function SettingsPage() {
  const { user } = useAuth();
  const { theme, toggle } = useTheme();
  const { register, handleSubmit, reset, formState } = useForm({ resolver: zodResolver(changePasswordSchema) });

  const onSubmit = handleSubmit(async (v) => {
    try {
      await api.post('/auth/change-password', v);
      toast.success('Password changed');
      reset();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  });

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Settings" subtitle="Your profile and preferences." />
      <Card>
        <CardHeader title="Profile" icon={<User className="size-[18px]" />} />
        <dl className="grid gap-5 px-6 pb-6 sm:grid-cols-3">
          <DataItem label="Name" value={user?.name} />
          <DataItem label="Email" value={user?.email} />
          <DataItem label="Role" value={user ? ROLE_LABELS[user.role] : ''} />
        </dl>
      </Card>
      <Card>
        <CardHeader title="Appearance" icon={<Palette className="size-[18px]" />} />
        <div className="flex items-center justify-between px-6 pb-6">
          <p className="text-sm text-muted-strong">Theme: <span className="font-medium text-strong capitalize">{theme}</span></p>
          <Button variant="secondary" onClick={toggle}>
            {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />} Switch to {theme === 'dark' ? 'light' : 'dark'}
          </Button>
        </div>
      </Card>
      <Card>
        <CardHeader title="Change password" icon={<KeyRound className="size-[18px]" />} />
        <form onSubmit={onSubmit} className="grid gap-4 px-6 pb-6 sm:grid-cols-2" noValidate>
          <Field label="Current password" error={formState.errors.currentPassword?.message}>
            <Input type="password" autoComplete="current-password" {...register('currentPassword')} />
          </Field>
          <Field label="New password" error={formState.errors.newPassword?.message}>
            <Input type="password" autoComplete="new-password" {...register('newPassword')} />
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" loading={formState.isSubmitting}>Update password</Button>
          </div>
        </form>
      </Card>
      <PhonesCard />
    </div>
  );
}
