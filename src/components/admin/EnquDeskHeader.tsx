import React from 'react';
import { useAdmin } from '../../context/AdminContext.tsx';

interface EnquDeskHeaderProps {
  title: string;
  subtitle?: string;
  badge?: string;
  rightSlot?: React.ReactNode;
}

/**
 * Shared Enqu top bar for Lomi Bingo operational desks.
 * Provides consistent Urbanist heading, collapsed-sidebar reopen toggle, and status pill
 * without altering any child desk buttons, tables, or API logic.
 */
export const EnquDeskHeader: React.FC<EnquDeskHeaderProps> = ({
  title,
  subtitle,
  badge,
  rightSlot
}) => {
  const { isSidebarCollapsed, toggleSidebar } = useAdmin();

  return (
    <div className="enqu-desk-top">
      {isSidebarCollapsed && (
        <button
          type="button"
          className="btn-chatgpt-toggle"
          onClick={toggleSidebar}
          title="Open sidebar"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
            <line x1="9" y1="3" x2="9" y2="21" />
          </svg>
        </button>
      )}
      <div className="enqu-desk-title-wrap">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <div className="enqu-desk-right">
        {rightSlot}
        {badge && (
          <span className="enqu-desk-pillbox">
            <span className="enqu-desk-dot" />
            <span>{badge}</span>
          </span>
        )}
        <span className="enqu-desk-av" title="Super Admin" />
      </div>
    </div>
  );
};
