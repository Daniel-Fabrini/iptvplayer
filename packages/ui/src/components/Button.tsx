import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { Icon, type IconName } from './Icon';
import { Spinner } from './Feedback';

type Variant = 'primary' | 'secondary' | 'ghost';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'md' | 'lg';
  icon?: IconName;
  loading?: boolean;
  block?: boolean;
  children?: ReactNode;
  /** React 19: refs are plain props on function components. */
  ref?: Ref<HTMLButtonElement>;
}

export function Button({ variant = 'primary', size = 'md', icon, loading, block, children, className = '', disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={`nx-btn nx-btn--${variant} nx-btn--${size}${block ? ' nx-btn--block' : ''} ${className}`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner size={18} /> : icon && <Icon name={icon} size={20} />}
      {children && <span>{children}</span>}
    </button>
  );
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconName;
  label: string;
  size?: 'sm' | 'md' | 'lg';
  active?: boolean;
  variant?: 'plain' | 'glass';
}

export function IconButton({ icon, label, size = 'md', active, variant = 'plain', className = '', ...rest }: IconButtonProps) {
  const px = size === 'lg' ? 34 : size === 'sm' ? 18 : 22;
  return (
    <button
      type="button" aria-label={label} title={label}
      className={`nx-icon-btn nx-icon-btn--${size} nx-icon-btn--${variant}${active ? ' is-active' : ''} ${className}`}
      aria-pressed={active ?? undefined}
      {...rest}
    >
      <Icon name={icon} size={px} filled={active && icon === 'star'} />
    </button>
  );
}
