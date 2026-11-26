'use client';

import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Bell,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { normalizeRupeeText } from '@/lib/format';
import { useGetNotifications, useInvalidateNotifications } from '@/hooks/useGetNotifications';
import { getNotificationIcon } from '@/lib/constants/notification-types';
import { getNotificationHref } from '@/lib/notifications/notification-href';
import { formatNotificationTime } from '@/lib/notifications/notification-time';
import {
  SALE_VOIDED_TITLE,
  buildSaleCompletedCopy,
  buildSaleVoidedCopy,
  isVoidedSaleAlert,
} from '@/lib/notifications/sale-alert-copy';
import { buildReturnProcessedCopy } from '@/lib/notifications/return-alert-copy';

export function NotificationPopover() {
  const router = useRouter();
  const { data, isLoading, isError, refetch, isFetching } = useGetNotifications();
  const invalidate = useInvalidateNotifications();

  const notifications = data?.data?.notifications ?? [];
  const unreadCount = data?.data?.unreadCount ?? 0;

  const handleMarkAllRead = async () => {
    await fetch('/api/notifications/read-all', { method: 'PATCH' });
    invalidate();
  };

  const handleNotificationClick = async (
    id: string,
    href: string | null,
    isRead: boolean,
  ) => {
    if (!isRead) {
      await fetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
      invalidate();
    }
    if (href) router.push(href);
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={
            unreadCount > 0 && !isError
              ? `Notifications, ${unreadCount} unread`
              : 'Notifications'
          }
        >
          <Bell className="h-5 w-5 text-espresso" />
          {unreadCount > 0 && !isError && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#9B2226] px-1 font-mono text-[10px] font-bold text-white">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[380px] p-0" align="end">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sand/40 px-4 py-3">
          <h3 className="font-display text-sm font-semibold text-espresso">
            Notifications
          </h3>
          {unreadCount > 0 && !isError && (
            <button
              onClick={handleMarkAllRead}
              className="font-body text-xs font-medium text-terracotta hover:underline"
            >
              Mark all as read
            </button>
          )}
        </div>

        {/* List */}
        <div className="max-h-[360px] overflow-y-auto">
          {isLoading ? (
            <div className="space-y-3 p-4">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="h-12 animate-pulse rounded-lg bg-linen" />
              ))}
            </div>
          ) : isError ? (
            <div role="alert" className="flex flex-col items-center gap-2 px-4 py-8 text-center">
              <AlertTriangle className="h-7 w-7 text-red-700" />
              <p className="font-body text-sm font-medium text-red-800">
                Notifications could not be loaded
              </p>
              <p className="font-body text-xs text-red-800/70">
                This is not an empty inbox.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refetch()}
                disabled={isFetching}
              >
                <RotateCcw className="mr-2 h-3.5 w-3.5" />
                {isFetching ? 'Retrying…' : 'Retry'}
              </Button>
            </div>
          ) : notifications.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10">
              <Bell className="h-8 w-8 text-mist-ink" />
              <p className="font-body text-sm text-mist-ink">
                You&apos;re all caught up!
              </p>
            </div>
          ) : (
            notifications.map((n) => {
              const isVoidedSale = isVoidedSaleAlert(n.type, n.relatedSale);
              const completedCopy =
                !isVoidedSale && n.type === 'SALE_COMPLETED' && n.relatedSale
                  ? buildSaleCompletedCopy(n.relatedEntityId ?? '', n.relatedSale.totalAmount, {
                      zeroValueReason: n.relatedSale.zeroValueReason,
                      customerName: n.relatedSale.customerName,
                      productName: n.relatedSale.productName,
                    })
                  : null;
              const Icon = isVoidedSale ? XCircle : getNotificationIcon(n.type);
              const title = isVoidedSale
                ? SALE_VOIDED_TITLE
                : (completedCopy?.title ?? n.title);
              const returnCopy =
                n.type === 'RETURN_PROCESSED' && n.relatedReturn
                  ? buildReturnProcessedCopy(n.relatedReturn)
                  : null;
              const body = normalizeRupeeText(
                isVoidedSale && n.relatedSale
                  ? buildSaleVoidedCopy(n.relatedEntityId ?? '', n.relatedSale.totalAmount).body
                  : (returnCopy ?? completedCopy?.body ?? n.body),
              );

              const href = getNotificationHref({
                type: n.type,
                relatedEntityId: n.relatedEntityId,
                relatedEntityType: n.relatedEntityType,
              });

              return (
                <button
                  key={n.id}
                  onClick={() => handleNotificationClick(n.id, href, n.isRead)}
                  className={`flex w-full gap-3 px-4 py-3 text-left transition-colors hover:bg-linen/60 ${
                    !n.isRead ? 'bg-pearl/60' : ''
                  }`}
                >
                  {!n.isRead && <span className="sr-only">Unread. </span>}
                  <div className="mt-0.5 shrink-0">
                    <Icon className="h-4 w-4 text-terracotta" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 truncate font-body text-sm font-medium text-espresso">
                      {title}
                      {isVoidedSale && (
                        <span className="shrink-0 rounded bg-red-100 px-1.5 py-0.5 font-body text-[10px] font-semibold uppercase tracking-wide text-red-800">
                          Voided
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 line-clamp-2 font-body text-xs text-mist-ink">
                      {body}
                    </p>
                    <p className="mt-1 font-mono text-[10px] text-mist-ink/70">
                      {formatNotificationTime(n.createdAt)}
                    </p>
                  </div>
                  {!n.isRead && (
                    <div className="mt-1.5 shrink-0">
                      <div className="h-2 w-2 rounded-full bg-[#9B2226]" />
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-sand/40 px-4 py-2">
          <button
            onClick={() => router.push('/notifications')}
            className="w-full text-center font-body text-xs font-medium text-terracotta hover:underline"
          >
            View all notifications →
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
