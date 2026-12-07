'use client';

import Image from 'next/image';
import { useState } from 'react';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import type { PortalLinkedStudent, PortalOverview } from '@/server/contracts/dtos/portal';
import { WorkspaceDialog } from '@/ui/components/WorkspaceDialog';

function StudentLabel({ student, person = false }: { student: Pick<PortalLinkedStudent, 'fullName' | 'sectionLabel'>; person?: boolean }) {
  const initials = student.fullName.trim().split(/\s+/).slice(0, 2).map(part => part.charAt(0)).join('').toUpperCase();
  return (
    <>
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-wine-soft text-xs font-semibold text-wine">
        {person ? <Image src="/portal/calendar-student.svg" width={21} height={21} alt="" unoptimized /> : initials}
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block break-words text-sm font-semibold text-ink">{student.fullName}</span>
        {student.sectionLabel && <span className="mt-0.5 block break-words text-xs text-ink-muted">{student.sectionLabel}</span>}
      </span>
    </>
  );
}

export function PortalStudentSelector({ student, students, person = false, onStudentChange }: {
  student: PortalOverview['student'];
  students: PortalLinkedStudent[];
  person?: boolean;
  onStudentChange: (studentId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const studentId = student.id;
  const closeDialog = () => setOpen(false);
  return (
    <>
      {students.length > 1 ? (
        <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}
          aria-label={'Cambiar estudiante · ' + student.fullName}
          className="flex min-h-[62px] w-full max-w-[312px] items-center gap-3 rounded-xl border border-hairline bg-surface px-3 py-2 hover:border-wine focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine sm:w-[312px]">
          <StudentLabel student={student} person={person} /><ChevronDown size={19} className="shrink-0 text-wine" aria-hidden="true" />
        </button>
      ) : (
        <div className="flex min-h-[62px] w-full max-w-[312px] items-center gap-3 rounded-xl border border-hairline bg-surface px-3 py-2 sm:w-[312px]">
          <StudentLabel student={student} person={person} />
        </div>
      )}
      {open && (
        <WorkspaceDialog compact title="Elegir estudiante" onClose={closeDialog}>
          <div className="space-y-2">
            {students.map(student => {
              const selected = student.id === studentId;
              return (
                <button key={student.id} type="button" aria-pressed={selected}
                  onClick={() => { closeDialog(); if (!selected) onStudentChange(student.id); }}
                  className={'flex min-h-[58px] w-full items-center gap-3 rounded-[10px] border px-3 py-2 transition-colors hover:bg-wine-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine ' + (selected ? 'border-wine bg-wine-soft' : 'border-hairline bg-surface')}>
                  <StudentLabel student={student} />
                  {selected ? <Check size={18} className="shrink-0 text-wine" aria-hidden="true" />
                    : <ChevronRight size={18} className="shrink-0 text-ink-muted" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </WorkspaceDialog>
      )}
    </>
  );
}
