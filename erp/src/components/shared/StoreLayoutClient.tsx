'use client';

import { useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { postLogoutAudit } from '@/lib/auth/logout-audit';
import { clearCartOnSignOut } from '@/lib/pos/cartSession';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { shouldShowClockWidget } from '@/lib/attendance/attendancePageAccess.core';
import type { UserRole } from '@/generated/prisma/client';
import StoreSidebar from '@/components/layout/StoreSidebar';
import { NotificationPopover } from '@/components/notifications/NotificationPopover';
import { TimeClockWidget } from '@/components/shared/TimeClockWidget';
import NavSearchTrigger from '@/components/navigation/NavSearchTrigger';
import NavSearchModal from '@/components/navigation/NavSearchModal';
import { useCommandK } from '@/hooks/useCommandK';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { MenuIcon } from 'lucide-react';

interface StoreLayoutClientProps {
  children: ReactNode;
  userName: string;
  userRole: UserRole;
  permissions: string[];
  /** Tenant feature flags; nav items gated on a disabled module stay hidden. */
  enabledModules?: string[];
  businessName: string;
  businessLogoUrl: string | null;
  /** True when the signed-in user is assigned a tenant-defined custom role. */
  isCustomRole?: boolean;
}

export default function StoreLayoutClient({
  children,
  userName,
  userRole,
  permissions,
  enabledModules = [],
  businessName,
  businessLogoUrl,
  isCustomRole = false,
}: StoreLayoutClientProps) {
  const pathname = usePathname();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);

  useCommandK(() => setGlobalSearchOpen(true));

  const showSidebar = !pathname.startsWith('/pos');
  // ARGUS #355: never show the clock-in on the attendance surface to a user
  // without staff:attendance:view. Other pages keep self-service clocking.
  const showClock = shouldShowClockWidget(
    pathname,
    permissions.includes(PERMISSIONS.STAFF.viewAttendance),
  );

  return (
    <>
      <NavSearchModal open={globalSearchOpen} onOpenChange={setGlobalSearchOpen} />

      {showSidebar ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className="hidden w-64 shrink-0 overflow-hidden border-r border-mist bg-pearl md:flex">
            <StoreSidebar
              userRole={userRole}
              permissions={permissions}
              enabledModules={enabledModules}
              businessName={businessName}
              businessLogoUrl={businessLogoUrl}
              isCustomRole={isCustomRole}
            />
          </aside>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {/* Desktop header */}
            <header
              data-testid="store-header"
              className="border-mist bg-pearl/95 sticky top-0 z-40 hidden h-16 items-center justify-between border-b px-6 backdrop-blur-sm md:flex"
            >
              <NavSearchTrigger onOpen={() => setGlobalSearchOpen(true)} />
              <div className="flex items-center gap-3">
                {showClock ? <TimeClockWidget variant="compact" /> : null}
                <NotificationPopover />
                <span className="max-w-[180px] truncate rounded-full bg-linen px-3 py-1 text-xs text-espresso/70">
                  {userName}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    // M01-04: ledger the sign-out before the cookie is cleared.
                    await postLogoutAudit();
                    // ARGUS #66: clear the cart before the session is gone.
                    await clearCartOnSignOut();
                    await signOut({ callbackUrl: `${window.location.origin}/login` });
                  }}
                  className="text-xs text-terracotta transition-colors hover:text-espresso"
                >
                  Log Out
                </button>
              </div>
            </header>

            {/* Mobile header */}
            <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-mist bg-pearl px-4 py-3 md:hidden">
              <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
                <SheetTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label="Open navigation menu">
                    <MenuIcon className="h-5 w-5 text-espresso" />
                  </Button>
                </SheetTrigger>
                <SheetContent side="left" className="w-72 bg-pearl p-0">
                  <SheetTitle className="sr-only">Store navigation</SheetTitle>
                  <StoreSidebar
                    userRole={userRole}
                    permissions={permissions}
                    enabledModules={enabledModules}
                    businessName={businessName}
                    businessLogoUrl={businessLogoUrl}
                    isCustomRole={isCustomRole}
                    onNavigate={() => setMobileNavOpen(false)}
                  />
                </SheetContent>
              </Sheet>

              <div className="ml-auto flex items-center gap-2">
                <NavSearchTrigger onOpen={() => setGlobalSearchOpen(true)} />
                {businessLogoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={businessLogoUrl} alt="" className="h-6 w-6 rounded object-contain" />
                ) : null}
                <div>
                  <p className="font-display text-lg font-bold text-espresso">{businessName}</p>
                  <p className="text-xs uppercase tracking-[0.2em] text-sand-ink">{userRole.replace(/_/g, ' ')}</p>
                </div>
              </div>
            </header>

            <main id="main-content" className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-linen">
              {children}
            </main>
          </div>
        </div>
      ) : (
        <main id="main-content" className="min-h-screen bg-linen">
          {children}
        </main>
      )}
    </>
  );
}
