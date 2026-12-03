'use client';

import * as React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Heart,
  LayoutGrid,
  List,
  Mail,
  Minus,
  PackageSearch,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Store,
  Tag,
  Trash2,
  Truck,
  X,
  type LucideIcon,
} from 'lucide-react';
import { formatMoney } from '@/lib/utils';
import { searchProducts } from '@/lib/storefront/search';
import type {
  PublicProductVariant,
  PublicStorefrontProduct,
  StorefrontBranding,
  StorefrontPaymentMode,
  StorefrontShipping,
  StorefrontTheme,
} from '@/lib/types';
import { placeStorefrontOrder, validateStorefrontCoupon, submitStorefrontContact } from '@/app/s/[slug]/actions';
import { ProductQuickViewModal } from './product-quick-view';
import { TrackOrderModal } from './track-order-modal';

interface Props {
  storefrontSlug: string;
  isCustomDomain: boolean;
  storeName: string;
  currency: string;
  products: PublicStorefrontProduct[];
  allCategories?: {
    id: string;
    name: string;
    description?: string;
    parentId?: string | null;
    productCount?: number;
  }[];
  theme: StorefrontTheme;
  branding: StorefrontBranding;
  shipping: StorefrontShipping;
  accentHsl: string;
  accentFg: string;
  onlinePaymentsConfigured: boolean;
  paymentMode: StorefrontPaymentMode;
  holdMinutes: number;
}

type Cart = Record<string, number>;
type Sort = 'featured' | 'price-asc' | 'price-desc' | 'name' | 'discount';
type Filter = 'all' | 'in-stock' | 'featured' | 'on-sale' | 'saved';
type CheckoutStep = 'bag' | 'details';

interface AppliedCoupon {
  code: string;
  description: string;
  discountType: 'percent' | 'fixed';
  discountValue: number;
  minOrderCents: number;
  discountCents: number;
}

const FONT_CLASS: Record<StorefrontTheme['font'], string> = {
  sans: 'font-sans',
  serif: 'font-serif',
  mono: 'font-mono',
};

function cartLineKey(productId: string, variantId?: string | null): string {
  return variantId ? `${productId}::${variantId}` : productId;
}

function money(cents: number, currency: string) {
  return formatMoney(cents, currency);
}

function discountPercent(product: PublicStorefrontProduct): number {
  if (product.compareAtPriceCents === null || product.compareAtPriceCents <= product.priceCents) {
    return 0;
  }
  return Math.round(
    ((product.compareAtPriceCents - product.priceCents) / product.compareAtPriceCents) * 100,
  );
}

function ProductCard({
  product,
  currency,
  isDark,
  list,
  wishlisted,
  onToggleWishlist,
  onQuickView,
  className = '',
  controls,
}: {
  product: PublicStorefrontProduct;
  currency: string;
  isDark: boolean;
  list: boolean;
  wishlisted: boolean;
  onToggleWishlist: (productId: string) => void;
  onQuickView: (product: PublicStorefrontProduct) => void;
  className?: string;
  controls: React.ReactNode;
}) {
  const soldOut = product.trackStock === 1 && product.availableQty <= 0;
  const lowStock = product.trackStock === 1 && product.availableQty > 0 && product.availableQty <= 3;
  const pctOff = discountPercent(product);
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const border = isDark ? 'border-white/10' : 'border-slate-200/80';
  const surface = isDark ? 'bg-white/[0.04]' : 'bg-white';
  const stockLabel =
    product.trackStock === 0
      ? 'Service'
      : soldOut
        ? 'Sold out'
        : lowStock
          ? `Only ${product.availableQty} left`
          : 'In stock';

  return (
    <article
      id={product.id}
      className={`group flex overflow-hidden rounded-2xl border ${border} ${surface} ${
        list ? 'flex-row' : 'flex-col'
      } transition duration-300 hover:-translate-y-0.5 hover:shadow-[0_24px_60px_-36px_rgba(15,23,42,0.45)] ${className}`}
    >
      <div
        className={`relative shrink-0 overflow-hidden ${
          list
            ? 'w-28 self-stretch sm:w-56'
            : 'aspect-[4/3]'
        } ${soldOut ? 'opacity-75' : ''}`}
      >
        <button
          type="button"
          onClick={() => onQuickView(product)}
          aria-label={`Inspect ${product.name}`}
          className="relative block h-full w-full min-h-[7rem] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--store-accent)]"
        >
          {product.images[0] ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={product.images[0]}
                alt={product.name}
                referrerPolicy="no-referrer"
                className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
              />
              {product.images[1] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={product.images[1]}
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 h-full w-full object-cover opacity-0 transition duration-500 group-hover:opacity-100"
                />
              ) : null}
            </>
          ) : (
            <div
              className="absolute inset-0 flex items-center justify-center"
              style={{ background: 'var(--store-accent-soft)' }}
            >
              <span
                className="text-4xl font-semibold tracking-tight opacity-70 sm:text-5xl"
                style={{ color: 'var(--store-accent)' }}
              >
                {(product.name.trim()[0] ?? '?').toUpperCase()}
              </span>
            </div>
          )}
        </button>

        {/* At most one concise corner tag to keep photography clean */}
        {soldOut ? (
          <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-slate-950/85 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white sm:left-3 sm:top-3 sm:px-2">
            Sold out
          </span>
        ) : pctOff > 0 ? (
          <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white sm:left-3 sm:top-3 sm:px-2">
            −{pctOff}%
          </span>
        ) : product.featured === 1 ? (
          <span
            className="pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider shadow-sm sm:left-3 sm:top-3 sm:px-2"
            style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
          >
            <Star className="h-2.5 w-2.5 fill-current" /> <span className="hidden sm:inline">Featured</span>
          </span>
        ) : null}

        <button
          type="button"
          onClick={() => onToggleWishlist(product.id)}
          aria-pressed={wishlisted}
          aria-label={wishlisted ? `Remove ${product.name} from saved items` : `Save ${product.name}`}
          className={`absolute right-2 top-2 flex h-10 w-10 items-center justify-center rounded-full border backdrop-blur-md transition sm:right-3 sm:top-3 sm:h-8 sm:w-8 ${
            wishlisted
              ? 'border-rose-300 bg-white/95 text-rose-500 shadow-sm'
              : isDark
                ? 'border-white/15 bg-slate-950/65 text-slate-200 hover:bg-slate-900'
                : 'border-slate-200/80 bg-white/90 text-slate-600 hover:text-slate-900'
          }`}
        >
          <Heart className={`h-4 w-4 ${wishlisted ? 'fill-current' : ''}`} />
        </button>

        {product.images.length > 1 ? (
          <div className="pointer-events-none absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/40 px-2 py-1 backdrop-blur-sm sm:bottom-2.5">
            {product.images.slice(0, 6).map((_, idx) => (
              <span
                key={idx}
                className={`h-1 w-1 rounded-full ${idx === 0 ? 'bg-white' : 'bg-white/45'}`}
              />
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-1 flex-col p-3 sm:p-4.5">
        <p className={`truncate text-[10px] font-semibold uppercase tracking-[0.16em] ${muted}`}>
          {product.categoryParentName ? (
            <>
              <span>{product.categoryParentName}</span>
              <span className="mx-1 opacity-40">/</span>
              <span>{product.categoryName}</span>
            </>
          ) : (
            product.categoryName || product.sku
          )}
        </p>
        <h3 className="mt-1 line-clamp-2 text-[13px] sm:text-[15px] font-semibold leading-snug tracking-tight">
          <button
            type="button"
            onClick={() => onQuickView(product)}
            className="text-left transition hover:opacity-75 focus-visible:outline-none focus-visible:underline"
          >
            {product.name}
          </button>
        </h3>
        {product.description ? (
          <p className={`mt-1 line-clamp-2 text-xs leading-relaxed sm:text-sm ${list ? '' : 'hidden sm:block'} ${muted}`}>
            {product.description}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-1.5 sm:mt-3 sm:gap-2">
          <div className="flex flex-wrap items-baseline gap-1.5 sm:gap-2">
            <p className="text-sm font-semibold tracking-tight tabular-nums sm:text-lg">
              {money(product.priceCents, currency)}
            </p>
            {pctOff > 0 ? (
              <span className={`text-[11px] line-through tabular-nums sm:text-xs ${muted}`}>
                {money(product.compareAtPriceCents!, currency)}
              </span>
            ) : null}
          </div>
          <span
            className={`text-[10px] sm:text-[11px] font-medium ${
              soldOut ? 'text-rose-500' : lowStock ? 'text-amber-600' : muted
            }`}
          >
            {stockLabel}
          </span>
        </div>
        <div className="mt-auto pt-2.5 sm:pt-4">{controls}</div>
      </div>
    </article>
  );
}

export function StorefrontShop({
  storefrontSlug,
  isCustomDomain,
  storeName,
  currency,
  products,
  allCategories = [],
  theme,
  branding,
  shipping,
  accentHsl,
  accentFg,
  onlinePaymentsConfigured,
  paymentMode,
  holdMinutes,
}: Props) {
  const isDark = theme.mode === 'dark';
  const [cart, setCart] = React.useState<Cart>({});
  const [wishlist, setWishlist] = React.useState<string[]>([]);
  const [hydrated, setHydrated] = React.useState(false);
  const [cartOpen, setCartOpen] = React.useState(false);
  const [quickView, setQuickView] = React.useState<PublicStorefrontProduct | null>(null);
  const [trackOpen, setTrackOpen] = React.useState(false);
  const [contactOpen, setContactOpen] = React.useState(false);
  const [step, setStep] = React.useState<CheckoutStep>('bag');
  const [query, setQuery] = React.useState('');
  const [sort, setSort] = React.useState<Sort>('featured');
  const [filter, setFilter] = React.useState<Filter>('all');
  const [category, setCategory] = React.useState('all');
  const [layout, setLayout] = React.useState<'grid' | 'list'>(theme.layout);

  const [couponInput, setCouponInput] = React.useState('');
  const [appliedCoupon, setAppliedCoupon] = React.useState<AppliedCoupon | null>(null);
  const [couponBusy, setCouponBusy] = React.useState(false);
  const [couponError, setCouponError] = React.useState<string | null>(null);

  const [form, setForm] = React.useState({
    customerName: '',
    customerEmail: '',
    customerPhone: '',
    fulfillment: (shipping.pickupEnabled ? 'pickup' : 'delivery') as 'pickup' | 'delivery',
    shippingAddress: '',
    note: '',
  });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [bannerDismissed, setBannerDismissed] = React.useState(false);
  const [stockNotice, setStockNotice] = React.useState<string | null>(null);
  const [heroIndex, setHeroIndex] = React.useState(0);
  const [isHeroHovered, setIsHeroHovered] = React.useState(false);
  const heroTouchStartX = React.useRef<number | null>(null);
  const heroTouchStartY = React.useRef<number | null>(null);
  const heroPointerStartX = React.useRef<number | null>(null);
  const heroIsSwiping = React.useRef(false);

  const idempotencyKey = React.useRef<string | null>(null);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  const cartStorageKey = `storepoint-cart:${storefrontSlug}`;
  const wishlistStorageKey = `storepoint-wishlist:${storefrontSlug}`;

  React.useEffect(() => {
    try {
      const productById = new Map(products.map((p) => [p.id, p]));
      const rawCart = window.localStorage.getItem(cartStorageKey);
      if (rawCart) {
        const parsed = JSON.parse(rawCart) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object') {
          const nextCart: Cart = {};
          let adjusted = false;
          for (const [key, qty] of Object.entries(parsed)) {
            const [productId, variantId] = key.split('::');
            const product = productById.get(productId);
            if (!product) {
              adjusted = true;
              continue;
            }
            const variant = variantId
              ? product.variants?.find((v) => v.id === variantId)
              : undefined;
            if (variantId && !variant) {
              adjusted = true;
              continue;
            }
            const n = Number(qty);
            if (!Number.isInteger(n) || n <= 0) continue;
            const avail = variant
              ? Math.min(variant.stockQty, product.availableQty)
              : product.availableQty;
            const cap = product.trackStock === 1 ? Math.min(25, Math.max(0, avail)) : 25;
            if (cap <= 0) {
              adjusted = true;
              continue;
            }
            if (n > cap) {
              adjusted = true;
              nextCart[key] = cap;
            } else {
              nextCart[key] = n;
            }
          }
          setCart(nextCart);
          if (adjusted) {
            setStockNotice('Some saved cart quantities were adjusted to match current stock.');
          }
        }
      }
      const rawWish = window.localStorage.getItem(wishlistStorageKey);
      if (rawWish) {
        const parsedWish = JSON.parse(rawWish) as unknown;
        if (Array.isArray(parsedWish)) {
          setWishlist(parsedWish.filter((v): v is string => typeof v === 'string' && productById.has(v)));
        }
      }
    } catch {
      // Ignore storage access errors in private contexts.
    } finally {
      setHydrated(true);
    }
  }, [cartStorageKey, wishlistStorageKey, products]);

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(cartStorageKey, JSON.stringify(cart));
    } catch {
      // ignore
    }
  }, [cart, cartStorageKey, hydrated]);

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(wishlistStorageKey, JSON.stringify(wishlist));
    } catch {
      // ignore
    }
  }, [wishlist, wishlistStorageKey, hydrated]);

  const wishlistSet = React.useMemo(() => new Set(wishlist), [wishlist]);

  const lines = React.useMemo(
    () =>
      Object.entries(cart)
        .map(([key, qty]) => {
          const [productId, variantId] = key.split('::');
          const product = products.find((item) => item.id === productId);
          if (!product) return null;
          const variant = variantId ? product.variants?.find((v) => v.id === variantId) ?? null : null;
          if (variantId && !variant) return null;
          const unitPriceCents = variant ? variant.priceCents : product.priceCents;
          const availableQty = variant
            ? product.trackStock === 1
              ? Math.min(variant.stockQty, product.availableQty)
              : variant.stockQty
            : product.availableQty;
          return { key, product, variant, unitPriceCents, availableQty, qty };
        })
        .filter(
          (
            line,
          ): line is {
            key: string;
            product: PublicStorefrontProduct;
            variant: PublicProductVariant | null;
            unitPriceCents: number;
            availableQty: number;
            qty: number;
          } => !!line,
        ),
    [cart, products],
  );

  const subtotal = lines.reduce((total, line) => total + line.unitPriceCents * line.qty, 0);

  // Recalculate client preview discount if cart changes cleanly.
  const effectiveDiscount = React.useMemo(() => {
    if (!appliedCoupon || subtotal <= 0) return 0;
    if (subtotal < appliedCoupon.minOrderCents) return 0;
    const raw =
      appliedCoupon.discountType === 'percent'
        ? Math.floor((subtotal * appliedCoupon.discountValue) / 100)
        : appliedCoupon.discountValue;
    return Math.min(raw, subtotal);
  }, [appliedCoupon, subtotal]);

  const couponBelowMinimum =
    appliedCoupon !== null && subtotal > 0 && subtotal < appliedCoupon.minOrderCents;

  const freeOver = shipping.freeDeliveryOverCents;
  const deliveryFee =
    form.fulfillment === 'delivery' && shipping.deliveryEnabled === 1
      ? freeOver > 0 && subtotal >= freeOver
        ? 0
        : shipping.flatRateCents
      : 0;
  const total = Math.max(0, subtotal - effectiveDiscount) + deliveryFee;
  const itemCount = lines.reduce((count, line) => count + line.qty, 0);
  const wouldExceedStock = lines.some(
    (line) => line.product.trackStock === 1 && line.qty > line.availableQty,
  );

  const featured = products.filter((product) => product.featured === 1);
  const hasFeatured = featured.length > 0;
  const saleProducts = products.filter((product) => discountPercent(product) > 0);
  const hasSales = saleProducts.length > 0;

  const categoryTaxonomy = React.useMemo(() => {
    const catMap = new Map<
      string,
      {
        id: string;
        name: string;
        parentId: string | null;
        description?: string;
        count: number;
        subcategories: Array<{ id: string; name: string; count: number; description?: string }>;
      }
    >();

    if (allCategories && allCategories.length > 0) {
      for (const cat of allCategories) {
        catMap.set(cat.id, {
          id: cat.id,
          name: cat.name,
          parentId: cat.parentId ?? null,
          description: cat.description,
          count: 0,
          subcategories: [],
        });
      }
    }

    for (const p of products) {
      if (p.categoryParentId && p.categoryParentName && !catMap.has(p.categoryParentId)) {
        catMap.set(p.categoryParentId, {
          id: p.categoryParentId,
          name: p.categoryParentName,
          parentId: null,
          count: 0,
          subcategories: [],
        });
      }
      if (p.categoryId && p.categoryName && !catMap.has(p.categoryId)) {
        catMap.set(p.categoryId, {
          id: p.categoryId,
          name: p.categoryName,
          parentId: p.categoryParentId ?? null,
          count: 0,
          subcategories: [],
        });
      }
    }

    for (const p of products) {
      if (p.categoryId && catMap.has(p.categoryId)) {
        catMap.get(p.categoryId)!.count += 1;
      }
      if (p.categoryParentId && p.categoryParentId !== p.categoryId && catMap.has(p.categoryParentId)) {
        catMap.get(p.categoryParentId)!.count += 1;
      }
    }

    const parents: Array<{
      id: string;
      name: string;
      count: number;
      description?: string;
      subcategories: Array<{ id: string; name: string; count: number; description?: string }>;
    }> = [];

    const orphanSubs: Array<{ id: string; name: string; parentId: string; count: number; description?: string }> = [];

    for (const item of catMap.values()) {
      if (!item.parentId) {
        parents.push({
          id: item.id,
          name: item.name,
          count: item.count,
          description: item.description,
          subcategories: [],
        });
      } else {
        orphanSubs.push({
          id: item.id,
          name: item.name,
          parentId: item.parentId,
          count: item.count,
          description: item.description,
        });
      }
    }

    const parentLookup = new Map(parents.map((p) => [p.id, p]));
    for (const sub of orphanSubs) {
      const parent = parentLookup.get(sub.parentId);
      if (parent) {
        parent.subcategories.push({
          id: sub.id,
          name: sub.name,
          count: sub.count,
          description: sub.description,
        });
      } else {
        parents.push({
          id: sub.id,
          name: sub.name,
          count: sub.count,
          description: sub.description,
          subcategories: [],
        });
      }
    }

    parents.sort((a, b) => a.name.localeCompare(b.name));
    for (const p of parents) {
      p.subcategories.sort((a, b) => a.name.localeCompare(b.name));
    }

    return {
      parents,
      lookup: catMap,
    };
  }, [allCategories, products]);

  const activeCategoryObj = categoryTaxonomy.lookup.get(category);
  const activeParentCategory = activeCategoryObj
    ? activeCategoryObj.parentId
      ? categoryTaxonomy.lookup.get(activeCategoryObj.parentId)
      : activeCategoryObj
    : null;
  const availableSubcategories = activeParentCategory
    ? categoryTaxonomy.parents.find((p) => p.id === activeParentCategory.id)?.subcategories ?? []
    : [];

  const searched = React.useMemo(() => searchProducts(products, query), [products, query]);
  const filtered = React.useMemo(
    () =>
      searched.filter((product) => {
        if (category !== 'all') {
          const isDirect = product.categoryId === category;
          const isParent = product.categoryParentId === category;
          if (!isDirect && !isParent) return false;
        }
        if (filter === 'featured') return product.featured === 1;
        if (filter === 'in-stock') return !(product.trackStock === 1 && product.availableQty <= 0);
        if (filter === 'on-sale') return discountPercent(product) > 0;
        if (filter === 'saved') return wishlistSet.has(product.id);
        return true;
      }),
    [searched, filter, category, wishlistSet],
  );
  const sorted = React.useMemo(() => {
    const rows = filtered.slice();
    if (sort === 'price-asc') rows.sort((a, b) => a.priceCents - b.priceCents);
    else if (sort === 'price-desc') rows.sort((a, b) => b.priceCents - a.priceCents);
    else if (sort === 'name') rows.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === 'discount') rows.sort((a, b) => discountPercent(b) - discountPercent(a));
    else rows.sort((a, b) => b.featured - a.featured);
    return rows;
  }, [filtered, sort]);

  const browsing = query.trim().length > 0 || filter !== 'all' || category !== 'all';
  const availableCount = products.filter(
    (product) => !(product.trackStock === 1 && product.availableQty <= 0),
  ).length;

  const announcement =
    theme.bannerText ||
    (shipping.deliveryEnabled === 1 && freeOver > 0
      ? `Free delivery on orders over ${money(freeOver, currency)}`
      : '');

  const trustItems: Array<{ icon: LucideIcon; title: string; text: string }> = [];
  if (shipping.pickupEnabled) {
    trustItems.push({ icon: Store, title: 'Local pickup', text: 'Collect from the store' });
  }
  if (shipping.deliveryEnabled) {
    trustItems.push({
      icon: Truck,
      title: 'Delivery',
      text:
        shipping.flatRateCents > 0
          ? `${money(shipping.flatRateCents, currency)} flat${
              freeOver > 0 ? `, free over ${money(freeOver, currency)}` : ''
            }`
          : 'Free delivery',
    });
  }
  trustItems.push({
    icon: ShieldCheck,
    title: 'Secure checkout',
    text: paymentMode === 'online' ? 'Processed by OpenPay' : 'Pay on collection',
  });

  const cartSignature = `${lines.map((line) => `${line.key}:${line.qty}`).join('|')}|${appliedCoupon?.code ?? ''}`;

  React.useEffect(() => {
    idempotencyKey.current = null;
  }, [cartSignature]);

  React.useEffect(() => {
    if (!cartOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCartOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [cartOpen]);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      searchRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      searchRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  React.useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [step, cartOpen]);

  function add(product: PublicStorefrontProduct, delta = 1, variant?: PublicProductVariant | null) {
    const key = cartLineKey(product.id, variant?.id);
    const avail = variant
      ? Math.min(variant.stockQty, product.availableQty)
      : product.availableQty;
    setCart((current) => {
      const qty = current[key] ?? 0;
      const cap = product.trackStock === 1 ? Math.min(25, avail) : 25;
      if (qty >= cap) return current;
      return { ...current, [key]: Math.min(cap, qty + delta) };
    });
  }

  function setQty(key: string, qty: number) {
    setCart((current) => {
      const next = { ...current };
      const [productId, variantId] = key.split('::');
      const product = products.find((item) => item.id === productId);
      const variant = variantId ? product?.variants?.find((v) => v.id === variantId) : undefined;
      const avail = variant
        ? Math.min(variant.stockQty, product?.availableQty ?? 0)
        : (product?.availableQty ?? 0);
      const cap = product?.trackStock === 1 ? Math.min(25, avail) : 25;
      if (qty <= 0 || cap <= 0) delete next[key];
      else next[key] = Math.min(qty, cap);
      return next;
    });
  }

  function getInCartQty(productId: string, variantId?: string | null): number {
    return cart[cartLineKey(productId, variantId)] ?? 0;
  }

  function toggleWishlist(productId: string) {
    setWishlist((current) =>
      current.includes(productId)
        ? current.filter((id) => id !== productId)
        : [...current, productId],
    );
  }

  function openCart(nextStep: CheckoutStep = 'bag') {
    setStep(nextStep);
    setError(null);
    setCartOpen(true);
  }

  async function applyCoupon(event: React.FormEvent) {
    event.preventDefault();
    if (couponBusy) return;
    const code = couponInput.trim();
    if (!code) {
      setCouponError('Enter a promo code.');
      return;
    }
    setCouponBusy(true);
    setCouponError(null);
    try {
      const result = await validateStorefrontCoupon(storefrontSlug, code, subtotal);
      if ('error' in result) {
        setCouponError(result.error);
        setCouponBusy(false);
        return;
      }
      setAppliedCoupon({
        code: result.code,
        description: result.description,
        discountType: result.discountType,
        discountValue: result.discountValue,
        minOrderCents: result.minOrderCents,
        discountCents: result.discountCents,
      });
      setCouponInput('');
      setCouponBusy(false);
    } catch {
      setCouponError('Could not validate promo code.');
      setCouponBusy(false);
    }
  }

  function renderControls(product: PublicStorefrontProduct) {
    const variants = product.variants ?? [];
    const hasVariants = variants.length > 0;
    const qty = hasVariants
      ? Object.entries(cart).reduce(
          (sum, [k, q]) => (k === product.id || k.startsWith(`${product.id}::`) ? sum + q : sum),
          0,
        )
      : (cart[product.id] ?? 0);
    const soldOut =
      product.trackStock === 1 &&
      (product.availableQty <= 0 || (hasVariants && variants.every((v) => v.stockQty <= 0)));
    const cap = product.trackStock === 1 ? Math.min(25, product.availableQty) : 25;
    const muted = isDark ? 'text-slate-400' : 'text-slate-500';
    const border = isDark ? 'border-white/15' : 'border-slate-200';

    if (soldOut) {
      return (
        <button
          type="button"
          disabled
          className={`flex h-9 w-full items-center justify-center rounded-full border ${border} text-xs font-semibold sm:h-10 sm:text-sm ${muted}`}
        >
          Sold out
        </button>
      );
    }

    if (hasVariants) {
      return (
        <button
          type="button"
          onClick={() => setQuickView(product)}
          className={`flex h-9 w-full items-center justify-center gap-1.5 rounded-full text-xs font-semibold transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--store-accent)] focus-visible:ring-offset-2 sm:h-10 sm:gap-2 sm:text-sm ${
            qty > 0 ? `border ${border}` : ''
          }`}
          style={
            qty > 0
              ? { background: 'var(--store-accent-soft)' }
              : { background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }
          }
        >
          {qty > 0 ? `${qty} in cart · Options` : `Choose option (${variants.length})`}
        </button>
      );
    }

    if (qty > 0) {
      return (
        <div
          className={`flex h-9 items-center justify-between rounded-full border px-1 sm:h-10 sm:px-1.5 ${border}`}
          style={{ background: 'var(--store-accent-soft)' }}
        >
          <button
            type="button"
            onClick={() => setQty(product.id, qty - 1)}
            aria-label={`Remove one ${product.name} from cart`}
            className="flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--store-accent)] sm:h-7.5 sm:w-7.5"
          >
            <Minus className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
          </button>
          <span className="text-xs font-semibold tabular-nums sm:text-sm" aria-live="polite">
            {qty}
            <span className="hidden sm:inline"> in cart</span>
          </span>
          <button
            type="button"
            onClick={() => add(product, 1)}
            disabled={qty >= cap}
            aria-label={`Add another ${product.name} to cart`}
            className="flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-black/5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--store-accent)] sm:h-7.5 sm:w-7.5"
          >
            <Plus className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
          </button>
        </div>
      );
    }

    return (
      <button
        type="button"
        onClick={() => add(product, 1)}
        className="flex h-9 w-full items-center justify-center gap-1.5 rounded-full text-xs font-semibold transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--store-accent)] focus-visible:ring-offset-2 sm:h-10 sm:gap-2 sm:text-sm"
        style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
      >
        <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> Add to cart
      </button>
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (lines.length === 0) {
      setError('Add at least one product to your cart.');
      return;
    }
    if (wouldExceedStock) {
      setError('Some quantities exceed the stock currently available.');
      return;
    }
    if (!form.customerName.trim() || !form.customerEmail.trim()) {
      setError('Enter your name and email so we can confirm your order.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.customerEmail.trim())) {
      setError('Enter a valid email address.');
      return;
    }
    if (form.fulfillment === 'delivery' && form.shippingAddress.trim().length < 6) {
      setError('Add a delivery address.');
      return;
    }
    if (paymentMode === 'online' && !onlinePaymentsConfigured) {
      setError('Online payment is not available right now. Please contact the store.');
      return;
    }

    setBusy(true);
    setError(null);
    idempotencyKey.current ??= crypto.randomUUID();
    try {
      const result = await placeStorefrontOrder(storefrontSlug, {
        ...form,
        couponCode: appliedCoupon && !couponBelowMinimum ? appliedCoupon.code : '',
        lines: lines.map((line) => ({
          productId: line.product.id,
          variantId: line.variant?.id ?? null,
          qty: line.qty,
        })),
        idempotencyKey: idempotencyKey.current,
      });
      if ('error' in result) {
        setError(result.error);
        setBusy(false);
        return;
      }
      try {
        window.localStorage.removeItem(cartStorageKey);
        window.localStorage.setItem(
          `storepoint-last-order:${storefrontSlug}`,
          JSON.stringify({
            orderNumber: result.orderNumber,
            email: form.customerEmail.trim().toLowerCase(),
          }),
        );
      } catch {
        // ignore
      }
      window.location.assign(result.paymentUrl ?? result.redirectUrl);
    } catch {
      setError('Something went wrong placing your order. Please try again.');
      setBusy(false);
    }
  }

  function clearFilters() {
    setQuery('');
    setFilter('all');
    setCategory('all');
    setSort('featured');
  }

  const accentStyle = {
    '--store-accent': `hsl(${accentHsl})`,
    '--store-accent-fg': `hsl(${accentFg})`,
    '--store-accent-soft': `hsl(${accentHsl} / 0.12)`,
    '--store-accent-border': `hsl(${accentHsl} / 0.3)`,
    '--store-accent-glow': `hsl(${accentHsl} / 0.22)`,
  } as React.CSSProperties;

  const pageClass = isDark ? 'bg-[#080b12] text-slate-100' : 'bg-[#f6f7fb] text-slate-900';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const surface = isDark ? 'border-white/10 bg-white/[0.04]' : 'border-slate-200/80 bg-white';
  const softSurface = isDark ? 'border-white/10 bg-white/[0.025]' : 'border-slate-200/70 bg-white/70';
  const fieldClass = `h-11 w-full rounded-xl border px-3.5 text-base sm:text-sm outline-none transition focus:border-[var(--store-accent)] focus:ring-4 focus:ring-[var(--store-accent-soft)] ${
    isDark
      ? 'border-white/10 bg-white/5 text-slate-100 placeholder:text-slate-500'
      : 'border-slate-200 bg-white text-slate-900 placeholder:text-slate-400'
  }`;
  const selectClass = `h-10 cursor-pointer appearance-none rounded-full border py-0 pl-4 pr-9 text-base sm:text-sm font-medium outline-none transition focus:border-[var(--store-accent)] ${
    isDark ? 'border-white/10 bg-white/5 text-slate-100' : 'border-slate-200 bg-white text-slate-900'
  }`;
  const chipBase =
    'inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--store-accent)]';
  const chipIdle = isDark
    ? 'border-white/10 bg-white/5 text-slate-300 hover:border-white/25'
    : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300';
  const chipActive = 'border-transparent';
  const heroProducts = React.useMemo(() => {
    if (featured.length > 1) return featured;
    if (featured.length === 1) {
      const others = products.filter((p) => p.id !== featured[0].id).slice(0, 4);
      return [featured[0], ...others];
    }
    return products.slice(0, 5);
  }, [featured, products]);

  const activeHeroIndex =
    heroProducts.length > 0
      ? ((heroIndex % heroProducts.length) + heroProducts.length) % heroProducts.length
      : 0;
  const heroProduct = heroProducts[activeHeroIndex];

  const prevHero = React.useCallback(() => {
    if (heroProducts.length <= 1) return;
    setHeroIndex((i) => (i - 1 + heroProducts.length) % heroProducts.length);
  }, [heroProducts.length]);

  const nextHero = React.useCallback(() => {
    if (heroProducts.length <= 1) return;
    setHeroIndex((i) => (i + 1) % heroProducts.length);
  }, [heroProducts.length]);

  React.useEffect(() => {
    if (heroProducts.length <= 1 || isHeroHovered) return;
    const timer = setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % heroProducts.length);
    }, 6000);
    return () => clearInterval(timer);
  }, [heroProducts.length, isHeroHovered]);

  const handleHeroTouchStart = (e: React.TouchEvent) => {
    heroTouchStartX.current = e.touches[0].clientX;
    heroTouchStartY.current = e.touches[0].clientY;
    heroIsSwiping.current = false;
  };

  const handleHeroTouchMove = (e: React.TouchEvent) => {
    if (heroTouchStartX.current === null || heroTouchStartY.current === null) return;
    const diffX = e.touches[0].clientX - heroTouchStartX.current;
    const diffY = e.touches[0].clientY - heroTouchStartY.current;
    if (Math.abs(diffX) > 8 && Math.abs(diffX) > Math.abs(diffY)) {
      heroIsSwiping.current = true;
    }
  };

  const handleHeroTouchEnd = (e: React.TouchEvent) => {
    if (heroTouchStartX.current === null) return;
    const diffX = e.changedTouches[0].clientX - heroTouchStartX.current;
    const threshold = 35;
    if (diffX < -threshold) {
      nextHero();
    } else if (diffX > threshold) {
      prevHero();
    }
    heroTouchStartX.current = null;
    heroTouchStartY.current = null;
    setTimeout(() => {
      heroIsSwiping.current = false;
    }, 60);
  };

  const handleHeroMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    heroPointerStartX.current = e.clientX;
    heroIsSwiping.current = false;
  };

  const handleHeroMouseMove = (e: React.MouseEvent) => {
    if (heroPointerStartX.current === null) return;
    const diffX = e.clientX - heroPointerStartX.current;
    if (Math.abs(diffX) > 8) {
      heroIsSwiping.current = true;
    }
  };

  const handleHeroMouseUp = (e: React.MouseEvent) => {
    if (heroPointerStartX.current === null) return;
    const diffX = e.clientX - heroPointerStartX.current;
    const threshold = 35;
    if (diffX < -threshold) {
      nextHero();
    } else if (diffX > threshold) {
      prevHero();
    }
    heroPointerStartX.current = null;
    setTimeout(() => {
      heroIsSwiping.current = false;
    }, 60);
  };
  const year = new Date().getFullYear();
  const fulfillmentCopy =
    shipping.pickupEnabled && shipping.deliveryEnabled
      ? 'Pickup & delivery'
      : shipping.pickupEnabled
        ? 'Local pickup'
        : 'Delivery';

  const suggestions = (featured.length > 0 ? featured : products).slice(0, 3);
  const relatedForQuickView = React.useMemo(() => {
    if (!quickView) return [];
    const others = products.filter((p) => p.id !== quickView.id);
    const sameCategory = others.filter((p) => quickView.categoryId && p.categoryId === quickView.categoryId);
    const fallback = others.filter((p) => !(quickView.categoryId && p.categoryId === quickView.categoryId));
    return [...sameCategory, ...fallback].slice(0, 3);
  }, [quickView, products]);

  const freeDeliveryRemaining =
    freeOver > 0 && subtotal < freeOver ? freeOver - subtotal : 0;
  const freeDeliveryProgress =
    freeOver > 0 ? Math.min(100, Math.round((subtotal / freeOver) * 100)) : 0;

  return (
    <div style={accentStyle} className={`${FONT_CLASS[theme.font]} min-h-screen ${pageClass}`}>
      {announcement && !bannerDismissed ? (
        <div
          className="relative px-9 py-1.5 text-center text-[11px] font-semibold leading-snug tracking-wide sm:text-[12px]"
          style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
        >
          <span>{announcement}</span>
          <button
            type="button"
            onClick={() => setBannerDismissed(true)}
            aria-label="Dismiss announcement"
            className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full opacity-80 transition hover:bg-black/10 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      <header
        className={`sticky top-0 z-30 border-b backdrop-blur-xl ${
          isDark ? 'border-white/10' : 'border-slate-200/70'
        }`}
        style={{ backgroundColor: isDark ? 'rgba(8, 11, 18, 0.82)' : 'rgba(246, 247, 251, 0.86)' }}
      >
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:h-16 sm:px-6">
          <a
            href="#top"
            className="flex min-w-0 items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--store-accent)]"
          >
            {branding.logoDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={branding.logoDataUrl}
                alt=""
                referrerPolicy="no-referrer"
                className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-black/5"
              />
            ) : (
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold"
                style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
              >
                {(branding.displayName || storeName).slice(0, 1).toUpperCase()}
              </span>
            )}
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold leading-tight tracking-tight">
                {branding.displayName || storeName}
              </span>
              {branding.tagline ? (
                <span className={`hidden truncate text-[11px] sm:block ${muted}`}>{branding.tagline}</span>
              ) : null}
            </span>
          </a>

          <nav className={`ml-4 hidden items-center gap-1 text-sm lg:flex ${muted}`}>
            <a href="#shop" className="whitespace-nowrap shrink-0 rounded-full px-3 py-2 transition hover:text-current">
              Shop
            </a>
            {hasFeatured ? (
              <a href="#featured" className="whitespace-nowrap shrink-0 rounded-full px-3 py-2 transition hover:text-current">
                Featured
              </a>
            ) : null}
            <button
              type="button"
              onClick={() => setTrackOpen(true)}
              className="whitespace-nowrap shrink-0 rounded-full px-3 py-2 transition hover:text-current"
            >
              Track order
            </button>
            <a href="#contact" className="whitespace-nowrap shrink-0 rounded-full px-3 py-2 transition hover:text-current">
              Contact
            </a>
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            <div className="relative hidden md:block">
              <Search className={`pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 ${muted}`} />
              <input
                type="search"
                aria-label="Search products"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search products"
                className={`h-10 w-40 rounded-full border pl-9 pr-8 text-sm outline-none transition focus:w-52 focus:border-[var(--store-accent)] xl:w-52 xl:focus:w-60 ${
                  isDark
                    ? 'border-white/10 bg-white/5 text-slate-100 placeholder:text-slate-500'
                    : 'border-slate-200 bg-white text-slate-900 placeholder:text-slate-400'
                }`}
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className={`absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full ${muted} hover:bg-black/5`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => setTrackOpen(true)}
              aria-label="Track order"
              className={`inline-flex h-10 w-10 items-center justify-center rounded-full border transition hover:border-[var(--store-accent)] lg:hidden ${
                isDark ? 'border-white/10 bg-white/5' : 'border-slate-200 bg-white'
              }`}
            >
              <PackageSearch className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setFilter((current) => (current === 'saved' ? 'all' : 'saved'));
                document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              aria-label={`Saved items (${wishlist.length})`}
              aria-pressed={filter === 'saved'}
              className={`relative inline-flex h-10 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-full border px-3 text-sm font-medium transition hover:border-[var(--store-accent)] ${
                filter === 'saved'
                  ? 'border-[var(--store-accent)]'
                  : isDark
                    ? 'border-white/10 bg-white/5'
                    : 'border-slate-200 bg-white'
              }`}
            >
              <Heart className={`h-4 w-4 ${wishlist.length > 0 ? 'fill-rose-500 text-rose-500' : ''}`} />
              {wishlist.length > 0 ? (
                <span className="text-xs font-semibold tabular-nums">{wishlist.length}</span>
              ) : null}
            </button>

            <button
              type="button"
              onClick={() => openCart()}
              aria-label={`Open cart, ${itemCount} item${itemCount === 1 ? '' : 's'}`}
              className={`inline-flex h-10 items-center gap-2 whitespace-nowrap shrink-0 rounded-full border px-3.5 text-sm font-semibold transition hover:border-[var(--store-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--store-accent)] ${
                isDark ? 'border-white/10 bg-white/5' : 'border-slate-200 bg-white'
              }`}
            >
              <ShoppingBag className="h-4 w-4" />
              <span className="hidden sm:inline">Cart</span>
              <span
                className="flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold tabular-nums"
                style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
              >
                {itemCount}
              </span>
            </button>
          </div>
        </div>
      </header>

      <div id="top" />

      <section className="relative isolate overflow-hidden">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
          <div
            className="absolute -right-24 -top-40 h-[34rem] w-[34rem] rounded-full blur-3xl"
            style={{ background: 'var(--store-accent-glow)', opacity: 0.7 }}
          />
          <div
            className="absolute -left-32 top-48 h-80 w-80 rounded-full blur-3xl"
            style={{ background: 'var(--store-accent-soft)' }}
          />
        </div>

        <div className="mx-auto max-w-7xl px-4 pb-12 pt-10 sm:px-6 sm:pt-14 lg:pb-16 lg:pt-16">
          <div className="grid items-center gap-10 lg:grid-cols-[1.08fr_0.92fr] lg:gap-14">
            <div>
              <p
                className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em]"
                style={{ color: 'var(--store-accent)' }}
              >
                Online store · {fulfillmentCopy}
              </p>

              <h1 className="mt-4 max-w-2xl text-4xl font-semibold leading-[1.05] tracking-[-0.035em] sm:text-5xl lg:text-6xl">
                {theme.heroHeadline || `Shop ${branding.displayName || storeName}`}
              </h1>
              {theme.heroSubhead ? (
                <p className={`mt-4 max-w-xl text-base leading-relaxed sm:text-lg ${muted}`}>
                  {theme.heroSubhead}
                </p>
              ) : null}

              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className={`mt-7 flex items-center gap-2 rounded-2xl border p-1.5 shadow-[0_20px_50px_-30px_rgba(15,23,42,0.45)] ${
                  isDark ? 'border-white/10 bg-white/[0.06]' : 'border-slate-200/80 bg-white'
                }`}
                role="search"
              >
                <Search className={`ml-2.5 h-5 w-5 shrink-0 ${muted}`} />
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search the collection — name, SKU, or type"
                  aria-label="Search the collection"
                  className={`h-11 min-w-0 flex-1 bg-transparent text-base outline-none ${
                    isDark ? 'text-slate-100 placeholder:text-slate-500' : 'text-slate-900 placeholder:text-slate-400'
                  }`}
                />
                {query ? (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="Clear search"
                    className={`flex h-9 w-9 items-center justify-center rounded-full ${muted} transition hover:bg-black/5`}
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : (
                  <kbd
                    className={`mr-1 hidden h-7 items-center rounded-lg border px-2 text-[11px] font-semibold sm:inline-flex ${
                      isDark ? 'border-white/10 text-slate-400' : 'border-slate-200 text-slate-400'
                    }`}
                  >
                    /
                  </kbd>
                )}
                <button
                  type="submit"
                  aria-label="Search products"
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition hover:opacity-90 sm:hidden"
                  style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                >
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="submit"
                  className="hidden h-11 shrink-0 items-center gap-2 rounded-xl px-5 text-sm font-semibold transition hover:opacity-90 sm:inline-flex"
                  style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                >
                  Search <ArrowRight className="h-4 w-4" />
                </button>
              </form>

              <div className={`mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm ${muted}`}>
                <a href="#shop" className="inline-flex items-center gap-1.5 font-medium transition hover:text-current">
                  Browse {products.length} product{products.length === 1 ? '' : 's'}
                  <ArrowRight className="h-3.5 w-3.5" />
                </a>
                {hasFeatured ? (
                  <a href="#featured" className="inline-flex items-center gap-1.5 font-medium transition hover:text-current">
                    <Sparkles className="h-3.5 w-3.5" /> Featured picks
                  </a>
                ) : null}
                {availableCount > 0 ? (
                  <span className="tabular-nums">{availableCount} available now</span>
                ) : null}
              </div>
            </div>

            <div className="relative">
              {theme.heroImageUrl ? (
                <div
                  className={`relative overflow-hidden rounded-[2rem] border shadow-2xl ${
                    isDark ? 'border-white/10 bg-white/[0.05]' : 'border-slate-200/80 bg-white'
                  }`}
                >
                  <div className="relative aspect-[4/3] sm:aspect-[5/4]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={theme.heroImageUrl}
                      alt={branding.displayName || storeName}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                    <div
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-slate-950/75 via-slate-950/30 to-transparent"
                    />
                    <div className="absolute inset-x-5 bottom-5 flex items-end justify-between gap-4 text-white">
                      <div className="min-w-0">
                        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/80">
                          {branding.displayName || storeName}
                        </p>
                        <p className="mt-0.5 truncate text-lg font-semibold">
                          {heroProduct ? heroProduct.name : `${products.length} curated items`}
                        </p>
                      </div>
                      {heroProduct ? (
                        <button
                          type="button"
                          onClick={() => setQuickView(heroProduct)}
                          className="shrink-0 rounded-full px-4 py-2 text-xs font-semibold shadow-sm transition hover:opacity-90"
                          style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                        >
                          View pick
                        </button>
                      ) : (
                        <a
                          href="#shop"
                          className="shrink-0 rounded-full px-4 py-2 text-xs font-semibold shadow-sm transition hover:opacity-90"
                          style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                        >
                          Shop now
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              ) : heroProduct ? (
                <div
                  className={`group/hero relative mx-auto w-full max-w-md lg:max-w-none rounded-[1.75rem] sm:rounded-[2rem] border p-2.5 shadow-2xl transition sm:p-3 ${
                    isDark ? 'border-white/10 bg-white/[0.05]' : 'border-slate-200/80 bg-white'
                  }`}
                  onMouseEnter={() => setIsHeroHovered(true)}
                  onMouseLeave={() => setIsHeroHovered(false)}
                  onFocus={() => setIsHeroHovered(true)}
                  onBlur={() => setIsHeroHovered(false)}
                >
                  <div
                    className="relative aspect-[16/11] sm:aspect-[4/3] lg:aspect-[5/4] w-full overflow-hidden rounded-[1.25rem] sm:rounded-[1.5rem] select-none"
                    onTouchStart={handleHeroTouchStart}
                    onTouchMove={handleHeroTouchMove}
                    onTouchEnd={handleHeroTouchEnd}
                    onMouseDown={handleHeroMouseDown}
                    onMouseMove={handleHeroMouseMove}
                    onMouseUp={handleHeroMouseUp}
                  >
                    <div
                      className="flex h-full w-full transition-transform duration-350 ease-out will-change-transform"
                      style={{ transform: `translateX(-${activeHeroIndex * 100}%)` }}
                    >
                      {heroProducts.map((product) => (
                        <div
                          key={product.id}
                          onClick={() => {
                            if (!heroIsSwiping.current) setQuickView(product);
                          }}
                          role="button"
                          tabIndex={0}
                          aria-label={`Inspect ${product.name}`}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setQuickView(product);
                            }
                          }}
                          className="relative h-full w-full shrink-0 cursor-pointer text-left focus:outline-none"
                        >
                          {product.images[0] ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={product.images[0]}
                              alt={product.name}
                              referrerPolicy="no-referrer"
                              className="absolute inset-0 h-full w-full object-cover"
                              draggable={false}
                            />
                          ) : (
                            <div
                              className="absolute inset-0 flex items-center justify-center"
                              style={{ background: 'var(--store-accent-soft)' }}
                            >
                              <span
                                className="text-8xl font-semibold opacity-60"
                                style={{ color: 'var(--store-accent)' }}
                              >
                                {(product.name.trim()[0] ?? '?').toUpperCase()}
                              </span>
                            </div>
                          )}
                          <span
                            className="absolute left-4 top-4 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] shadow-sm pointer-events-none"
                            style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                          >
                            {product.featured === 1 ? (
                              <>
                                <Star className="h-3 w-3 fill-current" /> Handpicked
                              </>
                            ) : (
                              <>
                                <Sparkles className="h-3 w-3 fill-current" /> Featured
                              </>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>

                    {heroProducts.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            prevHero();
                          }}
                          aria-label="Previous featured product"
                          className="absolute left-3 top-1/2 -translate-y-1/2 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition hover:bg-black/70 sm:opacity-0 sm:group-hover/hero:opacity-100 shadow-md focus:opacity-100 focus:outline-none"
                        >
                          <ChevronLeft className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            nextHero();
                          }}
                          aria-label="Next featured product"
                          className="absolute right-3 top-1/2 -translate-y-1/2 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition hover:bg-black/70 sm:opacity-0 sm:group-hover/hero:opacity-100 shadow-md focus:opacity-100 focus:outline-none"
                        >
                          <ChevronRight className="h-4 w-4" />
                        </button>

                        <div className="absolute right-4 top-4 z-10 rounded-full bg-black/45 px-2.5 py-1 text-[10px] font-bold tracking-wider text-white backdrop-blur-md tabular-nums pointer-events-none">
                          {activeHeroIndex + 1}/{heroProducts.length}
                        </div>

                        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1.5 rounded-full bg-black/40 px-2.5 py-1 backdrop-blur-md">
                          {heroProducts.map((item, idx) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setHeroIndex(idx);
                              }}
                              aria-label={`Go to slide ${idx + 1}: ${item.name}`}
                              className={`transition-all duration-300 ${
                                idx === activeHeroIndex
                                  ? 'h-1.5 w-4 rounded-full bg-white shadow-sm'
                                  : 'h-1.5 w-1.5 rounded-full bg-white/50 hover:bg-white/80'
                              }`}
                            />
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                  <div className="px-1.5 pb-1 pt-3 sm:pt-4 sm:px-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className={`text-[10px] font-semibold uppercase tracking-[0.18em] ${muted}`}>
                            Featured product
                          </p>
                          {heroProducts.length > 1 && (
                            <span className={`text-[10px] font-medium ${muted}`}>
                              ({activeHeroIndex + 1} of {heroProducts.length})
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-base font-semibold tracking-tight sm:text-lg">
                          {heroProduct.name}
                        </p>
                      </div>
                      <p className="shrink-0 text-base font-semibold tabular-nums sm:text-lg">
                        {money(heroProduct.priceCents, currency)}
                      </p>
                    </div>
                    <div className="mt-2.5 sm:mt-3.5">{renderControls(heroProduct)}</div>
                  </div>
                </div>
              ) : (
                <div className={`relative overflow-hidden rounded-[2rem] border p-6 ${surface}`}>
                  <div
                    className="absolute -right-16 -top-16 h-48 w-48 rounded-full blur-2xl"
                    style={{ background: 'var(--store-accent-soft)' }}
                  />
                  <div className="relative">
                    <div
                      className="flex h-16 w-16 items-center justify-center rounded-2xl text-2xl font-bold"
                      style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                    >
                      {(branding.displayName || storeName).slice(0, 1).toUpperCase()}
                    </div>
                    <p className="mt-5 text-2xl font-semibold tracking-tight">
                      {branding.displayName || storeName}
                    </p>
                    <p className={`mt-2 text-sm leading-relaxed ${muted}`}>
                      {branding.tagline || 'Thoughtfully selected products, ready to order online.'}
                    </p>
                    <dl className="mt-6 space-y-3 border-t pt-5 text-sm" style={{ borderColor: 'var(--store-accent-border)' }}>
                      <div className="flex items-center justify-between gap-3">
                        <dt className={muted}>Products</dt>
                        <dd className="font-semibold tabular-nums">{products.length}</dd>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <dt className={muted}>Fulfilment</dt>
                        <dd className="font-semibold">{fulfillmentCopy}</dd>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <dt className={muted}>Checkout</dt>
                        <dd className="font-semibold">{paymentMode === 'online' ? 'Secure online' : 'Pay on collection'}</dd>
                      </div>
                    </dl>
                    <a
                      href="#shop"
                      className="mt-6 inline-flex h-10 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold"
                      style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                    >
                      Explore the collection <ArrowRight className="h-4 w-4" />
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <div className={`border-y ${isDark ? 'border-white/10' : 'border-slate-200/70'}`}>
        <div className="mx-auto grid max-w-7xl gap-4 px-4 py-6 sm:grid-cols-3 sm:px-6">
          {trustItems.map((item) => (
            <div key={item.title} className="flex items-start gap-3">
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ background: 'var(--store-accent-soft)', color: 'var(--store-accent)' }}
              >
                <item.icon className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold">{item.title}</p>
                <p className={`text-xs ${muted}`}>{item.text}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {hasFeatured && !browsing ? (
        <section id="featured" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-14 sm:px-6">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p
                className="text-[11px] font-bold uppercase tracking-[0.18em]"
                style={{ color: 'var(--store-accent)' }}
              >
                Curated by the store
              </p>
              <h2 className="mt-1.5 text-2xl font-semibold tracking-tight sm:text-3xl">
                Featured this week
              </h2>
            </div>
            <a
              href="#shop"
              className={`inline-flex items-center gap-1.5 text-sm font-medium ${muted} transition hover:text-current`}
            >
              View everything <ArrowRight className="h-4 w-4" />
            </a>
          </div>

          <div className="storefront-scroll -mx-4 flex snap-x snap-mandatory gap-3 sm:gap-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6">
            {featured.slice(0, 6).map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                currency={currency}
                isDark={isDark}
                list={false}
                wishlisted={wishlistSet.has(product.id)}
                onToggleWishlist={toggleWishlist}
                onQuickView={setQuickView}
                controls={renderControls(product)}
                className="w-[72%] min-w-[210px] max-w-[270px] shrink-0 snap-start sm:w-[46%] sm:max-w-none lg:w-[31.5%]"
              />
            ))}
          </div>
        </section>
      ) : null}

      <main id="shop" className="mx-auto max-w-7xl scroll-mt-20 px-4 pb-20 pt-12 sm:px-6">
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className={`text-[11px] font-bold uppercase tracking-[0.18em] ${muted}`}>
                {browsing ? 'Search & discover' : 'The collection'}
              </p>
              <h2 className="mt-1.5 text-2xl font-semibold tracking-tight sm:text-3xl">
                {query.trim()
                  ? `Results for “${query.trim()}”`
                  : activeCategoryObj
                    ? activeCategoryObj.parentId && activeCategoryObj.name !== activeParentCategory?.name
                      ? `${activeParentCategory?.name} — ${activeCategoryObj.name}`
                      : activeCategoryObj.name
                    : filter === 'saved'
                      ? 'Saved items'
                      : filter === 'on-sale'
                        ? 'On sale'
                        : filter === 'in-stock'
                          ? 'Available now'
                          : filter === 'featured'
                            ? 'Featured products'
                            : 'Shop all products'}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`mr-1 text-xs tabular-nums ${muted}`} aria-live="polite">
                {sorted.length} {sorted.length === 1 ? 'product' : 'products'}
              </span>

              <div
                className={`inline-flex h-10 items-center rounded-full border p-1 ${
                  isDark ? 'border-white/10 bg-white/5' : 'border-slate-200 bg-white'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setLayout('grid')}
                  aria-label="Grid view"
                  aria-pressed={layout === 'grid'}
                  className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                    layout === 'grid' ? 'shadow-sm' : muted
                  }`}
                  style={
                    layout === 'grid'
                      ? { background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }
                      : undefined
                  }
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setLayout('list')}
                  aria-label="List view"
                  aria-pressed={layout === 'list'}
                  className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                    layout === 'list' ? 'shadow-sm' : muted
                  }`}
                  style={
                    layout === 'list'
                      ? { background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }
                      : undefined
                  }
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="relative">
                <select
                  value={sort}
                  onChange={(event) => setSort(event.target.value as Sort)}
                  aria-label="Sort products"
                  className={selectClass}
                >
                  <option value="featured">Featured</option>
                  {hasSales ? <option value="discount">Biggest savings</option> : null}
                  <option value="price-asc">Price: low to high</option>
                  <option value="price-desc">Price: high to low</option>
                  <option value="name">Name A–Z</option>
                </select>
                <ChevronDown className={`pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 ${muted}`} />
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            {/* Mobile search bar */}
            <div className="relative sm:hidden">
              <Search className={`pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 ${muted}`} />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search products"
                aria-label="Search products"
                className={`${fieldClass} pl-10`}
              />
            </div>

            {/* Primary Category Strip */}
            <div className="storefront-scroll flex items-center gap-2 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setCategory('all')}
                aria-pressed={category === 'all'}
                className={`${chipBase} ${category === 'all' ? chipActive : chipIdle}`}
                style={
                  category === 'all'
                    ? { background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }
                    : undefined
                }
              >
                All products
                <span className="tabular-nums opacity-75">{products.length}</span>
              </button>

              {categoryTaxonomy.parents.map((parent) => {
                const isParentActive =
                  category === parent.id || (activeCategoryObj && activeCategoryObj.parentId === parent.id);
                return (
                  <button
                    key={parent.id}
                    type="button"
                    onClick={() => setCategory(parent.id)}
                    aria-pressed={isParentActive}
                    className={`${chipBase} ${isParentActive ? chipActive : chipIdle}`}
                    style={
                      isParentActive
                        ? { background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }
                        : undefined
                    }
                  >
                    <span>{parent.name}</span>
                    <span className="tabular-nums opacity-75">{parent.count}</span>
                    {parent.subcategories.length > 0 && (
                      <ChevronDown
                        className={`h-3 w-3 transition-transform ${isParentActive ? 'rotate-180' : 'opacity-60'}`}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Subcategories Bar (appears when active parent category has subcategories) */}
            {activeParentCategory && availableSubcategories.length > 0 ? (
              <div
                className={`storefront-scroll flex items-center gap-1.5 overflow-x-auto rounded-2xl border p-1.5 sm:p-2 ${
                  isDark ? 'border-white/10 bg-white/[0.03]' : 'border-slate-200/80 bg-slate-50/80'
                }`}
              >
                <span className={`shrink-0 px-2 text-[11px] font-semibold uppercase tracking-wider ${muted}`}>
                  {activeParentCategory.name}:
                </span>
                <button
                  type="button"
                  onClick={() => setCategory(activeParentCategory.id)}
                  aria-pressed={category === activeParentCategory.id}
                  className={`inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-semibold transition ${
                    category === activeParentCategory.id
                      ? 'shadow-xs'
                      : isDark
                        ? 'text-slate-300 hover:bg-white/5 hover:text-white'
                        : 'text-slate-600 hover:bg-black/5 hover:text-slate-900'
                  }`}
                  style={
                    category === activeParentCategory.id
                      ? { background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }
                      : undefined
                  }
                >
                  All {activeParentCategory.name}
                  <span className="tabular-nums opacity-75">{activeParentCategory.count}</span>
                </button>
                {availableSubcategories.map((sub) => {
                  const isSubActive = category === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setCategory(sub.id)}
                      aria-pressed={isSubActive}
                      className={`inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-semibold transition ${
                        isSubActive
                          ? 'shadow-xs'
                          : isDark
                            ? 'text-slate-300 hover:bg-white/5 hover:text-white'
                            : 'text-slate-600 hover:bg-black/5 hover:text-slate-900'
                      }`}
                      style={
                        isSubActive
                          ? { background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }
                          : undefined
                      }
                    >
                      <span>{sub.name}</span>
                      <span className="tabular-nums opacity-75">{sub.count}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* Quick Status / Availability Filter Strip */}
            <div className="storefront-scroll flex flex-wrap items-center gap-2 pt-0.5">
              <span className={`text-[11px] font-semibold uppercase tracking-wider ${muted}`}>Filter:</span>
              <button
                type="button"
                onClick={() => setFilter(filter === 'in-stock' ? 'all' : 'in-stock')}
                aria-pressed={filter === 'in-stock'}
                className={`${chipBase} ${filter === 'in-stock' ? chipActive : chipIdle}`}
                style={
                  filter === 'in-stock'
                    ? { background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }
                    : undefined
                }
              >
                In stock <span className="tabular-nums opacity-70">{availableCount}</span>
              </button>
              {hasSales ? (
                <button
                  type="button"
                  onClick={() => setFilter(filter === 'on-sale' ? 'all' : 'on-sale')}
                  aria-pressed={filter === 'on-sale'}
                  className={`${chipBase} ${filter === 'on-sale' ? chipActive : chipIdle}`}
                  style={
                    filter === 'on-sale'
                      ? { background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }
                      : undefined
                  }
                >
                  On sale <span className="tabular-nums opacity-70">{saleProducts.length}</span>
                </button>
              ) : null}
              {wishlist.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setFilter(filter === 'saved' ? 'all' : 'saved')}
                  aria-pressed={filter === 'saved'}
                  className={`${chipBase} ${filter === 'saved' ? chipActive : chipIdle}`}
                  style={
                    filter === 'saved'
                      ? { background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }
                      : undefined
                  }
                >
                  <Heart className="h-3.5 w-3.5" /> Saved{' '}
                  <span className="tabular-nums opacity-70">{wishlist.length}</span>
                </button>
              ) : null}
              {hasFeatured ? (
                <button
                  type="button"
                  onClick={() => setFilter(filter === 'featured' ? 'all' : 'featured')}
                  aria-pressed={filter === 'featured'}
                  className={`${chipBase} ${filter === 'featured' ? chipActive : chipIdle}`}
                  style={
                    filter === 'featured'
                      ? { background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }
                      : undefined
                  }
                >
                  <Star className="h-3.5 w-3.5" /> Featured
                </button>
              ) : null}
              {browsing ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className={`${chipBase} ${chipIdle} ml-auto`}
                >
                  <X className="h-3.5 w-3.5" /> Reset filters
                </button>
              ) : null}
            </div>
          </div>
        </div>

        {products.length === 0 ? (
          <div
            className={`mt-8 rounded-3xl border border-dashed px-6 py-16 text-center ${
              isDark ? 'border-white/15' : 'border-slate-300'
            }`}
          >
            <span
              className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl"
              style={{ background: 'var(--store-accent-soft)', color: 'var(--store-accent)' }}
            >
              <Store className="h-6 w-6" />
            </span>
            <h3 className="mt-4 text-lg font-semibold">The shelves are being stocked</h3>
            <p className={`mx-auto mt-1.5 max-w-md text-sm ${muted}`}>
              This store has not published any products yet. Please check back soon
              {branding.supportEmail ? ' or get in touch with the store.' : '.'}
            </p>
            {branding.supportEmail ? (
              <a
                href={`mailto:${branding.supportEmail}`}
                className="mt-5 inline-flex h-10 items-center rounded-full px-5 text-sm font-semibold"
                style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
              >
                Contact the store
              </a>
            ) : null}
          </div>
        ) : sorted.length === 0 ? (
          <div className={`mt-8 rounded-3xl border p-8 sm:p-10 ${surface}`}>
            <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
              <span
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
                style={{ background: 'var(--store-accent-soft)', color: 'var(--store-accent)' }}
              >
                <Search className="h-5 w-5" />
              </span>
              <div className="flex-1">
                <h3 className="text-lg font-semibold">
                  {filter === 'saved' ? 'No saved products yet' : 'No products match that search'}
                </h3>
                <p className={`mt-1 text-sm ${muted}`}>
                  {filter === 'saved'
                    ? 'Tap the heart on any item to keep a list while you shop.'
                    : 'Try a different word, a product code, or browse the full collection.'}
                </p>
              </div>
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition hover:border-[var(--store-accent)]"
                style={{ borderColor: 'var(--store-accent-border)' }}
              >
                <X className="h-4 w-4" /> Clear filters
              </button>
            </div>

            {suggestions.length > 0 ? (
              <div className="mt-8">
                <p className={`text-[11px] font-bold uppercase tracking-[0.18em] ${muted}`}>
                  You might like
                </p>
                <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {suggestions.map((product) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      currency={currency}
                      isDark={isDark}
                      list={false}
                      wishlisted={wishlistSet.has(product.id)}
                      onToggleWishlist={toggleWishlist}
                      onQuickView={setQuickView}
                      controls={renderControls(product)}
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div
            className={`mt-6 grid ${
              layout === 'list'
                ? 'grid-cols-1 gap-3 sm:gap-4'
                : 'grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4'
            }`}
          >
            {sorted.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                currency={currency}
                isDark={isDark}
                list={layout === 'list'}
                wishlisted={wishlistSet.has(product.id)}
                onToggleWishlist={toggleWishlist}
                onQuickView={setQuickView}
                controls={renderControls(product)}
              />
            ))}
          </div>
        )}
      </main>

      <footer
        id="contact"
        className={`scroll-mt-20 border-t ${itemCount > 0 && !cartOpen ? 'pb-24 md:pb-0' : ''} ${
          isDark ? 'border-white/10' : 'border-slate-200/70'
        }`}
      >
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_0.8fr_0.8fr]">
          <div>
            <div className="flex items-center gap-2.5">
              {branding.logoDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={branding.logoDataUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="h-9 w-9 rounded-xl object-cover"
                />
              ) : (
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-sm font-bold"
                  style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                >
                  {(branding.displayName || storeName).slice(0, 1).toUpperCase()}
                </span>
              )}
              <p className="font-semibold tracking-tight">{branding.displayName || storeName}</p>
            </div>
            <p className={`mt-3 max-w-sm text-sm leading-relaxed ${muted}`}>
              {branding.footerText ||
                branding.tagline ||
                'Shop online with secure checkout, local pickup, and delivery.'}
            </p>
            <p className={`mt-4 text-xs ${muted}`}>
              {isCustomDomain ? 'Official online store' : 'Online store'} · Secure checkout
            </p>
          </div>

          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em]">Shop</p>
            <div className={`mt-3 flex flex-col gap-2 text-sm ${muted}`}>
              <a href="#shop" className="transition hover:text-current">All products</a>
              {hasFeatured ? (
                <a href="#featured" className="transition hover:text-current">Featured</a>
              ) : null}
              <button type="button" onClick={() => setTrackOpen(true)} className="text-left transition hover:text-current">
                Track an order
              </button>
              <button type="button" onClick={() => openCart()} className="text-left transition hover:text-current">
                Your cart
              </button>
            </div>
          </div>

          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em]">Contact</p>
            <div className={`mt-3 flex flex-col gap-2.5 text-sm ${muted}`}>
              {branding.supportEmail ? (
                <a href={`mailto:${branding.supportEmail}`} className="inline-flex items-center gap-2 transition hover:text-current">
                  <Mail className="h-4 w-4" /> {branding.supportEmail}
                </a>
              ) : null}
              {branding.supportPhone ? (
                <a href={`tel:${branding.supportPhone.replace(/\s+/g, '')}`} className="inline-flex items-center gap-2 transition hover:text-current">
                  <Phone className="h-4 w-4" /> {branding.supportPhone}
                </a>
              ) : null}
              {!branding.supportEmail && !branding.supportPhone ? (
                <span>Contact the store for help with an order.</span>
              ) : null}
              <button
                type="button"
                onClick={() => setContactOpen(true)}
                className="inline-flex items-center gap-2 transition hover:text-current text-left font-medium text-primary mt-0.5"
              >
                <Mail className="h-4 w-4" /> Send us a message
              </button>
              {shipping.note ? <p className="text-xs leading-relaxed">{shipping.note}</p> : null}
            </div>
          </div>
        </div>

        <div className={`border-t px-4 py-5 sm:px-6 ${isDark ? 'border-white/10' : 'border-slate-200/70'}`}>
          <div className={`mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-[11px] ${muted}`}>
            <p>© {year} {branding.displayName || storeName}. All rights reserved.</p>
            <p>{paymentMode === 'online' ? 'Payments secured by OpenPay' : 'Pay on pickup or delivery'}</p>
          </div>
          {branding.whiteLabel !== 1 ? (
            <p className={`mx-auto mt-2 max-w-7xl text-[11px] ${isDark ? 'text-slate-600' : 'text-slate-400'}`}>
              Powered by Store Point
            </p>
          ) : null}
        </div>
      </footer>

      {itemCount > 0 && !cartOpen ? (
        <div
          className={`fixed inset-x-0 bottom-0 z-30 border-t px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-xl md:hidden ${
            isDark ? 'border-white/10 bg-[#080b12]/92' : 'border-slate-200 bg-white/92'
          }`}
        >
          <button
            type="button"
            onClick={() => openCart()}
            className="flex h-11 w-full items-center justify-between gap-3 rounded-full px-5 text-sm font-semibold shadow-sm"
            style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
          >
            <span className="inline-flex items-center gap-2">
              <ShoppingBag className="h-4 w-4" /> View cart · {itemCount}
            </span>
            <span className="tabular-nums">{money(Math.max(0, subtotal - effectiveDiscount), currency)}</span>
          </button>
        </div>
      ) : null}

      {quickView ? (
        <ProductQuickViewModal
          product={quickView}
          related={relatedForQuickView}
          currency={currency}
          isDark={isDark}
          inCartQty={cart[quickView.id] ?? 0}
          getInCartQty={getInCartQty}
          wishlisted={wishlistSet.has(quickView.id)}
          onToggleWishlist={toggleWishlist}
          onAddQty={(product, delta, variant) => add(product, delta, variant)}
          onBuyNow={(product, delta, variant) => {
            add(product, delta, variant);
            setQuickView(null);
            openCart('details');
          }}
          onSelectCategory={(catId) => setCategory(catId)}
          onSelectRelated={(item) => setQuickView(item)}
          onClose={() => setQuickView(null)}
        />
      ) : null}

      {trackOpen ? (
        <TrackOrderModal
          storefrontSlug={storefrontSlug}
          isDark={isDark}
          onClose={() => setTrackOpen(false)}
        />
      ) : null}

      {contactOpen ? (
        <StorefrontContactModal
          storefrontSlug={storefrontSlug}
          storeName={storeName}
          isDark={isDark}
          onClose={() => setContactOpen(false)}
        />
      ) : null}

      {cartOpen ? (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            aria-label="Close cart"
            onClick={() => setCartOpen(false)}
            className="absolute inset-0 h-full w-full cursor-default bg-slate-950/55 backdrop-blur-sm"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="storefront-cart-title"
            className={`relative z-10 flex h-[100dvh] w-full max-w-md flex-col border-l shadow-2xl animate-in slide-in-from-right duration-300 ${
              isDark ? 'border-white/10 bg-[#0b101a] text-slate-100' : 'border-slate-200 bg-white text-slate-900'
            }`}
          >
            <div className={`flex items-center justify-between gap-3 border-b px-5 py-4 ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
              <div className="flex min-w-0 items-center gap-2">
                {step === 'details' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setStep('bag');
                      setError(null);
                    }}
                    aria-label="Back to cart"
                    className={`flex h-10 w-10 items-center justify-center rounded-full transition sm:h-8 sm:w-8 ${
                      isDark ? 'hover:bg-white/10' : 'hover:bg-slate-100'
                    }`}
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                ) : null}
                <div className="min-w-0">
                  <h2 id="storefront-cart-title" className="truncate text-base font-semibold">
                    {step === 'bag' ? 'Your cart' : 'Checkout'}
                  </h2>
                  <p className={`text-xs ${muted}`}>
                    {step === 'bag'
                      ? `${itemCount} item${itemCount === 1 ? '' : 's'}`
                      : 'Delivery details and payment'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                aria-label="Close cart"
                className={`flex h-10 w-10 items-center justify-center rounded-full transition sm:h-9 sm:w-9 ${
                  isDark ? 'hover:bg-white/10' : 'hover:bg-slate-100'
                }`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {step === 'bag' ? (
              <>
                <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-4 scroll-thin">
                  {stockNotice ? (
                    <div
                      className={`mb-4 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                        isDark
                          ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                          : 'border-amber-200 bg-amber-50 text-amber-800'
                      }`}
                    >
                      <span>{stockNotice}</span>
                      <button
                        type="button"
                        onClick={() => setStockNotice(null)}
                        aria-label="Dismiss stock notice"
                        className="shrink-0 rounded p-1 hover:bg-black/5"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : null}
                  {lines.length > 0 && shipping.deliveryEnabled === 1 && freeOver > 0 ? (
                    <div
                      className={`mb-4 rounded-xl border p-3 text-xs ${
                        isDark ? 'border-white/10 bg-white/[0.03]' : 'border-slate-200 bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-medium">
                        <span>
                          {freeDeliveryRemaining === 0
                            ? 'You unlocked free delivery!'
                            : `Add ${money(freeDeliveryRemaining, currency)} more for free delivery`}
                        </span>
                        <span className="tabular-nums opacity-70">{freeDeliveryProgress}%</span>
                      </div>
                      <div
                        className={`mt-2 h-1.5 w-full overflow-hidden rounded-full ${
                          isDark ? 'bg-white/10' : 'bg-slate-200'
                        }`}
                      >
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${freeDeliveryProgress}%`,
                            background: 'var(--store-accent)',
                          }}
                        />
                      </div>
                    </div>
                  ) : null}

                  {lines.length === 0 ? (
                    <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                      <span
                        className="flex h-16 w-16 items-center justify-center rounded-2xl"
                        style={{ background: 'var(--store-accent-soft)', color: 'var(--store-accent)' }}
                      >
                        <ShoppingBag className="h-7 w-7" />
                      </span>
                      <p className="mt-4 text-base font-semibold">Your cart is empty</p>
                      <p className={`mt-1 text-sm ${muted}`}>
                        Add something you like and it will appear here.
                      </p>
                      <button
                        type="button"
                        onClick={() => setCartOpen(false)}
                        className="mt-5 inline-flex h-10 items-center gap-2 rounded-full px-5 text-sm font-semibold"
                        style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                      >
                        Continue shopping <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <ul>
                      {lines.map((line) => (
                        <li
                          key={line.key}
                          className={`flex gap-3 border-b py-4 last:border-0 ${isDark ? 'border-white/10' : 'border-slate-200'}`}
                        >
                          <div
                            className={`h-20 w-20 shrink-0 overflow-hidden rounded-xl ${
                              isDark ? 'bg-white/5' : 'bg-slate-100'
                            }`}
                          >
                            {line.product.images[0] ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={line.product.images[0]}
                                alt=""
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <span
                                className="flex h-full w-full items-center justify-center text-xl font-semibold"
                                style={{ color: 'var(--store-accent)' }}
                              >
                                {(line.product.name.trim()[0] ?? '?').toUpperCase()}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold">{line.product.name}</p>
                                {line.variant && (
                                  <p className={`text-xs font-medium ${muted}`}>
                                    {line.variant.name} · <span className="font-mono">{line.variant.sku}</span>
                                  </p>
                                )}
                                <p className={`mt-0.5 text-xs ${muted}`}>
                                  {money(line.unitPriceCents, currency)} each
                                </p>
                              </div>
                              <p className="shrink-0 text-sm font-semibold tabular-nums">
                                {money(line.unitPriceCents * line.qty, currency)}
                              </p>
                            </div>
                            <div className="mt-2.5 flex items-center justify-between">
                              <div
                                className={`flex h-10 items-center gap-1 rounded-full border px-1 sm:h-8 ${
                                  isDark ? 'border-white/10' : 'border-slate-200'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => setQty(line.key, line.qty - 1)}
                                  aria-label={`Decrease ${line.product.name}`}
                                  className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-black/5 sm:h-6 sm:w-6"
                                >
                                  <Minus className="h-3 w-3" />
                                </button>
                                <span className="w-6 text-center text-xs font-semibold tabular-nums">
                                  {line.qty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setQty(line.key, line.qty + 1)}
                                  disabled={
                                    line.product.trackStock === 1 &&
                                    line.qty >= line.availableQty
                                  }
                                  aria-label={`Increase ${line.product.name}`}
                                  className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-black/5 disabled:opacity-30 sm:h-6 sm:w-6"
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => setQty(line.key, 0)}
                                className={`inline-flex min-h-[36px] items-center gap-1 rounded-md px-1.5 text-[11px] font-medium ${muted} transition hover:text-rose-500`}
                              >
                                <Trash2 className="h-3.5 w-3.5" /> Remove
                              </button>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {lines.length > 0 ? (
                  <div
                    className={`border-t px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] ${
                      isDark ? 'border-white/10' : 'border-slate-200'
                    }`}
                  >
                    <div className="mb-3">
                      {appliedCoupon ? (
                        <div
                          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                            couponBelowMinimum
                              ? isDark
                                ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                                : 'border-amber-200 bg-amber-50 text-amber-800'
                              : isDark
                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          }`}
                        >
                          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                            <Tag className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate font-mono">{appliedCoupon.code}</span>
                            {couponBelowMinimum ? (
                              <span>(min {money(appliedCoupon.minOrderCents, currency)})</span>
                            ) : (
                              <span className="tabular-nums">· −{money(effectiveDiscount, currency)}</span>
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setAppliedCoupon(null);
                              setCouponError(null);
                            }}
                            className="min-h-[36px] shrink-0 px-2 font-semibold underline"
                          >
                            Remove
                          </button>
                        </div>
                      ) : (
                        <form onSubmit={applyCoupon} className="flex gap-2">
                          <input
                            value={couponInput}
                            onChange={(event) => {
                              setCouponInput(event.target.value.toUpperCase());
                              setCouponError(null);
                            }}
                            placeholder="Promo code"
                            aria-label="Promo code"
                            className={`h-11 min-w-0 flex-1 rounded-full border px-3.5 text-base sm:h-9 sm:text-xs font-mono uppercase outline-none transition focus:border-[var(--store-accent)] ${
                              isDark
                                ? 'border-white/10 bg-white/5 text-slate-100 placeholder:text-slate-500'
                                : 'border-slate-200 bg-white text-slate-900 placeholder:text-slate-400'
                            }`}
                          />
                          <button
                            type="submit"
                            disabled={couponBusy}
                            className={`h-11 shrink-0 rounded-full border px-4 text-xs font-semibold transition sm:h-9 ${
                              isDark ? 'border-white/15 hover:bg-white/10' : 'border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {couponBusy ? 'Checking…' : 'Apply'}
                          </button>
                        </form>
                      )}
                      {couponError ? (
                        <p className="mt-1.5 text-xs text-rose-500">{couponError}</p>
                      ) : null}
                    </div>

                    <dl className="space-y-1.5 text-sm">
                      <div className="flex justify-between">
                        <dt className={muted}>Subtotal</dt>
                        <dd className="font-medium tabular-nums">{money(subtotal, currency)}</dd>
                      </div>
                      {effectiveDiscount > 0 ? (
                        <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                          <dt>Discount ({appliedCoupon?.code})</dt>
                          <dd className="font-medium tabular-nums">−{money(effectiveDiscount, currency)}</dd>
                        </div>
                      ) : null}
                      <div className="flex justify-between">
                        <dt className={muted}>
                          {form.fulfillment === 'pickup' ? 'Pickup' : 'Delivery'}
                        </dt>
                        <dd className="font-medium tabular-nums">
                          {form.fulfillment === 'pickup'
                            ? 'Free'
                            : deliveryFee === 0
                              ? 'Free'
                              : money(deliveryFee, currency)}
                        </dd>
                      </div>
                      <div className="flex justify-between border-t pt-2 text-base font-semibold">
                        <dt>Total</dt>
                        <dd className="tabular-nums">{money(total, currency)}</dd>
                      </div>
                    </dl>
                    <button
                      type="button"
                      onClick={() => {
                        setStep('details');
                        setError(null);
                      }}
                      disabled={wouldExceedStock}
                      className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold transition hover:opacity-90 disabled:opacity-40"
                      style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                    >
                      Continue to checkout <ArrowRight className="h-4 w-4" />
                    </button>
                    {wouldExceedStock ? (
                      <p className="mt-2 text-center text-xs text-rose-500">
                        Some quantities exceed available stock.
                      </p>
                    ) : null}
                    <p className={`mt-3 text-center text-[11px] ${muted}`}>
                      Stock is held for {holdMinutes} minutes while you check out.
                    </p>
                  </div>
                ) : null}
              </>
            ) : (
              <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
                <div ref={scrollRef} className="flex-1 space-y-6 overflow-y-auto px-5 py-5 scroll-thin">
                  <section className="space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold">Contact</h3>
                      <p className={`mt-0.5 text-xs ${muted}`}>We&apos;ll send your confirmation here.</p>
                    </div>
                    <div className="space-y-2.5">
                      <div>
                        <label htmlFor="checkout-name" className={`mb-1 block text-xs font-medium ${muted}`}>
                          Full name
                        </label>
                        <input
                          id="checkout-name"
                          required
                          autoComplete="name"
                          value={form.customerName}
                          onChange={(event) => setForm({ ...form, customerName: event.target.value })}
                          className={fieldClass}
                          placeholder="Ada Lovelace"
                        />
                      </div>
                      <div>
                        <label htmlFor="checkout-email" className={`mb-1 block text-xs font-medium ${muted}`}>
                          Email
                        </label>
                        <input
                          id="checkout-email"
                          required
                          type="email"
                          inputMode="email"
                          autoComplete="email"
                          value={form.customerEmail}
                          onChange={(event) => setForm({ ...form, customerEmail: event.target.value })}
                          className={fieldClass}
                          placeholder="ada@example.com"
                        />
                      </div>
                      <div>
                        <label htmlFor="checkout-phone" className={`mb-1 block text-xs font-medium ${muted}`}>
                          Phone <span className="font-normal">(optional)</span>
                        </label>
                        <input
                          id="checkout-phone"
                          type="tel"
                          autoComplete="tel"
                          value={form.customerPhone}
                          onChange={(event) => setForm({ ...form, customerPhone: event.target.value })}
                          className={fieldClass}
                          placeholder="For delivery updates"
                        />
                      </div>
                    </div>
                  </section>

                  <section className="space-y-3">
                    <h3 className="text-sm font-semibold">Fulfilment</h3>
                    <div className="grid grid-cols-2 gap-2">
                      {shipping.pickupEnabled ? (
                        <label
                          className={`flex cursor-pointer flex-col gap-2 rounded-xl border p-3 transition ${
                            form.fulfillment === 'pickup'
                              ? 'border-[var(--store-accent)]'
                              : isDark
                                ? 'border-white/10'
                                : 'border-slate-200'
                          }`}
                          style={
                            form.fulfillment === 'pickup'
                              ? { background: 'var(--store-accent-soft)' }
                              : undefined
                          }
                        >
                          <input
                            type="radio"
                            name="fulfillment"
                            className="sr-only"
                            checked={form.fulfillment === 'pickup'}
                            onChange={() => setForm({ ...form, fulfillment: 'pickup' })}
                          />
                          <span className="flex items-center justify-between">
                            <Store className="h-4 w-4" />
                            {form.fulfillment === 'pickup' ? <Check className="h-4 w-4" /> : null}
                          </span>
                          <span className="text-sm font-semibold">Pickup</span>
                          <span className={`text-[11px] ${muted}`}>Ready when confirmed</span>
                        </label>
                      ) : null}
                      {shipping.deliveryEnabled ? (
                        <label
                          className={`flex cursor-pointer flex-col gap-2 rounded-xl border p-3 transition ${
                            form.fulfillment === 'delivery'
                              ? 'border-[var(--store-accent)]'
                              : isDark
                                ? 'border-white/10'
                                : 'border-slate-200'
                          }`}
                          style={
                            form.fulfillment === 'delivery'
                              ? { background: 'var(--store-accent-soft)' }
                              : undefined
                          }
                        >
                          <input
                            type="radio"
                            name="fulfillment"
                            className="sr-only"
                            checked={form.fulfillment === 'delivery'}
                            onChange={() => setForm({ ...form, fulfillment: 'delivery' })}
                          />
                          <span className="flex items-center justify-between">
                            <Truck className="h-4 w-4" />
                            {form.fulfillment === 'delivery' ? <Check className="h-4 w-4" /> : null}
                          </span>
                          <span className="text-sm font-semibold">Delivery</span>
                          <span className={`text-[11px] ${muted}`}>
                            {deliveryFee === 0
                              ? 'Free'
                              : `${money(deliveryFee, currency)} flat`}
                          </span>
                        </label>
                      ) : null}
                    </div>

                    {form.fulfillment === 'delivery' ? (
                      <div>
                        <label htmlFor="checkout-address" className={`mb-1 block text-xs font-medium ${muted}`}>
                          Delivery address
                        </label>
                        <textarea
                          id="checkout-address"
                          required
                          autoComplete="street-address"
                          value={form.shippingAddress}
                          onChange={(event) => setForm({ ...form, shippingAddress: event.target.value })}
                          className={`${fieldClass} min-h-[84px] py-2.5`}
                          placeholder="Street, city, postcode"
                        />
                      </div>
                    ) : null}

                    <div>
                      <label htmlFor="checkout-note" className={`mb-1 block text-xs font-medium ${muted}`}>
                        Order note <span className="font-normal">(optional)</span>
                      </label>
                      <textarea
                        id="checkout-note"
                        value={form.note}
                        onChange={(event) => setForm({ ...form, note: event.target.value })}
                        className={`${fieldClass} min-h-[68px] py-2.5`}
                        placeholder="Anything the store should know?"
                      />
                    </div>
                  </section>

                  <section className={`rounded-2xl border p-4 ${softSurface}`}>
                    <div className="flex items-center justify-between text-sm font-semibold">
                      <span>Order summary</span>
                      <span className={`text-xs font-normal tabular-nums ${muted}`}>{itemCount} items</span>
                    </div>
                    <ul className="mt-3 space-y-2 text-sm">
                      {lines.map((line) => (
                        <li key={line.key} className="flex justify-between gap-3">
                          <span className={`min-w-0 truncate ${muted}`}>
                            {line.product.name}
                            {line.variant ? ` (${line.variant.name})` : ''} × {line.qty}
                          </span>
                          <span className="shrink-0 tabular-nums">
                            {money(line.unitPriceCents * line.qty, currency)}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <dl className={`mt-3 space-y-1.5 border-t pt-3 text-sm ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
                      <div className="flex justify-between">
                        <dt className={muted}>Subtotal</dt>
                        <dd className="tabular-nums">{money(subtotal, currency)}</dd>
                      </div>
                      {effectiveDiscount > 0 ? (
                        <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                          <dt>Discount ({appliedCoupon?.code})</dt>
                          <dd className="tabular-nums">−{money(effectiveDiscount, currency)}</dd>
                        </div>
                      ) : null}
                      <div className="flex justify-between">
                        <dt className={muted}>{form.fulfillment === 'pickup' ? 'Pickup' : 'Delivery'}</dt>
                        <dd className="tabular-nums">
                          {form.fulfillment === 'pickup' || deliveryFee === 0
                            ? 'Free'
                            : money(deliveryFee, currency)}
                        </dd>
                      </div>
                      <div className="flex justify-between border-t pt-2 text-base font-semibold">
                        <dt>Total</dt>
                        <dd className="tabular-nums">{money(total, currency)}</dd>
                      </div>
                    </dl>
                  </section>

                  {paymentMode === 'online' && !onlinePaymentsConfigured ? (
                    <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
                      Online payment is not available right now. Please contact the store to order.
                    </p>
                  ) : null}

                  {error ? (
                    <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                      {error}
                    </p>
                  ) : null}
                </div>

                <div
                  className={`border-t px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] ${
                    isDark ? 'border-white/10' : 'border-slate-200'
                  }`}
                >
                  <div className="mb-3 flex items-center justify-between text-sm">
                    <span className={muted}>Total</span>
                    <span className="text-base font-semibold tabular-nums">{money(total, currency)}</span>
                  </div>
                  <button
                    type="submit"
                    disabled={
                      busy ||
                      lines.length === 0 ||
                      wouldExceedStock ||
                      (paymentMode === 'online' && !onlinePaymentsConfigured)
                    }
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                    style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                  >
                    {busy ? (
                      'Placing order…'
                    ) : paymentMode === 'online' ? (
                      <>
                        <ShieldCheck className="h-4 w-4" /> Pay {money(total, currency)}
                      </>
                    ) : (
                      <>
                        Place order <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                  <p className={`mt-2.5 text-center text-[11px] leading-relaxed ${muted}`}>
                    {paymentMode === 'online'
                      ? 'Payments are processed securely by OpenPay.'
                      : 'The store will contact you to arrange payment.'}
                    <br />
                    Items are held for {holdMinutes} minutes while you complete checkout.
                  </p>
                </div>
              </form>
            )}
          </aside>
        </div>
      ) : null}
    </div>
  );
}

function StorefrontContactModal({
  storefrontSlug,
  storeName,
  isDark,
  onClose,
}: {
  storefrontSlug: string;
  storeName: string;
  isDark: boolean;
  onClose: () => void;
}) {
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [subject, setSubject] = React.useState('');
  const [message, setMessage] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [success, setSuccess] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await submitStorefrontContact(storefrontSlug, {
      customerName: name,
      customerEmail: email,
      customerPhone: phone,
      subject,
      message,
    });
    setBusy(false);
    if (!res.success) {
      setError(res.error || 'Failed to send message.');
      return;
    }
    setSuccess(true);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/65 backdrop-blur-sm"
      />
      <div
        role="dialog"
        aria-modal="true"
        className={`relative z-10 max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-2xl border p-6 shadow-2xl ${
          isDark ? 'border-white/10 bg-[#0b101a] text-slate-100' : 'border-slate-200 bg-white text-slate-900'
        }`}
      >
        <div className="flex items-center justify-between border-b pb-4">
          <div>
            <h3 className="text-lg font-semibold tracking-tight">Contact {storeName}</h3>
            <p className="text-xs text-muted-foreground">Send a direct message or inquiry to the store team.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-muted-foreground hover:bg-muted"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {success ? (
          <div className="py-8 text-center space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600">
              <Check className="h-6 w-6" />
            </div>
            <h4 className="text-base font-semibold">Message sent successfully!</h4>
            <p className="text-sm text-muted-foreground">The store team has received your message and will get back to you soon.</p>
            <div className="pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="mt-4 space-y-4">
            {error && <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium mb-1">Your Name *</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Jane Doe"
                  className="w-full rounded-lg border bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Email Address *</label>
                <input
                  type="email"
                  required
                  maxLength={160}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="jane@example.com"
                  className="w-full rounded-lg border bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium mb-1">Phone (Optional)</label>
                <input
                  type="tel"
                  maxLength={60}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+1 555-0199"
                  className="w-full rounded-lg border bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Subject (Optional)</label>
                <input
                  type="text"
                  maxLength={160}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Question about product X"
                  className="w-full rounded-lg border bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Message *</label>
              <textarea
                required
                rows={4}
                maxLength={1000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="How can we help you?"
                className="w-full rounded-lg border bg-transparent p-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border px-4 py-2 text-sm font-medium hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
              >
                {busy ? 'Sending...' : 'Send Message'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
