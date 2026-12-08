import type { ComponentProps, ReactNode } from 'react';
import { useThemeImageAssets } from './preference.ts';

export function ThemeImage({
  fallback = null,
  ...props
}: ComponentProps<'img'> & { fallback?: ReactNode }) {
  const illustrated = useThemeImageAssets();
  return illustrated ? <img {...props} /> : fallback;
}
