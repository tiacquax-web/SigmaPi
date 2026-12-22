import { Droplets, Flame, Zap } from 'lucide-react';
import type { ResidentUtility } from '../../lib/resident';

const ICON = { water: Droplets, gas: Flame, energy: Zap };
export const UTILITY_COLOR: Record<ResidentUtility, string> = { water: 'var(--s1)', gas: 'var(--s2)', energy: 'var(--s4)' };

export function UtilityIcon({ utility, size = 18 }: { utility: ResidentUtility; size?: number }) {
  const Icon = ICON[utility];
  return <Icon size={size} style={{ color: UTILITY_COLOR[utility] }} aria-hidden />;
}
