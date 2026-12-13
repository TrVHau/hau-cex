import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  iconClassName?: string;
  maxWidthClassName?: string;
  panelClassName?: string;
  bodyClassName?: string;
  backdropClassName?: string;
  headerBorderClassName?: string;
  closeIconSize?: 'sm' | 'md';
  children: ReactNode;
}

export function Modal({
  onClose,
  title,
  subtitle,
  icon,
  iconClassName = 'w-8 h-8 rounded-lg bg-[#f5b642]/15 text-[#f5b642]',
  maxWidthClassName = 'max-w-md',
  panelClassName = 'bg-[#14171d] border border-[#232933] rounded-xl',
  bodyClassName = 'p-5',
  backdropClassName = 'bg-black/70 backdrop-blur-sm',
  headerBorderClassName = 'border-[#232933]',
  closeIconSize = 'sm',
  children,
}: ModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${backdropClassName}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`w-full ${maxWidthClassName} max-h-[90vh] overflow-y-auto shadow-2xl relative ${panelClassName}`}>
        {title !== undefined && (
          <div className={`flex items-center justify-between px-5 py-4 border-b ${headerBorderClassName}`}>
            <div className="flex items-center gap-2.5">
              {icon && (
                <div className={`flex items-center justify-center shrink-0 ${iconClassName}`}>
                  {icon}
                </div>
              )}
              <div>
                <h2 className="text-base font-bold text-white">{title}</h2>
                {subtitle && <p className="text-xs text-[#848e9c]">{subtitle}</p>}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-[#848e9c] hover:text-white p-1 rounded-lg hover:bg-[#1e232d] cursor-pointer"
            >
              <X className={closeIconSize === 'md' ? 'w-5 h-5' : 'w-4 h-4'} />
            </button>
          </div>
        )}
        <div className={bodyClassName}>{children}</div>
      </div>
    </div>
  );
}
