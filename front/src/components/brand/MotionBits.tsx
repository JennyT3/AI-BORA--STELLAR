import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { motion, useReducedMotion, useInView, animate } from 'motion/react';

const EASE = [0.22, 1, 0.36, 1] as const;

/** Fade + slide in when scrolled into view. */
export function Reveal({
  children, delay = 0, className, style,
}: { children: ReactNode; delay?: number; className?: string; style?: CSSProperties }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      style={style}
      initial={reduce ? false : { opacity: 0, y: 28 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.6, delay, ease: EASE }}
    >
      {children}
    </motion.div>
  );
}

/** Parent that staggers its <Item> children when scrolled into view. */
export function Stagger({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      className={className}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.15 }}
      variants={{ hidden: {}, show: { transition: { staggerChildren: 0.12 } } }}
    >
      {children}
    </motion.div>
  );
}

/** Staggered child that lifts on hover. */
export function Item({ children, className }: { children: ReactNode; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      variants={{
        hidden: reduce ? { opacity: 1, y: 0 } : { opacity: 0, y: 26 },
        show: { opacity: 1, y: 0, transition: { duration: 0.55, ease: EASE } },
      }}
      whileHover={reduce ? undefined : { y: -6 }}
    >
      {children}
    </motion.div>
  );
}

/** Line between two parties with coins travelling along it. */
export function FlowLine({ coins = 3, speed = 2.6 }: { coins?: number; speed?: number }) {
  const reduce = useReducedMotion();
  return (
    <div className="ab-flowline" aria-hidden="true">
      <div className="track" />
      {Array.from({ length: coins }).map((_, i) => (
        <motion.span
          key={i}
          className={'ab-coin' + (i % 2 ? ' cyan' : '')}
          initial={{ left: '0%', opacity: 0 }}
          animate={reduce ? { left: 20 + i * 30 + '%', opacity: 1 } : { left: ['0%', '100%'], opacity: [0, 1, 1, 0] }}
          transition={reduce ? { duration: 0 } : { duration: speed, repeat: Infinity, ease: 'linear', delay: (i * speed) / coins }}
        >
          $
        </motion.span>
      ))}
    </div>
  );
}

/** Animated check mark drawn inside a ring. */
export function AnimatedCheck({ size = 58 }: { size?: number }) {
  const reduce = useReducedMotion();
  return (
    <motion.span
      className="ab-confirm-ring"
      style={{ width: size, height: size }}
      initial={reduce ? false : { scale: 0.4, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 260, damping: 16 }}
    >
      <svg width={size * 0.5} height={size * 0.5} viewBox="0 0 24 24" fill="none" stroke="#8ff0fa" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <motion.path
          d="M4 12.5l5 5L20 6.5"
          initial={reduce ? false : { pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.6, delay: 0.2, ease: 'easeOut' }}
        />
      </svg>
    </motion.span>
  );
}

/** Counts up to a value when scrolled into view. */
export function CountUp({ to, decimals = 0, suffix = '' }: { to: number; decimals?: number; suffix?: string }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.5 });
  const [val, setVal] = useState(0);
  useEffect(() => {
    if (!inView || reduce) return;
    const controls = animate(0, to, { duration: 1.2, ease: 'easeOut', onUpdate: setVal });
    return () => controls.stop();
  }, [inView, to, reduce]);
  return <span ref={ref}>{(reduce ? to : val).toFixed(decimals)}{suffix}</span>;
}

export { motion, AnimatePresence, useReducedMotion } from 'motion/react';
