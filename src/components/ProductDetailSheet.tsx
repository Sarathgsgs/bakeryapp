import React, { useMemo, useState } from 'react';
import { Camera, Check, Clock, Flame, Heart, Info, Star, Trash2, Utensils, X } from 'lucide-react';
import { formatInr, type CartCustomisation, type ProductDTO, type StoreConfigDTO } from '../shared/types.ts';
import { CakeImage } from './CakeImage.tsx';

interface ProductDetailSheetProps {
  product: ProductDTO;
  storeConfig: StoreConfigDTO;
  isWishlisted: boolean;
  onToggleWishlist: (productId: number) => void;
  onClose: () => void;
  onAddToCart: (payload: {
    product: ProductDTO;
    variantId: number | null;
    variantLabel: string;
    unitPrice: number;
    customisation: CartCustomisation;
  }) => void;
}

async function compressPhotoToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read selected photo.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxDim = 720;
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Unable to process photo.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export const ProductDetailSheet: React.FC<ProductDetailSheetProps> = ({
  product,
  storeConfig,
  isWishlisted,
  onToggleWishlist,
  onClose,
  onAddToCart,
}) => {
  const defaultVariant = product.variants[0] ?? null;
  const [selectedVariantId, setSelectedVariantId] = useState<number | null>(
    defaultVariant?.id ?? null,
  );
  const [message, setMessage] = useState('');
  const [topperText, setTopperText] = useState('');
  const [candles, setCandles] = useState(false);
  const [knifeAndPlates, setKnifeAndPlates] = useState(true);
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);
  const [photoError, setPhotoError] = useState<string | null>(null);

  const selectedVariant = useMemo(
    () => product.variants.find((v) => v.id === selectedVariantId) ?? defaultVariant,
    [product.variants, selectedVariantId, defaultVariant],
  );

  const unitPrice = useMemo(() => {
    const base = product.basePrice + (selectedVariant?.priceDelta ?? 0);
    const photoAddon = photoDataUrl ? 150 : 0;
    const candleAddon = candles ? 40 : 0;
    return base + photoAddon + candleAddon;
  }, [product.basePrice, selectedVariant, photoDataUrl, candles]);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError(null);
    if (!file.type.startsWith('image/')) {
      setPhotoError('Please upload a JPG, PNG, or WebP photo.');
      return;
    }
    try {
      const compressed = await compressPhotoToDataUrl(file);
      setPhotoDataUrl(compressed);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Unable to process image.');
    }
  };

  const handleAdd = () => {
    if (!product.isAvailable) return;
    onAddToCart({
      product,
      variantId: selectedVariant?.id ?? null,
      variantLabel: selectedVariant?.label ?? '0.5 kg',
      unitPrice,
      customisation: {
        message: message.trim() || undefined,
        topperText: topperText.trim() || undefined,
        candles,
        knifeAndPlates,
        photoDataUrl,
      },
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/55 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full md:max-w-3xl max-h-[92vh] flex flex-col rounded-t-3xl md:rounded-3xl bg-white dark:bg-neutral-900 border border-[#E7E2DC] dark:border-neutral-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="md:hidden w-10 h-1.5 rounded-full bg-[#D6D0C9] dark:bg-neutral-700 mx-auto mt-2.5 mb-1 shrink-0" />

        <div className="flex items-center justify-between px-5 py-3 border-b border-[#EFEAE4] dark:border-neutral-800 shrink-0">
          <div className="flex items-center gap-2 text-xs text-[#6B6560] dark:text-neutral-400">
            <span
              className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border ${
                product.isEggless ? 'border-emerald-700' : 'border-amber-700'
              }`}
              title={product.isEggless ? '100% Eggless' : 'Contains Egg'}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  product.isEggless ? 'bg-emerald-700' : 'bg-amber-700'
                }`}
              />
            </span>
            <span>{product.isEggless ? 'Eggless' : 'Contains Egg'}</span>
            <span aria-hidden="true">·</span>
            <span>{product.occasion}</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
              {(product.ratingAvg / 10).toFixed(1)} ({product.ratingCount})
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onToggleWishlist(product.id)}
              aria-label="Toggle favourite"
              className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#6B6560] hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 cursor-pointer"
            >
              <Heart
                className={`h-4 w-4 ${isWishlisted ? 'fill-[#D92D42] text-[#D92D42]' : ''}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close details"
              className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#6B6560] hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto flex-1">
          <div className="grid grid-cols-1 md:grid-cols-12">
            {/* Left Media Column */}
            <div className="md:col-span-5 bg-[#FAF8F6] dark:bg-neutral-950 p-5 flex flex-col gap-4">
              <div className="aspect-[4/3] w-full rounded-2xl overflow-hidden bg-[#F3EFEA] dark:bg-neutral-800">
                <CakeImage src={product.imageUrl} alt={product.name} className="w-full h-full" />
              </div>

              <div className="space-y-2 text-xs text-[#6B6560] dark:text-neutral-400">
                <div className="flex items-center gap-2">
                  <Clock className="h-3.5 w-3.5 shrink-0" />
                  <span>Minimum {product.leadTimeHours} hrs baking notice</span>
                </div>
                <div className="flex items-start gap-2">
                  <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>Allergens: {product.allergens}</span>
                </div>
              </div>
            </div>

            {/* Right Customisation & Purchase Module */}
            <div className="md:col-span-7 p-5 space-y-5">
              <div>
                <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-neutral-100 leading-tight">
                  {product.name}
                </h2>
                <p className="mt-1.5 text-sm text-[#57524E] dark:text-neutral-300 leading-relaxed">
                  {product.description}
                </p>
              </div>

              {/* Weight / Size Selector */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-[#1C1917] dark:text-neutral-100">
                    Select Cake Weight
                  </span>
                  {selectedVariant && (
                    <span className="text-xs text-[#6B6560] dark:text-neutral-400">
                      Serves {selectedVariant.serves}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {product.variants.map((v) => {
                    const active = v.id === selectedVariant?.id;
                    const price = product.basePrice + v.priceDelta;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setSelectedVariantId(v.id)}
                        className={`min-h-[54px] px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                          active
                            ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)]'
                            : 'border-[#E7E2DC] dark:border-neutral-700 hover:border-[#CFC8C0] dark:hover:border-neutral-600'
                        }`}
                      >
                        <div className="text-xs font-semibold text-[#1C1917] dark:text-neutral-100 whitespace-nowrap">
                          {v.label}
                        </div>
                        <div className="text-xs font-mono-num text-[#57524E] dark:text-neutral-300 mt-0.5">
                          {formatInr(price)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Cake Message */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="cake-message"
                    className="text-xs font-semibold text-[#1C1917] dark:text-neutral-100"
                  >
                    Message on Cake (Optional)
                  </label>
                  <span className="text-[11px] tabular-nums text-[#8B837C]">
                    {message.length}/80
                  </span>
                </div>
                <input
                  id="cake-message"
                  type="text"
                  maxLength={80}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="e.g. Happy Birthday Ananya!"
                  className="w-full min-h-[44px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3.5 text-sm text-[#1C1917] dark:text-neutral-100 placeholder:text-[#9A928B] focus:outline-none focus:border-[var(--brand-accent)]"
                />
              </div>

              {/* Photo Cake Upload */}
              {storeConfig.enablePhotoCake && (
                <div className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-[#1C1917] dark:text-neutral-100">
                        Edible Photo Print (+₹150)
                      </p>
                      <p className="text-[11px] text-[#6B6560] dark:text-neutral-400">
                        Upload a photo to print on sugar sheet atop the cake
                      </p>
                    </div>
                    {photoDataUrl ? (
                      <button
                        type="button"
                        onClick={() => setPhotoDataUrl(undefined)}
                        className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </button>
                    ) : (
                      <label className="min-h-[38px] px-3 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 text-xs font-semibold text-[#1C1917] dark:text-neutral-100 hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                        <Camera className="h-3.5 w-3.5" />
                        Upload Photo
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={handlePhotoSelect}
                        />
                      </label>
                    )}
                  </div>
                  {photoError && (
                    <p className="mt-2 text-xs text-red-600 dark:text-red-400">{photoError}</p>
                  )}
                  {photoDataUrl && (
                    <div className="mt-3 flex items-center gap-3">
                      <img
                        src={photoDataUrl}
                        alt="Uploaded cake print preview"
                        className="h-14 w-14 rounded-xl object-cover border border-[#E7E2DC] dark:border-neutral-700"
                      />
                      <span className="text-xs text-emerald-700 dark:text-emerald-400 font-medium inline-flex items-center gap-1">
                        <Check className="h-3.5 w-3.5" />
                        Photo ready for edible sheet printing
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Add-ons */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#1C1917] dark:text-neutral-100">
                  Celebration Add-ons
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setCandles((c) => !c)}
                    className={`min-h-[46px] px-3 py-2 rounded-xl border flex items-center justify-between text-xs transition-colors cursor-pointer ${
                      candles
                        ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)] text-[#1C1917] dark:text-neutral-100'
                        : 'border-[#E7E2DC] dark:border-neutral-700 text-[#57524E] dark:text-neutral-300'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 font-medium">
                      <Flame className="h-3.5 w-3.5" />
                      Sparkler Candles
                    </span>
                    <span className="font-mono-num font-semibold">+₹40</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setKnifeAndPlates((k) => !k)}
                    className={`min-h-[46px] px-3 py-2 rounded-xl border flex items-center justify-between text-xs transition-colors cursor-pointer ${
                      knifeAndPlates
                        ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)] text-[#1C1917] dark:text-neutral-100'
                        : 'border-[#E7E2DC] dark:border-neutral-700 text-[#57524E] dark:text-neutral-300'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 font-medium">
                      <Utensils className="h-3.5 w-3.5" />
                      Knife &amp; 6 Plates
                    </span>
                    <span className="font-medium text-emerald-700 dark:text-emerald-400">Free</span>
                  </button>
                </div>

                <input
                  type="text"
                  maxLength={40}
                  value={topperText}
                  onChange={(e) => setTopperText(e.target.value)}
                  placeholder="Optional acrylic topper note (e.g. Happy Anniversary)"
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3.5 text-xs text-[#1C1917] dark:text-neutral-100 placeholder:text-[#9A928B] focus:outline-none focus:border-[var(--brand-accent)]"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Sticky Bottom CTA */}
        <div className="px-5 py-3.5 border-t border-[#EFEAE4] dark:border-neutral-800 bg-white dark:bg-neutral-900 flex items-center justify-between gap-4 pb-safe shrink-0">
          <div>
            <p className="text-[11px] text-[#6B6560] dark:text-neutral-400">
              Book with {storeConfig.advancePercent}% UPI advance
            </p>
            <p className="text-lg font-bold font-mono-num text-[#1C1917] dark:text-neutral-100">
              {formatInr(unitPrice)}
            </p>
          </div>
          <button
            type="button"
            disabled={!product.isAvailable}
            onClick={handleAdd}
            className="min-h-[48px] px-6 rounded-xl text-sm font-semibold text-white transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
            style={{ backgroundColor: 'var(--brand-accent)' }}
          >
            {product.isAvailable ? `Add to Cart · ${formatInr(unitPrice)}` : 'Currently Out of Stock'}
          </button>
        </div>
      </div>
    </div>
  );
};
