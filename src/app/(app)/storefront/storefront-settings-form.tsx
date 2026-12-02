'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormLabel } from '@/components/ui/label';
import { SelectInput } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Save, Trash2, UploadCloud } from 'lucide-react';
import type {
  StorefrontBranding,
  StorefrontPayment,
  StorefrontSeo,
  StorefrontShipping,
  StorefrontTheme,
} from '@/lib/types';
import { saveStorefront } from './actions';
import { deleteRemovedMediaAssets, uploadMediaFile } from '@/components/storefront/product-media-uploader';

export interface StorefrontFormInitial {
  slug: string;
  status: 'draft' | 'live' | 'paused';
  domain: string;
  domainStatus: 'unverified' | 'pending' | 'verified';
  theme: StorefrontTheme;
  branding: StorefrontBranding;
  payment: StorefrontPayment;
  shipping: StorefrontShipping;
  seo: StorefrontSeo;
}

const ACCENTS = ['#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#0f172a', '#475569'];

export function StorefrontSettingsForm({
  storeId,
  storefrontId,
  initial,
  onlinePaymentsConfigured,
  canManage = true,
}: {
  storeId: string;
  storefrontId: string;
  initial: StorefrontFormInitial;
  onlinePaymentsConfigured: boolean;
  canManage?: boolean;
}) {
  const router = useRouter();
  const [values, setValues] = React.useState(initial);
  const [savedMedia, setSavedMedia] = React.useState<string[]>(() =>
    [initial.branding.logoDataUrl, initial.theme.heroImageUrl ?? ''].filter(Boolean),
  );
  const [flatRate, setFlatRate] = React.useState((initial.shipping.flatRateCents / 100).toFixed(2));
  const [freeOver, setFreeOver] = React.useState(
    (initial.shipping.freeDeliveryOverCents / 100).toFixed(2),
  );
  const [busy, setBusy] = React.useState(false);
  const [uploading, setUploading] = React.useState<'logo' | 'hero' | null>(null);

  function setTheme(patch: Partial<StorefrontTheme>) {
    setValues((v) => ({ ...v, theme: { ...v.theme, ...patch } }));
  }
  function setBranding(patch: Partial<StorefrontBranding>) {
    setValues((v) => ({ ...v, branding: { ...v.branding, ...patch } }));
  }
  function setPayment(patch: Partial<StorefrontPayment>) {
    setValues((v) => ({ ...v, payment: { ...v.payment, ...patch } }));
  }
  function setShipping(patch: Partial<StorefrontShipping>) {
    setValues((v) => ({ ...v, shipping: { ...v.shipping, ...patch } }));
  }
  function setSeo(patch: Partial<StorefrontSeo>) {
    setValues((v) => ({ ...v, seo: { ...v.seo, ...patch } }));
  }

  async function uploadBrandingAsset(file: File, target: 'logo' | 'hero') {
    setUploading(target);
    try {
      const uploaded = await uploadMediaFile(
        file,
        target === 'logo' ? 'storefront_logo' : 'storefront_hero',
        storefrontId,
      );
      if (target === 'logo') setBranding({ logoDataUrl: uploaded.url });
      else setTheme({ heroImageUrl: uploaded.url });
      toast.success(target === 'logo' ? 'Logo uploaded — save storefront to publish' : 'Hero image uploaded — save storefront to publish');
    } catch (err) {
      toast.error((err as Error).message || 'Upload failed.');
    } finally {
      setUploading(null);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    const flatRateCents = Math.round(Math.max(0, Number(flatRate) || 0) * 100);
    const freeDeliveryOverCents = Math.round(Math.max(0, Number(freeOver) || 0) * 100);
    const result = await saveStorefront(storeId, {
      ...values,
      domain: values.domain || null,
      shipping: { ...values.shipping, flatRateCents, freeDeliveryOverCents },
    });
    setBusy(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    const nextMedia = [values.branding.logoDataUrl, values.theme.heroImageUrl ?? ''].filter(Boolean);
    void deleteRemovedMediaAssets(savedMedia, nextMedia);
    setSavedMedia(nextMedia);
    toast.success('Storefront updated');
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="space-y-8">
      {!canManage && (
        <p className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          You have read-only access to storefront settings. Ask a store manager or administrator to make changes.
        </p>
      )}
      <fieldset disabled={!canManage} className="space-y-8 disabled:opacity-80">
      <section className="space-y-4">
        <div>
          <h3 className="text-base font-semibold">General & domain</h3>
          <p className="text-sm text-muted-foreground">
            The storefront is always reachable at <code>/s/{values.slug}</code>. A custom domain is
            served only after it is verified.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <FormLabel required hint="Public URL address">Storefront slug</FormLabel>
            <Input
              value={values.slug}
              onChange={(event) => setValues({ ...values, slug: event.target.value })}
              maxLength={48}
            />
          </div>
          <div>
            <FormLabel required>Status</FormLabel>
            <SelectInput
              value={values.status}
              onValueChange={(value) => setValues({ ...values, status: value as StorefrontFormInitial['status'] })}
              options={[
                { value: 'draft', label: 'Draft — not public' },
                { value: 'live', label: 'Live — open for orders' },
                { value: 'paused', label: 'Paused — temporarily closed' },
              ]}
            />
          </div>
          <div>
            <FormLabel hint="e.g. shop.example.com">Custom domain</FormLabel>
            <Input
              value={values.domain}
              placeholder="shop.example.com"
              onChange={(event) => setValues({ ...values, domain: event.target.value })}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Save, then add the TXT record below and run the DNS check. {values.domainStatus === 'verified' ? 'This domain is verified.' : ''}
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <FormLabel required>Display name</FormLabel>
            <Input
              value={values.branding.displayName}
              onChange={(event) => setBranding({ displayName: event.target.value })}
              maxLength={80}
            />
          </div>
          <div>
            <FormLabel>Tagline</FormLabel>
            <Input
              value={values.branding.tagline}
              onChange={(event) => setBranding({ tagline: event.target.value })}
              maxLength={160}
            />
          </div>
          <div>
            <FormLabel>Support email</FormLabel>
            <Input
              type="email"
              value={values.branding.supportEmail}
              onChange={(event) => setBranding({ supportEmail: event.target.value })}
              maxLength={160}
            />
          </div>
          <div>
            <FormLabel>Support phone</FormLabel>
            <Input
              value={values.branding.supportPhone}
              onChange={(event) => setBranding({ supportPhone: event.target.value })}
              maxLength={60}
            />
          </div>
        </div>
      </section>

      <section className="space-y-4 border-t pt-6">
        <div>
          <h3 className="text-base font-semibold">Theme & layout</h3>
          <p className="text-sm text-muted-foreground">Changes apply to the public storefront immediately.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <FormLabel>Appearance</FormLabel>
            <SelectInput
              value={values.theme.mode}
              onValueChange={(value) => setTheme({ mode: value as StorefrontTheme['mode'] })}
              options={[
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
          </div>
          <div>
            <FormLabel>Font</FormLabel>
            <SelectInput
              value={values.theme.font}
              onValueChange={(value) => setTheme({ font: value as StorefrontTheme['font'] })}
              options={[
                { value: 'sans', label: 'Sans' },
                { value: 'serif', label: 'Serif' },
                { value: 'mono', label: 'Mono' },
              ]}
            />
          </div>
          <div>
            <FormLabel>Product layout</FormLabel>
            <SelectInput
              value={values.theme.layout}
              onValueChange={(value) => setTheme({ layout: value as StorefrontTheme['layout'] })}
              options={[
                { value: 'grid', label: 'Grid' },
                { value: 'list', label: 'List' },
              ]}
            />
          </div>
        </div>
        <div>
          <FormLabel>Accent colour</FormLabel>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="color"
              value={values.theme.accent}
              onChange={(event) => setTheme({ accent: event.target.value })}
              className="h-10 w-16 cursor-pointer rounded-md border bg-background"
              aria-label="Accent colour"
            />
            <Input
              value={values.theme.accent}
              onChange={(event) => setTheme({ accent: event.target.value })}
              className="max-w-[10rem]"
            />
            {ACCENTS.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => setTheme({ accent: color })}
                className="h-7 w-7 rounded-full ring-2 ring-transparent hover:ring-primary/60"
                style={{ background: color }}
                aria-label={`Use accent ${color}`}
              />
            ))}
          </div>
        </div>
        <div className="grid gap-4">
          <div>
            <FormLabel>Hero headline</FormLabel>
            <Input
              value={values.theme.heroHeadline}
              onChange={(event) => setTheme({ heroHeadline: event.target.value })}
              maxLength={120}
            />
          </div>
          <div>
            <FormLabel>Hero subheading</FormLabel>
            <Textarea
              value={values.theme.heroSubhead}
              onChange={(event) => setTheme({ heroSubhead: event.target.value })}
              maxLength={240}
              rows={2}
            />
          </div>
          <div>
            <FormLabel hint="Optional announcement bar">Banner text</FormLabel>
            <Input
              value={values.theme.bannerText}
              onChange={(event) => setTheme({ bannerText: event.target.value })}
              maxLength={160}
            />
          </div>
          <div>
            <FormLabel hint="Optional editorial cover image (up to 5 MB)">Hero cover image</FormLabel>
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex h-20 w-36 items-center justify-center overflow-hidden rounded-md border bg-muted">
                {values.theme.heroImageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={values.theme.heroImageUrl}
                    alt="Storefront hero"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="px-2 text-center text-xs text-muted-foreground">Default showcase</span>
                )}
              </div>
              {canManage ? (
                <div className="flex items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-sm hover:bg-accent/5">
                    <UploadCloud className="h-4 w-4 text-muted-foreground" />
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      disabled={uploading === 'hero'}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void uploadBrandingAsset(file, 'hero');
                        event.target.value = '';
                      }}
                    />
                    {uploading === 'hero' ? 'Uploading…' : 'Upload cover'}
                  </label>
                  {values.theme.heroImageUrl ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-destructive"
                      onClick={() => setTheme({ heroImageUrl: '' })}
                    >
                      <Trash2 className="h-4 w-4" /> Remove
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <section className="space-y-4 border-t pt-6">
        <div>
          <h3 className="text-base font-semibold">White labelling</h3>
          <p className="text-sm text-muted-foreground">
            Your logo, footer, and support details replace platform branding.
          </p>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-md border bg-muted">
            {values.branding.logoDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={values.branding.logoDataUrl} alt="Storefront logo" className="h-full w-full object-cover" />
            ) : (
              <span className="text-xs text-muted-foreground">No logo</span>
            )}
          </div>
          {canManage ? (
            <>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-sm hover:bg-accent/5">
                <UploadCloud className="h-4 w-4 text-muted-foreground" />
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="hidden"
                  disabled={uploading === 'logo'}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadBrandingAsset(file, 'logo');
                    event.target.value = '';
                  }}
                />
                {uploading === 'logo' ? 'Uploading…' : 'Upload logo'}
              </label>
              {values.branding.logoDataUrl ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  onClick={() => setBranding({ logoDataUrl: '' })}
                >
                  Remove
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
        <div>
          <FormLabel>Footer text</FormLabel>
          <Input
            value={values.branding.footerText}
            onChange={(event) => setBranding({ footerText: event.target.value })}
            maxLength={240}
            placeholder="e.g. Family-run since 1998 · Lagos"
          />
        </div>
        <label className="flex items-start gap-3 rounded-md border p-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={values.branding.whiteLabel === 1}
            onChange={(event) => setBranding({ whiteLabel: event.target.checked ? 1 : 0 })}
          />
          <span>
            <span className="font-medium">Hide platform branding</span>
            <span className="block text-muted-foreground">
              Removes the “Powered by” line from the storefront and order pages.
            </span>
          </span>
        </label>
      </section>

      <section className="space-y-4 border-t pt-6">
        <div>
          <h3 className="text-base font-semibold">Checkout & payments</h3>
          <p className="text-sm text-muted-foreground">
            Online payments run through OpenPay. API secrets stay in the server environment — only
            the merchant id and publishable key are stored here.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <FormLabel required>Payment mode</FormLabel>
            <SelectInput
              value={values.payment.mode}
              onValueChange={(value) => setPayment({ mode: value as StorefrontPayment['mode'] })}
              options={[
                { value: 'manual', label: 'Pay on delivery / in store' },
                { value: 'online', label: 'Online via OpenPay' },
              ]}
            />
          </div>
          <div>
            <FormLabel required hint="Must match the store ledger">Currency</FormLabel>
            <Input
              value={values.payment.currency}
              onChange={(event) => setPayment({ currency: event.target.value.toUpperCase() })}
              maxLength={8}
            />
          </div>
          <div>
            <FormLabel hint="OpenPay merchant UUID">Merchant ID</FormLabel>
            <Input
              value={values.payment.merchantId}
              onChange={(event) => setPayment({ merchantId: event.target.value })}
              maxLength={120}
            />
          </div>
          <div>
            <FormLabel hint="Safe to expose in the browser">Publishable key</FormLabel>
            <Input
              value={values.payment.publicKey}
              onChange={(event) => setPayment({ publicKey: event.target.value })}
              maxLength={200}
            />
          </div>
          <div>
            <FormLabel>Preferred provider</FormLabel>
            <SelectInput
              value={values.payment.providerPreference}
              onValueChange={(value) =>
                setPayment({ providerPreference: value as StorefrontPayment['providerPreference'] })
              }
              options={[
                { value: '', label: 'OpenPay routing (automatic)' },
                { value: 'paystack', label: 'Paystack' },
                { value: 'flutterwave', label: 'Flutterwave' },
                { value: 'korapay', label: 'Korapay' },
                { value: 'hyperswitch', label: 'Hyperswitch' },
              ]}
            />
          </div>
          <div>
            <FormLabel hint="1–240 minutes">Checkout stock hold</FormLabel>
            <Input
              type="number"
              min={1}
              max={240}
              value={values.payment.inventoryHoldMinutes}
              onChange={(event) =>
                setPayment({ inventoryHoldMinutes: Math.max(1, Number(event.target.value) || 30) })
              }
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Unpaid orders hold stock for this long, then release it automatically.
            </p>
          </div>
        </div>
        {values.payment.mode === 'online' && !onlinePaymentsConfigured ? (
          <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            Online payments are selected but <code>OPENPAY_SECRET_KEY</code> is not set on the
            server, so checkout will refuse online orders until it is configured.
          </p>
        ) : null}
      </section>

      <section className="space-y-4 border-t pt-6">
        <div>
          <h3 className="text-base font-semibold">Fulfilment & shipping</h3>
          <p className="text-sm text-muted-foreground">
            Shipping is added server-side at checkout. Leave the rate at 0 for free delivery.
          </p>
        </div>
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <input
              type="checkbox"
              checked={values.shipping.pickupEnabled === 1}
              onChange={(event) => setShipping({ pickupEnabled: event.target.checked ? 1 : 0 })}
            />
            Offer pickup
          </label>
          <label className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <input
              type="checkbox"
              checked={values.shipping.deliveryEnabled === 1}
              onChange={(event) => setShipping({ deliveryEnabled: event.target.checked ? 1 : 0 })}
            />
            Offer delivery
          </label>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <FormLabel hint="Major units">Flat delivery rate</FormLabel>
            <Input
              type="number"
              min={0}
              step="0.01"
              value={flatRate}
              onChange={(event) => setFlatRate(event.target.value)}
            />
          </div>
          <div>
            <FormLabel hint="0 disables free-delivery threshold">Free delivery over</FormLabel>
            <Input
              type="number"
              min={0}
              step="0.01"
              value={freeOver}
              onChange={(event) => setFreeOver(event.target.value)}
            />
          </div>
          <div className="sm:col-span-2">
            <FormLabel>Delivery note</FormLabel>
            <Input
              value={values.shipping.note}
              onChange={(event) => setShipping({ note: event.target.value })}
              maxLength={240}
              placeholder="e.g. Delivery within 24 hours inside the city"
            />
          </div>
        </div>
      </section>

      <section className="space-y-4 border-t pt-6">
        <div>
          <h3 className="text-base font-semibold">SEO</h3>
          <p className="text-sm text-muted-foreground">Used for the storefront page title and description.</p>
        </div>
        <div className="grid gap-4">
          <div>
            <FormLabel>Page title</FormLabel>
            <Input
              value={values.seo.title}
              onChange={(event) => setSeo({ title: event.target.value })}
              maxLength={80}
            />
          </div>
          <div>
            <FormLabel>Meta description</FormLabel>
            <Textarea
              value={values.seo.description}
              onChange={(event) => setSeo({ description: event.target.value })}
              maxLength={200}
              rows={2}
            />
          </div>
        </div>
      </section>

      </fieldset>

      {canManage ? (
        <div className="border-t pt-4">
          <Button type="submit" disabled={busy}>
            <Save className="h-4 w-4" /> {busy ? 'Saving…' : 'Save storefront'}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
