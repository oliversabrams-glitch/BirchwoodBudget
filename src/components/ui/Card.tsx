import type { CSSProperties, ReactNode } from 'react';
import styles from './Card.module.css';

export type CardTone = 'default' | 'warn' | 'ok';

export function Card({
  children, tone = 'default', as: Tag = 'div', className, style, ...rest
}: {
  children: ReactNode;
  tone?: CardTone;
  as?: 'div' | 'section' | 'article' | 'aside';
  className?: string;
  style?: CSSProperties;
  'aria-label'?: string;
}) {
  return (
    <Tag className={[styles.card, tone !== 'default' ? styles[tone] : '', className ?? ''].join(' ').trim()} style={style} {...rest}>
      {children}
    </Tag>
  );
}
