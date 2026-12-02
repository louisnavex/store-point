'use client';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { FormLabel } from '@/components/ui/label';
import { addStaff, assignExistingStaff } from './actions';
import { RoleMultiSelect } from './role-multi-select';
import type { Role } from '@/lib/types';

export interface ExistingStaffCandidate {
  id: string;
  name: string;
  email: string;
  storeNames: string[];
}

const roleEnum = z.enum(['ROOT_ADMIN', 'MANAGER', 'INVENTORY', 'SALES_AGENT', 'VIEWER']);

const schema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(6, 'Min 6 chars'),
  roles: z.array(roleEnum).min(1, 'Pick at least one role'),
});
type V = z.infer<typeof schema>;

export function AddStaffForm({
  storeId,
  availableRoles,
  existingUsers = [],
  onClose,
}: {
  storeId: string;
  availableRoles: Role[];
  existingUsers?: ExistingStaffCandidate[];
  onClose?: () => void;
}) {
  const router = useRouter();
  const [mode, setMode] = React.useState<'new' | 'existing'>(
    existingUsers.length > 0 ? 'existing' : 'new',
  );
  const [selectedUserId, setSelectedUserId] = React.useState(existingUsers[0]?.id ?? '');
  const [existingRoles, setExistingRoles] = React.useState<Role[]>(['SALES_AGENT']);
  const [busyExisting, setBusyExisting] = React.useState(false);

  const { control, register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<V>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', email: '', password: '', roles: ['SALES_AGENT'] },
  });

  async function onSubmitNew(v: V) {
    const r = await addStaff(storeId, v);
    if (r?.error) return toast.error(r.error);
    toast.success(`${v.name} added`);
    reset();
    router.refresh();
    onClose?.();
  }

  async function onSubmitExisting(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUserId) return toast.error('Pick a user to assign.');
    if (existingRoles.length === 0) return toast.error('Pick at least one role.');
    setBusyExisting(true);
    const r = await assignExistingStaff(storeId, {
      userId: selectedUserId,
      roles: existingRoles,
    });
    setBusyExisting(false);
    if (r?.error) return toast.error(r.error);
    const picked = existingUsers.find((u) => u.id === selectedUserId);
    toast.success(`${picked?.name ?? 'Staff member'} assigned to this store`);
    router.refresh();
    onClose?.();
  }

  return (
    <div className="space-y-4">
      {existingUsers.length > 0 && (
        <div className="grid grid-cols-2 rounded-lg border bg-muted/50 p-1">
          <button
            type="button"
            onClick={() => setMode('existing')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              mode === 'existing' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            Assign existing ({existingUsers.length})
          </button>
          <button
            type="button"
            onClick={() => setMode('new')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              mode === 'new' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            Create new account
          </button>
        </div>
      )}

      {mode === 'existing' && existingUsers.length > 0 ? (
        <form onSubmit={onSubmitExisting} className="space-y-3">
          <div>
            <FormLabel required hint="Assign an existing team member from another branch">
              Existing staff member
            </FormLabel>
            <select
              value={selectedUserId}
              onChange={(e) => setSelectedUserId(e.target.value)}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              {existingUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.email}){u.storeNames.length > 0 ? ` — ${u.storeNames.join(', ')}` : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <FormLabel required hint="Roles for this store specifically">Roles in this store</FormLabel>
            <RoleMultiSelect
              value={existingRoles}
              onChange={setExistingRoles}
              options={availableRoles}
            />
          </div>
          <Button type="submit" disabled={busyExisting} className="w-full">
            {busyExisting ? 'Assigning…' : 'Assign to store'}
          </Button>
        </form>
      ) : (
        <form onSubmit={handleSubmit(onSubmitNew)} className="space-y-3">
          <div>
            <FormLabel required hint="Staff member's full name as shown in the store">Name</FormLabel>
            <Input placeholder="Full name" {...register('name')} />
            {errors.name && <p className="mt-1 text-xs text-destructive">{errors.name.message}</p>}
          </div>
          <div>
            <FormLabel required hint="They'll use this email address to sign in">Email</FormLabel>
            <Input type="email" placeholder="staff@store.com" {...register('email')} />
            {errors.email && <p className="mt-1 text-xs text-destructive">{errors.email.message}</p>}
          </div>
          <div>
            <FormLabel required hint="They sign in with this">Password</FormLabel>
            <Input type="password" placeholder="At least 6 chars" {...register('password')} />
            {errors.password && <p className="mt-1 text-xs text-destructive">{errors.password.message}</p>}
          </div>
          <div>
            <FormLabel required hint="Permissions are the union of every role you pick">Roles</FormLabel>
            <Controller
              control={control}
              name="roles"
              render={({ field }) => (
                <RoleMultiSelect
                  value={field.value}
                  onChange={field.onChange}
                  options={availableRoles}
                />
              )}
            />
            {errors.roles && <p className="mt-1 text-xs text-destructive">{errors.roles.message}</p>}
          </div>
          <Button type="submit" disabled={isSubmitting} className="w-full">
            {isSubmitting ? 'Adding…' : 'Add to staff'}
          </Button>
        </form>
      )}
    </div>
  );
}
