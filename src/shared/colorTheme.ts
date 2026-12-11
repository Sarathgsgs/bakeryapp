function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) {
    return [217, 45, 66];
  }
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function deriveBrandPalette(accentHex: string, isDark = false) {
  const [r, g, b] = parseHex(accentHex);
  const darkHex = toHex(r * 0.82, g * 0.82, b * 0.82);
  const softColor = isDark
    ? `rgba(${r}, ${g}, ${b}, 0.18)`
    : `rgba(${r}, ${g}, ${b}, 0.09)`;
  return {
    accent: toHex(r, g, b),
    accentDark: darkHex,
    accentSoft: softColor,
  };
}

export function applyBrandPaletteToDocument(accentHex: string, isDark: boolean): void {
  if (typeof document === 'undefined') return;
  const palette = deriveBrandPalette(accentHex, isDark);
  const root = document.documentElement;
  root.style.setProperty('--brand-accent', palette.accent);
  root.style.setProperty('--brand-accent-dark', palette.accentDark);
  root.style.setProperty('--brand-accent-soft', palette.accentSoft);
}

