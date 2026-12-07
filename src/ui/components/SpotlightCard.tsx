'use client';

import React, { useRef } from 'react';
import { motion } from 'framer-motion';

interface SpotlightCardProps {
  children: React.ReactNode;
  className?: string;
  variant?: 'surface' | 'obsidian' | 'warm';
  delay?: number;
  onClick?: () => void;
}

export function SpotlightCard({
  children,
  className = '',
  variant = 'surface',
  delay = 0,
  onClick,
}: SpotlightCardProps) {
  const ref = useRef<HTMLDivElement>(null);

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    el.style.setProperty('--my', `${e.clientY - rect.top}px`);
  }

  const baseStyles =
    variant === 'obsidian'
      ? 'bg-gradient-to-br from-[#35101b] via-[#240a11] to-[#1a070d] text-[#fff8f3] border border-[#e8b49a]/20 spotlight-dark'
      : variant === 'warm'
        ? 'bg-gradient-to-br from-[#fffdfb] via-[#fdf5ee] to-[#f8ebe0] text-ink border border-hairline'
        : 'bg-surface text-ink border border-hairline';

  return (
    <motion.div
      ref={ref}
      onPointerMove={handlePointerMove}
      onClick={onClick}
      initial={{ opacity: 0, y: 14, filter: 'blur(4px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{
        duration: 0.45,
        delay,
        ease: [0.16, 1, 0.3, 1],
      }}
      className={`spotlight-surface rounded-2xl transition-colors duration-200 ${baseStyles} ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
      {children}
    </motion.div>
  );
}
