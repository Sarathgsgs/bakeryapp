import React, { useEffect, useState } from 'react';
import {
  ChefHat,
  LogOut,
  MapPin,
  MessageCircle,
  Moon,
  Phone,
  Sun,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AddressDTO, StoreConfigDTO, UserProfileDTO } from '../shared/types.ts';
import { PWAInstallButton } from './PWAControls.tsx';

interface ProfileViewProps {
  user: UserProfileDTO | null;
  addresses: AddressDTO[];
  storeConfig: StoreConfigDTO;
  isDark: boolean;
  onToggleTheme: () => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onUserUpdated: (user: UserProfileDTO) => void;
  onAddressDeleted: (id: number) => void;
  onOpenOwnerMode: () => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  user,
  addresses,
  storeConfig,
  isDark,
  onToggleTheme,
  onSignIn,
  onSignOut,
  onUserUpdated,
  onAddressDeleted,
  onOpenOwnerMode,
}) => {
  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    setName(user?.name ?? '');
    setPhone(user?.phone ?? '');
  }, [user?.id, user?.name, user?.phone]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setSavedMsg(null);
    try {
      const res = await authFetch('/api/me', {
        method: 'PATCH',
        body: JSON.stringify({ name: name.trim(), phone: phone.trim() }),
      });
      const data = await res.json();
      if (res.ok && data.user) {
        onUserUpdated(data.user);
        setSavedMsg('Profile saved.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAddress = async (id: number) => {
    const res = await authFetch(`/api/addresses/${id}`, { method: 'DELETE' });
    if (res.ok) {
      onAddressDeleted(id);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 pb-28 md:pb-12 space-y-5">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1C1917] dark:text-neutral-100">
          Account &amp; App Preferences
        </h1>
        <p className="text-sm text-[#6B6560] dark:text-neutral-400 mt-1">
          Manage your profile, saved delivery addresses, and phone installation
        </p>
      </div>

      {/* PWA Install Card */}
      <PWAInstallButton storeName={storeConfig.storeName} variant="card" />

      {/* Owner Partner Mode Switcher (for owners) */}
      {user?.role === 'owner' && (
        <div className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div
              className="h-11 w-11 rounded-xl flex items-center justify-center text-white shrink-0"
              style={{ backgroundColor: 'var(--brand-accent)' }}
            >
              <ChefHat className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
                Bakery Owner Mode
              </p>
              <p className="text-xs text-[#6B6560] dark:text-neutral-400">
                Manage incoming orders, update live baking stages, edit menu, and swap branding
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenOwnerMode}
            className="min-h-[44px] px-4 rounded-xl text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
            style={{ backgroundColor: 'var(--brand-accent)' }}
          >
            Open Owner Mode
          </button>
        </div>
      )}

      {/* Account Auth / Edit */}
      <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 space-y-4">
        {!user ? (
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 rounded-xl bg-[#F3EFEA] dark:bg-neutral-800 flex items-center justify-center text-[#6B6560]">
                <UserIcon className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
                  Sign in for faster checkout &amp; live tracking
                </p>
                <p className="text-xs text-[#6B6560] dark:text-neutral-400">
                  Save delivery addresses, reorder favourites, and access Owner Mode if authorized
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onSignIn}
              className="min-h-[44px] px-5 rounded-xl text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
              style={{ backgroundColor: 'var(--brand-accent)' }}
            >
              Sign in with Google
            </button>
          </div>
        ) : (
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">{user.email}</p>
                <p className="text-xs text-[#6B6560] dark:text-neutral-400 capitalize">
                  Role: {user.role}
                </p>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="min-h-[38px] px-3.5 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 text-xs font-semibold text-[#57524E] dark:text-neutral-300 inline-flex items-center gap-1.5 hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  Display Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1">
                  Phone Number
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Enter 10-digit mobile number"
                  className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-emerald-700 dark:text-emerald-400">{savedMsg}</span>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-5 rounded-xl text-xs font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--brand-accent)' }}
              >
                {saving ? 'Saving…' : 'Save Profile'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Saved Addresses */}
      {user && (
        <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100 flex items-center gap-1.5">
            <MapPin className="h-4 w-4" />
            Saved Delivery Addresses ({addresses.length})
          </h2>
          {addresses.length === 0 ? (
            <p className="text-xs text-[#6B6560] dark:text-neutral-400">
              Addresses you add during checkout will appear here.
            </p>
          ) : (
            <div className="divide-y divide-[#EFEAE4] dark:divide-neutral-800">
              {addresses.map((a) => (
                <div key={a.id} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
                  <div className="text-xs">
                    <p className="font-semibold text-[#1C1917] dark:text-neutral-100">
                      {a.label} · {a.recipientName} ({a.phone})
                    </p>
                    <p className="text-[#6B6560] dark:text-neutral-400 mt-0.5">
                      {a.line1}{a.line2 ? `, ${a.line2}` : ''}, {a.city} – {a.pincode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteAddress(a.id)}
                    aria-label="Delete address"
                    className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#8B837C] hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Appearance & Bakery Help */}
      <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 divide-y divide-[#EFEAE4] dark:divide-neutral-800">
        <div className="p-4 sm:p-5 flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">Appearance</p>
            <p className="text-xs text-[#6B6560] dark:text-neutral-400">
              Switch between warm daylight and dark evening mode
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            className="min-h-[42px] px-4 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            {isDark ? 'Light Mode' : 'Dark Mode'}
          </button>
        </div>
        <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
              Help &amp; Custom Cake Concierge
            </p>
            <p className="text-xs text-[#6B6560] dark:text-neutral-400">
              {storeConfig.openHours} · {storeConfig.supportPhone}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={`tel:${storeConfig.supportPhone.replace(/\s+/g, '')}`}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#F3EFEA] dark:hover:bg-neutral-800"
            >
              <Phone className="h-3.5 w-3.5" />
              Call Bakery
            </a>
            <a
              href={`https://wa.me/${storeConfig.supportWhatsapp.replace(/\D/g, '')}`}
              target="_blank"
              rel="noreferrer"
              className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-700"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              WhatsApp
            </a>
          </div>
        </div>
      </section>
    </div>
  );
};
