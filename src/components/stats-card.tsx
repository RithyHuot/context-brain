import { classNames } from '@/lib/utils';

interface StatsCardProps {
  label: string;
  value: string | number;
  subtitle?: string;
  variant?: 'default' | 'success' | 'warning' | 'error';
  icon?: React.ReactNode;
  compact?: boolean;
}

const VARIANT_STYLES = {
  default: 'border-border bg-surface-secondary',
  success: 'border-success/20 bg-success/5',
  warning: 'border-warning/20 bg-warning/5',
  error: 'border-error/20 bg-error/5',
};

export function StatsCard({ label, value, subtitle, variant = 'default', icon, compact }: StatsCardProps) {
  return (
    <div
      data-testid="stats-card"
      className={classNames('rounded-xl border p-5', VARIANT_STYLES[variant])}
    >
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-text-secondary">{label}</p>
        {icon && <div className="text-text-muted">{icon}</div>}
      </div>
      <p className={compact ? 'mt-2 text-xl font-semibold text-text-primary' : 'mt-2 text-3xl font-bold text-text-primary'}>{value}</p>
      {subtitle && <p className="mt-1 text-sm text-text-muted">{subtitle}</p>}
    </div>
  );
}
