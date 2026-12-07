'use client';

import { useState } from 'react';
import type { PortalView } from '@/ui/components/WorkspaceModuleHost';
import type { WorkspaceSchool } from '@/ui/lib/workspace-api';
import { PortalCalendarScreen, type PortalCalendarSelection } from './PortalCalendarScreen';
import { PortalHistoryScreen, type PortalHistorySelection } from './PortalHistoryScreen';
import { PortalProfileScreen } from './PortalProfileScreen';
import { PortalTodayScreen } from './PortalTodayScreen';

interface FamilyPortalWorkspaceProps {
  school: WorkspaceSchool;
  view: PortalView;
  refreshToken: number;
  onAccessFailure: (status: 'expired' | 'forbidden') => void;
  onNavigate: (view: PortalView) => void;
  onPendingBadge: (count: number) => void;
}

export function FamilyPortalWorkspace({ school, view, refreshToken, onAccessFailure, onNavigate, onPendingBadge }: FamilyPortalWorkspaceProps) {
  const [studentId, setStudentId] = useState(() => school.contexts.find(context => context.role === 'GUARDIAN')?.id ?? '');
  const [calendarSelection, setCalendarSelection] = useState<PortalCalendarSelection>({});
  const [historySelection, setHistorySelection] = useState<PortalHistorySelection>({});

  return (
    <>
      {view === 'hoy' && (
        <PortalTodayScreen schoolId={school.id} studentId={studentId} refreshToken={refreshToken}
          onAccessFailure={onAccessFailure} onPendingBadge={onPendingBadge} onStudentChange={setStudentId} />
      )}
      {view === 'calendario' && (
        <PortalCalendarScreen schoolId={school.id} studentId={studentId} refreshToken={refreshToken}
          selection={calendarSelection} onSelectionChange={setCalendarSelection}
          onAccessFailure={onAccessFailure} onPendingBadge={onPendingBadge} onStudentChange={setStudentId} />
      )}
      {view === 'historial' && (
        <PortalHistoryScreen schoolId={school.id} studentId={studentId} refreshToken={refreshToken}
          selection={historySelection} onSelectionChange={setHistorySelection}
          onAccessFailure={onAccessFailure} onPendingBadge={onPendingBadge} onStudentChange={setStudentId} />
      )}
      {view === 'perfil' && (
        <PortalProfileScreen schoolId={school.id} studentId={studentId} refreshToken={refreshToken}
          onAccessFailure={onAccessFailure} onPendingBadge={onPendingBadge} onOpenStudent={id => {
            setStudentId(id);
            onNavigate('hoy');
          }} />
      )}
    </>
  );
}
