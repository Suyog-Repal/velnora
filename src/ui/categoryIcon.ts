import { CATEGORY_ICON_MAP } from '../../icons';
import type { CategoryView } from '../services/categoryService';

export function categoryIcon(category?: Pick<CategoryView, 'name' | 'icon'>) {
  if (category?.name.toLowerCase() === 'utilities') return CATEGORY_ICON_MAP.Utilities;
  if (category?.name.toLowerCase() === 'credit card payment') return CATEGORY_ICON_MAP.CreditCard;
  if (category?.name.toLowerCase() === 'investment') return CATEGORY_ICON_MAP.TrendingUp;
  const key = category?.icon.split(/[-_\s]+/).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('') ?? '';
  return CATEGORY_ICON_MAP[key] ?? CATEGORY_ICON_MAP.Tag;
}
