"use client";

import React, { useState, useEffect, useMemo } from 'react';
import { db } from '../lib/db';
import type { User, Student, Package, ScheduleSlot, Attendance as AttendanceType, Coach } from '../lib/db';
import { logAttendance, syncDatabaseToClient, toggleSummerCampSlot, enrollStudent, unenrollStudent } from '../app/actions';
import { getDubaiDateString, getDubaiDaysDiff } from '../lib/date';

interface AttendanceProps {
  currentUser: User;
  activeCentre: string;
  onQueueChange: () => void;
}

export const Attendance: React.FC<AttendanceProps> = ({
  currentUser,
  activeCentre,
  onQueueChange,
}) => {
  const isSummerCampGloballyActive = typeof window !== 'undefined' && localStorage.getItem('mmos_summer_camp_active') !== 'false';
  const getDefaultDuration = (slot: ScheduleSlot) => {
    let timeStr = slot.time || '';
    if (timeStr.includes('::')) {
      const [t, d] = timeStr.split('::');
      return Number(d) || 1;
    }
    // calculate hours from timeStr
    const [start, end] = timeStr.split('-').map(t => t.trim());
    if (start && end) {
      const [sH, sM] = start.split(':').map(Number);
      const [eH, eM] = end.split(':').map(Number);
      if (!isNaN(sH) && !isNaN(eH)) {
        const diff = (eH - sH) + ((eM || 0) - (sM || 0)) / 60;
        return diff > 0 ? diff : 1;
      }
    }
    return 1;
  };

  const [selectedDate, setSelectedDate] = useState<string>(
    getDubaiDateString()
  );
  const [selectedCoachId, setSelectedCoachId] = useState<string>('');
  const [selectedCentre, setSelectedCentre] = useState<string>('All');
  const [expandedSlots, setExpandedSlots] = useState<{ [slotId: string]: boolean }>({});
  
  // Local markings state to dynamically update counters
  const [markings, setMarkings] = useState<{ [key: string]: 'present' | 'absent' | 'makeup' | null }>({});
  const [billedHours, setBilledHours] = useState<Record<string, number>>({});
  const [classTopic, setClassTopic] = useState<string>('');
  const [isOnline, setIsOnline] = useState<boolean>(db.isOnline());
  const [saveStatus, setSaveStatus] = useState<string>('');

  const [students, setStudents] = useState<Student[]>([]);
  const [packages, setPackages] = useState<Package[]>([]);
  const [coaches, setCoaches] = useState<Coach[]>([]);
  const [slots, setSlots] = useState<ScheduleSlot[]>([]);
  const [centres, setCentres] = useState<any[]>([]);
  const [attendance, setAttendance] = useState<AttendanceType[]>([]);
  const [enrollments, setEnrollments] = useState<any[]>([]);
  const [rosterModalSlot, setRosterModalSlot] = useState<ScheduleSlot | null>(null);
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterUpdating, setRosterUpdating] = useState(false);
  const [oneOffRoster, setOneOffRoster] = useState<Record<string, string[]>>({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const loadData = () => {
    setStudents(db.getStudents());
    setPackages(db.getPackages());
    setCoaches(db.getCoaches());
    setSlots(db.getScheduleSlots());
    setCentres(db.getCentres());
    setAttendance(db.getAttendance());
    setEnrollments(db.getEnrollments ? db.getEnrollments() : []);

    const coas = db.getCoaches();
    if (coas.length > 0 && !selectedCoachId) {
      const stored = typeof window !== 'undefined' ? localStorage.getItem('mmos_selected_coach_id') : null;
      if (stored && coas.some(c => c.id === stored)) {
        setSelectedCoachId(stored);
      } else {
        const self = coas.find(c => c.user_id === currentUser.id);
        const james = coas.find(c => c.name.toUpperCase().includes('JAMES'));
        setSelectedCoachId(self ? self.id : (james ? james.id : coas[0].id));
      }
    }
  };

  useEffect(() => {
    loadData();
    fetch('/api/sync')
      .then(res => res.json())
      .then(data => {
        if (data && data.success) {
          db.syncFromNeon(data);
          loadData();
        } else {
          syncDatabaseToClient().then(d => {
            db.syncFromNeon(d);
            loadData();
          });
        }
      })
      .catch(() => {
        syncDatabaseToClient()
          .then((data) => {
            db.syncFromNeon(data);
            loadData();
          })
          .catch((e) => console.error("Failed to sync on mount:", e));
      });

    window.addEventListener('db-synced', loadData);
    return () => window.removeEventListener('db-synced', loadData);
  }, [selectedCoachId]);

  // Load markings and billed hours from database attendance records for the selected date
  useEffect(() => {
    const initialMarkings: { [key: string]: 'present' | 'absent' | 'makeup' | null } = {};
    const initialBilledHours: Record<string, number> = {};
    attendance.forEach(a => {
      if (!a.date || !a.slot_id || !a.student_id) return;
      const dubaiDate = getDubaiDateString(a.date);
      const isDateMatch = dubaiDate === selectedDate || (typeof a.date === 'string' && a.date.startsWith(selectedDate));

      if (isDateMatch) {
        const key = `${a.slot_id}-${a.student_id}`;
        initialMarkings[key] = a.status as 'present' | 'absent' | 'makeup';
        const slot = slots.find(s => s.id === a.slot_id);
        initialBilledHours[key] = (a as any).duration ?? (slot ? getDefaultDuration(slot) : 1);
      }
    });
    setMarkings(initialMarkings);
    setBilledHours(initialBilledHours);
    setHasUnsavedChanges(false);
  }, [selectedDate, attendance]);

  // Clear one-off walk-ins when selectedDate changes (B11)
  useEffect(() => {
    setOneOffRoster({});
  }, [selectedDate]);

  // Warn before leaving page with unsaved attendance changes (B09)
  useEffect(() => {
    (window as any).__mmosHasUnsavedAttendance = hasUnsavedChanges;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      (window as any).__mmosHasUnsavedAttendance = false;
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [hasUnsavedChanges]);

  // Pre-fill class topic from existing attendance record when selected date or expanded slot changes
  useEffect(() => {
    const activeSlotId = Object.keys(expandedSlots).find(id => expandedSlots[id]);
    if (!activeSlotId) return;

    const existingAtt = attendance.find(a => {
      if (a.slot_id !== activeSlotId) return false;
      const dubaiDate = getDubaiDateString(a.date);
      return dubaiDate === selectedDate || (typeof a.date === 'string' && a.date.startsWith(selectedDate));
    });

    if (existingAtt && existingAtt.topic) {
      setClassTopic(existingAtt.topic);
    } else {
      setClassTopic('');
    }
  }, [expandedSlots, selectedDate, attendance]);

  // Monitor network status
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const activeCoachId = useMemo(() => {
    if (currentUser.role === 'coach') {
      const coach = coaches.find(c => c.user_id === currentUser.id);
      return coach ? coach.id : '';
    }
    return selectedCoachId;
  }, [currentUser, coaches, selectedCoachId]);

  const activeCoach = coaches.find(c => c.id === activeCoachId);

  useEffect(() => {
    if (currentUser.role === 'coach' && activeCoach?.centre_id) {
      setSelectedCentre(activeCoach.centre_id);
    } else if (activeCentre) {
      setSelectedCentre(activeCentre);
    }
  }, [activeCentre, currentUser.role, activeCoach?.centre_id]);

  // B29: When centre filter changes for office staff, default coach to one teaching at that centre
  useEffect(() => {
    if (currentUser.role === 'coach' || selectedCentre === 'All' || slots.length === 0) return;
    const currentCoachHasSlotInCentre = slots.some(s => s.centre_id === selectedCentre && s.coach_id === selectedCoachId);
    if (!currentCoachHasSlotInCentre) {
      const centreSlot = slots.find(s => s.centre_id === selectedCentre);
      if (centreSlot) {
        setSelectedCoachId(centreSlot.coach_id);
      } else {
        const centreCoach = coaches.find(c => c.centre_id === selectedCentre);
        if (centreCoach) setSelectedCoachId(centreCoach.id);
      }
    }
  }, [selectedCentre, slots, coaches, currentUser.role]);

  // Get Day of week from selected date
  const dayOfWeek = useMemo(() => {
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const d = new Date(selectedDate);
    return days[d.getDay()];
  }, [selectedDate]);

  // Format date for subtext (e.g. Monday 13 July 2026)
  const formattedDateText = useMemo(() => {
    const d = new Date(selectedDate);
    const options: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };
    return d.toLocaleDateString('en-GB', options);
  }, [selectedDate]);

  // Normalize short vs long day names
  const normalizeDay = (day: string) => {
    if (!day) return 'Monday';
    const map: { [k: string]: string } = {
      'Mon': 'Monday', 'Tue': 'Tuesday', 'Wed': 'Wednesday', 'Thu': 'Thursday', 'Fri': 'Friday', 'Sat': 'Saturday', 'Sun': 'Sunday',
      'Monday': 'Monday', 'Tuesday': 'Tuesday', 'Wednesday': 'Wednesday', 'Thursday': 'Thursday', 'Friday': 'Friday', 'Saturday': 'Saturday', 'Sunday': 'Sunday'
    };
    return map[day] || day;
  };

  // Filter slots by selected coach, centre, and day of selectedDate (exclude empty "Mixed" placeholder slots, B52)
  const activeDaySlots = useMemo(() => {
    const enrolledBySlot = new Set(enrollments.map(e => e.slot_id));
    return slots.filter(s => {
      if (s.coach_id !== activeCoachId) return false;
      if (normalizeDay(s.day) !== normalizeDay(dayOfWeek)) return false;
      if (selectedCentre !== 'All' && s.centre_id !== selectedCentre) return false;
      const isMixed = (s.level || '').trim().toLowerCase() === 'mixed';
      if (isMixed && !enrolledBySlot.has(s.id)) {
        const hasAttOnDate = attendance.some(a => a.slot_id === s.id && getDubaiDateString(a.date) === selectedDate);
        if (!hasAttOnDate) return false;
      }
      return true;
    }).sort((a, b) => a.time.localeCompare(b.time));
  }, [slots, enrollments, attendance, selectedDate, activeCoachId, selectedCentre, dayOfWeek]);

  // Auto-expand first slot
  useEffect(() => {
    if (activeDaySlots.length > 0) {
      setExpandedSlots({ [activeDaySlots[0].id]: true });
    } else {
      setExpandedSlots({});
    }
  }, [selectedCoachId, activeDaySlots]);

  // Check if a student is zero-balance
  const isZeroBalance = (studentId: string) => {
    const studentPkgs = packages.filter(p => p.student_id === studentId && !p.frozen);
    if (studentPkgs.length === 0) return true;
    const activePkgs = studentPkgs.filter(p => p.classes_remaining > 0 && p.kind !== 'unbilled' && p.kind !== 'settled');
    return activePkgs.length === 0;
  };

  // Roster logic per slot: uses explicit enrollments + saved attendance for selectedDate (B08) + one-off walk-ins
  const getSlotRoster = (slot: ScheduleSlot) => {
    const slotEnrollments = enrollments.filter(e => e.slot_id === slot.id);
    const enrolledIds = new Set(slotEnrollments.map(e => e.student_id));
    attendance.forEach(a => {
      if (a.slot_id === slot.id && getDubaiDateString(a.date) === selectedDate) {
        enrolledIds.add(a.student_id);
      }
    });
    (oneOffRoster[slot.id] || []).forEach(id => enrolledIds.add(id));
    return students.filter(s => enrolledIds.has(s.id));
  };

  const handleClearRoster = async () => {
    if (!rosterModalSlot) return;
    setRosterUpdating(true);
    try {
      // 1. Delete all existing enrollments for this slot
      const slotEnrollments = enrollments.filter(e => e.slot_id === rosterModalSlot.id);
      const promises = [];
      for (const enr of slotEnrollments) {
        db.removeEnrollment(enr.student_id, rosterModalSlot.id);
        promises.push(unenrollStudent(enr.student_id, rosterModalSlot.id));
      }
      await Promise.all(promises);

      // 2. Set localStorage flag to keep the slot explicitly empty
      localStorage.setItem(`explicit_empty_slot_${rosterModalSlot.id}`, 'true');

      const freshData = await syncDatabaseToClient();
      db.syncFromNeon(freshData);
      setEnrollments(db.getEnrollments ? db.getEnrollments() : []);
    } catch (err: any) {
      console.error("Failed to clear roster: " + err.message);
      setSaveStatus("❌ Failed to clear roster: " + err.message);
      setTimeout(() => setSaveStatus(''), 5000);
    } finally {
      setRosterUpdating(false);
    }
  };

  const handleRestoreDefault = async () => {
    if (!rosterModalSlot) return;
    setRosterUpdating(true);
    try {
      // 1. Remove localStorage flag
      localStorage.removeItem(`explicit_empty_slot_${rosterModalSlot.id}`);

      // 2. Delete all explicit enrollments to revert to level fallback
      const slotEnrollments = enrollments.filter(e => e.slot_id === rosterModalSlot.id);
      const promises = [];
      for (const enr of slotEnrollments) {
        db.removeEnrollment(enr.student_id, rosterModalSlot.id);
        promises.push(unenrollStudent(enr.student_id, rosterModalSlot.id));
      }
      await Promise.all(promises);

      const freshData = await syncDatabaseToClient();
      db.syncFromNeon(freshData);
      setEnrollments(db.getEnrollments ? db.getEnrollments() : []);
    } catch (err: any) {
      console.error("Failed to reset roster: " + err.message);
      setSaveStatus("❌ Failed to reset roster: " + err.message);
      setTimeout(() => setSaveStatus(''), 5000);
    } finally {
      setRosterUpdating(false);
    }
  };

  // Filter and sort students for the roster modal (enrolled first)
  const rosterModalStudents = useMemo(() => {
    if (!rosterModalSlot) return [];
    
    const slotEnrollments = enrollments.filter(e => e.slot_id === rosterModalSlot.id);
    const enrolledIds = new Set(slotEnrollments.map(e => e.student_id));

    // Show center active students or any matching search query / enrolled student
    const candidates = students.filter(s => {
      if (s.status === 'inactive') return false;
      if (enrolledIds.has(s.id)) return true;
      if (rosterSearch) {
        return s.name.toLowerCase().includes(rosterSearch.toLowerCase());
      }
      return !rosterModalSlot.centre_id || s.centre_id === rosterModalSlot.centre_id;
    });
    
    const mapped = candidates.map(student => ({
      student,
      isEnrolled: enrolledIds.has(student.id)
    }));
    
    // Sort so enrolled students are at the top, then alphabetically
    mapped.sort((a, b) => {
      if (a.isEnrolled && !b.isEnrolled) return -1;
      if (!a.isEnrolled && b.isEnrolled) return 1;
      return a.student.name.localeCompare(b.student.name);
    });
    
    const filtered = rosterSearch
      ? mapped.filter(item => item.student.name.toLowerCase().includes(rosterSearch.toLowerCase()))
      : mapped;
      
    return filtered;
  }, [rosterModalSlot, students, enrollments, rosterSearch]);

  const getCentreName = (centreId: string) => {
    const match = centres.find(c => c.id === centreId);
    if (match) return match.name;
    if (centreId === 'c-2' || centreId === 'JLT' || centreId === '35156c9d-12c9-4ef8-b4f2-a5fbf02eae70') return 'JLT';
    if (centreId === 'c-1' || centreId === 'Bay Avenue' || centreId === '49e0866b-e6a7-4a3b-95dc-512eed68d23f') return 'Bay Avenue';
    return 'Unknown Centre';
  };

  const isCoachDateLocked = currentUser.role === 'coach' && getDubaiDaysDiff(selectedDate) > 1;

  const handleMarkStatus = (slotId: string, studentId: string, status: 'present' | 'absent' | 'makeup' | 'informed') => {
    if (isCoachDateLocked) {
      setSaveStatus('❌ Coaches can only mark attendance for today and yesterday.');
      setTimeout(() => setSaveStatus(''), 5000);
      return;
    }
    // Block marking if the selected date is in the future (Asia/Dubai)
    if (selectedDate) {
      const todayStr = getDubaiDateString();
      if (selectedDate > todayStr) {
        setSaveStatus(`❌ Error: Cannot log attendance for a future date (${selectedDate}).`);
        setTimeout(() => setSaveStatus(''), 5000);
        return;
      }
    }

    const key = `${slotId}-${studentId}`;
    const newStatus = markings[key] === status ? null : status;
    
    setMarkings(prev => ({
      ...prev,
      [key]: newStatus
    }));
    setHasUnsavedChanges(true);

    if (newStatus === null || newStatus === 'absent' || newStatus === 'informed') {
      setBilledHours(prev => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
    }
  };

  const handleSaveAttendance = async (slotId: string) => {
    const slot = slots.find(s => s.id === slotId);
    if (!slot) return;

    const rosterStudentIds = new Set(getSlotRoster(slot).map(s => s.id));
    const slotMarkings = Object.keys(markings).filter(key =>
      key.startsWith(slotId) && markings[key] !== null && rosterStudentIds.has(key.substring(slotId.length + 1))
    );

    const existingForSlotDate = attendance.filter(a => {
      if (a.slot_id !== slotId) return false;
      const dubaiDate = getDubaiDateString(a.date);
      return dubaiDate === selectedDate || (typeof a.date === 'string' && a.date.startsWith(selectedDate));
    });

    const editableMarkings = currentUser.role === 'coach'
      ? slotMarkings.filter(k => !existingForSlotDate.some(a => a.student_id === k.substring(slotId.length + 1)))
      : slotMarkings;

    const hasOverwrite = editableMarkings.some(k => {
      const sid = k.substring(slotId.length + 1);
      const ex = existingForSlotDate.find(a => a.student_id === sid);
      if (!ex) return false;
      const st = markings[k];
      const dur = st === 'informed' ? 0 : (billedHours[k] ?? getDefaultDuration(slot));
      return ex.status !== st || (ex as any).duration !== dur || (ex.topic || '') !== classTopic;
    });

    if (hasOverwrite) {
      if (!window.confirm("Some students already have saved attendance for this class. Overwrite?")) return;
    }

    const hasExisting = existingForSlotDate.length > 0;
    // Ensure the attendance date is not in the future compared to Asia/Dubai today
    let backdateNote = '';
    if (selectedDate) {
      const todayStr = getDubaiDateString();
      if (selectedDate > todayStr) {
        setSaveStatus(`❌ Error: Cannot log attendance for a future date (${selectedDate}).`);
        setTimeout(() => setSaveStatus(''), 5000);
        return;
      }
      if (selectedDate < todayStr && !hasExisting && slotMarkings.length > 0) {
        const reason = window.prompt(
          `⚠️ Backdating Warning: You are logging attendance for a past date (${selectedDate}).\nPlease enter a reason to confirm backdating:`
        );
        if (!reason || !reason.trim()) {
          setSaveStatus('❌ Backdated attendance cancelled (a reason is required).');
          setTimeout(() => setSaveStatus(''), 4000);
          return;
        }
        backdateNote = `Backdated (${selectedDate}): ${reason.trim()}`;
      }
    }

    if (isCoachDateLocked) {
      setSaveStatus('❌ Coaches can only mark attendance for today and yesterday. Contact front desk for older dates.');
      setTimeout(() => setSaveStatus(''), 5000);
      return;
    }

    // B10: For backdating before join_date, prompt for reason instead of silently blocking
    for (const key of slotMarkings) {
      const studentId = key.substring(slotId.length + 1);
      const student = students.find(s => s.id === studentId);
      if (!student) continue;
      if (student.join_date) {
        const joinStr = getDubaiDateString(student.join_date);
        if (selectedDate < joinStr && !backdateNote && !hasExisting) {
          const reason = window.prompt(
            `⚠️ ${student.name} was registered on ${joinStr}, which is after ${selectedDate}.\nEnter a reason to allow back-dated attendance:`
          );
          if (!reason || !reason.trim()) {
            setSaveStatus(`❌ Back-dated attendance cancelled for ${student.name}.`);
            setTimeout(() => setSaveStatus(''), 5000);
            return;
          }
          backdateNote = `Backdated before join (${selectedDate}): ${reason.trim()}`;
        }
      }
    }

    setSaveStatus('Saving attendance...');
    let newCount = 0;
    let updatedCount = 0;
    let queuedCount = 0;

    try {
      for (const key of editableMarkings) {
        const studentId = key.substring(slotId.length + 1);
        const status = markings[key];
        if (!status) continue;

        const duration = status === 'informed' ? 0 : (billedHours[key] ?? getDefaultDuration(slot));
        const record: AttendanceType = {
          id: `att-${slot.id}-${studentId}-${selectedDate}`,
          student_id: studentId,
          slot_id: slot.id,
          coach_id: slot.coach_id,
          date: selectedDate,
          status: status,
          topic: classTopic,
          note: backdateNote,
          duration: duration,
          created_at: new Date().toISOString(),
        };

        if (isOnline) {
          db.processAttendanceRecord(record);
          const result = await logAttendance(record.student_id, record.status, record.coach_id, record.slot_id || undefined, duration, selectedDate, classTopic, backdateNote || undefined);
          // logAttendance returns null when status is null (deletion), an existing record
          // unchanged when nothing changed, or the created/updated record otherwise.
          // We detect a NEW record by checking whether its created_at === updated_at (Prisma
          // sets both on create; update only changes updated_at — but since we don't expose
          // updated_at, use a simpler proxy: check if the id was freshly minted by seeing
          // if it was not in the existing attendance list before this save loop).
          const existingRecord = attendance.find(
            a => a.student_id === studentId &&
              a.slot_id === slot.id &&
              getDubaiDateString(a.date) === selectedDate
          );

          if (!existingRecord) {
            newCount++;
          } else {
            const hasStatusChanged = existingRecord.status !== status;
            const hasDurationChanged = existingRecord.duration !== duration;
            const hasTopicChanged = existingRecord.topic !== classTopic;
            if (hasStatusChanged || hasDurationChanged || hasTopicChanged) {
              updatedCount++;
            }
          }
        } else {
          db.addToOfflineQueue(record);
          queuedCount++;
        }
      }

      // Sync updated package balances back from Neon
      if (isOnline && (newCount + updatedCount) > 0) {
        try {
          const freshData = await syncDatabaseToClient();
          db.syncFromNeon(freshData);
          loadData();
        } catch (syncErr) {
          console.warn("Sync failed:", syncErr);
          const parts = [];
          if (newCount > 0) parts.push(`${newCount} new`);
          if (updatedCount > 0) parts.push(`${updatedCount} updated`);
          setSaveStatus(`✓ Saved: ${parts.join(' · ')}. (Sync warning: refresh to see latest balances).`);
          onQueueChange();
          return;
        }
      }

      onQueueChange();

      if (newCount > 0 || updatedCount > 0) {
        const parts = [];
        if (newCount > 0) parts.push(`${newCount} new`);
        if (updatedCount > 0) parts.push(`${updatedCount} updated`);
        setSaveStatus(`✓ Saved to database: ${parts.join(' · ')}.`);
        setHasUnsavedChanges(false);
      } else if (queuedCount > 0) {
        setSaveStatus(`☁ Offline. Queued ${queuedCount} attendance records for later sync.`);
        setHasUnsavedChanges(false);
      } else {
        setSaveStatus('✓ No changes — all markings already saved.');
      }
    } catch (err: any) {
      setSaveStatus('❌ Error saving to database: ' + err.message);
    } finally {
      setTimeout(() => setSaveStatus(''), 5000);
    }
  };

  return (
    <div className="p-8 max-w-5xl mx-auto w-full space-y-6 text-ink">
      
      {/* Top Header */}
      <div className="flex justify-between items-start pb-2">
        <div>
          <div className="text-[10px] font-bold tracking-widest text-[#C4A249] uppercase font-display">INPUT</div>
          <h1 className="text-3xl font-bold font-display text-ink mt-0.5">Attendance Entry</h1>
        </div>

        <div className="flex items-center gap-3">
          {isOnline ? (
            <span className="text-[9px] font-bold px-3 py-1.5 rounded-full border bg-emerald-50 border-emerald-200 text-emerald-800">
              ● Connected Online
            </span>
          ) : (
            <span className="text-[9px] font-bold px-3 py-1.5 rounded-full border bg-red-50 border-red-200 text-hot-custom">
              ☁ Offline Mode (Queued)
            </span>
          )}

          <select 
            value={selectedCentre}
            onChange={e => setSelectedCentre(e.target.value)}
            className="bg-white border border-line rounded-lg px-3 py-1.5 text-xs text-ink outline-none cursor-pointer"
          >
            <option value="All">All centres</option>
            {centres.map(c => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Date & Coach selector filter row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-surface border border-line rounded-xl p-3.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-muted-custom uppercase">Date</span>
            <input
              type="date"
              value={selectedDate}
              onChange={e => setSelectedDate(e.target.value)}
              max={getDubaiDateString()}
              className="bg-white border border-line rounded-lg px-2 py-1 text-xs text-ink outline-none cursor-pointer"
            />
          </div>
          {(currentUser.role === 'owner' || currentUser.role === 'front_desk') && (
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-muted-custom uppercase">COACH</span>
              <select 
                value={selectedCoachId} 
                onChange={e => { setSelectedCoachId(e.target.value); localStorage.setItem('mmos_selected_coach_id', e.target.value); }}
                className="bg-white border border-line rounded-lg px-3 py-1 text-xs text-ink outline-none w-48 cursor-pointer"
              >
                {coaches.filter(c => !['ignore', 'test coach'].includes(c.name.trim().toLowerCase())).map(c => (
                  <option key={c.id} value={c.id}>{c.name.toUpperCase()}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="text-xs text-muted-custom font-semibold">
          {formattedDateText} · {activeCoach?.name} · {selectedCentre === 'All' ? 'All Centres' : getCentreName(selectedCentre)}
        </div>
      </div>

      {/* Future date warning banner */}
      {(() => {
        if (!selectedDate) return null;
        const today = new Date();
        const [ty, tm, td] = [today.getFullYear(), today.getMonth() + 1, today.getDate()];
        const [ay, am, ad] = selectedDate.split('-').map(Number);
        const todayVal = ty * 10000 + tm * 100 + td;
        const attVal  = ay * 10000 + am * 100 + ad;
        if (attVal > todayVal) {
          return (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-hot-custom text-xs font-semibold flex items-center gap-2 animate-fadeIn">
              <span>⚠️</span>
              <span>Future date selected ({selectedDate}). Attendance entry is disabled for future dates.</span>
            </div>
          );
        }
        return null;
      })()}

      <p className="text-xs text-muted-custom">
        {formattedDateText} · {activeCoach?.name.toUpperCase()} · {selectedCentre === 'All' ? 'All Centres' : getCentreName(selectedCentre)} · {activeDaySlots.length} class{activeDaySlots.length !== 1 ? 'es' : ''} today
      </p>

      {saveStatus && (
        <div className={`p-4 rounded-xl border text-xs font-semibold ${
          saveStatus.startsWith('❌') 
            ? 'bg-red-50 border-red-200 text-hot-custom' 
            : saveStatus === 'Saving attendance...'
              ? 'bg-amber-50 border-amber-200 text-amber-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
        }`}>
          {saveStatus}
        </div>
      )}

      {/* Roster Cards List */}
      <div className="space-y-4">
        {activeDaySlots.length === 0 ? (
          <div className="p-12 text-center bg-surface border border-line rounded-2xl text-muted-custom text-xs">
            No class slots scheduled under {activeCoach?.name} for {dayOfWeek} ({formattedDateText}).
          </div>
        ) : (
          activeDaySlots.map(slot => {
            const roster = getSlotRoster(slot);
            const isExpanded = expandedSlots[slot.id] || false;
            const zeroBalCount = roster.filter(s => isZeroBalance(s.id)).length;

            return (
              <div key={slot.id} className="bg-surface border border-line rounded-2xl overflow-hidden shadow-sm">
                
                {/* Slot Summary Header Row */}
                <div 
                  onClick={() => setExpandedSlots(prev => ({ ...prev, [slot.id]: !isExpanded }))}
                  className="flex items-center justify-between p-4 cursor-pointer hover:bg-canvas/20 transition-colors select-none"
                >
                  <div className="flex items-center gap-6">
                    <span className="font-mono font-bold text-sm text-ink">{slot.time?.split('::')[0]}</span>
                    <div>
                      <h4 className="font-bold text-ink text-sm flex items-center gap-2">
                        {slot.level || 'Unassigned level'}
                        {slot.is_summer_camp && isSummerCampGloballyActive && (
                          <span className="bg-orange-100 text-orange-800 border border-orange-200 text-[9px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider">
                            ☀️ Summer Camp
                          </span>
                        )}
                        {roster.length > 0 && roster.every(rs => attendance.some(a => {
                          if (a.slot_id !== slot.id || a.student_id !== rs.id) return false;
                          const d = new Date(a.date);
                          const isoDate = !isNaN(d.getTime()) ? d.toISOString().split('T')[0] : '';
                          const localDate = !isNaN(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
                          return isoDate === selectedDate || localDate === selectedDate || (typeof a.date === 'string' && a.date.includes(selectedDate));
                        })) && (
                          <span className="bg-emerald-100 text-emerald-800 border border-emerald-200 text-[9px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider flex items-center gap-0.5">
                            ✓ Attendance Completed
                          </span>
                        )}
                      </h4>
                      <p className="text-[10px] text-muted-custom mt-0.5">
                        {getCentreName(slot.centre_id)} · {roster.length} student{roster.length > 1 ? 's' : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-[10px] font-bold text-muted-custom font-mono">
                      {roster.length} expected · {roster.filter(s => { const v = markings[`${slot.id}-${s.id}`]; return v !== null && v !== undefined; }).length} marked
                    </span>
                    <span className="text-muted-custom text-xs">{isExpanded ? '▼' : '▶'}</span>
                  </div>
                </div>

                {/* Expanded Roster Dropdown Panel */}
                {isExpanded && (
                  <div className="border-t border-line bg-canvas/10 p-4 space-y-4">
                    <div className="flex justify-between items-center pb-2 border-b border-line">
                      <span className="text-[10px] font-bold text-[#C4A249] tracking-wider uppercase">Class Roster</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRosterSearch('');
                            setRosterModalSlot(slot);
                          }}
                          className="bg-white border border-line hover:bg-canvas text-ink font-bold text-[10px] px-2.5 py-1 rounded shadow-sm transition-all cursor-pointer"
                        >
                          {currentUser.role === 'coach' ? '+ Walk-in / Makeup (Today)' : '⚙ Manage Class Roster'}
                        </button>
                      </div>
                    </div>

                    <div className="divide-y divide-line">
                      {isCoachDateLocked && (
                        <div className="mb-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
                          ⚠ Coaches can only mark attendance for today and yesterday. Ask front desk to enter or update older dates.
                        </div>
                      )}
                      {roster.length === 0 ? (
                        <div className="py-6 text-center space-y-3">
                          <p className="text-xs text-muted-custom">No students enrolled in this class slot.</p>
                          {currentUser.role !== 'coach' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setRosterModalSlot(slot);
                              }}
                              className="bg-white border border-line hover:bg-canvas text-ink font-bold text-xs px-3 py-1.5 rounded-lg shadow-sm transition-all"
                            >
                              ⚙ Manage Class Roster
                            </button>
                          )}
                        </div>
                      ) : (
                        roster.map(student => {
                          const key = `${slot.id}-${student.id}`;
                          const currentStatus = markings[key] || null;
                          const isZero = isZeroBalance(student.id);

                          // Check if this student already has a saved record for this date/slot
                          const isAlreadySaved = attendance.some(a => {
                            if (a.student_id !== student.id || a.slot_id !== slot.id) return false;
                            const d = new Date(a.date);
                            const iso = !isNaN(d.getTime()) ? d.toISOString().split('T')[0] : '';
                            const local = !isNaN(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` : '';
                            return iso === selectedDate || local === selectedDate || (typeof a.date === 'string' && a.date.includes(selectedDate));
                          });

                          // Coaches see locked buttons for already-saved rows
                          const isLockedForCoach = currentUser.role === 'coach' && isAlreadySaved;

                          return (
                            <div key={student.id} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
                              
                              <div className="flex items-center gap-3">
                                <div className="w-8 h-8 rounded-lg bg-brass text-ink flex items-center justify-center font-bold text-xs">
                                  {student.name.split(' ').map(n => n[0]).join('')}
                                </div>
                                <div>
                                  <h5 className="font-bold text-ink text-xs">
                                    {student.name}
                                  </h5>
                                  {(() => {
                                    const unpaidClasses = (student.flags as any)?.unpaid_classes || 0;
                                    const unpaidValue = (student.flags as any)?.unpaid_value || 0;
                                    if (unpaidClasses > 0) {
                                      return (
                                        <p className="text-[9px] text-hot-custom font-bold mt-0.5">
                                          {currentUser.role === 'coach'
                                            ? `⚠ ${unpaidClasses} ${unpaidClasses === 1 ? 'class' : 'classes'} unbilled`
                                            : `⚠ ${unpaidClasses} ${unpaidClasses === 1 ? 'class' : 'classes'} unbilled — AED ${unpaidValue} owed`}
                                        </p>
                                      );
                                    }
                                    if (isZero) {
                                      return (
                                        <p className="text-[9px] text-hot-custom font-semibold mt-0.5">
                                          ⚠ No classes left — front desk will be notified
                                        </p>
                                      );
                                    }
                                    return (
                                      <p className="text-[9px] text-muted-custom mt-0.5">
                                        Active package
                                      </p>
                                    );
                                  })()}
                                </div>
                              </div>

                              <div className="flex items-center gap-2.5">
                                {isLockedForCoach ? (
                                  // Locked for coach: show saved status badge, no editable buttons
                                  <div className="flex items-center gap-2">
                                    <span className={`px-3 py-1 text-[10px] font-bold rounded-lg border uppercase font-mono ${
                                      currentStatus === 'present' ? 'bg-emerald-100 text-emerald-800 border-emerald-300' :
                                      currentStatus === 'absent'  ? 'bg-red-100 text-red-800 border-red-300' :
                                      currentStatus === 'informed' ? 'bg-blue-100 text-blue-800 border-blue-300' :
                                      currentStatus === 'makeup'  ? 'bg-amber-100 text-amber-800 border-amber-300' :
                                      'bg-canvas text-muted-custom border-line'
                                    }`}>
                                      {currentStatus ? currentStatus.charAt(0).toUpperCase() + currentStatus.slice(1) : '—'}
                                    </span>
                                    <span className="text-[9px] text-muted-custom font-semibold tracking-wide">🔒 Saved</span>
                                  </div>
                                ) : (
                                <div className="flex gap-1.5">
                                  {(['present', 'absent', 'informed', 'makeup'] as const).map(st => {
                                    const isMarked = currentStatus === st;
                                    const colors = {
                                      present: 'bg-emerald-700 text-white border-emerald-700',
                                      absent: 'bg-red-700 text-white border-red-700',
                                      informed: 'bg-blue-600 text-white border-blue-600',
                                      makeup: 'bg-amber-600 text-white border-amber-600'
                                    };
                                    return (
                                      <button
                                        key={st}
                                        onClick={() => handleMarkStatus(slot.id, student.id, st)}
                                        className={`px-3 py-1 text-[10px] font-semibold rounded-lg border transition-all cursor-pointer ${
                                          isMarked 
                                            ? colors[st] 
                                            : 'bg-white border-line text-ink hover:bg-canvas'
                                        }`}
                                      >
                                        {st.charAt(0).toUpperCase() + st.slice(1)}
                                      </button>
                                    );
                                  })}
                                </div>
                                )}
                                {currentStatus && (
                                  currentStatus === 'informed' ? (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded border uppercase font-mono bg-blue-50 border-blue-200 text-blue-800">
                                      0 hrs
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isLockedForCoach}
                                      onClick={() => {
                                        const key = `${slot.id}-${student.id}`;
                                        const cur = billedHours[key] ?? getDefaultDuration(slot);
                                        setBilledHours(prev => ({ ...prev, [key]: cur === 2 ? 1 : 2 }));
                                      }}
                                      title="Click to toggle 1 hr / 2 hrs class duration"
                                      className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase font-mono transition-colors ${
                                        isLockedForCoach ? 'opacity-70 cursor-default' : 'cursor-pointer hover:ring-1 hover:ring-forest'
                                      } ${
                                        (billedHours[`${slot.id}-${student.id}`] ?? getDefaultDuration(slot)) === 2
                                          ? 'bg-purple-100 border-purple-300 text-purple-900'
                                          : currentStatus === 'present'
                                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                          : currentStatus === 'absent'
                                          ? 'bg-red-50 border-red-200 text-red-800'
                                          : 'bg-amber-50 border-amber-200 text-amber-800'
                                      }`}
                                    >
                                      {(billedHours[`${slot.id}-${student.id}`] ?? getDefaultDuration(slot))} {((billedHours[`${slot.id}-${student.id}`] ?? getDefaultDuration(slot)) === 1) ? 'hr' : 'hrs'} ↻
                                    </button>
                                  )
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Action Bar below student list */}
                    {roster.length > 0 && (
                      <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-line mt-3">
                        <input
                          type="text"
                          value={classTopic}
                          onChange={e => setClassTopic(e.target.value)}
                          placeholder="Type class topic..."
                          className="bg-white border border-line rounded-lg px-3 py-1.5 text-xs text-ink outline-none"
                        />

                        <button
                          onClick={() => handleSaveAttendance(slot.id)}
                          disabled={saveStatus === 'Saving attendance...'}
                          className={`bg-[#173F35] hover:bg-[#122f28] text-white font-bold text-xs px-4 py-2 rounded-lg transition-all cursor-pointer ${saveStatus === 'Saving attendance...' ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                          {saveStatus === 'Saving attendance...' ? 'Saving...' : 'Save attendance'}
                        </button>

                        {isSummerCampGloballyActive && (
                          <label className="flex items-center gap-1.5 text-xs font-semibold text-ink cursor-pointer bg-white border border-line px-3 py-2 rounded-lg hover:bg-canvas transition-all select-none">
                             <input
                               type="checkbox"
                               checked={slot.is_summer_camp || false}
                               onChange={async (e) => {
                                 const checked = e.target.checked;
                                 const existing = db.getScheduleSlots();
                                 const sIdx = existing.findIndex(s => s.id === slot.id);
                                 const baseTime = slot.time.split('::')[0];
                                 const newTime = checked ? `${baseTime}::1` : baseTime;
 
                                 if (sIdx !== -1) {
                                   existing[sIdx].is_summer_camp = checked;
                                   existing[sIdx].time = newTime;
                                   db.save('schedule_slots', existing);
                                   setSlots([...existing]); 
                                 }
                                 try {
                                   await toggleSummerCampSlot(slot.id, checked, newTime);
                                 } catch (err) {
                                   console.error("Failed to toggle summer camp on server:", err);
                                 }
                               }}
                               className="rounded border-line text-forest focus:ring-forest w-4 h-4 cursor-pointer"
                             />
                             <span>Summer Camp Class ☀️</span>
                           </label>
                        )}

                         {slot.is_summer_camp && isSummerCampGloballyActive && (
                           <div className="flex items-center gap-1.5 bg-orange-50 border border-orange-200 px-2 py-1.5 rounded-lg text-xs">
                             <span className="font-semibold text-ink">Deduct:</span>
                             <input
                               type="number"
                               min={1}
                               value={getDefaultDuration(slot)}
                               onChange={async (e) => {
                                 const newDed = Number(e.target.value);
                                 if (!newDed || newDed < 1) return;
                                 const baseTime = slot.time.split('::')[0];
                                 const newTime = `${baseTime}::${newDed}`;
                                 const existing = db.getScheduleSlots();
                                 const sIdx = existing.findIndex(s => s.id === slot.id);
                                 if (sIdx !== -1) {
                                   existing[sIdx].time = newTime;
                                   db.save('schedule_slots', existing);
                                   setSlots([...existing]); 
                                 }
                                 try {
                                   await toggleSummerCampSlot(slot.id, true, newTime);
                                 } catch (err) {
                                   console.error("Failed to update deduction amount:", err);
                                 }
                               }}
                               className="w-12 border border-line rounded px-1.5 py-0.5 text-center outline-none bg-white focus:border-forest text-ink"
                             />
                             <span className="text-muted-custom">classes</span>
                           </div>
                         )}

                        <span className="text-[10px] text-muted-custom italic">
                          Present, Absent & Makeup deduct from the package · Informed does not · works offline
                        </span>
                      </div>
                    )}
                  </div>
                )}

              </div>
            );
          })
        )}
      </div>

      {/* Zero Balance Rule Explanation Banner */}
      <div className="p-5 rounded-[14px] bg-[#FBEEEA] border border-[#FBEEEA] border-l-4 border-l-hot-custom text-xs leading-relaxed text-[#6a4a41]">
        <b className="text-hot-custom block font-bold mb-1">The zero-balance rule.</b>
        If a student has no classes left, the platform still records the class — but creates an <b className="text-hot-custom font-bold">unbilled record</b> and alerts the front desk, instead of silently giving it away. This protects package revenue and keeps the ledger accurate.
      </div>

      {/* Manage Roster Drawer Modal */}
      {rosterModalSlot && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex justify-end animate-fadeIn">
          <div className="bg-surface w-full max-w-md h-full shadow-2xl flex flex-col border-l border-line p-6 space-y-5 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-line pb-4">
              <div>
                <h3 className="font-bold text-ink text-base flex items-center gap-2 font-display">
                  <span>⚙</span> Class Roster Management
                </h3>
                <p className="text-xs text-muted-custom mt-0.5">
                  {rosterModalSlot.day} {rosterModalSlot.time} · {rosterModalSlot.level} ({getCentreName(rosterModalSlot.centre_id)})
                </p>
              </div>
              <button
                onClick={() => {
                  setRosterModalSlot(null);
                  setRosterSearch('');
                }}
                className="w-8 h-8 rounded-full bg-canvas border border-line flex items-center justify-center text-ink font-bold hover:bg-line transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <p className="text-xs text-muted-custom leading-relaxed">
                Check students to enroll them in this explicit class slot. Deselecting all returns slot to level-filtered roster.
              </p>


              
              {/* Search Box Input */}
              <input
                type="text"
                placeholder="🔍 Search student by name..."
                value={rosterSearch}
                onChange={e => setRosterSearch(e.target.value)}
                className="w-full bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none mb-2 focus:border-forest"
              />

              <div className="divide-y divide-line border border-line rounded-xl bg-white max-h-[60vh] overflow-y-auto">
                {rosterModalStudents.length === 0 ? (
                  <div className="px-3 py-4 text-center text-xs text-muted-custom">No students found</div>
                ) : (
                  rosterModalStudents.map(({ student, isEnrolled }) => {
                    return (
                      <label key={student.id} className="flex items-center justify-between p-3.5 hover:bg-canvas/30 cursor-pointer transition-colors">
                        <div className="flex items-center gap-3">
                          {currentUser.role !== 'coach' && (
                          <input
                             type="checkbox"
                             checked={isEnrolled}
                             disabled={rosterUpdating}
                             onChange={async (e) => {
                               if (rosterUpdating) return;
                               setRosterUpdating(true);
                               const checked = e.target.checked;
                               try {
                                 if (checked) {
                                   const uuid = typeof window !== 'undefined' && window.crypto?.randomUUID ? window.crypto.randomUUID() : Math.random().toString(36).substring(2);
                                   db.saveEnrollment({
                                     id: `enr-${uuid}`,
                                     student_id: student.id,
                                     slot_id: rosterModalSlot.id,
                                     enrolled_at: new Date().toISOString()
                                   });
                                   setEnrollments(db.getEnrollments ? db.getEnrollments() : []);
                                   await enrollStudent(student.id, rosterModalSlot.id);
                                 } else {
                                   db.removeEnrollment(student.id, rosterModalSlot.id);
                                   setEnrollments(db.getEnrollments ? db.getEnrollments() : []);
                                   await unenrollStudent(student.id, rosterModalSlot.id);
                                 }
                                 const freshData = await syncDatabaseToClient();
                                 db.syncFromNeon(freshData);
                                 setEnrollments(db.getEnrollments ? db.getEnrollments() : []);
                               } catch (err: any) {
                                 console.error("Enrollment failed:", err);
                                 setSaveStatus("❌ Roster update failed: " + err.message);
                                 setTimeout(() => setSaveStatus(''), 5000);
                                 const freshData = await syncDatabaseToClient();
                                 db.syncFromNeon(freshData);
                                 setEnrollments(db.getEnrollments ? db.getEnrollments() : []);
                               } finally {
                                 setRosterUpdating(false);
                               }
                             }}
                             className="w-4 h-4 rounded border-line text-forest focus:ring-forest cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          />
                          )}
                           <div>
                            <span className="font-bold text-xs text-ink block">
                              {student.name}
                              {(() => {
                                const norm = (v?: string | null) => {
                                  const s = (v || '').toLowerCase().replace(/early\s*starters?|early\s*starts?|juniors?|seniors?|adult|[-–]/g, ' ').replace(/\bint\b/g, 'intermediate').replace(/\s+/g, ' ').trim();
                                  if (s === 'intermediate a' || s === 'intermediate') return 'intermediate 1';
                                  if (s === 'intermediate b') return 'intermediate 2';
                                  return s;
                                };
                                const sl = norm(student.level);
                                const cl = norm(rosterModalSlot.level);
                                const isOpenSlot = !cl || cl === 'mixed' || cl === 'all';
                                const isMismatch = Boolean(sl && !isOpenSlot && !sl.includes(cl) && !cl.includes(sl));
                                return isMismatch ? (
                                  <span className="inline-block ml-2 text-[8px] font-bold text-amber-600 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.2" title={`Class level: ${rosterModalSlot.level}`}>
                                    ⚠️ Level Mismatch
                                  </span>
                                ) : null;
                              })()}
                            </span>
                            <span className="text-[9px] text-muted-custom">{student.level || 'No level'}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {!isEnrolled && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                const sId = rosterModalSlot.id;
                                setOneOffRoster(prev => {
                                  const list = prev[sId] || [];
                                  const exists = list.includes(student.id);
                                  return {
                                    ...prev,
                                    [sId]: exists ? list.filter(id => id !== student.id) : [...list, student.id]
                                  };
                                });
                              }}
                              className={`text-[9px] font-bold rounded-md px-2 py-0.5 border cursor-pointer transition-colors ${
                                (oneOffRoster[rosterModalSlot.id] || []).includes(student.id)
                                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                                  : 'bg-white text-ink border-line hover:bg-canvas'
                              }`}
                            >
                              {(oneOffRoster[rosterModalSlot.id] || []).includes(student.id) ? '✓ Today only' : '+ This class only'}
                            </button>
                          )}
                          {isEnrolled && (
                            <span className="text-[9px] font-bold text-forest bg-emerald-50 border border-emerald-200 rounded-md px-2 py-0.5">
                              Enrolled
                            </span>
                          )}
                        </div>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            <div className="pt-4 border-t border-line flex justify-end">
              <button
                onClick={() => { setRosterModalSlot(null); setRosterSearch(''); }}
                className="bg-forest text-white font-bold text-xs px-5 py-2.5 rounded-xl hover:bg-forest-light transition-all"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
