'use client';
import { Sidebar } from './sidebar';
import { HealthStatus } from './health-status';

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-screen bg-surface">
      <Sidebar />
      <div className="flex flex-1 flex-col overflow-hidden min-w-0">
        <header className="flex h-14 shrink-0 items-center justify-end border-b border-border bg-surface-secondary px-6">
          <HealthStatus />
        </header>
        {/* No padding here — each page adds its own scroll wrapper with padding */}
        <main className="flex-1 overflow-hidden flex flex-col">{children}</main>
      </div>
    </div>
  );
}
