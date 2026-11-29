import { useEffect, useRef, type ReactNode } from 'react';
import { closeDetailsOnEscape } from '../../../shared/components/a11y';
import { AppTooltip } from '../../../shared/ui/AppTooltip';

type ChatMoreMenuProps = {
  /** Name of the menu button, for example "Conversation actions". */
  label: string;
  className?: string;
  children: ReactNode;
};

/**
 * A "more" menu for rare Chat actions (CW-198). It is a native disclosure, as the Group members list is: the
 * content stays mounted while closed, so editors that the page fills through a ref keep their value. A press
 * outside the menu closes it.
 */
export default function ChatMoreMenu({ label, className, children }: ChatMoreMenuProps) {
  const detailsRef = useRef<HTMLDetailsElement | null>(null);

  useEffect(() => {
    const closeOnOutsidePress = (event: PointerEvent) => {
      const details = detailsRef.current;
      if (details?.open && event.target instanceof Node && !details.contains(event.target)) {
        details.open = false;
      }
    };
    document.addEventListener('pointerdown', closeOnOutsidePress);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePress);
  }, []);

  return (
    <details
      ref={detailsRef}
      className={className ? `chat-more-menu ${className}` : 'chat-more-menu'}
      onKeyDown={closeDetailsOnEscape}
    >
      <AppTooltip text={label}>
        <summary aria-label={label}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
            <circle cx="5" cy="12" r="1.8" fill="currentColor" />
            <circle cx="12" cy="12" r="1.8" fill="currentColor" />
            <circle cx="19" cy="12" r="1.8" fill="currentColor" />
          </svg>
        </summary>
      </AppTooltip>
      <div className="chat-more-menu-panel">{children}</div>
    </details>
  );
}
