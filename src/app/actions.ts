"use server";

import prisma from '../lib/prisma';
import bcrypt from 'bcrypt';
import { getServerSession } from "next-auth/next";
import { authOptions } from "../lib/auth";
import { unstable_noStore as noStore } from 'next/cache';
import { cookies } from 'next/headers';
import { getDubaiDateString, getDubaiDbDate, getDubaiDaysDiff } from '../lib/date';

async function verifySession() {
  try {
    const cookieStore = await cookies();
    const cookieUserId = cookieStore.get('mmos_active_user_id')?.value;
    if (cookieUserId) {
      const user = await prisma.user.findUnique({
        where: { id: cookieUserId }
      });
      if (user) {
        return {
          user: {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            centre_id: user.centre_id
          }
        } as any;
      }
    }
  } catch (err) {
    console.warn("Could not read mmos_active_user_id from cookies:", err);
  }

  let session = null;
  try {
    session = await getServerSession(authOptions);
  } catch (err) {
    console.warn("Could not retrieve session via next-auth:", err);
  }

  if (!session || !session.user) {
    if (process.env.NODE_ENV === 'development') {
      const defaultUser = await prisma.user.findFirst({
        where: { role: 'owner' }
      });
      if (defaultUser) {
        return {
          user: {
            id: defaultUser.id,
            name: defaultUser.name,
            email: defaultUser.email,
            role: defaultUser.role,
            centre_id: defaultUser.centre_id
          }
        } as any;
      }
    }
    throw new Error("Unauthorized: No session found");
  }
  return session;
}

export async function logAuditDB(actorId: string | null, action: string, entity: string, before: any = null, after: any = null) {
  try {
    await prisma.auditLog.create({
      data: {
        actor_id: actorId,
        action,
        entity,
        before: before ? JSON.parse(JSON.stringify(before)) : null,
        after: after ? JSON.parse(JSON.stringify(after)) : null,
        at: new Date()
      }
    });
  } catch (err) {
    console.warn("Failed to record DB audit log:", err);
  }
}

function generateRandomPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$";
  let pass = "";
  for (let i = 0; i < 10; i++) {
    pass += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return pass;
}

export async function registerUser(data: any) {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }
  const rawPassword = data.password || generateRandomPassword();
  const hashedPassword = await bcrypt.hash(rawPassword, 10);
  const user = await prisma.user.create({
    data: {
      email: data.email,
      password: hashedPassword,
      name: data.name,
      role: data.role,
      centre_id: data.role === 'owner' ? null : data.centre_id,
    }
  });
  return { ...user, generatedPassword: rawPassword };
}

export async function updateUserCredentialsDB(userId: string, data: { name?: string; email?: string; password?: string; role?: string }) {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }
  const updateData: any = {};
  if (data.name) updateData.name = data.name;
  if (data.email) updateData.email = data.email;
  if (data.role) updateData.role = data.role;
  if (data.password && data.password.trim().length > 0) {
    updateData.password = await bcrypt.hash(data.password.trim(), 10);
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: updateData
  });
  await logAuditDB(session.user.id, 'UPDATE_USER_CREDENTIALS', 'users', { id: userId }, { name: updated.name, email: updated.email, role: updated.role });
  return updated;
}

// -------------------------------------------------------------
// Centres & Coaches
// -------------------------------------------------------------

export async function addCoachDB(name: string, centreId: string, centreIds: string[] = []) {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }
  const rawPassword = generateRandomPassword();
  const hashedPassword = await bcrypt.hash(rawPassword, 10);
  const email = `${name.toLowerCase().replace(/\s+/g, '.')}@mastermoves.ae`;

  // Create a user account for the coach first
  const user = await prisma.user.create({
    data: {
      name,
      email,
      password: hashedPassword,
      role: 'coach',
      centre_id: centreId || null,
    }
  });
  // Then create coach record
  const coach = await prisma.coach.create({
    data: {
      user_id: user.id,
      centre_id: centreId || null,
      centre_ids: centreIds,
      active: true,
    }
  });

  await logAuditDB(session.user.id, 'ADD_COACH', 'coaches', null, { id: coach.id, name, email });
  return { ...coach, email, generatedPassword: rawPassword };
}

export async function updateCoachDB(coachId: string, name: string, centreId: string, centreIds: string[] = []) {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }
  const coach = await prisma.coach.findUnique({ where: { id: coachId }, include: { user: true } });
  if (coach?.user_id) {
    await prisma.user.update({ where: { id: coach.user_id }, data: { name, centre_id: centreId || null } });
  }
  const updated = await prisma.coach.update({
    where: { id: coachId },
    data: {
      centre_id: centreId || null,
      centre_ids: centreIds
    }
  });
  await logAuditDB(session.user.id, 'UPDATE_COACH', 'coaches', { id: coachId }, { name, centreId, centreIds });
  return updated;
}

export async function reassignCoachDB(fromCoachId: string, toCoachId: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }
  // Move all students from one coach to another
  const res = await prisma.student.updateMany({
    where: { coach_id: fromCoachId },
    data: { coach_id: toCoachId || null }
  });
  await logAuditDB(session.user.id, 'REASSIGN_COACH_STUDENTS', 'students', { fromCoachId }, { toCoachId });
  return res;
}

export async function deleteCoachDB(coachId: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }
  const coach = await prisma.coach.findUnique({ where: { id: coachId }, include: { user: true } });
  if (!coach) return null;

  await prisma.pendingDeletion.create({
    data: {
      entityType: 'coach',
      entityId: coachId,
      entityName: coach.title || coach.user?.name || 'Coach',
      entityData: JSON.stringify({ coach }),
      deletedBy: session.user.name || 'Staff'
    }
  });

  const res = await prisma.coach.update({
    where: { id: coachId },
    data: { active: false }
  });
  await logAuditDB(session.user.id, 'DELETE_COACH', 'coaches', { id: coachId }, { active: false });
  return res;
}

export async function saveCentreDB(data: { name: string; status: string }) {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }
  const res = await prisma.centre.create({
    data: { name: data.name, status: data.status }
  });
  await logAuditDB(session.user.id, 'CREATE_CENTRE', 'centres', null, data);
  return res;
}

export async function updateCentreStatusDB(centreId: string, status: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }
  const res = await prisma.centre.update({
    where: { id: centreId },
    data: { status }
  });
  await logAuditDB(session.user.id, 'UPDATE_CENTRE_STATUS', 'centres', { id: centreId }, { status });
  return res;
}

export async function deleteCentreDB(centreId: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }
  const res = await prisma.centre.update({
    where: { id: centreId },
    data: { status: 'inactive' }
  });
  await logAuditDB(session.user.id, 'DELETE_CENTRE', 'centres', { id: centreId }, { status: 'inactive' });
  return res;
}


// -------------------------------------------------------------
// Module 3 & 4: Scheduling and Progress
// -------------------------------------------------------------

function parseTimeRange(timeStr: string): { start: number; end: number } {
  let clean = timeStr.replace(/\s+/g, '');
  
  let startStr = '';
  let endStr = '';
  
  if (clean.includes('::')) {
    const parts = clean.split('::');
    startStr = parts[0] || '00:00';
    endStr = parts[1];
  } else if (clean.includes('-')) {
    const parts = clean.split('-');
    startStr = parts[0] || '00:00';
    endStr = parts[1];
  } else {
    startStr = clean;
  }
  
  const startMatch = startStr.match(/^(\d{1,2}):(\d{2})/);
  if (!startMatch) {
    return { start: 0, end: 0 };
  }
  const startH = parseInt(startMatch[1], 10);
  const startM = parseInt(startMatch[2], 10);
  const startMin = startH * 60 + startM;
  
  let endMin = startMin + 60; // default to 1 hour
  
  if (endStr) {
    const endMatch = endStr.match(/^(\d{1,2}):(\d{2})/);
    if (endMatch) {
      const endH = parseInt(endMatch[1], 10);
      const endM = parseInt(endMatch[2], 10);
      endMin = endH * 60 + endM;
    } else {
      const hr = parseInt(endStr, 10);
      if (!isNaN(hr)) {
        if (hr > startH && hr <= 24) {
          endMin = hr * 60;
        } else if (hr >= 1 && hr <= 5) {
          endMin = startMin + hr * 60;
        }
      }
    }
  }
  
  if (endMin <= startMin) {
    endMin = startMin + 60;
  }
  
  return { start: startMin, end: endMin };
}

function rangesOverlap(r1: { start: number; end: number }, r2: { start: number; end: number }): boolean {
  return r1.start < r2.end && r2.start < r1.end;
}

export async function createScheduleSlot(centreId: string, coachId: string, day: string, time: string, level: string, capacity: number = 10, isSummerCamp: boolean = false, explicitId?: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'coach' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }
  if (session.user.role === 'coach') {
    const coachRecord = await prisma.coach.findFirst({ where: { user_id: session.user.id } });
    if (!coachRecord || coachRecord.id !== coachId) {
      throw new Error("Unauthorized");
    }
  }

  // Check for conflict: coach cannot have overlapping classes on the same day
  const cleanId = explicitId ? (explicitId.startsWith('slot-') ? explicitId.replace('slot-', '') : explicitId) : undefined;
  const existingSlots = await prisma.scheduleSlot.findMany({
    where: {
      coach_id: coachId,
      day: day,
      id: cleanId ? { not: cleanId } : undefined
    }
  });

  const newRange = parseTimeRange(time);
  for (const slot of existingSlots) {
    const range = parseTimeRange(slot.time);
    if (rangesOverlap(newRange, range)) {
      throw new Error(`Conflict: Coach already has a scheduled class on ${day} at ${slot.time.replace('::', '-')}`);
    }
  }

  const data: any = {
    centre_id: centreId,
    coach_id: coachId,
    day,
    time,
    level,
    capacity,
    is_summer_camp: isSummerCamp
  };
  
  if (explicitId) {
    data.id = cleanId;
  }

  return await prisma.scheduleSlot.create({
    data
  });
}

export async function toggleSummerCampSlot(slotId: string, isSummerCamp: boolean, newTime?: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'coach' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }
  const cleanSlotId = slotId.startsWith('slot-') ? slotId.replace('slot-', '') : slotId;
  const data: any = { is_summer_camp: isSummerCamp };
  if (newTime) {
    data.time = newTime;
  }
  return await prisma.scheduleSlot.update({
    where: { id: cleanSlotId },
    data
  });
}

export async function enrollStudent(studentId: string, slotId: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk' && session.user.role !== 'coach') {
    throw new Error("Unauthorized");
  }

  // Ensure slotId is a clean UUID
  const cleanSlotId = slotId.startsWith('slot-') ? slotId.replace('slot-', '') : slotId;

  // Check if enrollment already exists to prevent duplicate key errors
  const existing = await prisma.enrollment.findFirst({
    where: {
      student_id: studentId,
      slot_id: cleanSlotId
    }
  });
  if (existing) {
    return { success: true, id: existing.id };
  }

  const created = await prisma.enrollment.create({
    data: {
      student_id: studentId,
      slot_id: cleanSlotId
    }
  });
  await generateSessionsForEnrollment(studentId, cleanSlotId).catch(err => 
    console.warn("Failed to generate class sessions:", err)
  );
  return { success: true, id: created.id };
}

export async function unenrollStudent(studentId: string, slotId: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk' && session.user.role !== 'coach') {
    throw new Error("Unauthorized");
  }

  // Ensure slotId is a clean UUID
  const cleanSlotId = slotId.startsWith('slot-') ? slotId.replace('slot-', '') : slotId;
  await prisma.enrollment.deleteMany({
    where: {
      student_id: studentId,
      slot_id: cleanSlotId
    }
  });
  const today = new Date();
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  await prisma.classSession.updateMany({
    where: {
      student_id: studentId,
      slot_id: cleanSlotId,
      status: 'scheduled',
      scheduled_date: { gte: todayMidnight }
    },
    data: {
      status: 'cancelled',
      note: 'Student unenrolled'
    }
  }).catch(err => console.warn("Failed to cancel future class sessions:", err));
  return { success: true };
}

export async function logProgress(studentId: string, coachId: string, focusArea: string, evaluation: number, notes: string, dateStr?: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'coach') {
    throw new Error("Unauthorized");
  }
  if (session.user.role === 'coach') {
    const coachRecord = await prisma.coach.findFirst({ where: { user_id: session.user.id } });
    if (!coachRecord || coachRecord.id !== coachId) {
      throw new Error("Unauthorized");
    }
  }
  return await prisma.progressLog.create({
    data: {
      student_id: studentId,
      coach_id: coachId,
      focus_area: focusArea,
      evaluation,
      notes,
      date: dateStr ? new Date(dateStr) : new Date()
    }
  });
}


export async function syncDatabaseToClient() {
  noStore();
  const session = await verifySession();
  const role = session.user.role;
  const userCentreId = session.user.centre_id;

  // Database Self-Healing Migration for Student Custom IDs
  try {
    const allSts = await prisma.student.findMany({
      include: { centre: true }
    });

    const usedIds = new Set<string>();
    const studentsToUpdate = [];

    // First pass: collect all existing non-colliding custom IDs from flags
    for (const s of allSts) {
      const flags = typeof s.flags === 'object' && s.flags ? (s.flags as any) : {};
      if (flags.custom_student_id) {
        usedIds.add(flags.custom_student_id);
      }
    }

    // Second pass: assign custom IDs to students who don't have them, or resolve duplicates
    for (const s of allSts) {
      const flags = typeof s.flags === 'object' && s.flags ? { ...(s.flags as any) } : {};
      let idToAssign = flags.custom_student_id;
      
      const prefix = (s.centre?.name || 'BAY').slice(0, 3).toUpperCase();
      let hasChange = false;

      // If missing, or if it is a duplicate ID assigned to more than 1 student in database
      const isDuplicate = idToAssign && [...allSts].filter(st => {
        const otherFlags = typeof st.flags === 'object' && st.flags ? (st.flags as any) : {};
        return otherFlags.custom_student_id === idToAssign;
      }).length > 1;

      if (!idToAssign || isDuplicate) {
        // Fallback to fide_id if it's a real FIDE rating ID and not MM-xxxx
        if (s.fide_id && !s.fide_id.startsWith('MM-')) {
          idToAssign = s.fide_id;
        } else {
          // If it was a duplicate, remove it from usedIds so we can generate a new one
          if (idToAssign) usedIds.delete(idToAssign);
          const numPart = s.id.replace(/\D/g, '').slice(0, 3) || '000';
          let candidate = `${prefix}-${numPart}`;
          
          // Resolve collisions immediately
          if (usedIds.has(candidate)) {
            let num = parseInt(numPart, 10) || 100;
            while (usedIds.has(`${prefix}-${num}`)) {
              num++;
            }
            candidate = `${prefix}-${num}`;
          }
          idToAssign = candidate;
        }
        
        flags.custom_student_id = idToAssign;
        usedIds.add(idToAssign);
        hasChange = true;
      }

      if (hasChange) {
        studentsToUpdate.push({ id: s.id, flags });
      }
    }

    // Save updates to database
    if (studentsToUpdate.length > 0) {
      await Promise.all(
        studentsToUpdate.map(item =>
          prisma.student.update({
            where: { id: item.id },
            data: { flags: item.flags }
          })
        )
      );
    }
  } catch (migErr) {
    console.error("Custom ID self-healing migration failed:", migErr);
  }

  // Database Self-Healing Migration for Package Numbers (only assign when missing)
  try {
    const allStudents = await prisma.student.findMany({
      include: { packages: true }
    });
    const pkgsToUpdate = [];
    for (const s of allStudents) {
      const hasMissingPkgNo = s.packages.some(p => p.package_number === null || p.package_number === undefined);
      if (!hasMissingPkgNo) continue;

      const sorted = [...s.packages].sort((a, b) => {
        if (a.package_number != null && b.package_number != null) {
          return a.package_number - b.package_number;
        }
        if (a.package_number != null) return -1;
        if (b.package_number != null) return 1;
        const dateA = a.start_date ? new Date(a.start_date).getTime() : Number.MAX_SAFE_INTEGER;
        const dateB = b.start_date ? new Date(b.start_date).getTime() : Number.MAX_SAFE_INTEGER;
        if (dateA !== dateB) return dateA - dateB;
        return a.id.localeCompare(b.id);
      });
      
      for (let i = 0; i < sorted.length; i++) {
        const expectedNo = i + 1;
        if (sorted[i].package_number !== expectedNo) {
          pkgsToUpdate.push({ id: sorted[i].id, package_number: expectedNo });
        }
      }
    }
    if (pkgsToUpdate.length > 0) {
      await Promise.all(
        pkgsToUpdate.map(item =>
          prisma.package.update({
            where: { id: item.id },
            data: { package_number: item.package_number }
          })
        )
      );
    }
  } catch (pkgMigErr) {
    console.error("Package number self-healing migration failed:", pkgMigErr);
  }

  // Database Self-Healing Migration for Class Sessions (for existing enrollments)
  try {
    const [allEnrollments, existingPairs] = await Promise.all([
      prisma.enrollment.findMany({ select: { id: true, student_id: true, slot_id: true } }),
      prisma.classSession.findMany({
        select: { student_id: true, slot_id: true },
        distinct: ['student_id', 'slot_id']
      })
    ]);
    const hasSessionSet = new Set(existingPairs.map(p => `${p.student_id}|${p.slot_id}`));
    const missing = allEnrollments.filter(en => !hasSessionSet.has(`${en.student_id}|${en.slot_id}`));
    if (missing.length > 0) {
      await Promise.all(
        missing.slice(0, 25).map(en =>
          generateSessionsForEnrollment(en.student_id, en.slot_id, 12).catch(err =>
            console.warn("Failed backfill for enrollment:", en.id, err)
          )
        )
      );
    }
  } catch (sessMigErr) {
    console.error("ClassSession self-healing backfill failed:", sessMigErr);
  }

  if (role === 'owner') {
    const [
      centres,
      users,
      coachesRaw,
      families,
      students,
      tiers,
      packages,
      scheduleSlots,
      attendance,
      invoices,
      enquiries,
      enrollments,
      progressLogsRaw,
      notifications,
      tournamentReports,
      classSessions,
      auditLogsRaw
    ] = await Promise.all([
      prisma.centre.findMany(),
      prisma.user.findMany(),
      prisma.coach.findMany({ include: { user: true } }),
      prisma.family.findMany(),
      prisma.student.findMany(),
      prisma.tier.findMany(),
      prisma.package.findMany(),
      prisma.scheduleSlot.findMany(),
      prisma.attendance.findMany(),
      prisma.invoice.findMany(),
      prisma.enquiry.findMany(),
      prisma.enrollment.findMany(),
      prisma.progressLog.findMany(),
      prisma.notification.findMany(),
      prisma.tournamentReport.findMany(),
      prisma.classSession.findMany(),
      prisma.auditLog.findMany({
        orderBy: { at: 'desc' },
        take: 200,
        include: { actor: true }
      })
    ]);

    const coaches = coachesRaw.map(c => ({
      ...c,
      name: c.user?.name || 'Unassigned',
    }));

    const auditLogs = auditLogsRaw.map(l => ({
      id: l.id,
      actor: l.actor?.name || l.actor_id || 'System',
      action: l.action || 'activity',
      entity: l.entity || 'general',
      before: l.before,
      after: l.after,
      at: l.at ? l.at.toISOString() : new Date().toISOString()
    }));

    const progressLogs = progressLogsRaw.map(l => ({
      id: l.id,
      student_id: l.student_id,
      coach_id: l.coach_id,
      date: l.date ? l.date.toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
      topic: l.focus_area || '',
      mastery: (l.evaluation ?? 0) >= 5 ? 'Mastered' : (l.evaluation ?? 0) >= 4 ? 'Practising' : 'Learning',
      skills: l.skills || { openings: 3, tactics: 3, endgames: 3, strategy: 3, focus: 3 },
      note: l.notes || ''
    }));

    return JSON.parse(JSON.stringify({
      centres,
      users,
      coaches,
      families,
      students,
      tiers,
      packages,
      scheduleSlots,
      attendance,
      invoices,
      enquiries,
      enrollments,
      progressLogs,
      notifications,
      tournamentReports,
      classSessions,
      auditLogs
    }));
  }

  if (role === 'front_desk') {
    const [
      centres,
      users,
      coachesRaw,
      families,
      students,
      tiers,
      packages,
      scheduleSlots,
      attendance,
      invoices,
      enquiries,
      enrollments,
      progressLogsRaw,
      notifications,
      tournamentReports,
      classSessions
    ] = await Promise.all([
      prisma.centre.findMany(),
      prisma.user.findMany(),
      prisma.coach.findMany({ include: { user: true } }),
      prisma.family.findMany(),
      prisma.student.findMany(),
      prisma.tier.findMany(),
      prisma.package.findMany(),
      prisma.scheduleSlot.findMany(),
      prisma.attendance.findMany(),
      prisma.invoice.findMany(),
      prisma.enquiry.findMany(),
      prisma.enrollment.findMany(),
      prisma.progressLog.findMany(),
      prisma.notification.findMany(),
      prisma.tournamentReport.findMany(),
      prisma.classSession.findMany()
    ]);

    const coaches = coachesRaw.map(c => ({
      ...c,
      name: c.user?.name || 'Unassigned',
    }));

    const progressLogs = progressLogsRaw.map(l => ({
      id: l.id,
      student_id: l.student_id,
      coach_id: l.coach_id,
      date: l.date ? l.date.toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
      topic: l.focus_area || '',
      mastery: (l.evaluation ?? 0) >= 5 ? 'Mastered' : (l.evaluation ?? 0) >= 4 ? 'Practising' : 'Learning',
      skills: l.skills || { openings: 3, tactics: 3, endgames: 3, strategy: 3, focus: 3 },
      note: l.notes || ''
    }));

    return JSON.parse(JSON.stringify({
      centres,
      users,
      coaches,
      families,
      students,
      tiers,
      packages,
      scheduleSlots,
      attendance,
      invoices,
      enquiries,
      enrollments,
      progressLogs,
      notifications,
      tournamentReports,
      classSessions
    }));
  }

  if (role === 'coach') {
    const coachRecord = await prisma.coach.findFirst({
      where: { user_id: session.user.id }
    });

    if (!coachRecord) {
      return {
        centres: [], users: [], coaches: [], families: [], students: [],
        tiers: [], packages: [], scheduleSlots: [], attendance: [], invoices: [], enquiries: [], enrollments: [], progressLogs: []
      };
    }

    const primaryStudents = await prisma.student.findMany({
      where: { coach_id: coachRecord.id }
    });
    const primaryStudentIds = primaryStudents.map(s => s.id);

    const coachSlots = await prisma.scheduleSlot.findMany({
      where: { coach_id: coachRecord.id }
    });
    const coachSlotIds = coachSlots.map(s => s.id);

    const enrollmentsRaw = await prisma.enrollment.findMany({
      where: { slot_id: { in: coachSlotIds } }
    });
    const enrolledStudentIds = enrollmentsRaw.map(e => e.student_id);

    const allVisibleStudentIds = Array.from(new Set([...primaryStudentIds, ...enrolledStudentIds]));

    const students = await prisma.student.findMany({
      where: { id: { in: allVisibleStudentIds } }
    });
    const familyIds = students.map(s => s.family_id).filter(Boolean) as string[];

    const [
      centres,
      users,
      coachesRaw,
      families,
      tiers,
      packages,
      scheduleSlots,
      attendance,
      progressLogsRaw,
      notifications,
      tournamentReports,
      classSessions
    ] = await Promise.all([
      prisma.centre.findMany({ where: { status: 'active' } }),
      prisma.user.findMany({
        where: { id: session.user.id }
      }),
      prisma.coach.findMany({
        where: { id: coachRecord.id },
        include: { user: true }
      }),
      prisma.family.findMany({
        where: { id: { in: familyIds } }
      }),
      prisma.tier.findMany({ where: { active: true } }),
      prisma.package.findMany({
        where: { student_id: { in: allVisibleStudentIds } }
      }),
      prisma.scheduleSlot.findMany({
        where: { coach_id: coachRecord.id }
      }),
      prisma.attendance.findMany({
        where: { student_id: { in: allVisibleStudentIds } }
      }),
      prisma.progressLog.findMany({
        where: { coach_id: coachRecord.id }
      }),
      prisma.notification.findMany({
        where: { student_id: { in: allVisibleStudentIds } }
      }),
      prisma.tournamentReport.findMany({
        where: { student_id: { in: allVisibleStudentIds } }
      }),
      prisma.classSession.findMany({
        where: { student_id: { in: allVisibleStudentIds } }
      })
    ]);

    const invoices: any[] = [];
    const enquiries: any[] = [];
    const enrollments = enrollmentsRaw;

    const coaches = coachesRaw.map(c => ({
      ...c,
      name: c.user?.name || 'Unassigned',
    }));

    const progressLogs = progressLogsRaw.map(l => ({
      id: l.id,
      student_id: l.student_id,
      coach_id: l.coach_id,
      date: l.date ? getDubaiDateString(l.date) : getDubaiDateString(),
      topic: l.focus_area || '',
      mastery: (l.evaluation ?? 0) >= 5 ? 'Mastered' : (l.evaluation ?? 0) >= 4 ? 'Practising' : 'Learning',
      skills: l.skills || { openings: 3, tactics: 3, endgames: 3, strategy: 3, focus: 3 },
      note: l.notes || ''
    }));


    return JSON.parse(JSON.stringify({
      centres,
      users,
      coaches,
      families,
      students,
      tiers,
      packages,
      scheduleSlots,
      attendance,
      invoices,
      enquiries,
      enrollments,
      progressLogs,
      notifications,
      tournamentReports,
      classSessions
    }));
  }

  if (role === 'parent') {
    const family = await prisma.family.findFirst({
      where: { email: session.user.email || 'none' }
    });

    if (!family) {
      return {
        centres: [], users: [], coaches: [], families: [], students: [],
        tiers: [], packages: [], scheduleSlots: [], attendance: [], invoices: []
      };
    }

    const families = [family];
    const students = await prisma.student.findMany({
      where: { family_id: family.id }
    });
    const studentIds = students.map(s => s.id);
    const coachIds = students.map(s => s.coach_id).filter(Boolean) as string[];
    const centreIds = students.map(s => s.centre_id).filter(Boolean) as string[];

    const [
      centres,
      users,
      coachesRaw,
      tiers,
      packages,
      scheduleSlots,
      attendance,
      invoices,
      notifications,
      tournamentReports,
      classSessions
    ] = await Promise.all([
      prisma.centre.findMany({
        where: { id: { in: centreIds } }
      }),
      prisma.user.findMany({
        where: { id: session.user.id }
      }),
      prisma.coach.findMany({
        where: { id: { in: coachIds } },
        include: { user: true }
      }),
      prisma.tier.findMany({ where: { active: true } }),
      prisma.package.findMany({
        where: { student_id: { in: studentIds } }
      }),
      prisma.scheduleSlot.findMany({
        where: { centre_id: { in: centreIds } }
      }),
      prisma.attendance.findMany({
        where: { student_id: { in: studentIds } }
      }),
      prisma.invoice.findMany({
        where: { student_id: { in: studentIds } }
      }),
      prisma.notification.findMany({
        where: { student_id: { in: studentIds } }
      }),
      prisma.tournamentReport.findMany({
        where: { student_id: { in: studentIds } }
      }),
      prisma.classSession.findMany({
        where: { student_id: { in: studentIds } }
      })
    ]);

    const coaches = coachesRaw.map(c => ({
      ...c,
      name: c.user?.name || 'Unassigned',
    }));

    return JSON.parse(JSON.stringify({
      centres,
      users,
      coaches,
      families,
      students,
      tiers,
      packages,
      scheduleSlots,
      attendance,
      invoices,
      notifications,
      tournamentReports,
      classSessions
    }));
  }

  throw new Error("Unauthorized");
}


export async function saveEnquiryDB(data: {
  child: string;
  age?: string;
  parent: string;
  phone: string;
  source: string;
  stage: string;
  centre_id?: string;
  experience?: string;
  trial_date?: string;
  coach_id?: string;
  notes?: string;
}) {
  try {
    const session = await verifySession();
    if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
      return { success: false, error: "Unauthorized" };
    }
    if (session.user.role === 'front_desk' && session.user.centre_id) {
      if (data.centre_id && data.centre_id !== session.user.centre_id) {
        return { success: false, error: "Unauthorized" };
      }
    }

    // Validate UUID format for foreign keys to prevent db crash
    const isValidUUID = (id?: string) => {
      if (!id) return false;
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    };

    const finalCentreId = isValidUUID(data.centre_id) ? data.centre_id : null;
    const finalCoachId = isValidUUID(data.coach_id) ? data.coach_id : null;

    const enquiry = await prisma.enquiry.create({
      data: {
        child: data.child,
        age: data.age || null,
        parent: data.parent,
        phone: data.phone,
        source: data.source,
        stage: data.stage.toLowerCase().replace(' ', '_'),
        centre_id: finalCentreId,
        experience: data.experience || null,
        trial_date: data.trial_date ? new Date(data.trial_date) : null,
        coach_id: finalCoachId,
        notes: data.notes || null,
      }
    });
    return { success: true, data: enquiry };
  } catch (err: any) {
    console.error("Error saving enquiry:", err);
    return { success: false, error: err.message || String(err) };
  }
}

export async function updateEnquiryStageDB(id: string, stage: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }

  if (session.user.role === 'front_desk' && session.user.centre_id) {
    const enquiry = await prisma.enquiry.findUnique({ where: { id } });
    if (enquiry?.centre_id !== session.user.centre_id) {
      throw new Error("Unauthorized");
    }
  }

  return await prisma.enquiry.update({
    where: { id },
    data: { stage: stage.toLowerCase().replace(' ', '_') }
  });
}
function getAttendanceDeduction(status: string | null | undefined, duration?: number | null): number {
  if (!status) return 0;
  if (status === 'present' || status === 'absent' || status === 'makeup') {
    return duration !== null && duration !== undefined ? Math.max(0, duration) : 1;
  }
  return 0;
}

function sortPackagesForConsumption<T extends { id: string; package_number: number | null; start_date: Date | null; kind: string | null }>(pkgs: T[]): T[] {
  const kindOrder: Record<string, number> = { 'new': 1, 'settled': 2, 'renewal': 3, 'tournament': 4 };
  return [...pkgs].sort((a, b) => {
    const numA = a.package_number ?? 999999;
    const numB = b.package_number ?? 999999;
    if (numA !== numB) return numA - numB;
    const dateA = a.start_date ? new Date(a.start_date).getTime() : 0;
    const dateB = b.start_date ? new Date(b.start_date).getTime() : 0;
    if (dateA !== dateB) return dateA - dateB;
    const orderA = kindOrder[a.kind || ''] || 99;
    const orderB = kindOrder[b.kind || ''] || 99;
    if (orderA !== orderB) return orderA - orderB;
    return a.id.localeCompare(b.id);
  });
}

async function applyAttendanceDelta(studentId: string, delta: number, attendanceDate?: Date, actorId?: string | null) {
  if (delta === 0) return;

  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: { family: { include: { students: true } } }
  });
  if (!student) return;

  const studentIds = student.family ? student.family.students.map(s => s.id) : [studentId];
  const allPkgs = await prisma.package.findMany({
    where: {
      OR: [
        { student_id: studentId },
        { student_id: { in: studentIds }, is_family_shared: true }
      ],
      frozen: false
    }
  });

  const paidPkgs = sortPackagesForConsumption(
    allPkgs.filter(p => p.kind !== 'unbilled' && p.kind !== 'settled' && p.kind !== 'tournament')
  );
  const unbilledPkgs = sortPackagesForConsumption(
    allPkgs.filter(p => p.kind === 'unbilled' && p.student_id === studentId)
  );
  const effectiveDate = attendanceDate || new Date();

  if (delta > 0) {
    let remaining = delta;
    for (const p of paidPkgs) {
      if (remaining <= 0) break;
      if (p.classes_remaining <= 0) continue;

      const deduct = Math.min(p.classes_remaining, remaining);
      const newRem = p.classes_remaining - deduct;
      const newEnded = newRem === 0 ? (p.ended_at || effectiveDate) : null;
      await prisma.package.update({
        where: { id: p.id },
        data: {
          classes_remaining: newRem,
          first_class_date: p.first_class_date || effectiveDate,
          ended_at: newEnded
        }
      });
      await logAuditDB(
        actorId ?? null,
        'UPDATE_PACKAGE_BALANCE',
        'package',
        { package_id: p.id, student_id: p.student_id, package_number: p.package_number, kind: p.kind, classes_remaining: p.classes_remaining, ended_at: p.ended_at },
        { package_id: p.id, student_id: p.student_id, package_number: p.package_number, kind: p.kind, classes_remaining: newRem, ended_at: newEnded, delta: -deduct }
      );
      remaining -= deduct;
    }

    if (remaining > 0) {
      const existingUnbilled = unbilledPkgs[0];
      if (existingUnbilled) {
        const newRem = existingUnbilled.classes_remaining - remaining;
        await prisma.package.update({
          where: { id: existingUnbilled.id },
          data: { classes_remaining: newRem }
        });
        await logAuditDB(
          actorId ?? null,
          'UPDATE_PACKAGE_BALANCE',
          'package',
          { package_id: existingUnbilled.id, student_id: studentId, package_number: existingUnbilled.package_number, kind: 'unbilled', classes_remaining: existingUnbilled.classes_remaining },
          { package_id: existingUnbilled.id, student_id: studentId, package_number: existingUnbilled.package_number, kind: 'unbilled', classes_remaining: newRem, delta: -remaining }
        );
      } else {
        const maxPkg = await prisma.package.aggregate({
          where: { student_id: studentId },
          _max: { package_number: true }
        });
        const createdUnbilled = await prisma.package.create({
          data: {
            student_id: studentId,
            classes_total: 0,
            classes_remaining: -remaining,
            kind: 'unbilled',
            start_date: effectiveDate,
            first_class_date: effectiveDate,
            package_number: (maxPkg._max.package_number || 0) + 1
          }
        });
        await logAuditDB(
          actorId ?? null,
          'CREATE_UNBILLED_PACKAGE',
          'package',
          null,
          { package_id: createdUnbilled.id, student_id: studentId, package_number: createdUnbilled.package_number, kind: 'unbilled', classes_remaining: createdUnbilled.classes_remaining, delta: -remaining }
        );
      }
    }
  } else {
    let refund = Math.abs(delta);
    for (const up of unbilledPkgs) {
      if (refund <= 0) break;
      if (up.classes_remaining >= 0) continue;

      const owe = Math.abs(up.classes_remaining);
      const payBack = Math.min(owe, refund);
      const newRem = up.classes_remaining + payBack;
      await prisma.package.update({
        where: { id: up.id },
        data: { classes_remaining: newRem }
      });
      await logAuditDB(
        actorId ?? null,
        'UPDATE_PACKAGE_BALANCE',
        'package',
        { package_id: up.id, student_id: studentId, package_number: up.package_number, kind: 'unbilled', classes_remaining: up.classes_remaining },
        { package_id: up.id, student_id: studentId, package_number: up.package_number, kind: 'unbilled', classes_remaining: newRem, delta: +payBack }
      );
      refund -= payBack;
    }

    for (let i = paidPkgs.length - 1; i >= 0 && refund > 0; i--) {
      const p = paidPkgs[i];
      const maxCap = p.classes_total + (p.bonus_classes || 0);
      const room = Math.max(0, maxCap - p.classes_remaining);
      if (room <= 0) continue;

      const addBack = Math.min(room, refund);
      const newRem = p.classes_remaining + addBack;
      const newEnded = newRem > 0 ? null : p.ended_at;
      await prisma.package.update({
        where: { id: p.id },
        data: {
          classes_remaining: newRem,
          ended_at: newEnded
        }
      });
      await logAuditDB(
        actorId ?? null,
        'UPDATE_PACKAGE_BALANCE',
        'package',
        { package_id: p.id, student_id: p.student_id, package_number: p.package_number, kind: p.kind, classes_remaining: p.classes_remaining, ended_at: p.ended_at },
        { package_id: p.id, student_id: p.student_id, package_number: p.package_number, kind: p.kind, classes_remaining: newRem, ended_at: newEnded, delta: +addBack }
      );
      refund -= addBack;
    }
  }
}

export async function updateStudentFlags(studentId: string, pkgId?: string, updatedRemaining?: number, skipSiblings = false) {
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: { family: { include: { students: true } } }
  });
  if (!student) return;

  // Refresh student flags & last_attended from current package balances without overwriting historical package balances
  const updatedPkgs = await prisma.package.findMany({
    where: { student_id: studentId, frozen: false }
  });

  const activePaidPkgs = sortPackagesForConsumption(
    updatedPkgs.filter(p => p.kind !== 'unbilled' && p.kind !== 'settled' && p.kind !== 'tournament')
  );
  const totalRemaining = activePaidPkgs.reduce((sum, p) => sum + p.classes_remaining, 0);
  const unpaidClasses = updatedPkgs
    .filter(p => p.kind === 'unbilled')
    .reduce((sum, p) => sum + Math.abs(Math.min(p.classes_remaining, 0)), 0);

  // Compute student rate
  let studentRate = 125;
  const lastPkg = activePaidPkgs[activePaidPkgs.length - 1];
  if (lastPkg) {
    const invoice = await prisma.invoice.findFirst({ where: { package_id: lastPkg.id } });
    const totalClasses = lastPkg.classes_total + (lastPkg.bonus_classes || 0);
    if (totalClasses > 0) {
      if (invoice && invoice.amount) {
        studentRate = Math.round(Number(invoice.amount) / totalClasses);
      } else if (lastPkg.tier_id) {
        const tier = await prisma.tier.findUnique({ where: { id: lastPkg.tier_id } });
        if (tier && tier.price) {
          const discount = lastPkg.discount_pct ? Number(lastPkg.discount_pct) : 0;
          studentRate = Math.round(Number(tier.price) * (1 - discount / 100) / totalClasses);
        }
      }
    }
  }
  const unpaidValue = unpaidClasses * studentRate;

  const flags = typeof student.flags === 'object' && student.flags ? { ...(student.flags as any) } : {};
  let hasLowPackage = false;
  if (totalRemaining <= 2) {
    hasLowPackage = true;
  } else {
    for (const p of activePaidPkgs) {
      if (p.classes_remaining > 0) {
        const initial = p.classes_total + (p.bonus_classes || 0);
        if (initial > 0 && (p.classes_remaining / initial) <= 0.20) {
          hasLowPackage = true;
          break;
        }
      }
    }
  }

  if (hasLowPackage) {
    flags.low_package = true;
  } else {
    delete flags.low_package;
  }

  if (unpaidClasses > 0) {
    flags.unpaid_classes = unpaidClasses;
    flags.unpaid_value = unpaidValue;
  } else {
    delete flags.unpaid_classes;
    delete flags.unpaid_value;
  }

  const latestAttendance = await prisma.attendance.findFirst({
    where: { student_id: studentId, status: { in: ['present', 'makeup'] } },
    orderBy: { date: 'desc' }
  });

  await prisma.student.update({
    where: { id: studentId },
    data: {
      flags,
      last_attended: latestAttendance ? latestAttendance.date : null
    }
  });

  // Re-run flags for siblings to sync their shared package balances
  if (!skipSiblings && student.family && student.family.students.length > 1) {
    for (const sib of student.family.students) {
      if (sib.id !== studentId) {
        await updateStudentFlags(sib.id, undefined, undefined, true);
      }
    }
  }
}

export async function logAttendance(studentId: string, status: string | null, coachId: string, slotId?: string, duration: number = 1, customDateStr?: string, topic?: string, note?: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'coach' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }
  if (session.user.role === 'coach') {
    const coachRecord = await prisma.coach.findFirst({ where: { user_id: session.user.id } });
    if (!coachRecord || coachRecord.id !== coachId) {
      throw new Error("Unauthorized");
    }
  }

  const dubaiYmd = customDateStr ? getDubaiDateString(customDateStr) : getDubaiDateString();
  const targetDateMidnight = new Date(`${dubaiYmd}T00:00:00.000Z`);
  const ageDays = getDubaiDaysDiff(dubaiYmd);

  if (session.user.role === 'coach' && ageDays > 1) {
    throw new Error("Coaches can only mark attendance for today and yesterday.");
  }

  if (ageDays > 2) {
    await logAuditDB(
      session.user.id,
      'LATE_ATTENDANCE_CHANGE',
      'attendance',
      null,
      { student_id: studentId, slot_id: slotId || null, date: dubaiYmd, status: status || 'deleted', age_days: ageDays, note: note || null, actor: session.user.email }
    );
  }

  const existing = await prisma.attendance.findFirst({
    where: {
      student_id: studentId,
      slot_id: slotId || null,
      date: targetDateMidnight
    }
  });

  if (existing) {
    if (!status) {
      // Coaches cannot delete existing attendance records
      if (session.user.role === 'coach') {
        return existing;
      }
      const deletedRecord = await prisma.attendance.delete({
        where: { id: existing.id }
      });
      // Revert the matching class session back to scheduled status
      if (existing.slot_id) {
        await prisma.classSession.updateMany({
          where: {
            student_id: studentId,
            slot_id: existing.slot_id,
            scheduled_date: targetDateMidnight,
            status: 'completed'
          },
          data: { status: 'scheduled' }
        }).catch(err => console.warn("Failed to revert matching class session to scheduled:", err));
      }
      await applyAttendanceDelta(studentId, -getAttendanceDeduction(existing.status, existing.duration), existing.date, session.user.id);
      await updateStudentFlags(studentId);
      await logAuditDB(session.user.id, 'DELETE_ATTENDANCE', 'attendance', existing, null);
      return deletedRecord;
    }

    // Coaches cannot override attendance once it has been saved
    if (session.user.role === 'coach') {
      return existing;
    }

    const safeDuration = status === 'informed' ? 0 : duration;
    if (existing.status === status && existing.duration === safeDuration && (topic === undefined || existing.topic === topic)) {
      return existing;
    }

    const oldStatus = existing.status;
    const oldDuration = existing.duration;

    const updated = await prisma.attendance.update({
      where: { id: existing.id },
      data: { status, duration: safeDuration, topic: topic !== undefined ? topic : existing.topic, ...(note !== undefined ? { note } : {}) }
    });
    const delta = getAttendanceDeduction(status, safeDuration) - getAttendanceDeduction(oldStatus, oldDuration);
    await applyAttendanceDelta(studentId, delta, targetDateMidnight, session.user.id);
    await updateStudentFlags(studentId);
    await logAuditDB(session.user.id, 'UPDATE_ATTENDANCE', 'attendance', { status: oldStatus, duration: oldDuration }, updated);
    return updated;
  }

  if (!status) return null;

  const safeCreateDuration = status === 'informed' ? 0 : duration;
  const newRecord = await prisma.attendance.create({
    data: {
      student_id: studentId,
      status: status,
      coach_id: coachId,
      slot_id: slotId || null,
      date: targetDateMidnight,
      duration: safeCreateDuration,
      topic: topic || null,
      note: note || null
    }
  });

  // Link to matching projected class session and mark completed
  if (slotId) {
    await prisma.classSession.updateMany({
      where: {
        student_id: studentId,
        slot_id: slotId,
        scheduled_date: targetDateMidnight,
        status: { in: ['scheduled', 'rescheduled'] }
      },
      data: { status: 'completed' }
    }).catch(err => console.warn("Failed to mark class session completed:", err));
  }
  await logAuditDB(session.user.id, 'CREATE_ATTENDANCE', 'attendance', null, newRecord);
  await applyAttendanceDelta(studentId, getAttendanceDeduction(status, safeCreateDuration), targetDateMidnight, session.user.id);
  await updateStudentFlags(studentId);
  return newRecord;
}
export async function closeStudentPackagesAndClasses(studentId: string) {
  // Update all packages to classes_remaining = 0
  await prisma.package.updateMany({
    where: { student_id: studentId, classes_remaining: { gt: 0 } },
    data: { classes_remaining: 0 }
  });

  // Delete all Enrollments (schedule slots)
  await prisma.enrollment.deleteMany({
    where: { student_id: studentId }
  });

  // Retrieve current student flags to update them
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: { flags: true }
  });

  if (student) {
    const existingFlags = student.flags ? (student.flags as any) : {};
    const newFlags = {
      ...existingFlags,
      unpaid_classes: 0,
      unpaid_value: 0
    };
    await prisma.student.update({
      where: { id: studentId },
      data: {
        flags: newFlags
      }
    });
  }
}

export async function approveStudentInactive(studentId: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized: Only owners can approve inactivation");
  }

  await prisma.student.update({
    where: { id: studentId },
    data: { status: 'inactive' }
  });

  await closeStudentPackagesAndClasses(studentId);
}

export async function saveStudentDB(studentData: any) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk' && session.user.role !== 'coach') {
    throw new Error("Unauthorized");
  }
  if (session.user.role === 'front_desk' && session.user.centre_id) {
    if (studentData.centre_id && studentData.centre_id !== session.user.centre_id) {
      throw new Error("Unauthorized");
    }
  }

  const existing = await prisma.student.findUnique({
    where: { id: studentData.id }
  });

  let targetStatus = studentData.status;

  if (existing) {
    // Reactivation check: if existing is inactive/pending_inactive and new status is active
    const wasInactiveOrPending = existing.status === 'inactive' || existing.status === 'pending_inactive';
    if (wasInactiveOrPending && targetStatus === 'active') {
      if (session.user.role !== 'owner') {
        throw new Error("Only the owner can reactivate a student");
      }
    }

    // Inactivation check: if new status is inactive and student wasn't already inactive
    if (targetStatus === 'inactive' && existing.status !== 'inactive') {
      if (session.user.role !== 'owner') {
        targetStatus = 'pending_inactive';
      } else {
        // If owner is marking inactive immediately, close packages & classes
        await closeStudentPackagesAndClasses(studentData.id);
      }
    }

    if (studentData.centre_id && studentData.centre_id !== existing.centre_id) {
      const newCentre = await prisma.centre.findUnique({ where: { id: studentData.centre_id } });
      const prefix = (newCentre?.name || 'BAY').slice(0, 3).toUpperCase();
      const flags = typeof studentData.flags === 'object' && studentData.flags ? { ...studentData.flags } : {};
      if (flags.custom_student_id) {
        flags.custom_student_id = flags.custom_student_id.replace(/^[A-Z]{3}/, prefix);
        studentData.flags = flags;
      }
    }

    if (studentData.phone && existing.family_id) {
      await prisma.family.update({
        where: { id: existing.family_id },
        data: { phone: studentData.phone }
      }).catch(() => {});
    }

    const updated = await prisma.student.update({
      where: { id: studentData.id },
      data: {
        name: studentData.name,
        level: studentData.level,
        status: targetStatus,
        fide_id: studentData.fide_id,
        chess_com_username: studentData.chess_com_username || null,
        lichess_username: studentData.lichess_username || null,
        fide_rating: studentData.fide_rating ? Number(studentData.fide_rating) : null,
        dob: studentData.dob ? new Date(studentData.dob) : null,
        gender: studentData.gender || null,
        school: studentData.school || null,
        coach_id: studentData.coach_id || null,
        centre_id: studentData.centre_id,
        pace_status: studentData.pace_status,
        pace_reason: studentData.pace_reason,
        flags: studentData.flags,
        last_attended: studentData.last_attended ? new Date(studentData.last_attended) : null,
        fide_country: studentData.fide_country || null,
        parent_name: studentData.parent_name || null,
        alternate_centre: studentData.alternate_centre || null,
        resident_status: studentData.resident_status || null,
        address: studentData.address || null,
        category: studentData.category || null,
        notes: studentData.notes || null,
        referral_source: studentData.referral_source || null
      }
    });
    await logAuditDB(session.user.id, 'UPDATE_STUDENT', 'students', existing, updated);
  } else {
    // New student
    if (targetStatus === 'inactive') {
      if (session.user.role !== 'owner') {
        targetStatus = 'pending_inactive';
      }
    }

    const createdStudent = await prisma.student.create({
      data: {
        id: studentData.id,
        name: studentData.name,
        level: studentData.level,
        status: targetStatus,
        fide_id: studentData.fide_id,
        chess_com_username: studentData.chess_com_username || null,
        lichess_username: studentData.lichess_username || null,
        fide_rating: studentData.fide_rating ? Number(studentData.fide_rating) : null,
        dob: studentData.dob ? new Date(studentData.dob) : null,
        gender: studentData.gender || null,
        school: studentData.school || null,
        pace_status: studentData.pace_status,
        pace_reason: studentData.pace_reason,
        flags: studentData.flags,
        centre_id: studentData.centre_id,
        coach_id: studentData.coach_id || null,
        family_id: studentData.family_id,
        fide_country: studentData.fide_country || null,
        parent_name: studentData.parent_name || null,
        alternate_centre: studentData.alternate_centre || null,
        resident_status: studentData.resident_status || null,
        address: studentData.address || null,
        category: studentData.category || null,
        notes: studentData.notes || null,
        referral_source: studentData.referral_source || null
      }
    });

    if (targetStatus === 'inactive' && session.user.role === 'owner') {
      await closeStudentPackagesAndClasses(createdStudent.id);
    }
    await logAuditDB(session.user.id, 'CREATE_STUDENT', 'students', null, createdStudent);
  }
}


export async function saveTournamentReportDB(reportData: any) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'coach' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }
  return await prisma.tournamentReport.create({
    data: {
      id: reportData.id,
      student_id: reportData.student_id,
      name: reportData.name,
      date: reportData.date ? new Date(reportData.date) : new Date(),
      points: reportData.points,
      rating_change: reportData.rating_change ? Number(reportData.rating_change) : 0
    }
  });
}

export async function saveProgressLogDB(logData: any) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'coach') {
    throw new Error("Unauthorized");
  }
  const student = await prisma.student.findUnique({ where: { id: logData.student_id } });
  if (!student) throw new Error("Student not found");

  if (session.user.role === 'coach') {
    const coachRecord = await prisma.coach.findFirst({ where: { user_id: session.user.id } });
    if (!coachRecord || coachRecord.id !== logData.coach_id) {
      throw new Error("Unauthorized");
    }
    // Allow coach to save progress logs for any student they teach
  }
  await prisma.progressLog.create({
    data: {
      student_id: logData.student_id,
      coach_id: logData.coach_id,
      date: logData.date ? new Date(logData.date) : new Date(),
      focus_area: logData.topic || logData.focus_area || '',
      evaluation: logData.mastery === 'Learning' ? 2 : logData.mastery === 'Practising' ? 4 : (logData.evaluation || 5),
      notes: logData.note || logData.notes || '',
      skills: logData.skills || null
    }
  });
}

export async function syncOfflineQueueDB(records: any[]) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'coach' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }
  // Batch insert
  for (const record of records) {
    await logAttendance(record.student_id, record.status, record.coach_id, record.slot_id || undefined, record.duration, record.date, record.topic);
  }
}

// -------------------------------------------------------------
// Phase 2: Students & Packages
// -------------------------------------------------------------

/**
 * Resolve an existing Family (by ID, email, or phone) or create a new one,
 * and ensure a parent User account exists when an email is provided.
 */
async function resolveOrCreateFamily(data: {
  family_id?: string;
  email?: string;
  phone?: string;
  parent_name?: string;
  name?: string;
  consent_ops?: boolean;
  consent_mktg?: boolean;
  centre_id?: string;
}): Promise<string> {
  let familyId = data.family_id;

  if (!familyId) {
    if (data.email) {
      const match = await prisma.family.findFirst({
        where: { email: { equals: data.email.toLowerCase().trim(), mode: 'insensitive' } }
      });
      if (match) familyId = match.id;
    }
    if (!familyId && data.phone) {
      const match = await prisma.family.findFirst({
        where: { phone: data.phone.trim() }
      });
      if (match) familyId = match.id;
    }
  }

  if (!familyId) {
    const family = await prisma.family.create({
      data: {
        primary_name: data.parent_name,
        phone: data.phone,
        email: data.email,
        consent_ops: data.consent_ops ?? true,
        consent_mktg: data.consent_mktg ?? false,
      }
    });
    familyId = family.id;
  }

  if (data.email) {
    const existingUser = await prisma.user.findUnique({
      where: { email: data.email.toLowerCase().trim() }
    });
    if (!existingUser) {
      const rawPassword = generateRandomPassword();
      const hashedPassword = await bcrypt.hash(rawPassword, 10);
      await prisma.user.create({
        data: {
          name: data.parent_name || data.name || 'Parent',
          email: data.email.toLowerCase().trim(),
          password: hashedPassword,
          role: 'parent',
          centre_id: data.centre_id || null
        }
      }).catch(err => console.warn("Parent user auto-creation skipped:", err));
    }
  }

  return familyId;
}

/**
 * Guard against accidental duplicate student registration (same name + DOB or same name + family).
 */
async function checkDuplicateStudent(
  name: string,
  dob?: string | null,
  familyId?: string | null,
  allowDuplicate?: boolean
) {
  const normalizedName = String(name || '').trim();
  if (!normalizedName || allowDuplicate) return;

  const potentialDups = await prisma.student.findMany({
    where: { name: { equals: normalizedName, mode: 'insensitive' } },
    select: { id: true, name: true, dob: true, family_id: true, flags: true }
  });
  const inputDob = dob ? new Date(dob).toISOString().split('T')[0] : null;
  for (const dup of potentialDups) {
    const dupDob = dup.dob ? new Date(dup.dob).toISOString().split('T')[0] : null;
    const sameDob = inputDob && dupDob && inputDob === dupDob;
    const sameFamily = familyId && dup.family_id === familyId;
    if (sameDob || sameFamily) {
      const dupCode = (dup.flags as any)?.custom_student_id || dup.id.slice(0, 8);
      throw new Error(`Duplicate student detected: "${dup.name}" (${dupCode}) already exists with the same ${sameDob ? 'date of birth' : 'parent/mobile'}.`);
    }
  }
}

/**
 * Create a single student, auto-create student User, initial package, invoice, and enrollments.
 */
async function createStudentRecordWithPackage(
  data: any,
  familyId: string,
  tier: any | null
) {
  const studentEmail = `${String(data.name || 'student').toLowerCase().replace(/[^a-z0-9]/g, '.')}@mastermoves.ae`;
  const existingStudentUser = await prisma.user.findUnique({
    where: { email: studentEmail }
  });
  if (!existingStudentUser) {
    const rawPassword = generateRandomPassword();
    const hashedPassword = await bcrypt.hash(rawPassword, 10);
    await prisma.user.create({
      data: {
        name: data.name,
        email: studentEmail,
        password: hashedPassword,
        role: 'parent',
        centre_id: data.centre_id || null
      }
    }).catch(err => console.warn("Student user auto-creation skipped:", err));
  }

  const student = await prisma.student.create({
    data: {
      family_id: familyId,
      centre_id: data.centre_id,
      coach_id: data.coach_id || null,
      name: data.name,
      dob: data.dob ? new Date(data.dob) : null,
      gender: data.gender,
      school: data.school,
      level: data.level,
      parent_name: data.parent_name || null,
      referral_source: data.acquisition_source || null,
      category: data.category || null,
      status: 'active',
      fide_id: data.fide_id || null,
      join_date: getDubaiDbDate(),
      photo_url: data.photo_url || null,
      flags: data.flags || {},
    }
  });

  if (tier) {
    const discount = Number(data.discount_pct) || 0;
    const classesTotal = Number(data.package_size) || 0;
    const bonusClasses = Number(data.bonus_classes) || 0;
    const grandTotal = classesTotal + bonusClasses;

    if (grandTotal > 0 || Number(data.amount) > 0) {
      const existingPkgsCount = await prisma.package.count({ where: { student_id: student.id } });
      const packageId = crypto.randomUUID();
      const startDateObj = data.start_date ? getDubaiDbDate(data.start_date) : getDubaiDbDate();
      const expiryDateObj = data.expiry_date ? getDubaiDbDate(data.expiry_date) : null;

      await prisma.package.create({
        data: {
          id: packageId,
          student_id: student.id,
          tier_id: tier.id,
          kind: 'new',
          classes_total: classesTotal,
          classes_remaining: grandTotal,
          discount_pct: discount,
          is_family_shared: Boolean(data.is_family_shared),
          start_date: startDateObj,
          first_class_date: null,
          expiry_date: expiryDateObj,
          package_number: existingPkgsCount + 1,
          bonus_classes: bonusClasses
        }
      });

      let finalAmount = 0;
      if (data.amount !== undefined && data.amount !== null) {
        finalAmount = Math.round(Number(data.amount) || 0);
      } else if (data.rate_per_class && data.package_size) {
        finalAmount = Math.round((Number(data.package_size) || 12) * (Number(data.rate_per_class) || 100) * (1 - discount / 100));
      } else {
        const tierPrice = Number(tier.price) || 1000;
        finalAmount = Math.round(tierPrice * (1 - discount / 100));
      }

      await prisma.invoice.create({
        data: {
          student_id: student.id,
          package_id: packageId,
          amount: finalAmount,
          status: data.payment_status || data.flags?.payment_status || 'paid',
          method: data.payment_method || data.flags?.payment_method || 'cash',
          settlement_ref: data.payment_remarks || data.flags?.payment_remarks || '',
          created_at: new Date()
        }
      }).catch(err => console.warn("Auto invoice generation skipped:", err));

      if (data.slotsData && Array.isArray(data.slotsData) && data.slotsData.length > 0) {
        for (const item of data.slotsData) {
          const cleanId = item.slotId.startsWith('slot-') ? item.slotId.replace('slot-', '') : item.slotId;
          await prisma.enrollment.create({
            data: {
              student_id: student.id,
              slot_id: cleanId,
              start_date: item.startDate ? new Date(item.startDate) : null,
              end_date: item.endDate ? new Date(item.endDate) : null
            }
          }).catch(err => console.warn("Auto enrollment skipped:", err));
        }
        let earliestStart = data.start_date;
        for (const item of data.slotsData) {
          if (item.startDate && (!earliestStart || item.startDate < earliestStart)) {
            earliestStart = item.startDate;
          }
        }
        await generateSessionsForStudentPackage(student.id, grandTotal, earliestStart || new Date().toISOString()).catch(err =>
          console.warn("Failed to generate class sessions:", err)
        );
      } else if (data.slotIds && Array.isArray(data.slotIds) && data.slotIds.length > 0) {
        for (const sId of data.slotIds) {
          const cleanId = sId.startsWith('slot-') ? sId.replace('slot-', '') : sId;
          await prisma.enrollment.create({
            data: { student_id: student.id, slot_id: cleanId }
          }).catch(err => console.warn("Auto enrollment skipped:", err));
        }
        await generateSessionsForStudentPackage(student.id, grandTotal, data.start_date || new Date().toISOString()).catch(err =>
          console.warn("Failed to generate class sessions:", err)
        );
      }

      await updateStudentFlags(student.id);
    }
  }

  return student;
}

export async function registerStudent(data: any) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
    return { __error: "Unauthorized" };
  }

  try {
    const familyId = await resolveOrCreateFamily(data);
    await checkDuplicateStudent(data.name, data.dob, familyId, data.allowDuplicate);

    let tier = data.tier_id
      ? await prisma.tier.findUnique({ where: { id: data.tier_id } })
      : null;
    if (!tier && (Number(data.package_size) > 0 || Number(data.amount) > 0)) {
      tier = await prisma.tier.findFirst();
    }

    const siblingDiscount = Number(data.discount_pct) || (data.sibling === 'Yes' || data.family_id ? 10 : 0);
    return await createStudentRecordWithPackage(
      { ...data, discount_pct: siblingDiscount, is_family_shared: false },
      familyId,
      tier
    );
  } catch (err: any) {
    return { __error: err?.message || "Failed to register student" };
  }
}

/**
 * Register a family group (2+ siblings) in one submission, sharing one Family record
 * and splitting the initial package (classes, bonus, and AED amount) across each child.
 */
export async function registerFamilyGroup(data: {
  centre_id: string;
  parent_name: string;
  phone: string;
  email?: string;
  family_id?: string;
  acquisition_source?: string;
  consent_ops?: boolean;
  consent_mktg?: boolean;
  tier_id: string;
  discount_pct?: number;
  start_date?: string;
  expiry_date?: string;
  payment_method?: string;
  payment_status?: string;
  payment_remarks?: string;
  reg_form_url?: string;
  emirates_id_url?: string;
  allowDuplicate?: boolean;
  children: Array<{
    name: string;
    dob?: string;
    gender?: string;
    school?: string;
    coach_id?: string;
    level?: string;
    category?: string;
    fide_id?: string;
    custom_student_id?: string;
    classes: number;
    bonus_classes?: number;
    amount: number;
    slotsData?: Array<{ slotId: string; startDate?: string; endDate?: string | null }>;
  }>;
}) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }

  if (!data.children || data.children.length < 2) {
    throw new Error("Family / Group Enrollment requires at least 2 children.");
  }

  // Check for duplicate names within the submitted group itself
  const seenNames = new Set<string>();
  for (const child of data.children) {
    const key = `${String(child.name || '').trim().toLowerCase()}::${child.dob || ''}`;
    if (seenNames.has(key)) {
      throw new Error(`Duplicate child in group: "${child.name}" appears twice.`);
    }
    seenNames.add(key);
  }

  const familyId = await resolveOrCreateFamily({
    family_id: data.family_id,
    email: data.email,
    phone: data.phone,
    parent_name: data.parent_name,
    name: data.children[0]?.name,
    consent_ops: data.consent_ops,
    consent_mktg: data.consent_mktg,
    centre_id: data.centre_id,
  });

  // Check against existing DB students before creating any records
  for (const child of data.children) {
    await checkDuplicateStudent(child.name, child.dob, familyId, data.allowDuplicate);
  }

  const tier = data.tier_id
    ? await prisma.tier.findUnique({ where: { id: data.tier_id } })
    : await prisma.tier.findFirst();

  const createdStudents: any[] = [];
  for (const child of data.children) {
    const student = await createStudentRecordWithPackage(
      {
        name: child.name,
        dob: child.dob,
        gender: child.gender || 'Boy',
        school: child.school || '',
        centre_id: data.centre_id,
        coach_id: child.coach_id || null,
        level: child.level || 'Beginner 1',
        category: child.category || 'Early Starts',
        fide_id: child.fide_id || '',
        parent_name: data.parent_name,
        acquisition_source: data.acquisition_source,
        package_size: Number(child.classes) || 0,
        bonus_classes: Number(child.bonus_classes) || 0,
        amount: Math.round(Number(child.amount) || 0),
        discount_pct: Number(data.discount_pct) || 0,
        is_family_shared: true,
        start_date: data.start_date,
        expiry_date: data.expiry_date,
        payment_method: data.payment_method || 'cash',
        payment_status: data.payment_status || 'paid',
        payment_remarks: data.payment_remarks || '',
        slotsData: child.slotsData || [],
        flags: {
          custom_student_id: child.custom_student_id || '',
          reg_form_url: data.reg_form_url || '',
          emirates_id_url: data.emirates_id_url || '',
          payment_method: data.payment_method || 'cash',
          payment_status: data.payment_status || 'paid',
          payment_remarks: data.payment_remarks || '',
          family_group_enrollment: true,
        },
      },
      familyId,
      tier
    );
    createdStudents.push({
      id: student.id,
      name: student.name,
      custom_student_id: (student.flags as any)?.custom_student_id || '',
      classes: Number(child.classes) || 0,
      bonus_classes: Number(child.bonus_classes) || 0,
      amount: Math.round(Number(child.amount) || 0),
    });
  }

  await prisma.auditLog.create({
    data: {
      actor_id: session.user.id,
      action: 'CREATE_FAMILY_GROUP_ENROLLMENT',
      entity: 'families',
      entity_id: familyId,
      after: {
        parent_name: data.parent_name,
        centre_id: data.centre_id,
        discount_pct: Number(data.discount_pct) || 0,
        payment_method: data.payment_method || 'cash',
        payment_status: data.payment_status || 'paid',
        children: createdStudents,
      }
    }
  }).catch(() => {});

  return {
    success: true,
    familyId,
    students: createdStudents,
  };
}

export async function renewPackage(
  studentId: string, 
  tierId: string, 
  kind: 'renewal' | 'tournament' | 'new' = 'renewal', 
  isFamilyShared: boolean = false, 
  customClasses?: number, 
  customRate?: number, 
  paymentMethod?: string, 
  paymentRemarks?: string, 
  slotIds?: string[],
  slotsData?: { slotId: string; startDate?: string | null; endDate?: string | null }[],
  discountPct?: number,
  paymentStatus?: 'paid' | 'unpaid'
) {
  try {
    const session = await verifySession();
    if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
      return { success: false, error: "Unauthorized" };
    }

    const student = await prisma.student.findUnique({
      where: { id: studentId },
      include: { family: true }
    });

    if (!student) return { success: false, error: "Student not found" };

    const tier = await prisma.tier.findUnique({ where: { id: tierId } });
    if (!tier) return { success: false, error: "Tier not found" };

    // Only apply sibling discount when explicitly requested (or when discountPct is undefined)
    const siblingsCount = student.family_id
      ? await prisma.student.count({
          where: { family_id: student.family_id, status: 'active' }
        })
      : 1;
    
    const discount = discountPct !== undefined ? discountPct : (siblingsCount > 1 ? 10 : 0);
    
    // Parse total classes
    let classesTotal = customClasses || 8;
    if (!customClasses && tier.inclusions && Array.isArray(tier.inclusions)) {
       const match = tier.inclusions[0]?.match(/(\d+)\s*classes/i);
       if (match) classesTotal = parseInt(match[1], 10);
    }


    // Fetch unbilled packages BEFORE creating the new package so we can
    // deduct any overrun classes from the new package's opening balance.
    const unbilledPkgs = await prisma.package.findMany({
      where: { student_id: student.id, kind: 'unbilled' }
    });
    // Total classes the student consumed beyond their previous package(s)
    const arrearsClasses = unbilledPkgs.reduce((sum, p) => sum + Math.abs(Math.min(p.classes_remaining, 0)), 0);
    // Opening balance = new package size minus what they already owe (min 0)
    const openingBalance = Math.max(classesTotal - arrearsClasses, 0);

    // Reactivate student if they were inactive or departed
    if (student.status !== 'active') {
      await prisma.student.update({
        where: { id: student.id },
        data: { status: 'active' }
      });
    }

    const existingPkgsCount = await prisma.package.count({ where: { student_id: student.id } });
    const pkg = await prisma.package.create({
      data: {
        student_id: student.id,
        tier_id: tier.id,
        kind: kind,
        classes_total: classesTotal,
        classes_remaining: openingBalance,
        discount_pct: discount,
        is_family_shared: isFamilyShared,
        start_date: new Date(),
        first_class_date: new Date(),
        package_number: existingPkgsCount + 1,
      }
    });

    // Fetch unbilled packages so we can settle them below
    // (unbilledPkgs constant reused from above)

    // Auto-generate invoice for billing ledger (new package price only)
    const tierPrice = (customClasses && customRate) ? customClasses * customRate : (Number(tier.price) || 1000);
    const finalAmount = Math.round(tierPrice * (1 - discount / 100));

    await prisma.invoice.create({
      data: {
        package_id: pkg.id,
        student_id: student.id,
        amount: finalAmount,
        status: paymentStatus === 'unpaid' ? 'unpaid' : 'paid',
        method: paymentMethod || 'cash',
        settlement_ref: paymentRemarks || '',
        created_at: new Date()
      }
    }).catch(err => console.warn("Auto invoice generation skipped:", err));

    // Transition unbilled packages to settled status
    const renewalDate = new Date();
    for (const unbilled of unbilledPkgs) {
      if (unbilled.classes_remaining < 0) {
        await prisma.package.update({
          where: { id: unbilled.id },
          data: {
            kind: 'settled',
            classes_total: 0, // Treated as 0-class marker to prevent double-counting in paid/used totals
            classes_remaining: 0,
            start_date: renewalDate,
            ended_at: renewalDate
          }
        });
      }
    }

    if (slotsData && Array.isArray(slotsData) && slotsData.length > 0) {
      await prisma.enrollment.deleteMany({
        where: { student_id: studentId }
      });
      for (const item of slotsData) {
        const cleanId = item.slotId.startsWith('slot-') ? item.slotId.replace('slot-', '') : item.slotId;
        await prisma.enrollment.create({
          data: {
            student_id: studentId,
            slot_id: cleanId,
            start_date: item.startDate ? getDubaiDbDate(item.startDate) : null,
            end_date: item.endDate ? getDubaiDbDate(item.endDate) : null
          }
        }).catch(err => console.warn("Auto enrollment skipped in renewPackage:", err));
      }
    } else if (slotIds && Array.isArray(slotIds) && slotIds.length > 0) {
      await prisma.enrollment.deleteMany({
        where: { student_id: studentId }
      });
      for (const sId of slotIds) {
        const cleanId = sId.startsWith('slot-') ? sId.replace('slot-', '') : sId;
        await prisma.enrollment.create({
          data: { student_id: studentId, slot_id: cleanId }
        }).catch(err => console.warn("Auto enrollment skipped in renewPackage:", err));
      }
    }

    let earliestStart: string | undefined = undefined;
    if (slotsData && Array.isArray(slotsData)) {
      for (const item of slotsData) {
        if (item.startDate) {
          if (!earliestStart || item.startDate < earliestStart) {
            earliestStart = item.startDate;
          }
        }
      }
    }

    await generateSessionsForStudentPackage(studentId, classesTotal, earliestStart || pkg.start_date || new Date()).catch(err =>
      console.warn("Failed to generate class sessions in renewPackage:", err)
    );

    await updateStudentFlags(student.id);

    return { success: true, data: JSON.parse(JSON.stringify(pkg)) };
  } catch (err: any) {
    console.error("[RENEW_PACKAGE_ERROR]", err);
    return { success: false, error: err.message || "Failed to renew package" };
  }
}

export async function renewSiblingPackage(
  tierId: string,
  kind: 'renewal' | 'new' | 'tournament' = 'renewal',
  allocations: Array<{ studentId: string; classes: number; amount: number; discountPct?: number }>,
  paymentMethod?: string,
  paymentRemarks?: string
) {
  try {
    const session = await verifySession();
    if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
      throw new Error("Unauthorized");
    }

    const results = [];
    const tier = await prisma.tier.findUnique({ where: { id: tierId } }) || { id: tierId };

    for (const alloc of allocations) {
      const student = await prisma.student.findUnique({
        where: { id: alloc.studentId }
      });
      if (!student) continue;

      // Reactivate student if they were inactive or departed
      if (student.status !== 'active') {
        await prisma.student.update({
          where: { id: student.id },
          data: { status: 'active' }
        });
      }

      const existingPkgsCount = await prisma.package.count({ where: { student_id: student.id } });
      const pkg = await prisma.package.create({
        data: {
          student_id: student.id,
          tier_id: tier.id,
          kind: kind,
          classes_total: Number(alloc.classes),
          classes_remaining: Number(alloc.classes),
          discount_pct: Number(alloc.discountPct ?? 10),
          is_family_shared: true,
          start_date: new Date(),
          first_class_date: null,
          package_number: existingPkgsCount + 1,
        }
      });

      await prisma.invoice.create({
        data: {
          student_id: student.id,
          package_id: pkg.id,
          amount: Math.round(alloc.amount),
          status: 'paid',
          method: paymentMethod || 'cash',
          settlement_ref: paymentRemarks || '',
          created_at: new Date()
        }
      }).catch(err => console.warn("Auto invoice generation skipped:", err));

      await updateStudentFlags(student.id);

      results.push(pkg);
    }

    return JSON.parse(JSON.stringify(results));
  } catch (err: any) {
    console.error("[RENEW_SIBLING_PACKAGE_ERROR]", err);
    throw new Error(err.message || "Failed to renew sibling package");
  }
}

export async function getReconciliationData() {
  const session = await verifySession();
  const role = session.user.role;
  const centreId = session.user.centre_id;

  if (role !== 'owner' && role !== 'front_desk') {
    throw new Error("Unauthorized");
  }

  const filter = {};

  const students = await prisma.student.findMany({
    where: filter,
    include: {
      packages: true,
      coach: true,
      centre: true
    }
  });

  const contradicted = students.filter(s => {
    const unpaidVal = (s.flags as any)?.unpaid_value || 0;
    const hasCredit = s.packages.some(p => p.classes_remaining > 0);
    return unpaidVal > 0 && hasCredit;
  });

  return contradicted.map(s => {
    const maxCredit = Math.max(...s.packages.map(p => p.classes_remaining));
    return {
      id: s.id,
      name: s.name,
      centreName: s.centre?.name || 'Bay Avenue',
      coachName: s.coach?.name || 'JAMES',
      summaryOwed: (s.flags as any)?.unpaid_value || 0,
      ledgerClasses: maxCredit,
      ledgerOwed: 0,
      verdict: 'IN CREDIT'
    };
  });
}

export async function deleteStudentDB(id: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }

  const student = await prisma.student.findUnique({ where: { id } });
  if (!student) return { success: false, message: "Student not found" };

  const [
    fideRatings,
    packages,
    attendance,
    invoices,
    enrollments,
    progressLogs,
    tournamentReports,
    studentSkills,
    notifications,
    reports
  ] = await Promise.all([
    prisma.fideRating.findMany({ where: { student_id: id } }),
    prisma.package.findMany({ where: { student_id: id } }),
    prisma.attendance.findMany({ where: { student_id: id } }),
    prisma.invoice.findMany({ where: { student_id: id } }),
    prisma.enrollment.findMany({ where: { student_id: id } }),
    prisma.progressLog.findMany({ where: { student_id: id } }),
    prisma.tournamentReport.findMany({ where: { student_id: id } }),
    prisma.studentSkill.findMany({ where: { student_id: id } }),
    prisma.notification.findMany({ where: { student_id: id } }),
    prisma.report.findMany({ where: { student_id: id } })
  ]);

  const entityData = JSON.stringify({
    student,
    fideRatings,
    packages,
    attendance,
    invoices,
    enrollments,
    progressLogs,
    tournamentReports,
    studentSkills,
    notifications,
    reports
  });

  await prisma.pendingDeletion.create({
    data: {
      entityType: 'student',
      entityId: id,
      entityName: student.name,
      entityData,
      deletedBy: session.user.name || 'Staff'
    }
  });

  await prisma.$transaction([
    prisma.attendance.deleteMany({ where: { student_id: id } }),
    prisma.enrollment.deleteMany({ where: { student_id: id } }),
    prisma.fideRating.deleteMany({ where: { student_id: id } }),
    prisma.invoice.deleteMany({ where: { student_id: id } }),
    prisma.notification.deleteMany({ where: { student_id: id } }),
    prisma.package.deleteMany({ where: { student_id: id } }),
    prisma.progressLog.deleteMany({ where: { student_id: id } }),
    prisma.report.deleteMany({ where: { student_id: id } }),
    prisma.studentSkill.deleteMany({ where: { student_id: id } }),
    prisma.tournamentReport.deleteMany({ where: { student_id: id } }),
    prisma.student.delete({ where: { id } })
  ]);

  return { success: true };
}

export async function deletePackageDB(id: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }
  const pkg = await prisma.package.findUnique({ where: { id }, include: { student: true } });
  if (!pkg) return null;

  await prisma.pendingDeletion.create({
    data: {
      entityType: 'package',
      entityId: id,
      entityName: `Package for ${pkg.student?.name || 'Unknown'}`,
      entityData: JSON.stringify({ package: pkg }),
      deletedBy: session.user.name || 'Staff'
    }
  });

  return await prisma.package.delete({
    where: { id }
  });
}

export async function updatePackageDB(id: string, data: any) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }
  return JSON.parse(JSON.stringify(await prisma.package.update({
    where: { id },
    data: {
      classes_total: Number(data.classes_total),
      classes_remaining: Number(data.classes_remaining),
      frozen: data.frozen === true || data.frozen === 'true'
    }
  })));
}

export async function deleteAttendanceDB(id: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }
  const before = await prisma.attendance.findUnique({ where: { id }, include: { student: true } });
  if (!before) return null;

  await prisma.pendingDeletion.create({
    data: {
      entityType: 'attendance',
      entityId: id,
      entityName: `Attendance record for ${before.student?.name || 'Unknown'} on ${new Date(before.date).toLocaleDateString()}`,
      entityData: JSON.stringify({ attendance: before }),
      deletedBy: session.user.name || 'Staff'
    }
  });

  const deleted = await prisma.attendance.delete({
    where: { id }
  });
  await logAuditDB(session.user.id, 'DELETE_ATTENDANCE_REGISTER', 'attendance', before, null);
  if (before?.student_id) {
    await applyAttendanceDelta(before.student_id, -getAttendanceDeduction(before.status, before.duration), before.date, session.user.id);
    await updateStudentFlags(before.student_id);
  }
  return deleted;
}

export async function updateAttendanceDB(id: string, status: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }
  const before = await prisma.attendance.findUnique({ where: { id }, include: { slot: true } });
  let newDuration = before?.duration ?? 1;
  if (status === 'informed') {
    newDuration = 0;
  } else if (!newDuration || newDuration <= 0) {
    const t = before?.slot?.time || '';
    const slotDur = t.includes('::') ? (Number(t.split('::')[1]) || 1) : 1;
    newDuration = slotDur;
  }

  const updated = await prisma.attendance.update({
    where: { id },
    data: { status, duration: newDuration }
  });
  await logAuditDB(session.user.id, 'UPDATE_ATTENDANCE_REGISTER', 'attendance', before, updated);
  if (updated?.student_id) {
    const delta = getAttendanceDeduction(status, newDuration) - getAttendanceDeduction(before?.status, before?.duration);
    await applyAttendanceDelta(updated.student_id, delta, updated.date, session.user.id);
    await updateStudentFlags(updated.student_id);
  }
  return updated;
}

export async function deleteInvoiceDB(id: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }
  const inv = await prisma.invoice.findUnique({ where: { id }, include: { student: true } });
  if (!inv) return null;

  await prisma.pendingDeletion.create({
    data: {
      entityType: 'invoice',
      entityId: id,
      entityName: `Invoice #${inv.invoice_no || inv.id.slice(0, 8)} for ${inv.student?.name || 'Unknown'}`,
      entityData: JSON.stringify({ invoice: inv }),
      deletedBy: session.user.name || 'Staff'
    }
  });

  return await prisma.invoice.delete({
    where: { id }
  });
}

export async function updateInvoiceDB(id: string, status: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }
  return JSON.parse(JSON.stringify(await prisma.invoice.update({
    where: { id },
    data: { status }
  })));
}

export async function getActionCentreData() {
  const session = await verifySession();
  const role = session.user.role;
  const centreId = session.user.centre_id;

  if (role !== 'owner' && role !== 'front_desk') {
    throw new Error("Unauthorized");
  }

  const relationCentreFilter = (role === 'front_desk' && centreId) ? { centre_id: centreId } : {};
  const centreFilter = (role === 'front_desk' && centreId) ? { id: centreId } : {};

  const students = await prisma.student.findMany({
    where: relationCentreFilter,
    include: {
      centre: true,
      coach: {
        include: {
          user: true
        }
      },
      packages: {
        orderBy: {
          start_date: 'asc'
        }
      }
    }
  });

  const centres = await prisma.centre.findMany({
    where: centreFilter
  });
  const coaches = await prisma.coach.findMany({
    where: relationCentreFilter,
    include: {
      user: true
    }
  });
  const tiers = await prisma.tier.findMany();

  return JSON.parse(JSON.stringify({
    students,
    centres,
    coaches,
    tiers
  }));
}

export async function backfillParentUsersDB() {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }

  const students = await prisma.student.findMany();

  let createdCount = 0;
  for (const student of students) {
    const cleanName = student.name.trim();
    const emailPrefix = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '.');
    const cleanEmail = `${emailPrefix}@mastermoves.ae`;

    const existing = await prisma.user.findUnique({
      where: { email: cleanEmail }
    });

    if (!existing) {
      const rawPassword = generateRandomPassword();
      const hashedPassword = await bcrypt.hash(rawPassword, 10);
      await prisma.user.create({
        data: {
          name: cleanName,
          email: cleanEmail,
          password: hashedPassword,
          role: 'parent',
          centre_id: student.centre_id
        }
      }).catch(err => console.warn("Backfill student user error:", err));
      createdCount++;
    }
  }

  return { createdCount };
}

// -------------------------------------------------------------
// Notification Helpers & Actions (WhatsApp & Email)
// -------------------------------------------------------------

// Helper to send transactional emails using Resend API with graceful local fallback
async function sendEmailNotification(toEmail: string, subject: string, bodyHtml: string) {
  const apiKey = process.env.RESEND_API_KEY;
  if (apiKey) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: 'Master Moves OS <notifications@mastermoves.com>',
          to: [toEmail],
          subject: subject,
          html: bodyHtml
        })
      });
      if (!response.ok) {
        const errText = await response.text();
        console.error(`Resend API Error: ${response.statusText} (${errText})`);
      } else {
        console.log(`✓ Email sent successfully via Resend API to ${toEmail}`);
      }
    } catch (e) {
      console.error('Failed to send email via Resend:', e);
    }
  } else {
    // Local development simulation logging
    console.log('\n--- [EMAIL SIMULATION] ---');
    console.log(`To: ${toEmail}`);
    console.log(`Subject: ${subject}`);
    console.log('Body:', bodyHtml.replace(/<[^>]*>/g, ' ')); // clean html tags for console
    console.log('---------------------------\n');
  }
}

// Helper to send WhatsApp messages (supports Meta Cloud API, Twilio, or UltraMsg)
async function sendWhatsAppNotification(toPhone: string, bodyText: string) {
  const cleanPhone = toPhone.replace(/[\s\-\(\)]/g, '');

  // 1. UltraMsg (Easiest - Scan QR code, no Meta approval needed)
  const ultramsgInstance = process.env.ULTRAMSG_INSTANCE_ID;
  const ultramsgToken = process.env.ULTRAMSG_TOKEN;
  if (ultramsgInstance && ultramsgToken) {
    try {
      const response = await fetch(`https://api.ultramsg.com/${ultramsgInstance}/messages/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          token: ultramsgToken,
          to: cleanPhone,
          body: bodyText
        })
      });
      if (response.ok) {
        console.log(`✓ WhatsApp sent via UltraMsg API to ${cleanPhone}`);
        return;
      }
    } catch (e) {
      console.error('UltraMsg WhatsApp Error:', e);
    }
  }

  // 2. Twilio for WhatsApp
  const twilioSid = process.env.TWILIO_ACCOUNT_SID;
  const twilioAuth = process.env.TWILIO_AUTH_TOKEN;
  const twilioFrom = process.env.TWILIO_WHATSAPP_NUMBER || 'whatsapp:+14155238886';
  if (twilioSid && twilioAuth) {
    try {
      const authHeader = 'Basic ' + Buffer.from(`${twilioSid}:${twilioAuth}`).toString('base64');
      const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`, {
        method: 'POST',
        headers: {
          'Authorization': authHeader,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          From: twilioFrom.startsWith('whatsapp:') ? twilioFrom : `whatsapp:${twilioFrom}`,
          To: cleanPhone.startsWith('whatsapp:') ? cleanPhone : `whatsapp:${cleanPhone}`,
          Body: bodyText
        })
      });
      if (response.ok) {
        console.log(`✓ WhatsApp sent via Twilio to ${cleanPhone}`);
        return;
      }
    } catch (e) {
      console.error('Twilio WhatsApp Error:', e);
    }
  }

  // 3. Official Meta Cloud API
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (accessToken && phoneId) {
    try {
      const response = await fetch(`https://graph.facebook.com/v19.0/${phoneId}/messages`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: cleanPhone.replace(/^\+/, ''),
          type: "text",
          text: { body: bodyText }
        })
      });
      if (response.ok) {
        console.log(`✓ WhatsApp sent via Meta API to ${cleanPhone}`);
        return;
      }
    } catch (e) {
      console.error('Meta WhatsApp API Error:', e);
    }
  }

  // Local development simulation logging
  console.log('\n--- [WHATSAPP SIMULATION] ---');
  console.log(`To: ${cleanPhone}`);
  console.log(`Message: ${bodyText}`);
  console.log('------------------------------\n');
}

// Server Action: Send Student Progress Report
export async function sendProgressReport(studentId: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'coach' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }

  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: { family: true, coach: { include: { user: true } }, centre: true }
  });
  if (!student) throw new Error("Student not found");

  const parentName = student.family?.primary_name || 'Parent';
  const email = student.family?.email;
  const phone = student.family?.phone;
  const coachName = student.coach?.user?.name || 'Coach';
  const centreName = student.centre?.name || 'Centre';

  const subject = `Master Moves Chess - Progress Report for ${student.name}`;
  const bodyText = `Hi ${parentName}, here is the chess progress report for ${student.name} at ${centreName}. Assigned Coach: ${coachName}. Current level: ${student.level || 'Beginner'}. Pace Status: ${student.pace_status || 'On track'}. We are excited about their continuation!`;
  const bodyHtml = `<p>Hi <b>${parentName}</b>,</p><p>Here is the chess progress report for <b>${student.name}</b> at ${centreName}.</p><ul><li><b>Assigned Coach:</b> ${coachName}</li><li><b>Current level:</b> ${student.level || 'Beginner'}</li><li><b>Pace Status:</b> ${student.pace_status || 'On track'}</li></ul><p>We are excited about their chess development and continuation!</p><p>Best regards,<br/>Master Moves Team</p>`;

  if (email && email.trim()) {
    await sendEmailNotification(email.trim(), subject, bodyHtml);
    await prisma.notification.create({
      data: {
        student_id: studentId,
        type: 'progress_report',
        channel: 'email',
        status: 'sent',
        sent_at: new Date()
      }
    });
  }

  if (phone && phone.trim()) {
    await sendWhatsAppNotification(phone.trim(), bodyText);
    await prisma.notification.create({
      data: {
        student_id: studentId,
        type: 'progress_report',
        channel: 'whatsapp',
        status: 'sent',
        sent_at: new Date()
      }
    });
  }

  return {
    success: true,
    parentName,
    email: email || 'No email registered',
    phone: phone || 'No phone registered'
  };
}

// Server Action: Notify all enrolled students for a schedule class slot
export async function notifyEnrolledStudents(slotId: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'coach' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }

  const slot = await prisma.scheduleSlot.findUnique({
    where: { id: slotId },
    include: { centre: true, coach: { include: { user: true } } }
  });
  if (!slot) throw new Error("Schedule slot not found");

  const enrollments = await prisma.enrollment.findMany({
    where: { slot_id: slotId },
    include: { student: { include: { family: true } } }
  });

  const coachName = slot.coach?.user?.name || 'Coach';
  const centreName = slot.centre?.name || 'Centre';

  let count = 0;
  for (const enr of enrollments) {
    const student = enr.student;
    if (!student) continue;

    const parentName = student.family?.primary_name || 'Parent';
    const email = student.family?.email;
    const phone = student.family?.phone;

    const subject = `Upcoming Chess Class Reminder - Master Moves`;
    const bodyText = `Hi ${parentName}, this is a reminder that ${student.name} has a scheduled chess session on ${slot.day} at ${slot.time} at ${centreName} with ${coachName}. Please make sure they attend on time.`;
    const bodyHtml = `<p>Hi <b>${parentName}</b>,</p><p>This is a reminder that <b>${student.name}</b> has a scheduled chess session on <b>${slot.day} at ${slot.time}</b> at ${centreName} with ${coachName}.</p><p>Please make sure they arrive on time.</p><p>Best regards,<br/>Master Moves Team</p>`;

    if (email && email.trim()) {
      await sendEmailNotification(email.trim(), subject, bodyHtml);
      await prisma.notification.create({
        data: {
          student_id: student.id,
          type: 'class_reminder',
          channel: 'email',
          status: 'sent',
          sent_at: new Date()
        }
      });
    }

    if (phone && phone.trim()) {
      await sendWhatsAppNotification(phone.trim(), bodyText);
      await prisma.notification.create({
        data: {
          student_id: student.id,
          type: 'class_reminder',
          channel: 'whatsapp',
          status: 'sent',
          sent_at: new Date()
        }
      });
    }
    count++;
  }

  return { success: true, count };
}

export async function linkSiblingFamily(studentId: string, familyId: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }

  await prisma.student.update({
    where: { id: studentId },
    data: { family_id: familyId }
  });
}

export async function generateOnlineBackup() {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }

  const [
    centres, users, coaches, families, students, tiers, packages, scheduleSlots, attendance, invoices, enquiries, enrollments, progressLogs, notifications, auditLogs
  ] = await Promise.all([
    prisma.centre.findMany(),
    prisma.user.findMany({ select: { id: true, name: true, email: true, role: true, centre_id: true } }),
    prisma.coach.findMany(),
    prisma.family.findMany(),
    prisma.student.findMany(),
    prisma.tier.findMany(),
    prisma.package.findMany(),
    prisma.scheduleSlot.findMany(),
    prisma.attendance.findMany(),
    prisma.invoice.findMany(),
    prisma.enquiry.findMany(),
    prisma.enrollment.findMany(),
    prisma.progressLog.findMany(),
    prisma.notification.findMany(),
    prisma.auditLog.findMany({ take: 500, orderBy: { at: 'desc' } })
  ]);

  const timestamp = new Date().toISOString();
  const backupPayload = {
    metadata: {
      version: "1.0.0",
      timestamp,
      generatedBy: session.user.name || session.user.email,
      environment: "online_server"
    },
    counts: {
      students: students.length,
      packages: packages.length,
      attendance: attendance.length,
      invoices: invoices.length,
      coaches: coaches.length,
      auditLogs: auditLogs.length
    },
    data: {
      centres, users, coaches, families, students, tiers, packages, scheduleSlots, attendance, invoices, enquiries, enrollments, progressLogs, notifications, auditLogs
    }
  };

  await logAuditDB(session.user.id, 'GENERATE_ONLINE_BACKUP', 'system', null, { timestamp, counts: backupPayload.counts });

  return JSON.parse(JSON.stringify(backupPayload));
}

export async function purgeTestStudents() {
  const session = await verifySession();
  if (session.user.role !== 'owner') {
    throw new Error("Unauthorized");
  }

  // Find all test students whose names start with known test prefixes
  const testStudents = await prisma.student.findMany({
    where: {
      OR: [
        { name: { startsWith: 'TEST_MMOS_', mode: 'insensitive' } },
        { name: { startsWith: 'ZZTEST', mode: 'insensitive' } },
        { name: { startsWith: 'QA0813', mode: 'insensitive' } },
      ]
    },
    select: { id: true, name: true }
  });

  let purgedCount = 0;
  for (const s of testStudents) {
    await prisma.$transaction([
      prisma.attendance.deleteMany({ where: { student_id: s.id } }),
      prisma.enrollment.deleteMany({ where: { student_id: s.id } }),
      prisma.fideRating.deleteMany({ where: { student_id: s.id } }),
      prisma.invoice.deleteMany({ where: { student_id: s.id } }),
      prisma.notification.deleteMany({ where: { student_id: s.id } }),
      prisma.package.deleteMany({ where: { student_id: s.id } }),
      prisma.progressLog.deleteMany({ where: { student_id: s.id } }),
      prisma.report.deleteMany({ where: { student_id: s.id } }),
      prisma.studentSkill.deleteMany({ where: { student_id: s.id } }),
      prisma.tournamentReport.deleteMany({ where: { student_id: s.id } }),
      prisma.student.delete({ where: { id: s.id } }),
    ]);
    purgedCount++;
  }

  await logAuditDB(session.user.id, 'PURGE_TEST_STUDENTS', 'system', null, { purgedCount, students: testStudents.map(s => s.name) });

  return { success: true, purgedCount, purgedNames: testStudents.map(s => s.name) };
}

function getDayNumber(day: string): number {
  const map: Record<string, number> = {
    'sunday': 0, 'sun': 0,
    'monday': 1, 'mon': 1,
    'tuesday': 2, 'tue': 2,
    'wednesday': 3, 'wed': 3,
    'thursday': 4, 'thu': 4,
    'friday': 5, 'fri': 5,
    'saturday': 6, 'sat': 6
  };
  return map[day.toLowerCase()] ?? 1; // default Monday
}

export async function generateSessionsForEnrollment(studentId: string, slotId: string, customCount?: number) {
  const slot = await prisma.scheduleSlot.findUnique({
    where: { id: slotId }
  });
  if (!slot) return;

  // Decide count based on active package classes_remaining (max 24)
  let count = customCount || 12;
  if (!customCount) {
    const activePkgs = await prisma.package.findMany({
      where: {
        student_id: studentId,
        frozen: false,
        kind: { notIn: ['unbilled', 'settled'] },
        classes_remaining: { gt: 0 }
      }
    });
    const totalRemaining = activePkgs.reduce((sum, p) => sum + p.classes_remaining, 0);
    count = Math.min(Math.max(totalRemaining, 12), 24);
  }

  const dayNum = getDayNumber(slot.day);
  const today = new Date();
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const dates: Date[] = [];
  let curr = new Date(todayMidnight.getTime());

  while (dates.length < count) {
    if (curr.getDay() === dayNum) {
      dates.push(new Date(curr.getTime()));
    }
    curr.setDate(curr.getDate() + 1);
  }

  // Skip generating duplicates
  for (const targetDate of dates) {
    const existing = await prisma.classSession.findFirst({
      where: {
        student_id: studentId,
        slot_id: slotId,
        scheduled_date: targetDate
      }
    });
    if (!existing) {
      await prisma.classSession.create({
        data: {
          student_id: studentId,
          slot_id: slotId,
          scheduled_date: targetDate,
          status: 'scheduled'
        }
      });
    }
  }
}

export async function rescheduleSession(sessionId: string, newDateStr: string, note?: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk' && session.user.role !== 'coach') {
    throw new Error("Unauthorized");
  }

  const existing = await prisma.classSession.findUnique({
    where: { id: sessionId }
  });
  if (!existing) throw new Error("Session not found");

  const newDate = new Date(newDateStr);
  const newDateMidnight = new Date(newDate.getFullYear(), newDate.getMonth(), newDate.getDate());

  await prisma.classSession.update({
    where: { id: sessionId },
    data: {
      scheduled_date: newDateMidnight,
      original_date: existing.original_date || existing.scheduled_date,
      status: 'rescheduled',
      note: note || existing.note
    }
  });

  return { success: true };
}

export async function cancelSession(sessionId: string, note?: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk' && session.user.role !== 'coach') {
    throw new Error("Unauthorized");
  }

  await prisma.classSession.update({
    where: { id: sessionId },
    data: {
      status: 'cancelled',
      note: note || 'Cancelled'
    }
  });

  return { success: true };
}

export async function generateSessionsForStudentPackage(
  studentId: string,
  totalClasses: number,
  startDateStr?: string | Date
) {
  // 1. Get student enrollments
  const enrollments = await prisma.enrollment.findMany({
    where: { student_id: studentId },
    include: { slot: true }
  });

  if (enrollments.length === 0) return;

  const startDate = startDateStr ? new Date(startDateStr) : new Date();
  const startMidnight = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());

  // Determine the clearing date (earliest of startMidnight or any enrollment's start_date)
  let earliestDate = new Date(startMidnight.getTime());
  for (const enr of enrollments) {
    if (enr.start_date) {
      const enrStart = new Date(enr.start_date);
      const enrStartMid = new Date(enrStart.getFullYear(), enrStart.getMonth(), enrStart.getDate());
      if (enrStartMid < earliestDate) {
        earliestDate = enrStartMid;
      }
    }
  }

  // 2. Generate future candidate dates for each slot's day
  const candidateSessions: Array<{ date: Date; slotId: string }> = [];

  for (const enr of enrollments) {
    const slot = enr.slot;
    const dayNum = getDayNumber(slot.day);
    
    const slotStartDate = enr.start_date ? new Date(enr.start_date) : startMidnight;
    const slotStartMidnight = new Date(slotStartDate.getFullYear(), slotStartDate.getMonth(), slotStartDate.getDate());
    const slotEndDate = enr.end_date ? new Date(enr.end_date) : null;
    const slotEndMidnight = slotEndDate ? new Date(slotEndDate.getFullYear(), slotEndDate.getMonth(), slotEndDate.getDate()) : null;

    let curr = new Date(slotStartMidnight.getTime());
    for (let w = 0; w < 52; w++) {
      const currDay = curr.getDay();
      let diff = dayNum - currDay;
      if (diff < 0) diff += 7;
      
      const targetDate = new Date(curr.getTime());
      targetDate.setDate(curr.getDate() + diff);
      
      if (slotEndMidnight && targetDate > slotEndMidnight) {
        break;
      }
      
      candidateSessions.push({
        date: targetDate,
        slotId: slot.id
      });
      
      curr.setDate(curr.getDate() + 7);
    }
  }

  // 3. Sort candidates chronologically
  candidateSessions.sort((a, b) => a.date.getTime() - b.date.getTime());

  // 4. Delete future scheduled sessions (status = 'scheduled') starting from the earliest date
  await prisma.classSession.deleteMany({
    where: {
      student_id: studentId,
      scheduled_date: { gte: earliestDate },
      status: 'scheduled'
    }
  });

  // 5. Select the first `totalClasses` candidate sessions and create them
  const sessionsToCreate = candidateSessions.slice(0, totalClasses);

  for (const item of sessionsToCreate) {
    const existing = await prisma.classSession.findFirst({
      where: {
        student_id: studentId,
        slot_id: item.slotId,
        scheduled_date: item.date
      }
    });

    if (!existing) {
      await prisma.classSession.create({
        data: {
          student_id: studentId,
          slot_id: item.slotId,
          scheduled_date: item.date,
          status: 'scheduled'
        }
      });
    }
  }
}

export async function updateStudentSlots(
  studentId: string,
  slotsInput: string[] | { slotId: string; startDate?: string | null; endDate?: string | null }[]
) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }

  // 1. Clear old enrollments and insert new ones
  await prisma.enrollment.deleteMany({
    where: { student_id: studentId }
  });

  const slotsData = Array.isArray(slotsInput) && typeof slotsInput[0] === 'string'
    ? (slotsInput as string[]).map(id => ({ slotId: id, startDate: null, endDate: null }))
    : (slotsInput as { slotId: string; startDate?: string | null; endDate?: string | null }[]);

  for (const item of slotsData) {
    const cleanId = item.slotId.startsWith('slot-') ? item.slotId.replace('slot-', '') : item.slotId;
    await prisma.enrollment.create({
      data: {
        student_id: studentId,
        slot_id: cleanId,
        start_date: item.startDate ? new Date(item.startDate) : null,
        end_date: item.endDate ? new Date(item.endDate) : null
      }
    });
  }

  // 2. Find active packages for this student and count remaining classes
  const activePackages = await prisma.package.findMany({
    where: {
      student_id: studentId,
      frozen: false,
      kind: { notIn: ['unbilled', 'settled'] },
      classes_remaining: { gt: 0 }
    }
  });

  const totalRemaining = activePackages.reduce((sum, p) => sum + p.classes_remaining, 0);

  // 3. Re-generate sessions for the remaining balance starting from today
  if (totalRemaining > 0) {
    let earliestStart: string | undefined = undefined;
    for (const item of slotsData) {
      if (item.startDate) {
        if (!earliestStart || item.startDate < earliestStart) {
          earliestStart = item.startDate;
        }
      }
    }
    await generateSessionsForStudentPackage(studentId, totalRemaining, earliestStart);
  }

  return { success: true };
}

export async function deleteScheduleSlot(slotId: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }
  const cleanId = slotId.startsWith('slot-') ? slotId.replace('slot-', '') : slotId;
  
  const slot = await prisma.scheduleSlot.findUnique({ where: { id: cleanId } });
  if (!slot) return null;

  const enrollments = await prisma.enrollment.findMany({ where: { slot_id: cleanId } });

  await prisma.pendingDeletion.create({
    data: {
      entityType: 'schedule_slot',
      entityId: cleanId,
      entityName: `${slot.day} ${slot.time} slot`,
      entityData: JSON.stringify({ scheduleSlot: slot, enrollments }),
      deletedBy: session.user.name || 'Staff'
    }
  });

  // Clean up any enrollments pointing to this slot
  await prisma.enrollment.deleteMany({
    where: { slot_id: cleanId }
  });

  return await prisma.scheduleSlot.delete({
    where: { id: cleanId }
  });
}

export async function getActivePendingDeletions() {
  const limit = new Date(Date.now() - 20 * 1000); // 20 seconds ago
  return await prisma.pendingDeletion.findMany({
    where: {
      deletedAt: { gte: limit },
      confirmed: false
    },
    orderBy: { deletedAt: 'desc' }
  });
}

export async function dismissPendingDeletion(id: string) {
  return await prisma.pendingDeletion.update({
    where: { id },
    data: { confirmed: true }
  });
}

export async function undoDeletion(id: string) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }

  const record = await prisma.pendingDeletion.findUnique({
    where: { id }
  });

  if (!record) {
    throw new Error("Pending deletion record not found");
  }

  const data = JSON.parse(record.entityData);

  if (record.entityType === 'student') {
    await prisma.$transaction([
      prisma.student.create({ data: data.student }),
      ...(data.fideRatings || []).map((x: any) => prisma.fideRating.create({ data: x })),
      ...(data.packages || []).map((x: any) => prisma.package.create({ data: x })),
      ...(data.attendance || []).map((x: any) => prisma.attendance.create({ data: x })),
      ...(data.invoices || []).map((x: any) => prisma.invoice.create({ data: x })),
      ...(data.enrollments || []).map((x: any) => prisma.enrollment.create({ data: x })),
      ...(data.progressLogs || []).map((x: any) => prisma.progressLog.create({ data: x })),
      ...(data.tournamentReports || []).map((x: any) => prisma.tournamentReport.create({ data: x })),
      ...(data.studentSkills || []).map((x: any) => prisma.studentSkill.create({ data: x })),
      ...(data.notifications || []).map((x: any) => prisma.notification.create({ data: x })),
      ...(data.reports || []).map((x: any) => prisma.report.create({ data: x }))
    ]);
  } else if (record.entityType === 'package') {
    await prisma.package.create({ data: data.package });
  } else if (record.entityType === 'invoice') {
    await prisma.invoice.create({ data: data.invoice });
  } else if (record.entityType === 'attendance') {
    await prisma.attendance.create({ data: data.attendance });
  } else if (record.entityType === 'coach') {
    await prisma.coach.update({
      where: { id: record.entityId },
      data: { active: true }
    });
  } else if (record.entityType === 'schedule_slot') {
    await prisma.$transaction([
      prisma.scheduleSlot.create({ data: data.scheduleSlot }),
      ...(data.enrollments || []).map((x: any) => prisma.enrollment.create({ data: x }))
    ]);
  }

  await prisma.pendingDeletion.delete({
    where: { id }
  });

  return { success: true };
}

export async function updateScheduleSlot(slotId: string, payload: any) {
  const session = await verifySession();
  if (session.user.role !== 'owner' && session.user.role !== 'front_desk') {
    throw new Error("Unauthorized");
  }
  const cleanId = slotId.startsWith('slot-') ? slotId.replace('slot-', '') : slotId;

  // Check for conflicts: find all slots for this coach on the same day except the current slot
  const existingSlots = await prisma.scheduleSlot.findMany({
    where: {
      coach_id: payload.coach_id,
      day: payload.day,
      id: { not: cleanId }
    }
  });

  const newRange = parseTimeRange(payload.time);
  for (const slot of existingSlots) {
    const range = parseTimeRange(slot.time);
    if (rangesOverlap(newRange, range)) {
      throw new Error(`Conflict: Coach already has a scheduled class on ${payload.day} at ${slot.time.replace('::', '-')}`);
    }
  }

  return await prisma.scheduleSlot.update({
    where: { id: cleanId },
    data: {
      centre_id: payload.centre_id,
      coach_id: payload.coach_id,
      day: payload.day,
      time: payload.time,
      level: payload.level,
      capacity: payload.capacity || 10,
      is_summer_camp: payload.is_summer_camp || false
    }
  });
}

export async function getMonthlyPerformanceData(filterCentre: string = 'All') {
  noStore();

  const MONTHS = [
    "Mar 2024","Apr 2024","May 2024","Jun 2024","Jul 2024","Aug 2024",
    "Sep 2024","Oct 2024","Nov 2024","Dec 2024","Jan 2025","Feb 2025",
    "Mar 2025","Apr 2025","May 2025","Jun 2025","Jul 2025","Aug 2025",
    "Sep 2025","Oct 2025","Nov 2025","Dec 2025","Jan 2026","Feb 2026",
    "Mar 2026","Apr 2026","May 2026","Jun 2026","Jul 2026","Aug 2026"
  ];

  const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  const getKey = (d: Date) => `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;

  // Resolve centre filter
  let centreId: string | null = null;
  if (filterCentre !== 'All') {
    const c = await prisma.centre.findFirst({ where: { name: filterCentre } });
    centreId = c?.id || null;
  }

  // Fetch all data in parallel
  const [students, attendance, packages, invoices] = await Promise.all([
    prisma.student.findMany({
      select: { id: true, join_date: true, centre_id: true }
    }),
    prisma.attendance.findMany({
      where: { status: { in: ['present', 'makeup'] } },
      select: { student_id: true, date: true, duration: true, status: true }
    }),
    prisma.package.findMany({
      select: { id: true, student_id: true, start_date: true, kind: true }
    }),
    prisma.invoice.findMany({
      where: { status: 'paid' },
      select: { id: true, student_id: true, package_id: true, amount: true, created_at: true }
    })
  ]);

  // Build student centre lookup
  const studentCentreMap = new Map<string, string>();
  students.forEach(s => { if (s.centre_id) studentCentreMap.set(s.id, s.centre_id); });

  // Filter by centre if needed
  const filteredStudentIds = centreId
    ? new Set(students.filter(s => s.centre_id === centreId).map(s => s.id))
    : null;

  const inScope = (studentId: string) => !filteredStudentIds || filteredStudentIds.has(studentId);

  // Package lookup
  const pkgMap = new Map<string, { start_date: Date; kind: string }>();
  packages.forEach(p => pkgMap.set(p.id, { start_date: p.start_date, kind: p.kind }));

  let cumulative = 0;
  const results = MONTHS.map(m => {
    // New enrolments: students whose join_date falls in this month
    const newEnrolments = students.filter(s =>
      inScope(s.id) && s.join_date && getKey(new Date(s.join_date)) === m
    ).length;
    cumulative += newEnrolments;

    // Attendance for this month
    const monthAtts = attendance.filter(a =>
      inScope(a.student_id) && a.date && getKey(new Date(a.date)) === m
    );
    const activeStudentIds = new Set(monthAtts.map(a => a.student_id));
    const totalClasses = monthAtts.length;
    const totalHours = monthAtts.reduce((sum, a) => sum + (Number(a.duration) || 1), 0);

    // Revenue: paid invoices whose linked package started this month
    const monthRevenue = invoices
      .filter(i => {
        if (!inScope(i.student_id)) return false;
        const pkg = pkgMap.get(i.package_id || '');
        const dateToCheck = pkg ? new Date(pkg.start_date) : new Date(i.created_at);
        return getKey(dateToCheck) === m;
      })
      .reduce((sum, i) => sum + Number(i.amount), 0);

    // New vs Old package payments
    const monthPkgInvs = invoices.filter(i => {
      if (!inScope(i.student_id)) return false;
      const pkg = pkgMap.get(i.package_id || '');
      const dateToCheck = pkg ? new Date(pkg.start_date) : new Date(i.created_at);
      return getKey(dateToCheck) === m;
    });
    const newStudentPayments = monthPkgInvs.filter(i => {
      const pkg = pkgMap.get(i.package_id || '');
      return pkg?.kind === 'new';
    }).length;
    const oldStudentPayments = monthPkgInvs.length - newStudentPayments;

    return {
      month: m,
      newEnrolments,
      cumulativeEnrolments: cumulative,
      activeStudentsCount: activeStudentIds.size,
      totalClasses,
      totalHours,
      revenue: Math.round(monthRevenue),
      newStudentPayments,
      oldStudentPayments
    };
  });

  return JSON.parse(JSON.stringify(results));
}

export async function getAllAttendanceForCharts() {
  noStore();
  const atts = await prisma.attendance.findMany({
    select: {
      id: true,
      student_id: true,
      coach_id: true,
      slot_id: true,
      date: true,
      status: true
    }
  });

  return JSON.parse(JSON.stringify(atts.map(a => ({
    id: a.id,
    student_id: a.student_id,
    coach_id: a.coach_id,
    slot_id: a.slot_id,
    date: a.date ? a.date.toISOString().split('T')[0] : '',
    status: a.status
  }))));
}
