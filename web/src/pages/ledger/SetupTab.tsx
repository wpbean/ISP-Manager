import { useEffect, useState } from 'react';
import { Pencil, Plus, Tags, Trash2, UsersRound } from 'lucide-react';
import { toast } from 'sonner';
import { ROLE_LABELS, type LedgerCategory, type LedgerDirection, type Partner } from '@isp/shared';
import {
  useCollectors,
  useDeleteLedgerCategory,
  useDeletePartner,
  useLedgerCategories,
  usePartners,
  useSaveLedgerCategory,
  useSavePartner,
} from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import { Avatar, Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, Field, IconButton, Input, Modal, Select, Skeleton, Td, Textarea, Th } from '@/components/ui';

function PartnerModal({ partner, open, onClose }: { partner: Partner | null; open: boolean; onClose: () => void }) {
  const save = useSavePartner(partner?.id);
  const { data: staff } = useCollectors(open);
  const [v, setV] = useState({ name: '', phone: '', sharePercent: '0', userId: '', isActive: true, notes: '' });

  useEffect(() => {
    if (open) {
      setV({
        name: partner?.name ?? '',
        phone: partner?.phone ?? '',
        sharePercent: String(partner?.sharePercent ?? 0),
        userId: partner?.userId ?? '',
        isActive: partner?.isActive ?? true,
        notes: partner?.notes ?? '',
      });
    }
  }, [open, partner]);

  const submit = async () => {
    try {
      await save.mutateAsync({ ...v, sharePercent: Number(v.sharePercent) || 0 });
      toast.success(partner ? 'Partner updated' : 'Partner added');
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={partner ? 'Edit partner' : 'Add partner'}
      subtitle="A partner / manager who pays expenses or collects money for the business."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={save.isPending}>Save</Button></>}
    >
      <form className="grid gap-4 sm:grid-cols-2" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Field label="Name" required className="sm:col-span-2">
          <Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} autoFocus />
        </Field>
        <Field label="Phone">
          <Input numeric value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} />
        </Field>
        <Field label="Profit / loss share" hint="Leave every partner at 0 for an equal split.">
          <Input numeric inputMode="decimal" value={v.sharePercent} onChange={(e) => setV({ ...v, sharePercent: e.target.value.replace(/[^\d.]/g, '') })} trailing="%" />
        </Field>
        <Field label="Staff login" hint="Pre-selects this partner when they add entries." className="sm:col-span-2">
          <Select value={v.userId} onChange={(e) => setV({ ...v, userId: e.target.value })}>
            <option value="">Not linked</option>
            {staff?.map((s) => <option key={s.id} value={s.id}>{s.name} · {ROLE_LABELS[s.role]}</option>)}
          </Select>
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          <Textarea value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} className="min-h-[64px]" />
        </Field>
        <label className="flex items-center gap-2 text-sm text-muted-strong sm:col-span-2">
          <input type="checkbox" className="size-4 accent-[#FCD535]" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />
          Active partner (shares profit / loss and appears in dropdowns)
        </label>
      </form>
    </Modal>
  );
}

function CategoryModal({
  category,
  direction,
  open,
  onClose,
}: {
  category: LedgerCategory | null;
  direction: LedgerDirection;
  open: boolean;
  onClose: () => void;
}) {
  const save = useSaveLedgerCategory(category?.id);
  const [v, setV] = useState({ name: '', isCustomerBill: false, isActive: true });
  useEffect(() => {
    if (open) setV({ name: category?.name ?? '', isCustomerBill: category?.isCustomerBill ?? false, isActive: category?.isActive ?? true });
  }, [open, category]);
  const dir = category?.direction ?? direction;

  const submit = async () => {
    try {
      await save.mutateAsync(category ? v : { ...v, direction: dir });
      toast.success(category ? 'Category updated' : 'Category added');
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={`${category ? 'Edit' : 'Add'} ${dir === 'IN' ? 'income' : 'expense'} category`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={save.isPending}>Save</Button></>}
    >
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Field label="Name" required>
          <Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} autoFocus />
        </Field>
        {dir === 'IN' && (
          <label className="flex items-start gap-2 text-sm text-muted-strong">
            <input type="checkbox" className="mt-0.5 size-4 accent-[#FCD535]" checked={v.isCustomerBill} onChange={(e) => setV({ ...v, isCustomerBill: e.target.checked })} />
            <span>Customer bill — entries can name the customer who paid. Payments recorded with “Add to ledger” use this category.</span>
          </label>
        )}
        <label className="flex items-center gap-2 text-sm text-muted-strong">
          <input type="checkbox" className="size-4 accent-[#FCD535]" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />
          Active (shown when adding entries)
        </label>
      </form>
    </Modal>
  );
}

function CategoryList({
  direction,
  categories,
  canEdit,
  onEdit,
  onDelete,
}: {
  direction: LedgerDirection;
  categories: LedgerCategory[];
  canEdit: boolean;
  onEdit: (c: LedgerCategory | null, d: LedgerDirection) => void;
  onDelete: (c: LedgerCategory) => void;
}) {
  const list = categories.filter((c) => c.direction === direction);
  return (
    <div>
      <div className="flex items-center justify-between px-6 pb-2">
        <p className="text-xs font-medium text-muted-strong">{direction === 'IN' ? 'Income' : 'Expense'} categories</p>
        {canEdit && <Button size="sm" variant="ghost" onClick={() => onEdit(null, direction)}><Plus className="size-4" /> Add</Button>}
      </div>
      <ul>
        {list.map((c) => (
          <li key={c.id} className="flex items-center gap-3 border-t border-hairline px-6 py-2.5">
            <span className={c.isActive ? 'min-w-0 flex-1 truncate text-sm text-strong' : 'min-w-0 flex-1 truncate text-sm text-muted line-through'}>{c.name}</span>
            {c.isCustomerBill && <Badge tone="info">Customer bill</Badge>}
            {!c.isActive && <Badge>Inactive</Badge>}
            <span className="num w-10 text-right text-xs text-muted" title="Entries">{c.entryCount}</span>
            {canEdit && (
              <div className="flex gap-0.5">
                <IconButton label="Edit category" className="size-8" onClick={() => onEdit(c, direction)}><Pencil className="size-3.5" /></IconButton>
                <IconButton label="Delete category" className="size-8 hover:text-down" onClick={() => onDelete(c)}><Trash2 className="size-3.5" /></IconButton>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SetupTab() {
  const { can, user } = useAuth();
  const canEdit = can('ledger:settle');
  const { data: partners, isLoading } = usePartners();
  const { data: categories } = useLedgerCategories();
  const delPartner = useDeletePartner();
  const delCategory = useDeleteLedgerCategory();
  const [editPartner, setEditPartner] = useState<Partner | null | undefined>(undefined);
  const [removePartner, setRemovePartner] = useState<Partner | null>(null);
  const [editCat, setEditCat] = useState<{ c: LedgerCategory | null; d: LedgerDirection } | null>(null);
  const [removeCat, setRemoveCat] = useState<LedgerCategory | null>(null);

  const active = (partners ?? []).filter((p) => p.isActive);
  const shareSum = active.reduce((a, p) => a + p.sharePercent, 0);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Partners"
          subtitle={
            !active.length ? 'Add every partner / manager who pays or receives money for the business.'
              : shareSum === 0 ? `Equal split between ${active.length} active partners`
              : shareSum === 100 ? 'Shares add up to 100%'
              : <span className="text-warn">Shares add up to <span className="num">{shareSum}%</span> — they are scaled to 100% when settling</span>
          }
          icon={<UsersRound className="size-[18px]" />}
          action={canEdit && <Button size="sm" onClick={() => setEditPartner(null)}><Plus className="size-4" /> Add partner</Button>}
        />
        {isLoading ? (
          <div className="space-y-2 px-6 pb-6">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : !partners?.length ? (
          <EmptyState icon={<UsersRound className="size-6" />} title="No partners yet" message="Partners appear in the “Paid by / Received by” dropdown and share the profit or loss." />
        ) : (
          <div className="overflow-x-auto pb-2">
            <table className="w-full text-sm">
              <thead className="border-y border-hairline"><tr><Th>Partner</Th><Th>Phone</Th><Th align="right">Share</Th><Th>Staff login</Th><Th align="right">Entries</Th><Th>Status</Th><Th /></tr></thead>
              <tbody>
                {partners.map((p) => (
                  <tr key={p.id} className="border-b border-hairline last:border-0">
                    <Td>
                      <div className="flex items-center gap-3">
                        <Avatar name={p.name} />
                        <div className="min-w-0">
                          <p className="font-medium text-strong">{p.name}{p.userId === user?.id && <span className="ml-2 text-xs text-muted">(you)</span>}</p>
                          {p.notes && <p className="truncate text-xs text-muted">{p.notes}</p>}
                        </div>
                      </div>
                    </Td>
                    <Td className="num text-muted-strong">{p.phone ?? '—'}</Td>
                    <Td align="right" className="num text-strong">
                      {p.isActive ? (shareSum === 0 ? `${(100 / active.length).toFixed(2).replace(/\.00$/, '')}%` : `${p.sharePercent}%`) : '—'}
                    </Td>
                    <Td className="text-muted-strong">{p.user?.name ?? '—'}</Td>
                    <Td align="right" className="num text-muted-strong">{p.entryCount}</Td>
                    <Td>{p.isActive ? <Badge tone="up" dot>Active</Badge> : <Badge dot>Inactive</Badge>}</Td>
                    <Td align="right">
                      {canEdit && (
                        <div className="flex justify-end gap-1">
                          <IconButton label="Edit partner" onClick={() => setEditPartner(p)}><Pencil className="size-4" /></IconButton>
                          <IconButton label="Delete partner" className="hover:text-down" onClick={() => setRemovePartner(p)}><Trash2 className="size-4" /></IconButton>
                        </div>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Categories" subtitle="Types of income and expenses. Used categories can be deactivated, not deleted." icon={<Tags className="size-[18px]" />} />
        <div className="grid gap-6 pb-4 lg:grid-cols-2">
          <CategoryList direction="OUT" categories={categories ?? []} canEdit={canEdit} onEdit={(c, d) => setEditCat({ c, d })} onDelete={setRemoveCat} />
          <CategoryList direction="IN" categories={categories ?? []} canEdit={canEdit} onEdit={(c, d) => setEditCat({ c, d })} onDelete={setRemoveCat} />
        </div>
      </Card>

      <PartnerModal partner={editPartner ?? null} open={editPartner !== undefined} onClose={() => setEditPartner(undefined)} />
      <CategoryModal category={editCat?.c ?? null} direction={editCat?.d ?? 'OUT'} open={!!editCat} onClose={() => setEditCat(null)} />
      <ConfirmDialog
        open={!!removePartner}
        onClose={() => setRemovePartner(null)}
        danger
        loading={delPartner.isPending}
        title="Delete partner?"
        confirmLabel="Delete"
        message={removePartner?.entryCount ? `${removePartner.name} has ${removePartner.entryCount} entries and cannot be deleted — edit them and untick “Active” instead.` : `Delete ${removePartner?.name}?`}
        onConfirm={async () => {
          try {
            await delPartner.mutateAsync(removePartner!.id);
            toast.success('Partner deleted');
            setRemovePartner(null);
          } catch (e) {
            toast.error(errorMessage(e));
          }
        }}
      />
      <ConfirmDialog
        open={!!removeCat}
        onClose={() => setRemoveCat(null)}
        danger
        loading={delCategory.isPending}
        title="Delete category?"
        confirmLabel="Delete"
        message={removeCat?.entryCount ? `“${removeCat.name}” is used by ${removeCat.entryCount} entries and cannot be deleted — deactivate it instead.` : `Delete “${removeCat?.name}”?`}
        onConfirm={async () => {
          try {
            await delCategory.mutateAsync(removeCat!.id);
            toast.success('Category deleted');
            setRemoveCat(null);
          } catch (e) {
            toast.error(errorMessage(e));
          }
        }}
      />
    </div>
  );
}
