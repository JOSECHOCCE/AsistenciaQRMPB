'use client';

import { useEffect, useState } from 'react';
import { useSpring } from 'framer-motion';

interface AnimatedNumberProps {
  value: number;
  suffix?: string;
  className?: string;
}

export function AnimatedNumber({ value, suffix = '', className = '' }: AnimatedNumberProps) {
  const spring = useSpring(value, { stiffness: 120, damping: 22, mass: 0.7 });
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    spring.set(value);
  }, [spring, value]);

  useEffect(() => {
    return spring.on('change', (latest) => {
      setDisplay(Math.round(latest));
    });
  }, [spring]);

  return (
    <span className={`tabular-nums ${className}`}>
      {display.toLocaleString('es-PE')}
      {suffix}
    </span>
  );
}
