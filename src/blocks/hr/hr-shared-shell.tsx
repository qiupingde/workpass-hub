import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from '@tanstack/react-router';
import { Menu } from 'lucide-react';

import { signOut, useSession } from '@/core/auth/client';
import { useRouter } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { currentPathWithQuery } from '@/lib/redirect';
import { localizeHref } from '@/paraglide/runtime.js';
import { LocaleSelector } from '@/components/locale-selector';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';

import { HrShellContext, type HrHomeNavigation } from './hr-shell-context';
import {
  canShowSidebar,
  hrHomePath,
  isHrBusinessPath,
  normalizeHrPath,
  parseHrHomeSelection,
  validEmptySidebarIdentity,
} from './hr-shell-routing';
import { sidebarLocationHref } from './hr-sidebar-location';
import { SidebarPlaceholder } from './hr-sidebar-recovery';
import { companyPreference } from './workspace/company-preference';
import { allowWorkspaceDraftNavigation } from './workspace/draft-navigation';
import { t } from './workspace/helpers';
import type { WorkspaceModel } from './workspace/model';
import { createNavigation } from './workspace/navigation';

import './hr.css';

type Boot = {
  user: { id: string };
  company: { id: string; name: string } | null;
  companies: { id: string; name: string }[];
  membership: { id: string; role: string; personId: string | null } | null;
  permissions: string[];
};

function signInHref() {
  const callback = localizeHref(currentPathWithQuery('/hr'));
  return '/sign-in?callbackUrl=' + encodeURIComponent(callback);
}

async function signOutOfWorkspace() {
  const destination = localizeHref(signInHref());
  const result = await signOut();
  if (!result.error) window.location.replace(destination);
}

export function HrShellBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  if (!isHrBusinessPath(location.pathname)) return children;
  return (
    <HrSharedShell path={location.pathname} locationHref={location.href}>
      {children}
    </HrSharedShell>
  );
}

function HrSharedShell({
  children,
  path,
  locationHref,
}: {
  children: ReactNode;
  path: string;
  locationHref: string;
}) {
  const session = useSession();
  const router = useRouter();
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [nativeLocation, setNativeLocation] = useState<{
    routerHref: string;
    href: string;
  } | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [contactLocked, setContactLocked] = useState(false);
  const [signOutConfirmation, setSignOutConfirmation] = useState(false);
  const publishContactLock = useCallback(
    (locked: boolean) => setContactLocked(locked),
    []
  );
  const requestSignOut = useCallback(() => {
    if (!allowWorkspaceDraftNavigation()) return;
    if (contactLocked) setSignOutConfirmation(true);
    else void signOutOfWorkspace();
  }, [contactLocked]);
  const [teamOpen, setTeamOpen] = useState(false);
  const [financeOpen, setFinanceOpen] = useState(false);
  const [home, setHome] = useState<HrHomeNavigation>(() =>
    parseHrHomeSelection(
      typeof window === 'undefined' ? '' : window.location.search
    )
  );
  const homeRef = useRef(home);
  homeRef.current = home;
  const homeGo = useRef<((next: HrHomeNavigation) => void) | null>(null);
  const isHome = normalizeHrPath(path) === '/hr';
  const publishHome = useCallback(
    (next: HrHomeNavigation, go: (next: HrHomeNavigation) => void) => {
      homeGo.current = go;
      setHome((prev) =>
        prev.tab === next.tab &&
        prev.teamTab === next.teamTab &&
        prev.financeTab === next.financeTab
          ? prev
          : next
      );
    },
    []
  );
  const publishCompany = useCallback((id: string) => setCompanyId(id), []);
  useEffect(() => {
    let active = true;
    const sync = (search: string) => {
      if (!active) return;
      const selected = new URLSearchParams(search).get('companyId');
      if (selected) setCompanyId(selected);
      else if (isHome && session.data?.user.id)
        setCompanyId(companyPreference.read(session.data.user.id));
      else setCompanyId('');
    };
    // The router can publish its new location before window.location catches up.
    sync(new URL(locationHref, 'http://localhost').search);
    const syncWindow = () => {
      if (!active) return;
      setNativeLocation({
        routerHref: locationHref,
        href: window.location.href,
      });
      sync(window.location.search);
    };
    const previous = window.history.replaceState;
    const replacement: History['replaceState'] = function (
      this: History,
      ...args
    ) {
      previous.apply(this, args);
      syncWindow();
    };
    window.history.replaceState = replacement;
    window.addEventListener('popstate', syncWindow);
    return () => {
      active = false;
      if (window.history.replaceState === replacement)
        window.history.replaceState = previous;
      window.removeEventListener('popstate', syncWindow);
    };
  }, [path, locationHref, isHome, session.data?.user.id]);
  const boot = useQuery({
    queryKey: [
      'hr-shell-bootstrap',
      session.data?.user.id,
      session.data?.session.id,
      companyId,
    ],
    queryFn: () =>
      apiGet<Boot>(
        '/api/hr/mobile' +
          (companyId ? '?companyId=' + encodeURIComponent(companyId) : '')
      ),
    enabled:
      !session.isPending &&
      !session.error &&
      !!session.data?.user.id &&
      companyId !== null,
    staleTime: 0,
    retry: false,
  });
  const urlCompanyId = new URL(
    sidebarLocationHref(locationHref, nativeLocation),
    'http://localhost'
  ).searchParams.get('companyId');
  const bridge = useMemo(
    () => ({
      publishHome,
      publishCompany,
      publishContactLock,
      requestSignOut,
      requestedCompanyId: companyId,
      urlCompanyId,
    }),
    [
      publishHome,
      publishCompany,
      publishContactLock,
      requestSignOut,
      companyId,
      urlCompanyId,
    ]
  );
  const identity = canShowSidebar({
    urlCompanyId,
    sessionPending: session.isPending,
    sessionError: session.error,
    userId: session.data?.user.id || '',
    requestedCompanyId: companyId,
    querySuccess: boot.isSuccess,
    queryFetching: boot.isFetching,
    bootstrap: boot.data,
  });
  const empty =
    !session.isPending &&
    !session.error &&
    boot.isSuccess &&
    !boot.isFetching &&
    validEmptySidebarIdentity(
      session.data?.user.id || '',
      companyId,
      urlCompanyId,
      boot.data
    );
  const data = identity ? boot.data : undefined;
  const shellStatus = session.isPending
    ? 'session-pending'
    : session.error
      ? 'session-error'
      : !session.data?.user.id
        ? 'signed-out'
        : companyId === null
          ? 'company-pending'
          : urlCompanyId && urlCompanyId !== companyId
            ? 'url-mismatch'
            : boot.isFetching
              ? 'bootstrap-loading'
              : !boot.isSuccess
                ? 'bootstrap-error'
                : empty
                  ? 'empty'
                  : !identity
                    ? 'identity-invalid'
                    : 'ready';
  // Close an open drawer when its authorized navigation becomes invalid; the
  // neutral placeholder can still be opened explicitly while data is loading.
  useEffect(() => {
    if (!identity) setMobileOpen(false);
  }, [identity, companyId, urlCompanyId, session.data?.user.id]);
  const changeHome = (tab: HrHomeNavigation['tab']) => {
    const next = { ...homeRef.current, tab };
    setMobileOpen(false);
    if (isHome && homeGo.current) homeGo.current(next);
    else if (data?.company)
      router.push(
        hrHomePath(data.company.id, next.tab, next.teamTab, next.financeTab)
      );
  };
  const nav =
    data?.company && data.membership
      ? createNavigation({
          can: (permission: string) => data.permissions.includes(permission),
          w: data as unknown as WorkspaceModel['w'],
          setTeamTab: (value: SetStateAction<HrHomeNavigation['teamTab']>) => {
            const teamTab =
              typeof value === 'function'
                ? value(homeRef.current.teamTab)
                : value;
            homeRef.current = { ...homeRef.current, teamTab };
            setHome(homeRef.current);
          },
          setFinanceTab: (
            value: SetStateAction<HrHomeNavigation['financeTab']>
          ) => {
            const financeTab =
              typeof value === 'function'
                ? value(homeRef.current.financeTab)
                : value;
            homeRef.current = { ...homeRef.current, financeTab };
            setHome(homeRef.current);
          },
          setTeamOpen,
          teamOpen,
          setFinanceOpen,
          financeOpen,
          tab: home.tab,
          teamTab: home.teamTab,
          financeTab: home.financeTab,
          setFinanceStatus: () => {},
          goto: changeHome,
          applications: [],
          session,
          activePath: isHome ? undefined : path,
          onNavigate: () => setMobileOpen(false),
          onSignOut: requestSignOut,
        }).sidebar
      : null;
  const waiting = [
    'session-pending',
    'company-pending',
    'url-mismatch',
    'bootstrap-loading',
  ].includes(shellStatus);
  const retry =
    shellStatus === 'session-error'
      ? () => {
          void session.refetch();
        }
      : ['bootstrap-error', 'identity-invalid'].includes(shellStatus) &&
          companyId !== null
        ? () => {
            void boot.refetch();
          }
        : undefined;
  const content = nav ?? (
    <SidebarPlaceholder
      workspaceLabel={t('workspace')}
      message={
        waiting
          ? t('loading')
          : shellStatus === 'signed-out'
            ? t('signIn')
            : shellStatus === 'empty'
              ? t('noCompanyHelp')
              : t('loadError')
      }
      retryLabel={t('retry')}
      onRetry={retry}
      signInLabel={t('signIn')}
      onSignIn={
        shellStatus === 'signed-out' ? () => router.push(signInHref()) : undefined
      }
      error={
        !waiting && shellStatus !== 'signed-out' && shellStatus !== 'empty'
      }
    />
  );
  return (
    <HrShellContext.Provider value={bridge}>
      <Dialog open={signOutConfirmation} onOpenChange={setSignOutConfirmation}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t('profileChange.signOutTitle')}</DialogTitle>
            <DialogDescription>
              {t('profileChange.leaveHelp')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setSignOutConfirmation(false)}
            >
              {t('profileChange.leaveStay')}
            </Button>
            <Button
              onClick={() => {
                setSignOutConfirmation(false);
                void signOutOfWorkspace();
              }}
            >
              {t('signOut')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="hr-shell min-h-screen" data-hr-shell-status={shellStatus}>
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <aside
            className="hr-sidebar fixed inset-y-0 left-0 z-30 invisible hidden w-[230px] flex-col overflow-x-hidden overflow-y-auto lg:visible lg:flex"
            aria-label={t('workspace')}
          >
            {content}
          </aside>
          <SheetContent
            side="left"
            className="hr-sidebar hr-mobile-nav gap-0 overflow-hidden p-0 data-ending-style:invisible"
          >
            <SheetTitle className="sr-only">{t('workspace')}</SheetTitle>
            <SheetDescription className="sr-only">{t('menu')}</SheetDescription>
            <ScrollArea className="min-h-0 flex-1">
              <div className="flex min-h-full flex-col pb-[env(safe-area-inset-bottom)]">
                {content}
              </div>
            </ScrollArea>
          </SheetContent>
          <div className="min-w-0 lg:pl-[230px]">
            <header className="bg-card flex min-h-14 items-center gap-3 border-b px-4 lg:hidden">
              <SheetTrigger
                data-testid="hr-sidebar-open"
                aria-label={t('menu')}
                className="rounded p-2"
              >
                <Menu className="size-5" />
              </SheetTrigger>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {data?.company?.name || t('workspace')}
              </span>
              <LocaleSelector />
            </header>
            {isHome &&
              ['employee', 'foreman'].includes(
                data?.membership?.role || ''
              ) && (
                <div className="hidden justify-end border-b px-5 py-2 lg:flex">
                  <LocaleSelector variant="pill" />
                </div>
              )}
            {children}
          </div>
        </Sheet>
      </div>
    </HrShellContext.Provider>
  );
}
