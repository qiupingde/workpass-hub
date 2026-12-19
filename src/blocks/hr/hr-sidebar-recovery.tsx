import { Button } from '@/components/ui/button';

/** Recovery is separate from a failed business page: no cached navigation is shown. */
export function SidebarLoadError({
  menuLabel,
  errorLabel,
  retryLabel,
  onRetry,
}: {
  menuLabel: string;
  errorLabel: string;
  retryLabel: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="bg-card flex flex-wrap items-center gap-3 border-b px-4 py-3 text-sm"
      data-testid="hr-sidebar-load-error"
    >
      <span>
        {menuLabel}: {errorLabel}
      </span>
      <Button
        variant="outline"
        size="sm"
        onClick={onRetry}
        aria-label={`${menuLabel}: ${retryLabel}`}
      >
        {retryLabel}
      </Button>
    </div>
  );
}

/** Neutral placeholder: never accepts tenant data or cached navigation. */
export function SidebarPlaceholder({
  workspaceLabel,
  message,
  retryLabel,
  onRetry,
  signInLabel,
  onSignIn,
  error,
}: {
  workspaceLabel: string;
  message: string;
  retryLabel: string;
  onRetry?: () => void;
  signInLabel: string;
  onSignIn?: () => void;
  error: boolean;
}) {
  return (
    <div className="space-y-4 px-6 py-7" data-testid="hr-sidebar-placeholder">
      <p className="font-semibold text-white">{workspaceLabel}</p>
      <p role={error ? 'alert' : 'status'} className="text-sm text-white">
        {message}
      </p>
      {onRetry && (
        <Button
          type="button"
          variant="outline"
          className="bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-900 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100"
          onClick={onRetry}
        >
          {retryLabel}
        </Button>
      )}
      {onSignIn && (
        <Button
          type="button"
          variant="outline"
          className="bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-900 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100"
          onClick={onSignIn}
        >
          {signInLabel}
        </Button>
      )}
    </div>
  );
}
