"use client";

import React, { useState, useEffect, useMemo } from 'react';
import { db } from '../lib/db';
import type { User, Student, Package, Coach, Centre } from '../lib/db';
import { exportTableToCSV, exportToPDF } from '../lib/export';
import { computeStudentStatus, getStatusBadgeClasses, getPackageRate } from '../lib/segmentRules';
import { getDubaiDaysDiff } from '../lib/date';
import { saveStudentDB, deleteStudentDB, syncDatabaseToClient, linkSiblingFamily, updateStudentSlots, createScheduleSlot, deleteScheduleSlot, updateScheduleSlot } from '../app/actions';
import { useSearchParams } from 'next/navigation';
import { ZohoAutoFilter, ZohoFilterState } from './ZohoAutoFilter';

interface StudentsProps {
  currentUser: User;
  activeCentre: string;
}

export const Students: React.FC<StudentsProps> = ({ currentUser, activeCentre }) => {
  const isSummerCampGloballyActive = typeof window !== 'undefined' && localStorage.getItem('mmos_summer_camp_active') !== 'false';
  const [students, setStudents]   = useState<Student[]>([]);
  const [packages, setPackages]   = useState<Package[]>([]);
  const [coaches, setCoaches]     = useState<Coach[]>([]);
  const [centres, setCentres]     = useState<Centre[]>([]);
  const [attendance, setAttendance] = useState<any[]>([]);
  const [invoices, setInvoices]     = useState<any[]>([]);
  const [slots, setSlots] = useState<any[]>([]);
  const [enrollments, setEnrollments] = useState<any[]>([]);
  const [selectedSlotIds, setSelectedSlotIds] = useState<string[]>([]);
  const [slotDateRanges, setSlotDateRanges] = useState<{ [slotId: string]: { startDate: string; endDate: string } }>({});

  // Slot Management Modal state
  const [showSlotModal, setShowSlotModal] = useState(false);
  const [editingSlot, setEditingSlot] = useState<any>(null); // null for "Add", slot object for "Edit"
  const [slotForm, setSlotForm] = useState({
    day: 'Mon',
    startTime: '16:00',
    endTime: '17:00',
    level: 'Beginner 1',
    capacity: 10,
    coachId: '',
    isSummerCamp: false
  });

  // Filters & Sorting state (Zoho Creator style)
  const [zohoFilters, setZohoFilters] = useState<ZohoFilterState>({
    dateEnrolled: 'All',
    category: 'All',
    level: 'All levels',
    centre: 'All centres',
    coach: 'All coaches',
    status: 'All',
    school: 'All',
    engagement: 'All engagement',
    heat: 'All urgency',
    search: '',
    sortCol: 'name',
    sortAsc: true,
  });

  const handleResetFilters = () => {
    setZohoFilters({
      dateEnrolled: 'All',
      category: 'All',
      level: 'All levels',
      centre: 'All centres',
      coach: 'All coaches',
      status: 'All',
      school: 'All',
      engagement: 'All engagement',
      heat: 'All urgency',
      search: '',
      sortCol: 'name',
      sortAsc: true,
    });
  };

  // Detail panel / Edit
  const [selected, setSelected] = useState<Student | null>(null);
  const [selectedSiblingId, setSelectedSiblingId] = useState<string>('');

  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editLevel, setEditLevel] = useState('');
  const [editStatus, setEditStatus] = useState('');
  const [editFideId, setEditFideId] = useState('');
  const [editDob, setEditDob] = useState('');
  const [editGender, setEditGender] = useState('');
  const [editSchool, setEditSchool] = useState('');
  const [editChessCom, setEditChessCom] = useState('');
  const [editLichess, setEditLichess] = useState('');
  const [editFideRating, setEditFideRating] = useState('');
  const [editCoachId, setEditCoachId] = useState('');
  const [editCentreId, setEditCentreId] = useState('');
  
  // Extra fields
  const [editFideCountry, setEditFideCountry] = useState('');
  const [editParentName, setEditParentName] = useState('');
  const [editAlternateCentre, setEditAlternateCentre] = useState('');
  const [editResidentStatus, setEditResidentStatus] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editReferralSource, setEditReferralSource] = useState('');

  useEffect(() => {
    if (selected) {
      setEditName(selected.name);
      setEditLevel(selected.level || 'Beginner 1');
      setEditStatus(selected.status);
      setEditFideId(selected.fide_id || '');
      setEditDob(selected.dob ? new Date(selected.dob).toISOString().split('T')[0] : '');
      setEditGender(selected.gender || 'Male');
      setEditSchool(selected.school || '');
      setEditChessCom(selected.chess_com_username || '');
      setEditLichess(selected.lichess_username || '');
      setEditFideRating(selected.fide_rating ? String(selected.fide_rating) : '');
      setEditCoachId(selected.coach_id || '');
      setEditCentreId(selected.centre_id || '');
      
      setEditFideCountry(selected.fide_country || '');
      setEditParentName(selected.parent_name || '');
      setEditAlternateCentre(selected.alternate_centre || '');
      setEditResidentStatus(selected.resident_status || '');
      setEditAddress(selected.address || '');
      setEditCategory(selected.category || '');
      setEditNotes(selected.notes || '');
      setEditReferralSource(selected.referral_source || '');
      setIsEditing(false);

      // Pre-populate timing slots and active ranges
      const studentEnrs = enrollments.filter(e => e.student_id === selected.id);
      setSelectedSlotIds(studentEnrs.map(e => e.slot_id));
      const ranges: { [slotId: string]: { startDate: string; endDate: string } } = {};
      studentEnrs.forEach(enr => {
        ranges[enr.slot_id] = {
          startDate: enr.start_date ? enr.start_date.split('T')[0] : '',
          endDate: enr.end_date ? enr.end_date.split('T')[0] : ''
        };
      });
      setSlotDateRanges(ranges);
    }
  }, [selected, enrollments]);

  const handleSaveStudent = async () => {
    if (!selected) return;
    try {
      await saveStudentDB({
        ...selected,
        name: editName,
        level: editLevel,
        status: editStatus,
        fide_id: editFideId || null,
        dob: editDob ? new Date(editDob).toISOString() : null,
        gender: editGender,
        school: editSchool,
        chess_com_username: editChessCom || null,
        lichess_username: editLichess || null,
        fide_rating: editFideRating ? Number(editFideRating) : null,
        coach_id: editCoachId || null,
        centre_id: editCentreId,
        fide_country: editFideCountry || null,
        parent_name: editParentName || null,
        alternate_centre: editAlternateCentre || null,
        resident_status: editResidentStatus || null,
        address: editAddress || null,
        category: editCategory || null,
        notes: editNotes || null,
        referral_source: editReferralSource || null
      });
      await updateStudentSlots(
        selected.id,
        selectedSlotIds.map(slotId => ({
          slotId,
          startDate: slotDateRanges[slotId]?.startDate || new Date().toISOString().split('T')[0],
          endDate: slotDateRanges[slotId]?.endDate || null
        }))
      );
      const fresh = await syncDatabaseToClient();
      db.syncFromNeon(fresh);
      refresh();
      setIsEditing(false);
      setSelected(null);
      alert('✓ Student updated successfully.');
    } catch (e: any) {
      alert('Error updating student: ' + e.message);
    }
  };

  const handleDeleteStudent = async () => {
    if (!selected) return;
    if (!confirm(`Are you sure you want to delete ${selected.name}? This will remove all their packages and logs.`)) return;
    try {
      await deleteStudentDB(selected.id);
      const fresh = await syncDatabaseToClient();
      db.syncFromNeon(fresh);
      refresh();
      setSelected(null);
      alert('✓ Student deleted successfully.');
    } catch (e: any) {
      alert('Error deleting student: ' + e.message);
    }
  };

  const handleLinkSibling = async () => {
    if (!selected || !selectedSiblingId) return;
    try {
      await linkSiblingFamily(selectedSiblingId, selected.family_id);
      const fresh = await syncDatabaseToClient();
      db.syncFromNeon(fresh);
      refresh();
      
      // Update selected student record with fresh details to refresh sibling list immediately
      const freshStudents = db.getStudents();
      const updated = freshStudents.find(s => s.id === selected.id);
      if (updated) setSelected(updated);

      setSelectedSiblingId('');
      alert('✓ Sibling linked successfully under the same family.');
    } catch (e: any) {
      alert('Error linking sibling: ' + e.message);
    }
  };

  const openAddSlot = () => {
    setEditingSlot(null);
    setSlotForm({
      day: 'Mon',
      startTime: '16:00',
      endTime: '17:00',
      level: editLevel || 'Beginner 1',
      capacity: 10,
      coachId: editCoachId || (coaches.filter(c => c.centre_id === editCentreId)[0]?.id || ''),
      isSummerCamp: false
    });
    setShowSlotModal(true);
  };

  const openEditSlot = (slot: any) => {
    const times = slot.time.split('::');
    setEditingSlot(slot);
    setSlotForm({
      day: slot.day,
      startTime: times[0] || '16:00',
      endTime: times[1] || '17:00',
      level: slot.level,
      capacity: slot.capacity || 10,
      coachId: slot.coach_id,
      isSummerCamp: !!slot.is_summer_camp
    });
    setShowSlotModal(true);
  };

  const handleDeleteSlotClick = async (slotId: string) => {
    if (!confirm('Are you sure you want to delete this class slot? This will remove all student enrollments in it.')) return;
    try {
      await deleteScheduleSlot(slotId);
      const fresh = await syncDatabaseToClient();
      db.syncFromNeon(fresh);
      refresh();
      setSelectedSlotIds(prev => prev.filter(id => id !== slotId));
      alert('✓ Slot deleted successfully.');
    } catch (e: any) {
      alert('Error deleting slot: ' + e.message);
    }
  };

  const handleSaveSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalTime = `${slotForm.startTime}::${slotForm.endTime}`;
    try {
      if (editingSlot) {
        // Edit existing slot
        await updateScheduleSlot(editingSlot.id, {
          centre_id: editCentreId,
          coach_id: slotForm.coachId,
          day: slotForm.day,
          time: finalTime,
          level: slotForm.level,
          capacity: Number(slotForm.capacity),
          is_summer_camp: slotForm.isSummerCamp
        });
        alert('✓ Slot updated successfully.');
      } else {
        // Add new slot
        const newSlot = await createScheduleSlot(
          editCentreId,
          slotForm.coachId,
          slotForm.day,
          finalTime,
          slotForm.level,
          Number(slotForm.capacity),
          slotForm.isSummerCamp
        );
        // Automatically check the newly added slot
        setSelectedSlotIds(prev => [...prev, newSlot.id]);
        alert('✓ Slot created successfully.');
      }
      const fresh = await syncDatabaseToClient();
      db.syncFromNeon(fresh);
      refresh();
      setShowSlotModal(false);
    } catch (e: any) {
      alert('Error saving slot: ' + e.message);
    }
  };

  const refresh = () => {
    setStudents(db.getStudents());
    setPackages(db.getPackages());
    setCoaches(db.getCoaches());
    setCentres(db.getCentres());
    setAttendance(db.getAttendance());
    setInvoices(db.get<any>('invoices'));
    setSlots(db.getScheduleSlots ? db.getScheduleSlots() : []);
    setEnrollments(db.getEnrollments ? db.getEnrollments() : []);
  };

  const searchParams = useSearchParams();
  const idParam = searchParams.get('id');

  useEffect(() => {
    refresh();
    window.addEventListener('db-synced', refresh);
    return () => window.removeEventListener('db-synced', refresh);
  }, []);

  useEffect(() => {
    if (idParam && students.length > 0) {
      const match = students.find(s => s.id === idParam);
      if (match) {
        setSelected(match);
      }
    }
  }, [idParam, students]);


  // Determine coach record for isolation
  const coachRecord = useMemo(() => {
    if (currentUser.role === 'coach') {
      return coaches.find(c => c.user_id === currentUser.id) || null;
    }
    return null;
  }, [currentUser, coaches]);

  // ── Per-student computed metrics ─────────────────────────────────────────
  const enriched = useMemo(() => {
    const coachSlotIds = new Set(
      coachRecord ? slots.filter(sl => sl.coach_id === coachRecord.id).map(sl => sl.id) : []
    );

    return students.map(s => {
      // Active package: paid packages stop at 0; unbilled tracked separately (B50)
      const pkgs = packages
        .filter(p => p.student_id === s.id && !p.frozen)
        .sort((a, b) => new Date(a.start_date || '').getTime() - new Date(b.start_date || '').getTime());
      const paidPkgs     = pkgs.filter(p => p.kind !== 'unbilled' && p.kind !== 'settled' && p.kind !== 'tournament');
      const classesLeft  = paidPkgs.reduce((sum, p) => sum + Math.max(0, p.classes_remaining), 0);
      const unbilledClasses = pkgs
        .filter(p => p.kind === 'unbilled')
        .reduce((sum, p) => sum + Math.abs(Math.min(0, p.classes_remaining)), 0);
      const pkgSize      = paidPkgs.reduce((sum, p) => sum + p.classes_total + (p.bonus_classes || 0), 0);
      const completed    = Math.max(0, pkgSize - classesLeft);

      // Attendance in last 30D / 90D and latest attendance date (Dubai time, B05 & B53)
      const allStudentAtts = attendance.filter(a => a.student_id === s.id && ['present', 'absent', 'makeup'].includes(a.status));
      const studentAtts = (currentUser.role === 'coach' && coachRecord)
        ? allStudentAtts.filter(a => a.coach_id === coachRecord.id || coachSlotIds.has(a.slot_id))
        : allStudentAtts;
      const latestAttDate = allStudentAtts.length > 0
        ? [...allStudentAtts].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0].date
        : s.last_attended;
      const latestCoachAttDate = studentAtts.length > 0
        ? [...studentAtts].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0].date
        : latestAttDate;
      const effectiveLastDate = currentUser.role === 'coach' ? latestCoachAttDate : latestAttDate;

      const daysSince    = effectiveLastDate
        ? Math.max(0, getDubaiDaysDiff(effectiveLastDate))
        : 999;

      let cls30d = 0;
      let cls90d = 0;
      studentAtts.forEach(a => {
        const diffDays = getDubaiDaysDiff(a.date);
        const amt = typeof a.duration === 'number' ? a.duration : 1;
        if (diffDays >= -1 && diffDays <= 30) cls30d += amt;
        if (diffDays >= -1 && diffDays <= 90) cls90d += amt;
      });

      // Rate per class
      const tiers        = db.get<Tier>('tiers');
      const activePkg    = pkgs.find(p => p.classes_remaining > 0) || pkgs[0] || null;
      const rate         = activePkg ? getPackageRate(activePkg, invoices, tiers) : 125;
      const paidToDate   = completed * rate;

      // Segment
      const segment      = s.level
        ? (s.level === 'Pro-Track' ? 'Pro-Track'
          : s.level === 'Advanced' ? 'Juniors-Advanced'
          : s.level === 'Intermediate' ? 'Juniors-Intermediate B'
          : 'Early Starters-Beginner 2')
        : 'Not set';

      // Segment & Heat mapping using domain rules
      const statusInfo   = computeStudentStatus(s, packages, attendance, invoices);
      const engagement   = s.status === 'inactive' ? 'COLD'
        : s.status === 'departed' ? 'DORMANT'
        : daysSince === 999 ? 'NEW'
        : daysSince <= 14 ? 'ENGAGED'
        : daysSince <= 30 ? 'SLIPPING'
        : daysSince <= 60 ? 'COLD'
        : 'DORMANT';

      const heat         = statusInfo.segment;

      const coach        = coaches.find(c => c.id === s.coach_id);
      const centre       = centres.find(c => c.id === s.centre_id);
      const prefix       = (centre?.name || 'BAY').slice(0, 3).toUpperCase();
      const numPart      = s.fide_id || s.id.replace(/\D/g, '').slice(0, 3) || '000';
      const displayId    = s.flags?.custom_student_id || `${prefix}-${numPart}`;

      return {
        ...s,
        displayId,
        coachName: coach?.name || 'Unassigned',
        centreName: centre?.name || '—',
        classesLeft,
        unbilledClasses,
        pkgSize,
        completed,
        daysSince: daysSince === 999 ? null : daysSince,
        cls30d,
        cls90d,
        rate,
        paidToDate,
        segment,
        engagement,
        heat,
      };
    });
  }, [students, packages, coaches, centres, attendance]);

  // Filter + sort
  const filtered = useMemo(() => {
    let rows = enriched;
    
    // Apply coach role isolation: single source from coach's current timetable slots (B44, B49)
    if (currentUser.role === 'coach' && coachRecord) {
      const coachSlotIds = new Set(slots.filter(sl => sl.coach_id === coachRecord.id).map(sl => sl.id));
      const enrolledIds = new Set(enrollments.filter(e => coachSlotIds.has(e.slot_id)).map(e => e.student_id));
      rows = rows.filter(r =>
        r.status !== 'inactive' &&
        (coachSlotIds.size > 0 ? enrolledIds.has(r.id) : r.coach_id === coachRecord.id)
      );
    }

    // 1. Date Enrolled Filter
    if (zohoFilters.dateEnrolled !== 'All') {
      const today = new Date();
      rows = rows.filter(r => {
        const raw = r.join_date || (r as any).created_at;
        if (!raw) return false;
        const d = new Date(raw);
        if (isNaN(d.getTime())) return false;

        if (zohoFilters.dateEnrolled === 'This Month') {
          return d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear();
        }
        if (zohoFilters.dateEnrolled === 'Last Month') {
          const lm = new Date(today.getFullYear(), today.getMonth() - 1, 1);
          return d.getMonth() === lm.getMonth() && d.getFullYear() === lm.getFullYear();
        }
        if (zohoFilters.dateEnrolled === 'This Year') {
          return d.getFullYear() === today.getFullYear();
        }
        if (zohoFilters.dateEnrolled === 'Last 30 Days') {
          const diffDays = (today.getTime() - d.getTime()) / 86400000;
          return diffDays >= 0 && diffDays <= 30;
        }
        if (zohoFilters.dateEnrolled === 'Last 90 Days') {
          const diffDays = (today.getTime() - d.getTime()) / 86400000;
          return diffDays >= 0 && diffDays <= 90;
        }
        const monthStr = d.toLocaleString('default', { month: 'short' });
        const formatted = `${monthStr} - ${d.getFullYear()}`;
        return formatted.toLowerCase() === zohoFilters.dateEnrolled.toLowerCase() || String(d.getFullYear()) === zohoFilters.dateEnrolled;
      });
    }

    // 2. Status Filter
    if (zohoFilters.status !== 'All') {
      rows = rows.filter(r => r.status?.toLowerCase() === zohoFilters.status.toLowerCase());
    }

    // 3. Centre Filter
    if (zohoFilters.centre !== 'All centres' && zohoFilters.centre !== 'All') {
      rows = rows.filter(r => r.centreName?.toLowerCase() === zohoFilters.centre.toLowerCase());
    }

    // 4. Coach Filter
    if (zohoFilters.coach !== 'All coaches' && zohoFilters.coach !== 'All') {
      rows = rows.filter(r => r.coachName?.toLowerCase() === zohoFilters.coach.toLowerCase());
    }

    // 5. Category Filter
    if (zohoFilters.category !== 'All') {
      rows = rows.filter(r => (r.category || r.segment || '').toLowerCase() === zohoFilters.category.toLowerCase());
    }

    // 6. Level Filter
    if (zohoFilters.level !== 'All levels' && zohoFilters.level !== 'All') {
      rows = rows.filter(r => (r.level || '').toLowerCase() === zohoFilters.level.toLowerCase());
    }

    // 7. Engagement Filter
    if (zohoFilters.engagement !== 'All engagement' && zohoFilters.engagement !== 'All') {
      rows = rows.filter(r => (r.engagement || '').toLowerCase() === zohoFilters.engagement.toLowerCase());
    }

    // 8. Urgency / Heat Filter
    if (zohoFilters.heat !== 'All urgency' && zohoFilters.heat !== 'All') {
      rows = rows.filter(r => (r.heat || '').toLowerCase() === zohoFilters.heat.toLowerCase());
    }

    // 9. School Filter
    if (zohoFilters.school !== 'All') {
      rows = rows.filter(r => (r.school || '').toLowerCase() === zohoFilters.school.toLowerCase());
    }

    // 10. Search Filter
    if (zohoFilters.search.trim()) {
      const q = zohoFilters.search.toLowerCase();
      rows = rows.filter(r => 
        r.name.toLowerCase().includes(q) || 
        r.displayId.toLowerCase().includes(q) ||
        (r.school || '').toLowerCase().includes(q) ||
        (r.fide_id || '').toLowerCase().includes(q)
      );
    }

    // Sorting by column
    const { sortCol, sortAsc } = zohoFilters;
    return rows.sort((a, b) => {
      let av: any = (a as any)[sortCol] ?? '';
      let bv: any = (b as any)[sortCol] ?? '';
      
      if (sortCol === 'daysSince') {
        av = av === null ? 999 : av;
        bv = bv === null ? 999 : bv;
      }
      
      if (typeof av === 'string') av = av.toLowerCase();
      if (typeof bv === 'string') bv = bv.toLowerCase();
      
      if (av < bv) return sortAsc ? -1 : 1;
      if (av > bv) return sortAsc ? 1 : -1;
      return 0;
    });
  }, [enriched, zohoFilters, currentUser, coachRecord]);

  // Coach-specific metrics (computed directly from filtered list so header === rows, B49)
  const coachStats = useMemo(() => {
    const totalCount = filtered.length;
    const engagedCount = filtered.filter(s => s.engagement === 'ENGAGED').length;
    const slippingOrDormantCount = filtered.filter(s => s.engagement === 'SLIPPING' || s.engagement === 'DORMANT').length;
    
    return {
      totalCount,
      engagedCount,
      slippingOrDormantCount
    };
  }, [filtered]);

  const toggleSort = (col: string) => {
    setZohoFilters(prev => ({
      ...prev,
      sortCol: col,
      sortAsc: prev.sortCol === col ? !prev.sortAsc : true,
    }));
  };

  const SortTh = ({ col, children, right }: { col: string; children: React.ReactNode; right?: boolean }) => (
    <th
      onClick={() => toggleSort(col)}
      className={`text-[9px] font-bold text-muted-custom tracking-widest uppercase py-2.5 px-2 cursor-pointer select-none hover:text-ink whitespace-nowrap ${right ? 'text-right' : 'text-left'}`}
    >
      {children}{zohoFilters.sortCol === col ? (zohoFilters.sortAsc ? ' ▲' : ' ▼') : ''}
    </th>
  );

  const engagementBadge = (e: string) => {
    if (e === 'NEW')      return 'bg-violet-100 text-violet-700 border-violet-200';
    if (e === 'ENGAGED')  return 'bg-emerald-100 text-emerald-700 border-emerald-200';
    if (e === 'SLIPPING') return 'bg-amber-100 text-amber-700 border-amber-200';
    if (e === 'COLD')     return 'bg-slate-100 text-slate-500 border-slate-200';
    return 'bg-orange-100 text-orange-700 border-orange-200'; // DORMANT
  };

  // Render Coach-specific "My Students" view
  if (currentUser.role === 'coach') {
    return (
      <div className="p-8 max-w-7xl mx-auto w-full space-y-8 text-ink">
        
        {/* Top Header */}
        <div className="flex justify-between items-start">
          <div>
            <div className="text-[10px] font-bold tracking-widest text-[#C4A249] uppercase">OUTPUT</div>
            <h1 className="text-3xl font-bold font-display text-ink mt-1">My Students</h1>
            <p className="text-sm text-muted-custom mt-1">
              {currentUser.name} · {coachStats.totalCount} students · {coachStats.engagedCount} engaged
            </p>
          </div>

          <select 
            value={zohoFilters.centre}
            onChange={e => setZohoFilters(prev => ({ ...prev, centre: e.target.value }))}
            className="bg-white border border-line rounded-lg px-4 py-2 text-xs text-ink outline-none cursor-pointer"
          >
            <option value="All centres">All centres</option>
            {centres.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
          </select>
        </div>

        {/* Slipping/Dormant Warning Notice */}
        {coachStats.slippingOrDormantCount > 0 && (
          <div className="p-4 rounded-[12px] bg-[#FBF2E7] border border-[#EAD5AE] border-l-4 border-l-[#C4A249] flex gap-3 text-xs leading-relaxed text-[#7a5a1e]">
            <span className="text-xl">⚏</span>
            <div>
              <b className="text-[#6d4f0c] block font-bold">{coachStats.slippingOrDormantCount} of your students are slipping or dormant</b>
              <span>A short message from you — their coach — recovers more of these than any front-desk call.</span>
            </div>
          </div>
        )}

        {/* Table Container */}
        <div className="bg-surface border border-line rounded-[14px] p-6 shadow-sm">
          <div className="flex justify-between items-center mb-1">
            <h3 className="text-lg font-bold font-display text-ink flex items-center gap-2">
              <span className="text-forest">⚏</span> My students
            </h3>
            <div className="flex gap-2">
              <button 
                onClick={() => exportTableToCSV('#coach-students-table', 'my_students.csv')}
                className="bg-white border border-line text-ink font-bold text-[10px] px-3.5 py-1.5 rounded-lg hover:bg-canvas flex items-center gap-1 cursor-pointer transition-all"
              >
                ↓ Excel
              </button>
              <button 
                onClick={exportToPDF}
                className="bg-white border border-line text-ink font-bold text-[10px] px-3.5 py-1.5 rounded-lg hover:bg-canvas flex items-center gap-1 cursor-pointer transition-all"
              >
                ⎙ PDF
              </button>
            </div>
          </div>
          <p className="text-xs text-muted-custom mb-6">Ranked by recent attendance.</p>

          <div className="overflow-x-auto">
            <table id="coach-students-table" className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line text-left text-muted-custom text-[9px] uppercase tracking-wider font-bold">
                  <th className="py-3 px-4 w-12">S.No</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Level</th>
                  <th className="py-3 px-4 text-right">Classes Left</th>
                  <th className="py-3 px-4 text-right">30D</th>
                  <th className="py-3 px-4 text-right">90D</th>
                  <th className="py-3 px-4 text-right">Days Since</th>
                  <th className="py-3 px-4">State</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="text-center text-muted-custom py-8">
                      No active students found.
                    </td>
                  </tr>
                ) : (
                  filtered.map((row, idx) => (
                    <tr key={row.id} className="border-b border-line hover:bg-canvas/50 transition-all font-medium text-ink">
                      <td className="py-4 px-4 font-mono text-muted-custom text-xs w-12">{idx + 1}</td>
                      <td className="py-4 px-4 font-bold text-ink flex items-center gap-2">
                        {row.photo_url ? (
                          <img src={row.photo_url} alt="" className="w-6 h-6 object-cover rounded-full border border-line" />
                        ) : (
                          <div className="w-6 h-6 rounded-full bg-canvas border border-line flex items-center justify-center text-[10px] text-muted-custom font-bold">
                            {row.name.charAt(0)}
                          </div>
                        )}
                        <a href={`/student-dashboard?studentId=${row.id}`} className="hover:text-forest hover:underline">
                          {row.name}
                        </a>
                      </td>
                      <td className="py-4 px-4 text-muted-custom text-xs">{row.level || '—'}</td>
                      <td className={`py-4 px-4 text-right font-mono font-bold ${row.classesLeft <= 0 ? 'text-hot-custom' : 'text-ink'}`}>
                        {row.classesLeft}
                        {row.unbilledClasses > 0 && (
                          <span className="ml-1 text-[9px] font-bold text-hot-custom">({row.unbilledClasses} unbilled)</span>
                        )}
                      </td>
                      <td className="py-4 px-4 text-right font-mono">{row.cls30d}</td>
                      <td className="py-4 px-4 text-right font-mono">{row.cls90d}</td>
                      <td className="py-4 px-4 text-right font-mono">
                        {row.daysSince === null ? '—' : row.daysSince}
                      </td>
                      <td className="py-4 px-4">
                        <span className={`text-[9px] font-bold px-2 py-0.5 rounded border uppercase ${engagementBadge(row.engagement)}`}>
                          {row.engagement}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

      </div>
    );
  }

  // Fallback to Admin Student Register View
  const uniqueCoaches = useMemo(() => [...new Set(enriched.map(r => r.coachName))].sort(), [enriched]);
  const uniqueSchools = useMemo(() => [...new Set(enriched.map(r => r.school).filter(Boolean))].sort(), [enriched]);
  const uniqueCategories = useMemo(() => {
    const allCats = new Set<string>();
    ['Early starts', 'Juniors', 'Seniors', 'Adult', 'Pro-Track'].forEach(c => allCats.add(c));
    students.forEach(s => {
      if (s.category) allCats.add(s.category);
    });
    enriched.forEach(r => {
      if (r.segment) allCats.add(r.segment);
      if (r.category) allCats.add(r.category);
    });
    return Array.from(allCats).filter(Boolean).sort();
  }, [students, enriched]);
  const uniqueLevels = useMemo(() => ['Beginner 1', 'Beginner 2', 'Intermediate 1', 'Intermediate 2', 'Advanced', 'FIDE', 'Pro-Track'], []);

  const dateEnrolledOptions = useMemo(() => {
    const monthMap = new Map<string, { year: number; month: number; label: string }>();

    // Collect all student enrolled months
    enriched.forEach(s => {
      const raw = s.join_date || (s as any).created_at;
      if (!raw) return;
      const d = new Date(raw);
      if (isNaN(d.getTime())) return;
      const year = d.getFullYear();
      const month = d.getMonth();
      const key = `${year}-${String(month + 1).padStart(2, '0')}`;
      if (!monthMap.has(key)) {
        const monthStr = d.toLocaleString('default', { month: 'short' });
        monthMap.set(key, { year, month, label: `${monthStr} - ${year}` });
      }
    });

    // Ensure recent consecutive months (last 12 months) are included line-wise
    const now = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const year = d.getFullYear();
      const month = d.getMonth();
      const key = `${year}-${String(month + 1).padStart(2, '0')}`;
      if (!monthMap.has(key)) {
        const monthStr = d.toLocaleString('default', { month: 'short' });
        monthMap.set(key, { year, month, label: `${monthStr} - ${year}` });
      }
    }

    // Sort strictly by Year DESC, Month DESC (e.g. Sep 2026, Aug 2026, Jul 2026...)
    const sortedMonths = Array.from(monthMap.values())
      .sort((a, b) => (b.year !== a.year ? b.year - a.year : b.month - a.month))
      .map(m => m.label);

    return ['All', 'This Month', 'Last Month', 'This Year', 'Last 30 Days', 'Last 90 Days', ...sortedMonths];
  }, [enriched]);

  const centreNames = useMemo(() => centres.map(c => c.name), [centres]);

  return (
    <div className="p-6 max-w-full mx-auto w-full space-y-4 text-ink">
      {/* Zoho Creator Style Filter Header Bar */}
      <ZohoAutoFilter
        filters={zohoFilters}
        onFilterChange={setZohoFilters}
        onResetFilters={handleResetFilters}
        onExportCSV={() => exportTableToCSV('#student-table', 'student_register.csv')}
        onExportPDF={exportToPDF}
        totalRecords={enriched.length}
        filteredRecordsCount={filtered.length}
        centres={centreNames}
        coaches={uniqueCoaches}
        categories={uniqueCategories}
        levels={uniqueLevels}
        schools={uniqueSchools}
        dateEnrolledOptions={dateEnrolledOptions}
      />

      {/* Main Grid */}
      <div className="bg-surface border border-line rounded-[14px] shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table id="student-table" className="w-full border-collapse text-xs">
            <thead className="border-b border-line bg-canvas">
              <tr>
                <th className="py-2.5 px-4 text-left font-semibold text-muted-custom w-12">S.No</th>
                <SortTh col="name">Student</SortTh>
                <SortTh col="displayId">ID</SortTh>
                <SortTh col="centreName">Centre</SortTh>
                <SortTh col="coachName">Coach</SortTh>
                <SortTh col="classesLeft" right>Left</SortTh>
                <SortTh col="pkgSize" right>Size</SortTh>
                <SortTh col="cls30d" right>30D</SortTh>
                <SortTh col="cls90d" right>90D</SortTh>
                <SortTh col="daysSince" right>Days Since</SortTh>
                <SortTh col="engagement">Engagement</SortTh>
                <SortTh col="heat">Heat</SortTh>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-12 text-center text-muted-custom">
                    No students match your filters.
                  </td>
                </tr>
              ) : (
                filtered.map((row, idx) => (
                  <tr
                    key={row.id}
                    onClick={() => setSelected(row)}
                    className="border-b border-line hover:bg-canvas/40 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono text-muted-custom whitespace-nowrap">{idx + 1}</td>
                    <td className="py-3 px-4 font-semibold text-ink whitespace-nowrap flex items-center gap-2" onClick={e => e.stopPropagation()}>
                      {row.photo_url ? (
                        <img src={row.photo_url} alt="" className="w-6 h-6 object-cover rounded-full border border-line" />
                      ) : (
                        <div className="w-6 h-6 rounded-full bg-canvas border border-line flex items-center justify-center text-[10px] text-muted-custom font-bold">
                          {row.name.charAt(0)}
                        </div>
                      )}
                      <a href={`/student-dashboard?studentId=${row.id}`} className="hover:text-forest hover:underline">
                        {row.name}
                      </a>
                    </td>
                    <td className="py-3 px-4 font-mono text-muted-custom whitespace-nowrap">{row.displayId}</td>
                    <td className="py-3 px-4 text-muted-custom whitespace-nowrap">{row.centreName}</td>
                    <td className="py-3 px-4 text-muted-custom whitespace-nowrap">{row.coachName}</td>
                    <td className={`py-3 px-4 text-right font-mono font-bold ${row.classesLeft <= 0 ? 'text-hot-custom' : 'text-ink'}`}>
                      {row.classesLeft}
                      {row.unbilledClasses > 0 && (
                        <span className="ml-1 text-[9px] font-bold text-hot-custom">({row.unbilledClasses} unbilled)</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-muted-custom">{row.pkgSize}</td>
                    <td className="py-3 px-4 text-right font-mono">{row.cls30d}</td>
                    <td className="py-3 px-4 text-right font-mono">{row.cls90d}</td>
                    <td className="py-3 px-4 text-right font-mono">{row.daysSince === null ? '—' : row.daysSince}</td>
                    <td className="py-3 px-4">
                      <span className={`text-[9px] font-bold px-2 py-0.5 rounded border ${engagementBadge(row.engagement)}`}>
                        {row.engagement}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span className={`text-[9px] px-2 py-0.5 rounded border uppercase ${getStatusBadgeClasses(row.heat as any)}`}>
                        {row.heat}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {filtered.length > 0 && (
              <tfoot className="border-t-2 border-line bg-canvas font-bold text-ink">
                <tr>
                  <td className="py-3 px-4 font-mono text-muted-custom">Total</td>
                  <td className="py-3 px-4">—</td>
                  <td className="py-3 px-4 font-mono text-muted-custom">—</td>
                  <td className="py-3 px-4 text-muted-custom">—</td>
                  <td className="py-3 px-4 text-muted-custom">—</td>
                  <td className="py-3 px-4 text-right font-mono font-bold text-ink">
                    {filtered.reduce((sum, row) => sum + row.classesLeft, 0)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-ink">
                    {filtered.reduce((sum, row) => sum + row.pkgSize, 0)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-bold text-ink">
                    {filtered.reduce((sum, row) => sum + row.cls30d, 0)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-ink">
                    {filtered.reduce((sum, row) => sum + row.cls90d, 0)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-ink">—</td>
                  <td className="py-3 px-4">—</td>
                  <td className="py-3 px-4">—</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Selected Student Detail Panel */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0 bg-black/30 backdrop-blur-sm" onClick={() => setSelected(null)} />
          <div className="relative bg-white w-full max-w-md h-full overflow-y-auto shadow-2xl flex flex-col">
            <div className="bg-[#173F35] text-white p-6 flex justify-between items-start">
              <div>
                <div className="text-[9px] font-bold tracking-widest text-emerald-200 uppercase">Student Profile</div>
                <h2 className="text-xl font-bold mt-1">{selected.name}</h2>
                <div className="text-xs text-emerald-200 mt-0.5">ID: {selected.displayId}</div>
              </div>
              <button onClick={() => setSelected(null)} className="text-white/70 hover:text-white text-xl font-bold">✕</button>
            </div>

            <div className="p-6 space-y-5 flex-1">
              {isEditing ? (
                <>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Name</label>
                    <input 
                      type="text" 
                      value={editName}
                      onChange={e => setEditName(e.target.value)}
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Date of Birth</label>
                    <input 
                      type="date" 
                      value={editDob}
                      onChange={e => setEditDob(e.target.value)}
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Gender</label>
                    <select
                      value={editGender}
                      onChange={e => setEditGender(e.target.value)}
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">School</label>
                    <input 
                      type="text" 
                      value={editSchool}
                      onChange={e => setEditSchool(e.target.value)}
                      placeholder="e.g. Dubai British School"
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Performance Level</label>
                    <select
                      value={editLevel}
                      onChange={e => setEditLevel(e.target.value)}
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    >
                      <option value="Beginner 1">Beginner 1</option>
                      <option value="Beginner 2">Beginner 2</option>
                      <option value="Intermediate 1">Intermediate 1</option>
                      <option value="Intermediate 2">Intermediate 2</option>
                      <option value="Advanced">Advanced</option>
                      <option value="FIDE">FIDE</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Status</label>
                    <select
                      value={editStatus}
                      onChange={e => setEditStatus(e.target.value)}
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    >
                      <option 
                        value="active" 
                        disabled={(selected?.status === 'inactive' || selected?.status === 'pending_inactive') && currentUser?.role !== 'owner'}
                      >
                        Active {(selected?.status === 'inactive' || selected?.status === 'pending_inactive') && currentUser?.role !== 'owner' ? ' (Owner only)' : ''}
                      </option>
                      <option value="inactive">
                        Inactive {currentUser?.role !== 'owner' ? ' (requires Owner Approval)' : ''}
                      </option>
                      {selected?.status === 'pending_inactive' && (
                        <option value="pending_inactive">Pending Inactive</option>
                      )}
                      <option value="frozen">Frozen</option>
                      <option value="left">Left</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Centre</label>
                    <select
                      value={editCentreId}
                      onChange={e => setEditCentreId(e.target.value)}
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    >
                      {centres.map(c => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Assigned Coach</label>
                    <select
                      value={editCoachId}
                      onChange={e => setEditCoachId(e.target.value)}
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    >
                      <option value="">Unassigned</option>
                      {coaches.map(c => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">FIDE ID</label>
                    <input 
                      type="text" 
                      value={editFideId}
                      onChange={e => setEditFideId(e.target.value)}
                      placeholder="e.g. 12345678"
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">FIDE Rating</label>
                    <input 
                      type="number" 
                      value={editFideRating}
                      onChange={e => setEditFideRating(e.target.value)}
                      placeholder="e.g. 1400"
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Chess.com Username</label>
                    <input 
                      type="text" 
                      value={editChessCom}
                      onChange={e => setEditChessCom(e.target.value)}
                      placeholder="e.g. username"
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Lichess Username</label>
                    <input 
                      type="text" 
                      value={editLichess}
                      onChange={e => setEditLichess(e.target.value)}
                      placeholder="e.g. username"
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Parent Name</label>
                    <input 
                      type="text" 
                      value={editParentName}
                      onChange={e => setEditParentName(e.target.value)}
                      placeholder="Parent's Name"
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">FIDE Country</label>
                    <input 
                      type="text" 
                      value={editFideCountry}
                      onChange={e => setEditFideCountry(e.target.value)}
                      placeholder="e.g. UAE"
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Alternate Centre</label>
                    <input 
                      type="text" 
                      value={editAlternateCentre}
                      onChange={e => setEditAlternateCentre(e.target.value)}
                      placeholder="Alternate Centre"
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Resident Status</label>
                    <input 
                      type="text" 
                      value={editResidentStatus}
                      onChange={e => setEditResidentStatus(e.target.value)}
                      placeholder="e.g. Yes/No"
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Age Level (Category)</label>
                    <select 
                      value={editCategory}
                      onChange={e => setEditCategory(e.target.value)}
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    >
                      <option value="">Select Category...</option>
                      <option value="Early Starts">Early Starts</option>
                      <option value="Intermediate">Intermediate</option>
                      <option value="Advanced">Advanced</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-bold text-ink">Referral Source</label>
                    <input 
                      type="text" 
                      value={editReferralSource}
                      onChange={e => setEditReferralSource(e.target.value)}
                      placeholder="e.g. Recommendation"
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5 col-span-2">
                    <label className="text-xs font-bold text-ink">Address</label>
                    <input 
                      type="text" 
                      value={editAddress}
                      onChange={e => setEditAddress(e.target.value)}
                      placeholder="Home Address"
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5 col-span-2">
                    <label className="text-xs font-bold text-ink">Notes</label>
                    <textarea 
                      value={editNotes}
                      onChange={e => setEditNotes(e.target.value)}
                      placeholder="Additional Notes..."
                      className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none focus:border-forest min-h-[60px]"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5 col-span-2 border-t border-line pt-4 space-y-2">
                    <div className="flex justify-between items-center">
                      <label className="text-xs font-bold text-ink flex items-center gap-1.5">
                        <span>📅</span> Edit Timing / Day Slots (Upfront)
                      </label>
                      <button
                        type="button"
                        onClick={openAddSlot}
                        className="bg-forest hover:bg-emerald-700 text-white text-[10px] font-bold px-2.5 py-1 rounded-lg transition-all cursor-pointer"
                      >
                        + Add New Slot
                      </button>
                    </div>
                    <p className="text-[10px] text-muted-custom">
                      Choose which class timing slots this student attends. Saving will automatically generate schedule sessions for their remaining class package balance.
                    </p>
                    {(() => {
                      const availableSlots = slots.filter(s => s.centre_id === editCentreId);
                      if (availableSlots.length === 0) {
                        return (
                          <p className="text-xs italic text-amber-600 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                            ⚠️ No slots available for the selected Centre. Create a slot here or in the Schedule panel.
                          </p>
                        );
                      }
                      return (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                          {availableSlots.map(slot => {
                            const slotCoach = coaches.find(c => c.id === slot.coach_id);
                            const coachName = slotCoach ? slotCoach.name : 'Unknown';
                            const isChecked = selectedSlotIds.includes(slot.id);
                            const handleToggleSlot = (sId: string) => {
                              setSelectedSlotIds(prev => 
                                prev.includes(sId) ? prev.filter(id => id !== sId) : [...prev, sId]
                              );
                            };
                            return (
                              <div 
                                key={slot.id}
                                className={`flex flex-col p-2.5 rounded-lg border transition-all ${
                                  isChecked 
                                    ? 'bg-forest/5 border-forest text-ink' 
                                    : 'bg-white border-line hover:bg-canvas text-ink'
                                }`}
                              >
                                <div className="flex items-start justify-between w-full">
                                  <label className="flex items-start gap-2 cursor-pointer select-none flex-1">
                                    <input 
                                      type="checkbox"
                                      checked={isChecked}
                                      onChange={() => handleToggleSlot(slot.id)}
                                      className="rounded border-line text-forest focus:ring-forest mt-0.5 w-4 h-4 cursor-pointer"
                                    />
                                    <div className="text-xs space-y-0.5">
                                      <div className="font-bold flex items-center gap-1.5 text-ink">
                                        <span>{slot.day}</span>
                                        <span className="font-mono text-[10px] bg-canvas px-1.5 py-0.2 rounded border border-line">{slot.time.split('::')[0]}</span>
                                      </div>
                                      <div className="text-[9px] text-muted-custom">Level: {slot.level} · Coach: {coachName}</div>
                                    </div>
                                  </label>
                                  <div className="flex items-center gap-1.5 ml-2">
                                    <button
                                      type="button"
                                      onClick={() => openEditSlot(slot)}
                                      title="Edit Slot"
                                      className="p-1 text-xs hover:bg-canvas rounded transition-all cursor-pointer"
                                    >
                                      ✏️
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteSlotClick(slot.id)}
                                      title="Delete Slot"
                                      className="p-1 text-xs hover:bg-canvas rounded text-red-600 transition-all cursor-pointer"
                                    >
                                      🗑️
                                    </button>
                                  </div>
                                </div>

                                {isChecked && (
                                  <div className="mt-2 pt-2 border-t border-line/50 grid grid-cols-2 gap-2" onClick={e => e.stopPropagation()}>
                                    <div className="flex flex-col gap-0.5">
                                      <span className="text-[8px] font-bold text-muted-custom uppercase">Start Date</span>
                                      <input 
                                        type="date"
                                        value={slotDateRanges[slot.id]?.startDate || new Date().toISOString().split('T')[0]}
                                        onChange={e => {
                                          const val = e.target.value;
                                          setSlotDateRanges(prev => ({
                                            ...prev,
                                            [slot.id]: {
                                              startDate: val,
                                              endDate: prev[slot.id]?.endDate || ''
                                            }
                                          }));
                                        }}
                                        className="bg-white border border-line rounded px-1.5 py-0.5 text-[9px] text-ink outline-none"
                                      />
                                    </div>
                                    <div className="flex flex-col gap-0.5">
                                      <span className="text-[8px] font-bold text-muted-custom uppercase">End Date (Opt)</span>
                                      <input 
                                        type="date"
                                        value={slotDateRanges[slot.id]?.endDate || ''}
                                        onChange={e => {
                                          const val = e.target.value;
                                          setSlotDateRanges(prev => ({
                                            ...prev,
                                            [slot.id]: {
                                              startDate: prev[slot.id]?.startDate || new Date().toISOString().split('T')[0],
                                              endDate: val
                                            }
                                          }));
                                        }}
                                        className="bg-white border border-line rounded px-1.5 py-0.5 text-[9px] text-ink outline-none"
                                      />
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                </>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3.5 text-xs border-b border-line pb-4">
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Level</span>
                      <b className="text-ink">{selected.level || '—'}</b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Status</span>
                      <span className={`text-[9px] font-bold px-2 py-0.5 rounded border uppercase ${selected.status === 'active' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                        {selected.status}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Centre</span>
                      <b className="text-ink">{selected.centreName || '—'}</b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Coach</span>
                      <b className="text-ink">{selected.coachName || '—'}</b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Date of Birth</span>
                      <b className="text-ink">{selected.dob ? new Date(selected.dob).toISOString().split('T')[0] : '—'}</b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Gender</span>
                      <b className="text-ink">{selected.gender || '—'}</b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">School</span>
                      <b className="text-ink">{selected.school || '—'}</b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">FIDE ID</span>
                      <b className="text-ink">{selected.fide_id || '—'}</b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">FIDE Rating</span>
                      <b className="text-ink">{selected.fide_rating || '—'}</b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Parent Name</span>
                      <b className="text-ink">{selected.parent_name || '—'}</b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">FIDE Country</span>
                      <b className="text-ink">{selected.fide_country || '—'}</b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Alternate Centre</span>
                      <b className="text-ink">{selected.alternate_centre || '—'}</b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Resident Status</span>
                      <b className="text-ink">{selected.resident_status || '—'}</b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Student Category</span>
                      <b className="text-ink">{selected.category || '—'}</b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Referral Source</span>
                      <b className="text-ink">{selected.referral_source || '—'}</b>
                    </div>
                    <div className="col-span-2 border-t border-line/50 pt-2 mt-1">
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Address</span>
                      <b className="text-ink">{selected.address || '—'}</b>
                    </div>
                    <div className="col-span-2 border-t border-line/50 pt-2 mt-1">
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Notes</span>
                      <p className="text-ink whitespace-pre-wrap">{selected.notes || '—'}</p>
                    </div>
                    <div className="col-span-2 border-t border-line/50 pt-2 mt-1">
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Class Timings / Days Enrolled</span>
                      {(() => {
                        const studentEnrs = enrollments.filter(e => e.student_id === selected.id);
                        if (studentEnrs.length === 0) return <span className="text-muted-custom italic text-[11px] block mt-1">Not enrolled in any weekly class timings yet</span>;
                        return (
                          <div className="flex flex-wrap gap-2 mt-1">
                            {studentEnrs.map(enr => {
                              const slot = slots.find(s => s.id === enr.slot_id);
                              if (!slot) return null;
                              return (
                                <span key={enr.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-canvas border border-line text-ink font-semibold text-[11px]">
                                  <span>📅 {slot.day}</span>
                                  <span className="font-mono text-[10px] text-muted-custom">{slot.time.split('::')[0]}</span>
                                </span>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Chess.com</span>
                      <b className="text-ink">
                        {selected.chess_com_username ? (
                          <a href={`https://chess.com/member/${selected.chess_com_username}`} target="_blank" rel="noopener noreferrer" className="text-forest hover:underline">{selected.chess_com_username}</a>
                        ) : '—'}
                      </b>
                    </div>
                    <div>
                      <span className="text-muted-custom block uppercase tracking-wider text-[9px]">Lichess</span>
                      <b className="text-ink">
                        {selected.lichess_username ? (
                          <a href={`https://lichess.org/@/${selected.lichess_username}`} target="_blank" rel="noopener noreferrer" className="text-forest hover:underline">{selected.lichess_username}</a>
                        ) : '—'}
                      </b>
                    </div>
                  </div>

                  {/* Documents & File Attachments */}
                  <div className="pt-4 border-t border-line space-y-3">
                    <span className="text-muted-custom block uppercase tracking-wider text-[10px] font-bold">Uploaded Documents</span>
                    
                    <div className="space-y-2.5 text-xs">
                      {/* Photo */}
                      <div className="flex items-center justify-between bg-canvas/30 p-2.5 rounded-lg border border-line">
                        <span className="font-semibold text-ink">Student Photo</span>
                        {selected.photo_url ? (
                          <div className="flex items-center gap-2">
                            <img src={selected.photo_url} alt="" className="w-8 h-8 object-cover rounded-full border border-line" />
                            <a href={selected.photo_url} target="_blank" rel="noreferrer" className="text-forest font-bold hover:underline">Watch ↗</a>
                          </div>
                        ) : (
                          <span className="text-muted-custom text-[11px]">Not uploaded</span>
                        )}
                      </div>

                      {/* Registration Form */}
                      <div className="flex items-center justify-between bg-canvas/30 p-2.5 rounded-lg border border-line">
                        <span className="font-semibold text-ink">Registration Form</span>
                        {(selected.flags as any)?.reg_form_url ? (
                          <a href={(selected.flags as any).reg_form_url} target="_blank" rel="noreferrer" className="text-forest font-bold hover:underline">Watch Document ↗</a>
                        ) : (
                          <span className="text-muted-custom text-[11px]">Not uploaded</span>
                        )}
                      </div>

                      {/* Emirates ID */}
                      <div className="flex items-center justify-between bg-canvas/30 p-2.5 rounded-lg border border-line">
                        <span className="font-semibold text-ink">Emirates ID / Passport</span>
                        {(selected.flags as any)?.emirates_id_url ? (
                          <a href={(selected.flags as any).emirates_id_url} target="_blank" rel="noreferrer" className="text-forest font-bold hover:underline">Watch Document ↗</a>
                        ) : (
                          <span className="text-muted-custom text-[11px]">Not uploaded</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Family & Siblings Panel */}
                  <div className="pt-4 border-t border-line space-y-3">
                    <span className="text-muted-custom block uppercase tracking-wider text-[10px] font-bold">Family & Siblings</span>
                    
                    {students.filter(s => s.family_id === selected.family_id && s.id !== selected.id).length > 0 ? (
                      <div className="space-y-1">
                        <div className="text-[11px] text-muted-custom">Linked family members:</div>
                        {students.filter(s => s.family_id === selected.family_id && s.id !== selected.id).map(sib => (
                          <div key={sib.id} className="flex justify-between items-center bg-[#F4F9F6] border border-line rounded-lg px-2.5 py-1.5 text-xs">
                            <span className="font-semibold text-ink">{sib.name}</span>
                            <a href={`/students?id=${sib.id}`} className="text-forest hover:underline font-bold text-[10px]">View Profile ↗</a>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[11px] text-muted-custom italic">No siblings linked under this family record.</div>
                    )}

                    <div className="bg-canvas/30 p-2.5 rounded-lg border border-line space-y-2 mt-2">
                      <div className="text-[11px] font-bold text-ink">Link another student as sibling:</div>
                      <div className="flex gap-2">
                        <select
                          value={selectedSiblingId}
                          onChange={e => setSelectedSiblingId(e.target.value)}
                          className="flex-1 bg-white border border-line rounded-lg px-2 py-1.5 text-[11px] text-ink outline-none"
                        >
                          <option value="">Select student to link...</option>
                          {students
                            .filter(s => s.id !== selected.id && s.family_id !== selected.family_id)
                            .sort((a, b) => a.name.localeCompare(b.name))
                            .map(s => (
                              <option key={s.id} value={s.id}>{s.name}</option>
                            ))
                          }
                        </select>
                        <button
                          onClick={handleLinkSibling}
                          disabled={!selectedSiblingId}
                          className="bg-forest hover:bg-emerald-700 text-white font-bold text-[10px] px-3 py-1.5 rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          Link Sibling
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-line">
                    <button
                      onClick={() => setIsEditing(true)}
                      className="w-full bg-white border border-line text-ink font-bold text-xs py-2 rounded-lg hover:bg-canvas"
                    >
                      Edit Student info
                    </button>
                  </div>

                  <div className="pt-2">
                    <button
                      onClick={handleDeleteStudent}
                      className="w-full bg-red-50 border border-red-200 text-hot-custom font-bold text-xs py-2 rounded-lg hover:bg-red-100"
                    >
                      ⚠️ Delete Student
                    </button>
                  </div>
                </div>
              )}
            </div>

            {isEditing && (
              <div className="p-6 border-t border-line bg-canvas flex gap-3">
                <button
                  onClick={handleSaveStudent}
                  className="flex-1 bg-[#173F35] hover:bg-[#173F35]/90 text-white font-bold text-xs py-2.5 rounded-lg transition-all"
                >
                  Save Changes
                </button>
                <button
                  onClick={() => setIsEditing(false)}
                  className="bg-white border border-line text-ink font-bold text-xs px-4 py-2.5 rounded-lg hover:bg-canvas"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {showSlotModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-surface border border-line rounded-[14px] p-6 max-w-sm w-full shadow-lg space-y-4">
            <div className="flex justify-between items-center border-b border-line pb-2.5">
              <h4 className="text-sm font-bold text-ink">
                {editingSlot ? '✏️ Edit Class Slot' : '📅 Add New Class Slot'}
              </h4>
              <button
                type="button"
                onClick={() => setShowSlotModal(false)}
                className="text-muted-custom hover:text-ink text-xs font-bold"
              >
                ✕
              </button>
            </div>
            
            <form onSubmit={handleSaveSlot} className="space-y-3.5">
              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-bold text-muted-custom uppercase">Day of Week</span>
                <select
                  value={slotForm.day}
                  onChange={e => setSlotForm(prev => ({ ...prev, day: e.target.value }))}
                  className="bg-white border border-line rounded-lg px-2.5 py-1.5 text-xs text-ink outline-none"
                >
                  <option value="Mon">Monday</option>
                  <option value="Tue">Tuesday</option>
                  <option value="Wed">Wednesday</option>
                  <option value="Thu">Thursday</option>
                  <option value="Fri">Friday</option>
                  <option value="Sat">Saturday</option>
                  <option value="Sun">Sunday</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <span className="text-[10px] font-bold text-muted-custom uppercase">Start Time</span>
                  <input
                    type="text"
                    value={slotForm.startTime}
                    onChange={e => setSlotForm(prev => ({ ...prev, startTime: e.target.value }))}
                    placeholder="e.g. 16:00"
                    className="bg-white border border-line rounded-lg px-2.5 py-1.5 text-xs text-ink outline-none"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[10px] font-bold text-muted-custom uppercase">End Time</span>
                  <input
                    type="text"
                    value={slotForm.endTime}
                    onChange={e => setSlotForm(prev => ({ ...prev, endTime: e.target.value }))}
                    placeholder="e.g. 17:00"
                    className="bg-white border border-line rounded-lg px-2.5 py-1.5 text-xs text-ink outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-bold text-muted-custom uppercase">Level</span>
                <select
                  value={slotForm.level}
                  onChange={e => setSlotForm(prev => ({ ...prev, level: e.target.value }))}
                  className="bg-white border border-line rounded-lg px-2.5 py-1.5 text-xs text-ink outline-none"
                >
                  <option value="Beginner 1">Beginner 1</option>
                  <option value="Beginner 2">Beginner 2</option>
                  <option value="Intermediate 1">Intermediate 1</option>
                  <option value="Intermediate 2">Intermediate 2</option>
                  <option value="Advanced">Advanced</option>
                  <option value="FIDE">FIDE</option>
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-bold text-muted-custom uppercase">Coach</span>
                <select
                  value={slotForm.coachId}
                  onChange={e => setSlotForm(prev => ({ ...prev, coachId: e.target.value }))}
                  required
                  className="bg-white border border-line rounded-lg px-2.5 py-1.5 text-xs text-ink outline-none"
                >
                  <option value="">Select Coach...</option>
                  {coaches.filter(c => c.centre_id === editCentreId).map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="flex flex-col gap-1">
                  <span className="text-[10px] font-bold text-muted-custom uppercase">Capacity</span>
                  <input
                    type="number"
                    value={slotForm.capacity}
                    onChange={e => setSlotForm(prev => ({ ...prev, capacity: Number(e.target.value) }))}
                    className="bg-white border border-line rounded-lg px-2.5 py-1.5 text-xs text-ink outline-none"
                  />
                </div>
                {isSummerCampGloballyActive && (
                  <label className="flex items-center gap-2 select-none mt-4 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={slotForm.isSummerCamp}
                      onChange={e => setSlotForm(prev => ({ ...prev, isSummerCamp: e.target.checked }))}
                      className="rounded border-line text-forest focus:ring-forest w-4 h-4"
                    />
                    <span className="text-xs text-ink font-semibold">Summer Camp</span>
                  </label>
                )}
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-line">
                <button
                  type="button"
                  onClick={() => setShowSlotModal(false)}
                  className="bg-white border border-line hover:bg-canvas text-ink font-bold text-xs px-4 py-2 rounded-lg transition-all"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="bg-forest hover:bg-emerald-700 text-white font-bold text-xs px-4 py-2 rounded-lg transition-all"
                >
                  {editingSlot ? 'Save Changes' : 'Create Slot'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
