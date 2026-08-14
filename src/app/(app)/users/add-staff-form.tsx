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
import { addStaff } from './actions';
import { RoleMultiSelect } from './role-multi-select';
import type { Role } from '@/lib/types';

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
  onClose,
}: {
  storeId: string;
  availableRoles: Role[];
  onClose?: () => void;
}) {
  const router = useRouter();
  const { control, register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<V>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', email: '', password: '', roles: ['SALES_AGENT'] },
  });

  async function onSubmit(v: V) {
    const r = await addStaff(storeId, v);
    if (r?.error) return toast.error(r.error);
    toast.success(`${v.name} added`);
    reset();
    router.refresh();
    onClose?.();
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-3">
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
  );
}
