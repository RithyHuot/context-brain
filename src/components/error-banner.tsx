import { classNames } from '@/lib/utils';

interface ErrorBannerProps {
  title: string;
  message: string;
  variant: 'error' | 'warning' | 'info';
  onDismiss?: () => void;
}

const VARIANT_STYLES = {
  error: 'border-error/30 bg-error/5 text-error',
  warning: 'border-warning/30 bg-warning/5 text-warning',
  info: 'border-brain-500/30 bg-brain-500/10 text-brain-300',
};

export function ErrorBanner({ title, message, variant, onDismiss }: ErrorBannerProps) {
  return (
    <div role="alert" className={classNames('rounded-lg border p-4', VARIANT_STYLES[variant])}>
      <div className="flex items-start justify-between">
        <div>
          <p className="font-medium">{title}</p>
          <p className="mt-1 text-sm opacity-80">{message}</p>
        </div>
        {onDismiss && (
          <button onClick={onDismiss} className="ml-4 text-current opacity-50 hover:opacity-100" aria-label="Dismiss">
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.5" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
