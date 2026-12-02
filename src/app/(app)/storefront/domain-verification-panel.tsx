'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Copy, RefreshCw, ShieldCheck } from 'lucide-react';
import { verifyDomainDns } from './actions';

export function DomainVerificationPanel({
  storeId,
  domain,
  domainStatus,
  token,
  verifiedAt,
  lastCheckedAt,
  canManage = true,
}: {
  storeId: string;
  domain: string | null;
  domainStatus: 'unverified' | 'pending' | 'verified';
  token: string;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  canManage?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);

  const name = domain ? `_storepoint-challenge.${domain}` : '';

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.error('Could not copy — select the value manually.');
    }
  }

  async function verify() {
    setBusy(true);
    const result = await verifyDomainDns(storeId);
    setBusy(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    setMessage(result.message);
    if (result.verified) toast.success('Domain verified');
    else toast.message('Not verified yet', { description: result.message });
    router.refresh();
  }

  if (!domain) {
    return (
      <p className="text-sm text-muted-foreground">
        Add a custom domain above and save to generate a verification token.
      </p>
    );
  }

  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          variant={
            domainStatus === 'verified' ? 'success' : domainStatus === 'pending' ? 'warning' : 'muted'
          }
        >
          {domainStatus === 'verified' ? 'Verified' : domainStatus === 'pending' ? 'Pending DNS' : 'Not verified'}
        </Badge>
        <span className="text-muted-foreground">{domain}</span>
      </div>

      <ol className="list-decimal space-y-2 pl-5 text-muted-foreground">
        <li>
          Point the hostname at this server with an <code>A</code> record (server IP) or{' '}
          <code>CNAME</code> (app host).
        </li>
        <li>
          Add this TXT record so we can confirm you control the domain:
          <div className="mt-2 space-y-2 rounded-md border bg-muted/40 p-3 font-mono text-xs text-foreground">
            <div className="flex items-center justify-between gap-3">
              <span className="break-all">TXT {name}</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => copy(name, 'Record name')}>
                <Copy className="h-3.5 w-3.5" />
              </Button>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="break-all">{token || 'Save once to generate a token'}</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={!token}
                onClick={() => copy(token, 'Token')}
              >
                <Copy className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          <p className="mt-1 text-xs">
            DNS changes can take a few minutes to propagate. Keep the record in place — it is your
            proof of ownership.
          </p>
        </li>
      </ol>

      <div className="flex flex-wrap items-center gap-3">
        {canManage ? (
          <Button type="button" onClick={verify} disabled={busy}>
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
            {busy ? 'Checking DNS…' : 'Check DNS now'}
          </Button>
        ) : null}
        {verifiedAt ? (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5" /> Verified {new Date(verifiedAt).toLocaleString()}
          </span>
        ) : null}
        {lastCheckedAt ? (
          <span className="text-xs text-muted-foreground">
            Last checked {new Date(lastCheckedAt).toLocaleString()}
          </span>
        ) : null}
      </div>

      {message ? <p className="text-xs text-muted-foreground">{message}</p> : null}
    </div>
  );
}
