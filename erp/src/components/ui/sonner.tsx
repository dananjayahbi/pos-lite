"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

// Sonner handles ARIA live regions internally — toast notifications are
// announced to screen readers via role="status" and aria-live="polite" by default.
const Toaster = ({ ...props }: ToasterProps) => {
  const { theme: _ignoredTheme, ...restProps } = props
  const { theme = "system" } = useTheme()
  const resolvedTheme = (theme ?? "system") as "system" | "light" | "dark"

  return (
    <Sonner
      theme={resolvedTheme}
      className="toaster group"
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          "--normal-bg": "#FBF8F4",
          "--normal-text": "var(--color-espresso)",
          "--normal-border": "color-mix(in srgb, var(--color-sand) 70%, transparent)",
          "--border-radius": "14px",
          "--width": "356px",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast",
          title: "cn-toast-title",
          description: "cn-toast-description",
          // ARGUS #69: success toasts are purely informational (they never
          // carry an action button), so they must not intercept pointer
          // events. In the POS the top-right toast otherwise sits over the
          // cart rail's Clear Cart button and swallows the click.
          success: "cn-toast-passive",
        },
      }}
      {...restProps}
    />
  )
}

export { Toaster }
