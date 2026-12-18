import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Skeleton } from './Skeleton';

export interface DataTableProps {
  children: ReactNode;
  className?: string;
  loading?: boolean;
  emptyState?: ReactNode;
  isEmpty?: boolean;
  ariaLabel?: string;
}

export function DataTable({
  children,
  className,
  loading = false,
  emptyState,
  isEmpty = false,
  ariaLabel,
}: DataTableProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollCue = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const hasOverflow = el.scrollWidth - el.clientWidth > 2;
    if (!hasOverflow) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    updateScrollCue();
    const el = wrapRef.current;
    if (!el) return;

    const ro = new ResizeObserver(() => {
      updateScrollCue();
    });
    ro.observe(el);
    if (el.firstElementChild) {
      ro.observe(el.firstElementChild);
    }
    window.addEventListener('resize', updateScrollCue);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateScrollCue);
    };
  }, [updateScrollCue, children]);

  if (loading && isEmpty) {
    return <Skeleton variant="block" count={3} />;
  }

  if (isEmpty && emptyState) {
    return <>{emptyState}</>;
  }

  const outerClass = [
    'table-outer',
    canScrollLeft ? 'can-scroll-left' : '',
    canScrollRight ? 'can-scroll-right' : '',
    loading ? 'busy-fade' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={outerClass} aria-label={ariaLabel}>
      <div ref={wrapRef} className="table-wrap" onScroll={updateScrollCue}>
        {children}
      </div>
      <div className="table-edge-fade table-edge-fade-left" aria-hidden="true" />
      <div className="table-edge-fade table-edge-fade-right" aria-hidden="true" />
    </div>
  );
}
