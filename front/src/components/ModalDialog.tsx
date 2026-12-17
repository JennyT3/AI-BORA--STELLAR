import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';

interface ModalDialogProps {
  children: ReactNode;
  onClose: () => void;
  labelledBy?: string;
  label?: string;
  style?: CSSProperties;
  closeOnBackdrop?: boolean;
}

export function ModalDialog({ children, onClose, labelledBy, label, style, closeOnBackdrop = true }: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>('[data-dialog-focus]')?.focus();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="backdrop:bg-transparent"
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-label={label}
      style={{
        position: 'fixed', inset: 0, margin: 0, border: 0,
        width: '100%', height: '100%', maxWidth: 'none', maxHeight: 'none',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 16, backgroundColor: 'rgba(0,0,0,0.5)',
        ...style,
      }}
      onCancel={event => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onClick={event => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose();
      }}
    >
      {children}
    </dialog>
  );
}
