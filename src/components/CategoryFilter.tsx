import React, { useRef } from 'react';
import { Heart, Layers } from 'lucide-react';
import { CategoryDetail } from '../services/categoryService';
import { renderCategoryIcon } from '../utils/categoryIcons';
import { triggerHaptic } from '../utils/haptics';

interface CategoryFilterProps {
  categories: string[];
  activeCategory: string;
  onSelectCategory: (category: string) => void;
  categoryCounts: Record<string, number>;
  favoriteCount?: number;
  iconsMap?: Record<string, CategoryDetail>;
}

const CategoryFilterComponent: React.FC<CategoryFilterProps> = ({
  categories,
  activeCategory,
  onSelectCategory,
  categoryCounts,
  favoriteCount = 0,
  iconsMap = {},
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const nonAllCategories = categories.filter((c) => c !== 'All' && c !== 'Liked');

  const handleTabClick = (category: string, e: React.MouseEvent<HTMLButtonElement>) => {
    triggerHaptic('selection');
    onSelectCategory(category);
    try {
      e.currentTarget.scrollIntoView({
        behavior: 'smooth',
        inline: 'center',
        block: 'nearest',
      });
    } catch {
      // fallback
    }
  };

  const getCountForCategory = (cat: string): number => {
    if (cat === 'All') return categoryCounts['All'] ?? 0;
    if (typeof categoryCounts[cat] === 'number') return categoryCounts[cat];
    const lower = cat.trim().toLowerCase();
    const norm = lower.replace(/&/g, 'and').replace(/\s+/g, ' ');
    let total = 0;
    for (const [k, v] of Object.entries(categoryCounts)) {
      if (k === 'All') continue;
      const kLower = k.trim().toLowerCase();
      const kNorm = kLower.replace(/&/g, 'and').replace(/\s+/g, ' ');
      if (kLower === lower || kNorm === norm) {
        total += v;
      }
    }
    return total;
  };

  const isAllActive = activeCategory === 'All';
  const isLikedActive = activeCategory === 'Liked';
  const allCount = getCountForCategory('All');
  const visibleCategories = nonAllCategories.filter((cat) => getCountForCategory(cat) > 0);

  return (
    <nav
      aria-label="Categories"
      className="w-full bg-transparent border-none shadow-none box-border select-none pointer-events-none"
    >
      <div
        ref={scrollContainerRef}
        className="pointer-events-auto bg-transparent border-none shadow-none flex items-center gap-2 overflow-x-auto no-scrollbar py-2.5 px-3.5 w-full max-w-full scroll-smooth"
      >
        {/* 1. 'All' Capsule Pill */}
        <button
          key="All"
          type="button"
          onClick={(e) => handleTabClick('All', e)}
          className={
            isAllActive
              ? 'pointer-events-auto bg-[#111827] text-[#FFFFFF] border border-[#111827] px-3 py-1.5 rounded-full text-[12.5px] gap-1.5 flex items-center shrink-0 shadow-[0_4px_14px_rgba(0,0,0,0.08)] transition-all cursor-pointer active:scale-95 focus:outline-none'
              : 'pointer-events-auto bg-[#FFFFFF] border border-[#E5E7EB] hover:border-[#D1D5DB] text-[#374151] px-3 py-1.5 rounded-full text-[12.5px] gap-1.5 flex items-center shrink-0 shadow-[0_4px_14px_rgba(0,0,0,0.08)] transition-all cursor-pointer active:scale-95 focus:outline-none'
          }
          id="cat-btn-all"
        >
          <Layers
            className={
              isAllActive
                ? 'w-[15px] h-[15px] text-[#FFFFFF] shrink-0'
                : 'w-[15px] h-[15px] text-[#6B7280] shrink-0'
            }
          />
          <span
            className={
              isAllActive
                ? 'font-bold text-[12.5px] text-[#FFFFFF] whitespace-nowrap'
                : 'font-semibold text-[12.5px] text-[#374151] whitespace-nowrap'
            }
          >
            All
          </span>
          <span
            className={
              isAllActive
                ? 'bg-white/15 text-[#FFFFFF] font-semibold text-[10.5px] px-1.5 py-0.5 rounded-full leading-none'
                : 'bg-[#F3F4F6] text-[#4B5563] font-semibold text-[10.5px] px-1.5 py-0.5 rounded-full leading-none'
            }
          >
            {allCount}
          </span>
        </button>

        {/* 2. 'Liked' Special Heart Capsule Pill */}
        <button
          key="Liked"
          type="button"
          onClick={(e) => handleTabClick('Liked', e)}
          className={
            isLikedActive
              ? 'pointer-events-auto bg-[#E11D48] text-white border border-[#E11D48] px-3 py-1.5 rounded-full text-[12.5px] gap-1.5 flex items-center shrink-0 shadow-[0_4px_14px_rgba(0,0,0,0.08)] transition-all cursor-pointer active:scale-95 focus:outline-none'
              : 'pointer-events-auto bg-[#FFF5F5] border border-[#FECACA] text-[#E11D48] px-3 py-1.5 rounded-full text-[12.5px] gap-1.5 flex items-center shrink-0 shadow-[0_4px_14px_rgba(0,0,0,0.08)] transition-all cursor-pointer active:scale-95 focus:outline-none'
          }
          id="cat-btn-liked"
        >
          <Heart
            className={
              isLikedActive
                ? 'w-[15px] h-[15px] text-white fill-white shrink-0'
                : 'w-[15px] h-[15px] text-[#F43F5E] fill-[#F43F5E] shrink-0'
            }
          />
          <span
            className={
              isLikedActive
                ? 'font-bold text-[12.5px] text-white whitespace-nowrap'
                : 'font-bold text-[12.5px] text-[#E11D48] whitespace-nowrap'
            }
          >
            Liked
          </span>
          <span
            className={
              isLikedActive
                ? 'bg-white/20 text-white font-bold text-[10.5px] px-1.5 py-0.5 rounded-full leading-none'
                : 'bg-[#FFE4E6] text-[#E11D48] font-bold text-[10.5px] px-1.5 py-0.5 rounded-full leading-none'
            }
          >
            {favoriteCount}
          </span>
        </button>

        {/* 3. Standard Category Capsule Pills (Only categories with count > 0) */}
        {visibleCategories.map((cat) => {
          const isActive = activeCategory === cat;
          const rawIconVisual = iconsMap[cat];
          // Force clean SVG icon for capsule pills (if saved visual is emoji, fallback to smart SVG icon)
          const svgIconVisual =
            rawIconVisual &&
            (rawIconVisual.iconType === 'lucide' ||
              rawIconVisual.iconType === 'svg' ||
              rawIconVisual.iconType === 'custom_svg')
              ? rawIconVisual
              : undefined;
          const count = getCountForCategory(cat);

          return (
            <button
              key={cat}
              type="button"
              onClick={(e) => handleTabClick(cat, e)}
              className={
                isActive
                  ? 'pointer-events-auto bg-[#111827] text-[#FFFFFF] border border-[#111827] px-3 py-1.5 rounded-full text-[12.5px] gap-1.5 flex items-center shrink-0 shadow-[0_4px_14px_rgba(0,0,0,0.08)] transition-all cursor-pointer active:scale-95 focus:outline-none'
                  : 'pointer-events-auto bg-[#FFFFFF] border border-[#E5E7EB] hover:border-[#D1D5DB] text-[#374151] px-3 py-1.5 rounded-full text-[12.5px] gap-1.5 flex items-center shrink-0 shadow-[0_4px_14px_rgba(0,0,0,0.08)] transition-all cursor-pointer active:scale-95 focus:outline-none'
              }
              id={`cat-btn-${cat.toLowerCase().replace(/\s+/g, '-')}`}
            >
              {renderCategoryIcon(
                svgIconVisual,
                cat,
                isActive
                  ? 'w-[15px] h-[15px] text-[#FFFFFF] shrink-0'
                  : 'w-[15px] h-[15px] text-[#6B7280] shrink-0'
              )}
              <span
                className={
                  isActive
                    ? 'font-bold text-[12.5px] text-[#FFFFFF] whitespace-nowrap'
                    : 'font-semibold text-[12.5px] text-[#374151] whitespace-nowrap'
                }
              >
                {cat}
              </span>
              <span
                className={
                  isActive
                    ? 'bg-white/15 text-[#FFFFFF] font-semibold text-[10.5px] px-1.5 py-0.5 rounded-full leading-none'
                    : 'bg-[#F3F4F6] text-[#4B5563] font-semibold text-[10.5px] px-1.5 py-0.5 rounded-full leading-none'
                }
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export const CategoryFilter = React.memo(CategoryFilterComponent);
