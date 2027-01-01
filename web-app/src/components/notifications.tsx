import type { CSSProperties, ReactNode } from 'react';
import { Toaster } from 'sonner';
import { useIsPhone } from '@/hooks/useIsPhone';
import { useTheme } from '@/features/theme/ThemeProvider';

/** One notification stack for the workspace, assistant, and companion. */
export function NotificationProvider({ children }: { readonly children: ReactNode }): React.ReactElement {
  const { theme } = useTheme();
  const isPhone = useIsPhone();
  // Above a phone's tab bar, one at a time and briefly: the row's tick and the tab's count already confirm the action.
  const phoneOffset = { bottom: 'calc(var(--phone-tabs-height) + 12px)', left: 12, right: 12 };
  return <>
    {children}
    <Toaster
      theme={theme}
      position="bottom-right"
      visibleToasts={isPhone ? 1 : 3}
      closeButton={!isPhone}
      duration={isPhone ? 3000 : 6000}
      offset={isPhone ? phoneOffset : undefined}
      mobileOffset={isPhone ? phoneOffset : 16}
      containerAriaLabel="Draft notifications"
      style={{
        '--normal-bg': 'var(--color-popover)',
        '--normal-text': 'var(--color-popover-foreground)',
        '--normal-border': 'var(--color-border)',
      } as CSSProperties}
      toastOptions={{
        closeButtonAriaLabel: 'Dismiss notification',
        actionButtonStyle: { background: 'var(--color-primary)', color: 'var(--color-primary-foreground)' },
      }}
    />
  </>;
}
