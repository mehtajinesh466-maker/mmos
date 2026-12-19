"use client";

import React, { useState, useEffect } from 'react';
import { db } from '../lib/db';
import { registerStudent, registerFamilyGroup, syncDatabaseToClient, createScheduleSlot, deleteScheduleSlot, updateScheduleSlot } from '../app/actions';
import { getOfficialRateForPackageSize, computeVatBreakdown } from '../lib/pricing';
import { useSearchParams } from 'next/navigation';

interface RegistrationProps {
  currentUser: any;
  activeCentre: string;
}

export const Registration: React.FC<RegistrationProps> = ({ currentUser, activeCentre }) => {
  const isSummerCampGloballyActive = typeof window !== 'undefined' && localStorage.getItem('mmos_summer_camp_active') !== 'false';
  const centres = db.getCentres();
  const coaches = db.getCoaches();
  const searchParams = useSearchParams();
  const [localSlots, setLocalSlots] = useState<any[]>([]);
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

  useEffect(() => {
    setLocalSlots(db.getScheduleSlots ? db.getScheduleSlots() : []);
  }, []);

  const bayCentre = centres.find(c => c.name === 'Bay Avenue');
  const jltCentre = centres.find(c => c.name === 'JLT');

  const visibleCentres = centres;

  const defaultCentreId = activeCentre === 'All' 
     ? (bayCentre ? bayCentre.id : (centres[0]?.id || '')) 
     : activeCentre;

  const [formData, setFormData] = useState({
    name: '',
    dob: '',
    gender: 'Boy',
    centre_id: defaultCentreId,
    coach_id: '',
    level: '',
    category: '',
    school: '',
    parent_name: '',
    relationship: 'Mother',
    phone: '',
    email: '',
    sibling: 'No',
    emergency_contact: '',
    package_size: '12',
    bonus_classes: '0',
    rate_per_class: '135',
    start_date: '',
    payment_method: 'cash',
    payment_status: 'paid',
    payment_remarks: '',
    acquisition_source: 'Instagram',
    fide_id: '',
    consent_ops: true,
    consent_mktg: false,
    consent_media: true
  });

  const [siblingSearchQuery, setSiblingSearchQuery] = useState('');
  const [siblingSearchResults, setSiblingSearchResults] = useState<any[]>([]);
  const [selectedFamilyId, setSelectedFamilyId] = useState('');
  const [selectedSiblingName, setSelectedSiblingName] = useState('');

  // Pre-fill form from CRM enquiry parameters
  useEffect(() => {
    const childVal = searchParams.get('child') || searchParams.get('name') || '';
    const parentVal = searchParams.get('parent') || searchParams.get('parent_name') || '';
    const phoneVal = searchParams.get('phone') || '';
    const emailVal = searchParams.get('email') || '';
    const centreVal = searchParams.get('centre_id') || '';

    if (childVal || parentVal || phoneVal || emailVal || centreVal) {
      setFormData(prev => ({
        ...prev,
        name: childVal || prev.name,
        parent_name: parentVal || prev.parent_name,
        phone: phoneVal || prev.phone,
        email: emailVal || prev.email,
        centre_id: centreVal || prev.centre_id
      }));
    }
  }, [searchParams]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveStatus, setSaveStatus] = useState('');
  const [selectedSlotIds, setSelectedSlotIds] = useState<string[]>([]);
  const [studentIdAuto, setStudentIdAuto] = useState('BAY-363 (auto)');

  // Family / Group Enrollment state
  type GroupChild = {
    uid: string;
    name: string;
    dobYear: string;
    dobMonth: string;
    dobDay: string;
    gender: string;
    coach_id: string;
    level: string;
    category: string;
    school: string;
    fide_id: string;
    slotIds: string[];
    classes: number;
    bonus_classes: number;
    amount: number;
  };
  const makeBlankChild = (idx: number): GroupChild => ({
    uid: `child-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    name: '',
    dobYear: '',
    dobMonth: '',
    dobDay: '',
    gender: 'Boy',
    coach_id: '',
    level: '',
    category: '',
    school: '',
    fide_id: '',
    slotIds: [],
    classes: 6,
    bonus_classes: 0,
    amount: 600,
  });

  const [enrollmentMode, setEnrollmentMode] = useState<'single' | 'group'>('single');
  const [groupDiscountPct, setGroupDiscountPct] = useState<string>('0');
  const [groupExpiryDate, setGroupExpiryDate] = useState<string>('');
  const [groupAutoSplit, setGroupAutoSplit] = useState<boolean>(true);
  const [groupChildren, setGroupChildren] = useState<GroupChild[]>([
    makeBlankChild(0),
    makeBlankChild(1),
  ]);
  
  const handleToggleSlot = (slotId: string) => {
    setSelectedSlotIds(prev => 
      prev.includes(slotId) ? prev.filter(id => id !== slotId) : [...prev, slotId]
    );
  };

  const [photoUrl, setPhotoUrl] = useState('');
  const [regFormUrl, setRegFormUrl] = useState('');
  const [emiratesIdUrl, setEmiratesIdUrl] = useState('');
  const [uploadProgress, setUploadProgress] = useState<{ [key: string]: boolean }>({});

  const [dobYear, setDobYear] = useState('');
  const [dobMonth, setDobMonth] = useState('');
  const [dobDay, setDobDay] = useState('');

  const years = Array.from({ length: 80 }, (_, i) => String(2026 - i));
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const days = Array.from({ length: 31 }, (_, i) => String(i + 1));

  useEffect(() => {
    if (dobYear && dobMonth && dobDay) {
      const monthIdx = months.indexOf(dobMonth) + 1;
      const monthStr = monthIdx < 10 ? `0${monthIdx}` : `${monthIdx}`;
      const dayNum = parseInt(dobDay, 10);
      const dayStr = dayNum < 10 ? `0${dayNum}` : `${dayNum}`;
      setFormData(prev => ({
        ...prev,
        dob: `${dobYear}-${monthStr}-${dayStr}`
      }));
    }
  }, [dobYear, dobMonth, dobDay]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>, field: 'photo' | 'reg_form' | 'emirates_id') => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadProgress(prev => ({ ...prev, [field]: true }));
    const uploadData = new FormData();
    uploadData.append('file', file);
    uploadData.append('upload_preset', 'Master');

    try {
      const res = await fetch('https://api.cloudinary.com/v1_1/l3ec1ten/image/upload', {
        method: 'POST',
        body: uploadData,
      });
      const data = await res.json();
      if (data.secure_url) {
        if (field === 'photo') setPhotoUrl(data.secure_url);
        else if (field === 'reg_form') setRegFormUrl(data.secure_url);
        else if (field === 'emirates_id') setEmiratesIdUrl(data.secure_url);
        setSaveStatus(`✓ Uploaded successfully to Cloudinary!`);
      } else {
        alert('Upload failed: ' + (data.error?.message || 'Unknown error'));
      }
    } catch (err) {
      console.error(err);
      alert('Error uploading file to Cloudinary');
    } finally {
      setUploadProgress(prev => ({ ...prev, [field]: false }));
    }
  };

  const visibleCoaches = coaches.filter(c => {
    const nm = (c.name || '').trim().toLowerCase();
    return nm !== 'ignore' && nm !== 'test coach';
  });
  const filteredCoaches = formData.centre_id
    ? visibleCoaches.filter(c =>
        c.centre_id === formData.centre_id ||
        localSlots.some(s => s.centre_id === formData.centre_id && s.coach_id === c.id)
      )
    : visibleCoaches;

  const filterCleanSlots = (coachIdFilter?: string) => {
    const seen = new Set<string>();
    return localSlots.filter(s => {
      if (s.centre_id !== formData.centre_id) return false;
      if (coachIdFilter && s.coach_id !== coachIdFilter) return false;
      const lvl = (s.level || '').trim().toLowerCase();
      if (!lvl || lvl === 'beginner' || lvl === 'mixed' || lvl.includes('bootcamp')) return false;
      const key = `${s.centre_id}|${s.coach_id}|${s.day}|${s.time}|${lvl}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  const availableSlots = filterCleanSlots(formData.coach_id || undefined);

  const openAddSlot = () => {
    setEditingSlot(null);
    setSlotForm({
      day: 'Mon',
      startTime: '16:00',
      endTime: '17:00',
      level: formData.level || 'Beginner 1',
      capacity: 10,
      coachId: formData.coach_id || (filteredCoaches[0]?.id || ''),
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
      setLocalSlots(db.getScheduleSlots ? db.getScheduleSlots() : []);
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
          centre_id: formData.centre_id,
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
          formData.centre_id,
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
      setLocalSlots(db.getScheduleSlots ? db.getScheduleSlots() : []);
      setShowSlotModal(false);
    } catch (e: any) {
      alert('Error saving slot: ' + e.message);
    }
  };

  // Auto student ID calculation based on centre selection
  useEffect(() => {
    const prefix = formData.centre_id === jltCentre?.id ? 'JLT' : 'BAY';
    const allStudents = db.getStudents();
    let maxNum = 100;
    allStudents.forEach(s => {
      const idStr = s.flags?.custom_student_id || '';
      const match = idStr.match(new RegExp(`${prefix}-(\\d+)`));
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxNum) maxNum = num;
      }
    });
    const nextNum = maxNum + 1;
    setStudentIdAuto(`${prefix}-${nextNum} (auto)`);
  }, [formData.centre_id, jltCentre]);

  useEffect(() => {
    setSelectedSlotIds([]);
  }, [formData.centre_id, formData.coach_id]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    const checked = type === 'checkbox' ? (e.target as HTMLInputElement).checked : undefined;
    
    setFormData(prev => {
      const next: any = {
        ...prev,
        [name]: type === 'checkbox' ? checked : value
      };
      if (name === 'package_size') {
        next.rate_per_class = String(getOfficialRateForPackageSize(parseInt(value, 10) || 12));
      }
      return next;
    });
  };

  const getPackageTotalDetails = () => {
    const classes = parseInt(formData.package_size) || 12;
    const rate = parseFloat(formData.rate_per_class) || getOfficialRateForPackageSize(classes);
    const baseTotal = classes * rate;
    const isSiblingDiscount = enrollmentMode === 'single' && (formData.sibling === 'Yes' || Boolean(selectedFamilyId));
    const discount = enrollmentMode === 'group'
      ? (parseFloat(groupDiscountPct) || 0)
      : (isSiblingDiscount ? 10 : 0);
    const discountedExVat = Math.round(baseTotal * (1 - discount / 100));
    const vatInfo = computeVatBreakdown(discountedExVat);

    return {
      total: discountedExVat,
      baseTotal,
      discount,
      vat: vatInfo.vat,
      incVat: vatInfo.incVat,
      text: discount > 0
        ? `Ex-VAT: AED ${discountedExVat.toLocaleString()} (${classes} × AED ${rate}, ${discount}% sibling discount) · 5% VAT: AED ${vatInfo.vat.toLocaleString()} · Total incl. VAT: AED ${vatInfo.incVat.toLocaleString()}`
        : `Ex-VAT: AED ${discountedExVat.toLocaleString()} (${classes} × AED ${rate}) · 5% VAT: AED ${vatInfo.vat.toLocaleString()} · Total incl. VAT: AED ${vatInfo.incVat.toLocaleString()}`
    };
  };

  const packageDetails = getPackageTotalDetails();

  const applyEvenSplit = (childrenList: GroupChild[]) => {
    const count = childrenList.length || 1;
    const totalCls = Math.max(1, parseInt(formData.package_size) || 12);
    const totalBonus = Math.max(0, parseInt(formData.bonus_classes) || 0);
    const totalAmt = packageDetails.total;

    const baseCls = Math.floor(totalCls / count);
    const remCls = totalCls % count;
    const baseBonus = Math.floor(totalBonus / count);
    const remBonus = totalBonus % count;
    const baseAmt = Math.floor(totalAmt / count);
    const remAmt = totalAmt - baseAmt * count;

    return childrenList.map((c, idx) => ({
      ...c,
      classes: baseCls + (idx < remCls ? 1 : 0),
      bonus_classes: baseBonus + (idx < remBonus ? 1 : 0),
      amount: baseAmt + (idx === 0 ? remAmt : 0),
    }));
  };

  useEffect(() => {
    if (enrollmentMode === 'group' && groupAutoSplit) {
      setGroupChildren(prev => applyEvenSplit(prev));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enrollmentMode, groupAutoSplit, formData.package_size, formData.bonus_classes, formData.rate_per_class, groupDiscountPct, groupChildren.length]);

  const formatChildDob = (c: GroupChild) => {
    if (!c.dobYear || !c.dobMonth || !c.dobDay) return '';
    const monthIdx = months.indexOf(c.dobMonth) + 1;
    const monthStr = monthIdx < 10 ? `0${monthIdx}` : `${monthIdx}`;
    const dayNum = parseInt(c.dobDay, 10);
    const dayStr = dayNum < 10 ? `0${dayNum}` : `${dayNum}`;
    return `${c.dobYear}-${monthStr}-${dayStr}`;
  };

  const groupAllocatedClasses = groupChildren.reduce((s, c) => s + (Number(c.classes) || 0), 0);
  const groupAllocatedBonus = groupChildren.reduce((s, c) => s + (Number(c.bonus_classes) || 0), 0);
  const groupAllocatedAmount = groupChildren.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const groupTargetClasses = parseInt(formData.package_size) || 12;
  const groupTargetBonus = parseInt(formData.bonus_classes) || 0;

  const baseAutoPrefix = formData.centre_id === jltCentre?.id ? 'JLT' : 'BAY';
  const baseAutoNum = parseInt(studentIdAuto.replace(/\D/g, ''), 10) || 101;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setSaveStatus('');

    const tiers = db.getTiers();
    const classesNum = formData.package_size || '12';
    const matchingTier = tiers.find(t => t.name.includes(`${classesNum} classes`)) 
      || tiers.find(t => t.name.includes(classesNum)) 
      || tiers[0];
    const tierId = matchingTier ? matchingTier.id : '';

    if (enrollmentMode === 'group') {
      if (groupChildren.length < 2) {
        setSaveStatus('❌ Error: Group enrollment requires at least 2 children.');
        setIsSubmitting(false);
        return;
      }
      for (let i = 0; i < groupChildren.length; i++) {
        const c = groupChildren[i];
        if (!c.name.trim() || !c.dobYear || !c.dobMonth || !c.dobDay || !c.coach_id || !c.level || !c.category) {
          setSaveStatus(`❌ Error: Please complete all required fields (Name, DOB, Coach, Level, Category) for Child ${i + 1}.`);
          setIsSubmitting(false);
          return;
        }
      }
      if (groupAllocatedClasses !== groupTargetClasses) {
        setSaveStatus(`❌ Error: Split classes (${groupAllocatedClasses}) must equal total package size (${groupTargetClasses}).`);
        setIsSubmitting(false);
        return;
      }

      try {
        const res = await registerFamilyGroup({
          centre_id: formData.centre_id,
          parent_name: formData.parent_name,
          phone: formData.phone,
          email: formData.email,
          family_id: selectedFamilyId || undefined,
          acquisition_source: formData.acquisition_source,
          consent_ops: formData.consent_ops,
          consent_mktg: formData.consent_mktg,
          tier_id: tierId,
          discount_pct: parseFloat(groupDiscountPct) || 0,
          start_date: formData.start_date || undefined,
          expiry_date: groupExpiryDate || undefined,
          payment_method: formData.payment_method || 'cash',
          payment_status: formData.payment_status || 'paid',
          payment_remarks: formData.payment_remarks || '',
          reg_form_url: regFormUrl,
          emirates_id_url: emiratesIdUrl,
          children: groupChildren.map((c, idx) => ({
            name: c.name.trim(),
            dob: formatChildDob(c),
            gender: c.gender,
            school: c.school,
            coach_id: c.coach_id,
            level: c.level || 'Beginner 1',
            category: c.category || 'Early Starts',
            fide_id: c.fide_id,
            custom_student_id: `${baseAutoPrefix}-${baseAutoNum + idx}`,
            classes: Number(c.classes) || 0,
            bonus_classes: Number(c.bonus_classes) || 0,
            amount: Math.round(Number(c.amount) || 0),
            slotsData: c.slotIds.map(slotId => ({
              slotId,
              startDate: formData.start_date || new Date().toISOString().split('T')[0],
              endDate: null
            }))
          }))
        });

        const freshData = await syncDatabaseToClient();
        db.syncFromNeon(freshData);
        setLocalSlots(db.getScheduleSlots ? db.getScheduleSlots() : []);

        const summaryList = res.students
          .map((s: any) => `${s.name} (${s.custom_student_id || s.id.slice(0, 6)}: ${s.classes}${s.bonus_classes ? `+${s.bonus_classes}` : ''} cls / AED ${s.amount})`)
          .join(' · ');
        setSaveStatus(`✓ Family group registered (${res.students.length} students): ${summaryList}`);
        setRegFormUrl('');
        setEmiratesIdUrl('');
        setSelectedFamilyId('');
        setSelectedSiblingName('');
        setGroupDiscountPct('0');
        setGroupExpiryDate('');
        setGroupAutoSplit(true);
        setGroupChildren([makeBlankChild(0), makeBlankChild(1)]);
        setFormData(prev => ({
          ...prev,
          parent_name: '',
          phone: '',
          email: '',
          emergency_contact: '',
          package_size: '12',
          bonus_classes: '0',
          rate_per_class: String(getOfficialRateForPackageSize(12)),
          payment_method: 'cash',
          payment_status: 'paid',
          payment_remarks: '',
        }));
      } catch (error: any) {
        console.error(error);
        setSaveStatus('❌ Error: ' + error.message);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } finally {
        setIsSubmitting(false);
        setTimeout(() => setSaveStatus(''), 15000);
      }
      return;
    }

    // Map fields to match action expectation
    const payload = {
      name: formData.name,
      parent_name: formData.parent_name,
      phone: formData.phone,
      email: formData.email,
      dob: formData.dob,
      gender: formData.gender,
      school: formData.school,
      fide_id: formData.fide_id,
      centre_id: formData.centre_id,
      coach_id: formData.coach_id,
      level: formData.level || 'Beginner 1',
      category: formData.category || 'Early Starts',
      tier_id: tierId,
      package_size: formData.package_size,
      bonus_classes: formData.bonus_classes,
      rate_per_class: formData.rate_per_class,
      consent_ops: formData.consent_ops,
      consent_mktg: formData.consent_mktg,
      photo_url: photoUrl,
      family_id: selectedFamilyId || undefined,
      sibling: formData.sibling,
      discount_pct: packageDetails.discount,
      payment_method: formData.payment_method,
      payment_status: formData.payment_status || 'paid',
      payment_remarks: formData.payment_remarks,
      slotIds: selectedSlotIds,
      slotsData: selectedSlotIds.map(slotId => ({
        slotId,
        startDate: slotDateRanges[slotId]?.startDate || formData.start_date || new Date().toISOString().split('T')[0],
        endDate: slotDateRanges[slotId]?.endDate || null
      })),
      flags: {
        custom_student_id: studentIdAuto.replace(' (auto)', ''),
        reg_form_url: regFormUrl,
        emirates_id_url: emiratesIdUrl,
        payment_method: formData.payment_method,
        payment_status: formData.payment_status || 'paid',
        payment_remarks: formData.payment_remarks
      }
    };

    try {
      const savedStudent: any = await registerStudent(payload);
      if (savedStudent?.__error) {
        setSaveStatus('❌ ' + savedStudent.__error);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      
      const freshData = await syncDatabaseToClient();
      db.syncFromNeon(freshData);
      setLocalSlots(db.getScheduleSlots ? db.getScheduleSlots() : []);

      // T4: compute display ID (centre prefix + fide_id or id numeric part)
      const allCentres = db.getCentres();
      const centre = allCentres.find((c: any) => c.id === formData.centre_id);
      const prefix = (centre?.name || 'BAY').slice(0, 3).toUpperCase();
      const numPart = savedStudent.fide_id || savedStudent.id.replace(/\D/g, '').slice(0, 4) || '0000';
      const displayId = savedStudent.flags?.custom_student_id || (savedStudent.fide_id ? savedStudent.fide_id : `${prefix}-${numPart}`);

      // T5: confirmation receipt with student name and ID
      setSaveStatus(`✓ ${savedStudent.name} registered successfully! Student ID: ${displayId}`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      // T4: reflect the real ID on the form header
      setStudentIdAuto(`${displayId.startsWith('JLT') ? 'JLT' : 'BAY'}-??? (auto)`);
      setPhotoUrl('');
      setRegFormUrl('');
      setEmiratesIdUrl('');
      setSelectedFamilyId('');
      setSelectedSiblingName('');
      setSelectedSlotIds([]);

      // M14: Full form reset — clear ALL fields so next registration is blank
      setDobYear('');
      setDobMonth('');
      setDobDay('');
      setFormData(prev => ({
        ...prev,
        name: '',
        parent_name: '',
        phone: '',
        email: '',
        dob: '',
        gender: '',
        school: '',
        level: '',
        fide_id: '',
        coach_id: '',
        emergency_contact: '',
        package_size: '12',
        bonus_classes: '0',
        rate_per_class: String(getOfficialRateForPackageSize(12)),
        payment_method: 'cash',
        payment_status: 'paid',
        payment_remarks: '',
        category: ''
      }));
    } catch (error: any) {
      console.error(error);
      setSaveStatus('❌ Error: ' + error.message);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setIsSubmitting(false);
      setTimeout(() => setSaveStatus(''), 15000);
    }
  };

  return (
    <div className="p-8 max-w-5xl mx-auto w-full space-y-6 text-ink">
      
      {/* Top Header */}
      <div className="flex justify-between items-start pb-4">
        <div>
          <div className="text-[10px] font-bold tracking-widest text-[#C4A249] uppercase">INPUT</div>
          <h1 className="text-3xl font-bold font-display text-ink mt-0.5">Register Student</h1>
        </div>

        <div>
          <select
            value={formData.centre_id}
            onChange={e => setFormData(prev => ({ ...prev, centre_id: e.target.value }))}
            className="bg-white border border-line rounded-lg px-3 py-1 text-xs text-ink outline-none"
          >
            {visibleCentres.map(c => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
      </div>

      {saveStatus && (
        <div className={`rounded-2xl border-2 text-sm font-bold flex items-start gap-4 p-5 shadow-sm ${
          saveStatus.startsWith('❌')
            ? 'bg-red-50 border-red-300 text-red-800'
            : 'bg-emerald-50 border-emerald-400 text-emerald-800'
        }`}>
          <span className="text-2xl mt-0.5">{saveStatus.startsWith('❌') ? '❌' : '✅'}</span>
          <div>
            <div className="font-bold text-base">{saveStatus.startsWith('❌') ? 'Registration Failed' : 'Student Registered'}</div>
            <div className="text-xs font-normal mt-1 opacity-80">{saveStatus.replace('✓ ', '').replace('❌ Error: ', '')}</div>
          </div>
        </div>
      )}

      {/* Form Container */}
      <form onSubmit={handleSubmit} className="bg-surface border border-line rounded-[14px] p-8 shadow-sm space-y-8">
        
        {/* ENROLLMENT MODE TOGGLE */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-canvas/70 border border-line rounded-xl p-4">
          <div>
            <div className="text-xs font-bold text-ink">Enrollment Mode</div>
            <div className="text-[11px] text-muted-custom">
              Use Family / Group Enrollment to register siblings together and split one initial package at sign-up.
            </div>
          </div>
          <div className="inline-flex rounded-lg border border-line bg-white p-1 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setEnrollmentMode('single')}
              className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all cursor-pointer ${
                enrollmentMode === 'single'
                  ? 'bg-forest text-white shadow-sm'
                  : 'text-muted-custom hover:text-ink'
              }`}
            >
              Single Student
            </button>
            <button
              type="button"
              onClick={() => setEnrollmentMode('group')}
              className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all cursor-pointer ${
                enrollmentMode === 'group'
                  ? 'bg-forest text-white shadow-sm'
                  : 'text-muted-custom hover:text-ink'
              }`}
            >
              Family / Group ({groupChildren.length})
            </button>
          </div>
        </div>

        {enrollmentMode === 'single' ? (
        /* STUDENT SECTION */
        <div className="space-y-4">
          <h3 className="text-xs font-bold text-[#C4A249] tracking-wider uppercase border-b border-line pb-2">STUDENT</h3>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Full name *</label>
              <input 
                type="text" 
                name="name" 
                value={formData.name} 
                onChange={handleChange} 
                required 
                placeholder="e.g. Aarav Sharma"
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Student ID</label>
              <input 
                type="text" 
                value={studentIdAuto} 
                disabled 
                className="bg-canvas/50 border border-line rounded-lg px-3 py-2 text-xs text-muted-custom cursor-not-allowed outline-none font-mono"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Date of birth *</label>
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={dobYear}
                  onChange={e => setDobYear(e.target.value)}
                  required
                  className="bg-white border border-line rounded-lg px-2 py-2 text-xs text-ink outline-none"
                >
                  <option value="">Year</option>
                  {years.map(y => <option key={y} value={y}>{y}</option>)}
                </select>
                <select
                  value={dobMonth}
                  onChange={e => setDobMonth(e.target.value)}
                  required
                  className="bg-white border border-line rounded-lg px-2 py-2 text-xs text-ink outline-none"
                >
                  <option value="">Month</option>
                  {months.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
                <select
                  value={dobDay}
                  onChange={e => setDobDay(e.target.value)}
                  required
                  className="bg-white border border-line rounded-lg px-2 py-2 text-xs text-ink outline-none"
                >
                  <option value="">Day</option>
                  {days.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              <input type="hidden" name="dob" value={formData.dob} required />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Gender</label>
              <select 
                name="gender" 
                value={formData.gender} 
                onChange={handleChange} 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              >
                <option value="Boy">Boy</option>
                <option value="Girl">Girl</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Centre *</label>
              <select 
                name="centre_id" 
                value={formData.centre_id} 
                onChange={handleChange} 
                required 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              >
                {visibleCentres.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Assigned coach *</label>
              <select 
                name="coach_id" 
                value={formData.coach_id} 
                onChange={handleChange} 
                required 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              >
                <option value="">Select...</option>
                {filteredCoaches.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Performance Level *</label>
              <select 
                name="level" 
                value={formData.level} 
                onChange={handleChange} 
                required 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              >
                <option value="">Select Level...</option>
                <option value="Beginner 1">Beginner 1</option>
                <option value="Beginner 2">Beginner 2</option>
                <option value="Intermediate 1">Intermediate 1</option>
                <option value="Intermediate 2">Intermediate 2</option>
                <option value="Advanced">Advanced</option>
                <option value="FIDE">FIDE</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Age Level (Category) *</label>
              <select 
                name="category" 
                value={formData.category} 
                onChange={handleChange} 
                required 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              >
                <option value="">Select Category...</option>
                <option value="Early Starts">Early Starts</option>
                <option value="Intermediate">Intermediate</option>
                <option value="Advanced">Advanced</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">School</label>
              <input 
                type="text" 
                name="school" 
                value={formData.school} 
                onChange={handleChange} 
                placeholder="e.g. GEMS Wellington"
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              />
            </div>
          </div>

          {/* Day / Slot Upfront Selection */}
          <div className="mt-6 border-t border-line pt-4 space-y-2">
            <div className="flex justify-between items-center">
              <label className="text-xs font-bold text-ink flex items-center gap-1.5">
                <span>📅</span> Choose Days and Timings Upfront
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
              Select one or more weekly class timings for this student. Future sessions will be generated automatically matching the package duration.
            </p>
            {availableSlots.length === 0 ? (
              <p className="text-xs italic text-amber-600 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                ⚠️ No slots available for the selected Centre and Coach. Create a slot here or in the Schedule panel.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 pt-1.5">
                {availableSlots.map(slot => {
                  const slotCoach = coaches.find(c => c.id === slot.coach_id);
                  const coachName = slotCoach ? slotCoach.name : 'Unknown';
                  const isChecked = selectedSlotIds.includes(slot.id);
                  return (
                    <div 
                      key={slot.id}
                      className={`flex flex-col p-3 rounded-lg border transition-all ${
                        isChecked 
                          ? 'bg-forest/5 border-forest text-ink' 
                          : 'bg-white border-line hover:bg-canvas text-ink'
                      }`}
                    >
                      <div className="flex items-start justify-between w-full">
                        <label className="flex items-start gap-2.5 cursor-pointer select-none flex-1">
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
                            <div className="text-[9px] text-muted-custom">Level: {slot.level}</div>
                            <div className="text-[9px] text-muted-custom">Coach: {coachName}</div>
                          </div>
                        </label>
                      </div>
                      
                      {isChecked && (
                        <div className="mt-2.5 pt-2 border-t border-line/50 grid grid-cols-2 gap-2" onClick={e => e.stopPropagation()}>
                          <div className="flex flex-col gap-0.5">
                            <span className="text-[8px] font-bold text-muted-custom uppercase">Start Date</span>
                            <input 
                              type="date"
                              value={slotDateRanges[slot.id]?.startDate || formData.start_date || new Date().toISOString().split('T')[0]}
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
                              className="bg-white border border-line rounded px-1 py-0.5 text-[9px] text-ink outline-none"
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
                                    startDate: prev[slot.id]?.startDate || formData.start_date || new Date().toISOString().split('T')[0],
                                    endDate: val
                                  }
                                }));
                              }}
                              className="bg-white border border-line rounded px-1 py-0.5 text-[9px] text-ink outline-none"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

        </div>
        ) : (
        /* FAMILY / GROUP ENROLLMENT CHILDREN SECTION */
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
            <div>
              <h3 className="text-xs font-bold text-[#C4A249] tracking-wider uppercase">
                CHILDREN IN FAMILY GROUP ({groupChildren.length})
              </h3>
              <p className="text-[11px] text-muted-custom mt-0.5">
                All children below share the same family billing account, centre, parent details, and split the first package.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setGroupAutoSplit(true);
                setGroupChildren(prev => [...prev, makeBlankChild(prev.length)]);
              }}
              className="bg-forest hover:bg-forest/90 text-white text-xs font-bold px-3 py-1.5 rounded-lg transition-all cursor-pointer"
            >
              + Add Child
            </button>
          </div>

          <div className="flex flex-col gap-1.5 max-w-xs">
            <label className="text-xs font-bold text-ink">Centre *</label>
            <select
              name="centre_id"
              value={formData.centre_id}
              onChange={handleChange}
              required
              className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
            >
              {visibleCentres.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>

          <div className="space-y-4">
            {groupChildren.map((child, idx) => {
              const childAvailableSlots = filterCleanSlots(child.coach_id || undefined);
              const updateChild = (patch: Partial<GroupChild>) => {
                setGroupChildren(prev => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
              };
              const toggleChildSlot = (slotId: string) => {
                updateChild({
                  slotIds: child.slotIds.includes(slotId)
                    ? child.slotIds.filter(id => id !== slotId)
                    : [...child.slotIds, slotId]
                });
              };

              return (
                <div key={child.uid} className="bg-canvas/40 border border-line rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-line pb-2.5">
                    <div className="flex items-center gap-2.5">
                      <span className="bg-forest text-white text-[10px] font-bold px-2 py-0.5 rounded-full">
                        Child {idx + 1}
                      </span>
                      <span className="text-xs font-mono text-muted-custom">
                        ID: {baseAutoPrefix}-{baseAutoNum + idx} (auto)
                      </span>
                    </div>
                    {groupChildren.length > 2 && (
                      <button
                        type="button"
                        onClick={() => setGroupChildren(prev => prev.filter((_, i) => i !== idx))}
                        className="text-xs font-bold text-red-600 hover:text-red-800 cursor-pointer"
                      >
                        Remove Child
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-bold text-ink">Full name *</label>
                      <input
                        type="text"
                        value={child.name}
                        onChange={e => updateChild({ name: e.target.value })}
                        required
                        placeholder={`Child ${idx + 1} full name`}
                        className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-bold text-ink">Date of birth *</label>
                      <div className="grid grid-cols-3 gap-1.5">
                        <select
                          value={child.dobYear}
                          onChange={e => updateChild({ dobYear: e.target.value })}
                          required
                          className="bg-white border border-line rounded-lg px-1.5 py-2 text-xs text-ink outline-none"
                        >
                          <option value="">Year</option>
                          {years.map(y => <option key={y} value={y}>{y}</option>)}
                        </select>
                        <select
                          value={child.dobMonth}
                          onChange={e => updateChild({ dobMonth: e.target.value })}
                          required
                          className="bg-white border border-line rounded-lg px-1.5 py-2 text-xs text-ink outline-none"
                        >
                          <option value="">Month</option>
                          {months.map(m => <option key={m} value={m}>{m}</option>)}
                        </select>
                        <select
                          value={child.dobDay}
                          onChange={e => updateChild({ dobDay: e.target.value })}
                          required
                          className="bg-white border border-line rounded-lg px-1.5 py-2 text-xs text-ink outline-none"
                        >
                          <option value="">Day</option>
                          {days.map(d => <option key={d} value={d}>{d}</option>)}
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-bold text-ink">Gender</label>
                      <select
                        value={child.gender}
                        onChange={e => updateChild({ gender: e.target.value })}
                        className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
                      >
                        <option value="Boy">Boy</option>
                        <option value="Girl">Girl</option>
                      </select>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-bold text-ink">Assigned coach *</label>
                      <select
                        value={child.coach_id}
                        onChange={e => updateChild({ coach_id: e.target.value, slotIds: [] })}
                        required
                        className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
                      >
                        <option value="">Select...</option>
                        {filteredCoaches.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-bold text-ink">Performance Level *</label>
                      <select
                        value={child.level}
                        onChange={e => updateChild({ level: e.target.value })}
                        required
                        className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
                      >
                        <option value="">Select Level...</option>
                        <option value="Beginner 1">Beginner 1</option>
                        <option value="Beginner 2">Beginner 2</option>
                        <option value="Intermediate 1">Intermediate 1</option>
                        <option value="Intermediate 2">Intermediate 2</option>
                        <option value="Advanced">Advanced</option>
                        <option value="FIDE">FIDE</option>
                      </select>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-bold text-ink">Age Level (Category) *</label>
                      <select
                        value={child.category}
                        onChange={e => updateChild({ category: e.target.value })}
                        required
                        className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
                      >
                        <option value="">Select Category...</option>
                        <option value="Early Starts">Early Starts</option>
                        <option value="Intermediate">Intermediate</option>
                        <option value="Advanced">Advanced</option>
                      </select>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-bold text-ink">School</label>
                      <input
                        type="text"
                        value={child.school}
                        onChange={e => updateChild({ school: e.target.value })}
                        placeholder="e.g. GEMS Wellington"
                        className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-bold text-ink">FIDE ID (if any)</label>
                      <input
                        type="text"
                        value={child.fide_id}
                        onChange={e => updateChild({ fide_id: e.target.value })}
                        placeholder="Optional"
                        className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
                      />
                    </div>
                  </div>

                  {/* Per-Child Package Split Allocation */}
                  <div className="bg-amber-50/60 border border-amber-200 rounded-lg p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-bold text-ink">Allocated Classes *</label>
                      <input
                        type="number"
                        min="0"
                        value={child.classes}
                        onChange={e => {
                          setGroupAutoSplit(false);
                          updateChild({ classes: Math.max(0, parseInt(e.target.value, 10) || 0) });
                        }}
                        className="bg-white border border-line rounded-lg px-2.5 py-1.5 text-xs text-ink font-mono outline-none"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-bold text-ink">Allocated Bonus</label>
                      <input
                        type="number"
                        min="0"
                        value={child.bonus_classes}
                        onChange={e => {
                          setGroupAutoSplit(false);
                          updateChild({ bonus_classes: Math.max(0, parseInt(e.target.value, 10) || 0) });
                        }}
                        className="bg-white border border-line rounded-lg px-2.5 py-1.5 text-xs text-ink font-mono outline-none"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-bold text-ink">Allocated Amount (AED)</label>
                      <input
                        type="number"
                        min="0"
                        value={child.amount}
                        onChange={e => {
                          setGroupAutoSplit(false);
                          updateChild({ amount: Math.max(0, parseFloat(e.target.value) || 0) });
                        }}
                        className="bg-white border border-line rounded-lg px-2.5 py-1.5 text-xs text-ink font-mono outline-none"
                      />
                    </div>
                  </div>

                  {/* Per-Child Weekly Slots */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold text-ink">Weekly Class Slots for Child {idx + 1}</label>
                    {childAvailableSlots.length === 0 ? (
                      <p className="text-[11px] italic text-muted-custom">
                        No slots available for this Centre / Coach yet.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                        {childAvailableSlots.map(slot => {
                          const slotCoach = coaches.find(c => c.id === slot.coach_id);
                          const isChecked = child.slotIds.includes(slot.id);
                          return (
                            <label
                              key={slot.id}
                              className={`flex items-start gap-2 p-2 rounded-lg border text-xs cursor-pointer select-none ${
                                isChecked ? 'bg-forest/5 border-forest' : 'bg-white border-line hover:bg-canvas'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleChildSlot(slot.id)}
                                className="rounded border-line text-forest focus:ring-forest mt-0.5"
                              />
                              <div>
                                <div className="font-bold text-ink">
                                  {slot.day} · <span className="font-mono text-[10px]">{slot.time.split('::')[0]}</span>
                                </div>
                                <div className="text-[10px] text-muted-custom">
                                  {slot.level} · {slotCoach ? slotCoach.name : 'Unknown'}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        )}

        {/* PARENT / GUARDIAN SECTION */}
        <div className="space-y-4">
          <h3 className="text-xs font-bold text-[#C4A249] tracking-wider uppercase border-b border-line pb-2">PARENT / GUARDIAN</h3>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Parent name *</label>
              <input 
                type="text" 
                name="parent_name" 
                value={formData.parent_name} 
                onChange={handleChange} 
                required 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Relationship</label>
              <select 
                name="relationship" 
                value={formData.relationship} 
                onChange={handleChange} 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              >
                <option value="Mother">Mother</option>
                <option value="Father">Father</option>
                <option value="Guardian">Guardian</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Mobile (WhatsApp) *</label>
              <input 
                type="text" 
                name="phone" 
                value={formData.phone} 
                onChange={handleChange} 
                required 
                placeholder="+971 5X XXX XXXX"
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              />
              <span className="text-[10px] text-muted-custom">Used for renewals, reminders and reports</span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Email</label>
              <input 
                type="email" 
                name="email" 
                value={formData.email} 
                onChange={handleChange} 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Sibling at the club?</label>
              <select 
                name="sibling" 
                value={formData.sibling} 
                onChange={(e) => {
                  handleChange(e);
                  if (e.target.value === 'No') {
                    setSelectedFamilyId('');
                    setSelectedSiblingName('');
                  }
                }} 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              >
                <option value="No">No</option>
                <option value="Yes">Yes</option>
              </select>
              <span className="text-[10px] text-muted-custom">Linked under the same parent/family.</span>
            </div>

            {formData.sibling === 'Yes' && (
              <div className="flex flex-col gap-2 p-3 bg-canvas border border-line rounded-lg mt-1 col-span-2">
                <label className="text-xs font-bold text-ink">Search Sibling / Parent Name or Email</label>
                <input
                  type="text"
                  placeholder="Type name or email to search..."
                  value={siblingSearchQuery}
                  onChange={(e) => {
                    setSiblingSearchQuery(e.target.value);
                    if (e.target.value.trim().length >= 2) {
                      const query = e.target.value.toLowerCase();
                      const matches = db.getStudents().filter(s => 
                        s.name.toLowerCase().includes(query) || 
                        (s.parent_name && s.parent_name.toLowerCase().includes(query))
                      );
                      // Deduplicate matches by family_id
                      const uniqueMatches: any[] = [];
                      const seenFamilies = new Set<string>();
                      matches.forEach(m => {
                        if (m.family_id && !seenFamilies.has(m.family_id)) {
                          seenFamilies.add(m.family_id);
                          uniqueMatches.push(m);
                        }
                      });
                      setSiblingSearchResults(uniqueMatches);
                    } else {
                      setSiblingSearchResults([]);
                    }
                  }}
                  className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
                />
                
                {siblingSearchResults.length > 0 && (
                  <div className="border border-line rounded-lg bg-white max-h-32 overflow-y-auto divide-y divide-line">
                    {siblingSearchResults.map(s => (
                      <div
                        key={s.id}
                        onClick={() => {
                          setSelectedFamilyId(s.family_id || '');
                          setSelectedSiblingName(`${s.parent_name || '—'} (Sibling: ${s.name})`);
                          setSiblingSearchQuery('');
                          setSiblingSearchResults([]);
                          
                          // Pre-fill parent's details from sibling
                          const families = db.get<any>('families') || [];
                          const matchedFamily = families.find((f: any) => f.id === s.family_id);
                          
                          setFormData(prev => ({
                            ...prev,
                            parent_name: s.parent_name || prev.parent_name,
                            phone: matchedFamily?.phone || prev.phone || '',
                            email: matchedFamily?.email || prev.email || '',
                          }));
                        }}
                        className="p-2 text-xs hover:bg-canvas cursor-pointer text-ink font-medium"
                      >
                        {s.name} (Parent: {s.parent_name || '—'})
                      </div>
                    ))}
                  </div>
                )}

                {selectedFamilyId && (
                  <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg p-2 text-xs font-semibold">
                    <span>Linked to: {selectedSiblingName}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFamilyId('');
                        setSelectedSiblingName('');
                      }}
                      className="text-red-600 hover:text-red-800 font-bold"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Emergency contact</label>
              <input 
                type="text" 
                name="emergency_contact" 
                value={formData.emergency_contact} 
                onChange={handleChange} 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              />
            </div>
          </div>
        </div>

        {/* FIRST PACKAGE SECTION */}
        <div className="space-y-4">
          <h3 className="text-xs font-bold text-[#C4A249] tracking-wider uppercase border-b border-line pb-2">FIRST PACKAGE</h3>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Package size (No. of classes) *</label>
              <input 
                type="number" 
                name="package_size" 
                value={formData.package_size} 
                onChange={handleChange} 
                required 
                min="1"
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none font-mono"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Bonus classes</label>
              <input 
                type="number" 
                name="bonus_classes" 
                value={formData.bonus_classes} 
                onChange={handleChange} 
                min="0"
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none font-mono"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Rate per class (AED) *</label>
              <input 
                type="number" 
                name="rate_per_class" 
                value={formData.rate_per_class} 
                onChange={handleChange} 
                required 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none font-mono"
              />
              <span className="text-[10px] text-muted-custom">Median: Bay 100 - JLT 90</span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Start date</label>
              <input 
                type="date" 
                name="start_date" 
                value={formData.start_date} 
                onChange={handleChange} 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              />
            </div>

            {enrollmentMode === 'group' && (
              <>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-ink">Group / Sibling Discount (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={groupDiscountPct}
                    onChange={e => setGroupDiscountPct(e.target.value)}
                    className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none font-mono"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-ink">Expiry date (Optional)</label>
                  <input
                    type="date"
                    value={groupExpiryDate}
                    onChange={e => setGroupExpiryDate(e.target.value)}
                    className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
                  />
                </div>
              </>
            )}

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Acquisition source</label>
              <select 
                name="acquisition_source" 
                value={formData.acquisition_source} 
                onChange={handleChange} 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              >
                <option value="Instagram">Instagram</option>
                <option value="Google">Google</option>
                <option value="Referral">Referral</option>
                <option value="Word of Mouth">Word of Mouth</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Payment method *</label>
              <select 
                name="payment_method" 
                value={formData.payment_method} 
                onChange={handleChange} 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              >
                <option value="cash">Cash</option>
                <option value="bank transfer">Bank transfer</option>
                <option value="online">Online</option>
                <option value="center(POS)">Center(POS)</option>
                <option value="tabby">Tabby</option>
                <option value="others">Others</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Payment Status *</label>
              <select 
                name="payment_status" 
                value={formData.payment_status || 'paid'} 
                onChange={handleChange} 
                className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none"
              >
                <option value="paid">Paid</option>
                <option value="unpaid">Unpaid</option>
              </select>
            </div>

            {formData.payment_method === 'others' && (
              <div className="flex flex-col gap-1.5 md:col-span-2">
                <label className="text-xs font-bold text-ink">Payment method remarks</label>
                <textarea 
                  name="payment_remarks" 
                  value={formData.payment_remarks} 
                  onChange={handleChange} 
                  rows={2}
                  placeholder="Enter remarks for payment method..."
                  className="bg-white border border-line rounded-lg px-3 py-2 text-xs text-ink outline-none w-full"
                />
              </div>
            )}
          </div>

          {/* Package Calculation banner */}
          <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 border-l-4 border-l-[#C4A249] text-xs font-semibold text-ink/90 flex flex-wrap items-center justify-between gap-2">
            <span>{packageDetails.text}</span>
            {enrollmentMode === 'group' && (
              <div className="flex items-center gap-3">
                <span className={`font-mono ${groupAllocatedClasses === groupTargetClasses ? 'text-emerald-700' : 'text-red-600'}`}>
                  Split: {groupAllocatedClasses}/{groupTargetClasses} cls
                  {groupTargetBonus > 0 ? ` (+${groupAllocatedBonus}/${groupTargetBonus} bonus)` : ''} · AED {groupAllocatedAmount.toLocaleString()}/{packageDetails.total.toLocaleString()}
                </span>
                {!groupAutoSplit && (
                  <button
                    type="button"
                    onClick={() => {
                      setGroupAutoSplit(true);
                      setGroupChildren(prev => applyEvenSplit(prev));
                    }}
                    className="bg-white border border-line hover:bg-canvas text-ink px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer"
                  >
                    Re-split evenly
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* DOCUMENTS & CONSENT SECTION */}
        <div className="space-y-6">
          <h3 className="text-xs font-bold text-[#C4A249] tracking-wider uppercase border-b border-line pb-2">DOCUMENTS & CONSENT</h3>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            
            {/* Registration Form File Upload */}
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Registration form</label>
              <input 
                type="file" 
                onChange={e => handleFileUpload(e, 'reg_form')}
                className="hidden" 
                id="reg-form-file-input"
              />
              <div 
                onClick={() => document.getElementById('reg-form-file-input')?.click()}
                className="border border-dashed border-line hover:bg-canvas rounded-lg p-5 flex flex-col items-center justify-center text-xs text-muted-custom cursor-pointer transition-all"
              >
                {uploadProgress['reg_form'] ? (
                  <span className="text-forest animate-pulse font-semibold">Uploading to Cloudinary...</span>
                ) : regFormUrl ? (
                  <div className="flex flex-col items-center gap-1.5 text-center">
                    <span className="text-forest font-bold">✓ Uploaded Registration Form</span>
                    <a href={regFormUrl} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="text-[10px] text-muted-custom hover:underline font-mono truncate max-w-xs">{regFormUrl}</a>
                  </div>
                ) : (
                  <span>⤒ Drop file or <b className="text-forest hover:underline">browse</b></span>
                )}
              </div>
            </div>

            {/* Student Photo File Upload */}
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Student photo</label>
              <input 
                type="file" 
                accept="image/*"
                onChange={e => handleFileUpload(e, 'photo')}
                className="hidden" 
                id="student-photo-file-input"
              />
              <div 
                onClick={() => document.getElementById('student-photo-file-input')?.click()}
                className="border border-dashed border-line hover:bg-canvas rounded-lg p-5 flex flex-col items-center justify-center text-xs text-muted-custom cursor-pointer transition-all"
              >
                {uploadProgress['photo'] ? (
                  <span className="text-forest animate-pulse font-semibold">Uploading to Cloudinary...</span>
                ) : photoUrl ? (
                  <div className="flex flex-col items-center gap-1.5 text-center">
                    <img src={photoUrl} alt="" className="w-10 h-10 object-cover rounded-full border border-line" />
                    <span className="text-forest font-bold">✓ Uploaded Photo</span>
                    <a href={photoUrl} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="text-[10px] text-muted-custom hover:underline font-mono truncate max-w-xs">{photoUrl}</a>
                  </div>
                ) : (
                  <span>⤒ Drop file or <b className="text-forest hover:underline">browse</b></span>
                )}
              </div>
            </div>

            {/* Emirates ID File Upload */}
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">Emirates ID / passport</label>
              <input 
                type="file" 
                onChange={e => handleFileUpload(e, 'emirates_id')}
                className="hidden" 
                id="emirates-id-file-input"
              />
              <div 
                onClick={() => document.getElementById('emirates-id-file-input')?.click()}
                className="border border-dashed border-line hover:bg-canvas rounded-lg p-5 flex flex-col items-center justify-center text-xs text-muted-custom cursor-pointer transition-all"
              >
                {uploadProgress['emirates_id'] ? (
                  <span className="text-forest animate-pulse font-semibold">Uploading to Cloudinary...</span>
                ) : emiratesIdUrl ? (
                  <div className="flex flex-col items-center gap-1.5 text-center">
                    <span className="text-forest font-bold">✓ Uploaded Emirates ID / Passport</span>
                    <a href={emiratesIdUrl} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="text-[10px] text-muted-custom hover:underline font-mono truncate max-w-xs">{emiratesIdUrl}</a>
                  </div>
                ) : (
                  <span>⤒ Drop file or <b className="text-forest hover:underline">browse</b></span>
                )}
              </div>
            </div>

            {/* FIDE ID input */}
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">FIDE ID (if any)</label>
              <input 
                type="text" 
                name="fide_id" 
                value={formData.fide_id} 
                onChange={handleChange} 
                placeholder="e.g. 366108825"
                className="bg-white border border-line rounded-lg px-3 py-2.5 text-xs text-ink outline-none"
              />
            </div>
          </div>

          {/* Consent Checkboxes */}
          <div className="flex flex-col gap-3 pt-2 text-xs">
            <label className="flex items-center gap-2.5 cursor-pointer text-ink font-medium">
              <input 
                type="checkbox" 
                name="consent_ops" 
                checked={formData.consent_ops} 
                onChange={handleChange} 
                className="rounded border-line text-forest focus:ring-forest"
              />
              Operational messages (attendance, renewals, reports)
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer text-ink font-medium">
              <input 
                type="checkbox" 
                name="consent_mktg" 
                checked={formData.consent_mktg} 
                onChange={handleChange} 
                className="rounded border-line text-forest focus:ring-forest"
              />
              Marketing messages
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer text-ink font-medium">
              <input 
                type="checkbox" 
                name="consent_media" 
                checked={formData.consent_media} 
                onChange={handleChange} 
                className="rounded border-line text-forest focus:ring-forest"
              />
              Photo / media consent
            </label>
          </div>
        </div>

        {/* Form Action Row */}
        <div className="flex justify-end gap-3 pt-4 border-t border-line">
          <button 
            type="button" 
            onClick={() => setFormData(prev => ({ ...prev, name: '' }))}
            className="bg-white border border-line hover:bg-canvas text-ink font-semibold text-xs px-5 py-2.5 rounded-lg transition-all"
          >
            Cancel
          </button>
          
          <button 
            type="submit" 
            disabled={isSubmitting} 
            className="bg-forest hover:bg-forest/90 text-white font-semibold text-xs px-5 py-2.5 rounded-lg shadow transition-all"
          >
            {isSubmitting
              ? 'Registering...'
              : enrollmentMode === 'group'
                ? `Register Family Group (${groupChildren.length} students)`
                : 'Register student'}
          </button>
        </div>

      </form>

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
                  {filteredCoaches.map(c => (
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
