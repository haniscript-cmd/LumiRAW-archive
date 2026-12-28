import React, { useState } from 'react';
import { Category } from '../types/studio';

interface TagAvatarProps {
  category: Pick<Category, 'name' | 'color' | 'avatarUrl'>;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  shape?: 'rounded' | 'circle';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<TagAvatarProps['size']>, string> = {
  xs: 'w-3 h-3',
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-8 h-8',
};

export const TagAvatar: React.FC<TagAvatarProps> = React.memo(
  ({ category, size = 'md', shape = 'rounded', className = '' }) => {
    const [failedUrl, setFailedUrl] = useState<string | null>(null);
    const showImage = Boolean(category.avatarUrl && failedUrl !== category.avatarUrl);
    const shapeCls = shape === 'circle' ? 'rounded-full' : 'rounded-md';

    if (showImage) {
      return (
        <span
          className={`${SIZE_CLASSES[size]} ${shapeCls} overflow-hidden shrink-0 inline-flex items-center justify-center border border-neutral-700/70 bg-neutral-900 relative ${className}`}
          style={{ boxShadow: `0 0 0 1px ${category.color}40` }}
        >
          <img
            src={category.avatarUrl}
            alt={category.name}
            referrerPolicy="no-referrer"
            draggable={false}
            onError={() => setFailedUrl(category.avatarUrl || null)}
            className="w-full h-full object-cover pointer-events-none select-none"
          />
        </span>
      );
    }

    if (size === 'xs') {
      return (
        <span
          aria-hidden="true"
          className={`w-2.5 h-2.5 rounded-full shrink-0 inline-block ${className}`}
          style={{ backgroundColor: category.color }}
        />
      );
    }

    if (size === 'lg') {
      return (
        <span
          aria-hidden="true"
          className={`${SIZE_CLASSES[size]} ${shapeCls} shrink-0 inline-flex items-center justify-center font-semibold text-xs border border-neutral-700/60 select-none ${className}`}
          style={{
            backgroundColor: `${category.color}26`,
            color: category.color,
            borderColor: `${category.color}60`,
          }}
        >
          {category.name.slice(0, 1).toUpperCase()}
        </span>
      );
    }

    return (
      <span
        aria-hidden="true"
        className={`${SIZE_CLASSES[size]} ${shapeCls} shrink-0 inline-flex items-center justify-center border border-black/20 ${className}`}
        style={{ backgroundColor: category.color }}
      />
    );
  }
);

TagAvatar.displayName = 'TagAvatar';
