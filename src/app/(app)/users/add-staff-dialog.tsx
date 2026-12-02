'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { AddStaffForm, type ExistingStaffCandidate } from './add-staff-form';
import { UserPlus } from 'lucide-react';
import type { Role } from '@/lib/types';

export function AddStaffDialog({
  storeId,
  availableRoles,
  existingUsers = [],
}: {
  storeId: string;
  availableRoles: Role[];
  existingUsers?: ExistingStaffCandidate[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <UserPlus className="h-4 w-4" /> Add staff
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add staff member</DialogTitle>
          <DialogDescription>
            {existingUsers.length > 0
              ? 'Assign an existing staff member from another branch or create a new user account.'
              : 'Creates a user account and assigns them to this store with the role you pick.'}
          </DialogDescription>
        </DialogHeader>
        <AddStaffForm
          storeId={storeId}
          availableRoles={availableRoles}
          existingUsers={existingUsers}
          onClose={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
