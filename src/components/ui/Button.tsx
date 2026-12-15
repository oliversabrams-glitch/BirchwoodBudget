import Link from 'next/link';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import styles from './Button.module.css';

type Common = { variant?: 'primary' | 'ghost'; children: ReactNode; className?: string };

/** 44px minimum height (touch target). Pass `href` to render a link that looks like a button. */
export function Button(
  props: Common & (({ href: string } & { type?: never }) | ({ href?: undefined } & ButtonHTMLAttributes<HTMLButtonElement>)),
) {
  const { variant = 'primary', children, className, ...rest } = props;
  const cls = [styles.button, styles[variant], className ?? ''].join(' ').trim();
  if ('href' in rest && rest.href) {
    return <Link href={rest.href} className={cls}>{children}</Link>;
  }
  const { href: _href, ...btn } = rest as ButtonHTMLAttributes<HTMLButtonElement> & { href?: undefined };
  void _href;
  return <button type="button" {...btn} className={cls}>{children}</button>;
}
