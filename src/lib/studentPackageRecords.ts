import type { Student, Package, Attendance, Coach, Centre, Tier, Invoice } from './db';

export type RenewalGroupKey =
  | 'overdue'
  | '1_to_5'
  | '6_to_10'
  | '11_to_20'
  | '20_plus'
  | 'not_started'
  | 'finished_not_attending'
  | 'no_package';

export interface RenewalGroupMeta {
  key: RenewalGroupKey;
  label: string;
  shortLabel: string;
  order: number;
  inActivePackagesSheet: boolean;
}

export const RENEWAL_GROUPS: RenewalGroupMeta[] = [
  {
    key: 'overdue',
    label: '1. OVERDUE – attending with no classes left: chase payment now',
    shortLabel: '1. OVERDUE (chase payment)',
    order: 1,
    inActivePackagesSheet: true,
  },
  {
    key: '1_to_5',
    label: '2. 1–5 classes left: renew this week',
    shortLabel: '2. 1–5 classes left',
    order: 2,
    inActivePackagesSheet: true,
  },
  {
    key: '6_to_10',
    label: '3. 6–10 classes left: send renewal reminder',
    shortLabel: '3. 6–10 classes left',
    order: 3,
    inActivePackagesSheet: true,
  },
  {
    key: '11_to_20',
    label: '4. 11–20 classes left: on radar',
    shortLabel: '4. 11–20 classes left',
    order: 4,
    inActivePackagesSheet: true,
  },
  {
    key: '20_plus',
    label: '5. More than 20 classes left: healthy',
    shortLabel: '5. 20+ classes left',
    order: 5,
    inActivePackagesSheet: true,
  },
  {
    key: 'not_started',
    label: '6. Package bought, not started yet',
    shortLabel: '6. Not started yet',
    order: 6,
    inActivePackagesSheet: true,
  },
  {
    key: 'finished_not_attending',
    label: '7. No classes left, not attending',
    shortLabel: '7. No classes left',
    order: 7,
    inActivePackagesSheet: true,
  },
  {
    key: 'no_package',
    label: 'No package',
    shortLabel: 'No package',
    order: 8,
    inActivePackagesSheet: false,
  },
];

export interface AllocatedPackageRow {
  packageId: string;
  pkgNo: number;
  packageDateTaken: string | null;
  noOfClasses: number;
  startDate: string | null;
  endDate: string | null;
  status: 'Finished' | 'Active' | 'Not started';
  classesUsed: number;
  remaining: number;
  amountAed: number;
  ratePerClassAed: number;
}

export interface StudentPackageRecord {
  studentId: string;
  name: string;
  displayId: string;
  centreId: string;
  centreName: string;
  isActiveInZoho: boolean;
  zohoStatusLabel: 'Active' | 'Inactive';
  coachName: string;
  attendedTotal: number;
  boughtTotal: number;
  remainingTotal: number;
  overdueCount: number; // positive number when overdue (e.g. 26 for -26)
  overdueSince: string | null;
  overdueValueAed: number;
  group: RenewalGroupKey;
  statusBannerType: 'overdue' | 'active' | 'finished' | 'no_package';
  statusBannerText: string;
  packages: AllocatedPackageRow[];
  finishedPackages: AllocatedPackageRow[];
  activePackagesForChase: AllocatedPackageRow[];
}

export interface CentreSummaryRow {
  centreName: string;
  students: number;
  activeInZoho: number;
  greenRemaining: number;
  redOverdue: number;
  finishedNothingLeft: number;
  noPackage: number;
  classesRemainingTotal: number;
  overdueClassesTotal: number;
  overdueValueAed: number;
}

export interface ChaseListSummaryRow {
  key: RenewalGroupKey;
  label: string;
  byCentre: Record<string, { all: number; activeInZoho: number }>;
}

export interface StudentPackageRecordsReport {
  generatedAt: string;
  latestAttendanceDate: string | null;
  centres: string[];
  records: StudentPackageRecord[];
  centreSummaries: CentreSummaryRow[];
  totalSummary: CentreSummaryRow;
  chaseListSummary: ChaseListSummaryRow[];
}

function toIsoDate(val: string | Date | null | undefined): string | null {
  if (!val) return null;
  const d = new Date(val);
  if (isNaN(d.getTime())) return null;
  return d.toISOString().split('T')[0];
}

export function formatShortDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  const d = new Date(isoDate + 'T00:00:00Z');
  if (isNaN(d.getTime())) return isoDate;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = months[d.getUTCMonth()];
  const yr = String(d.getUTCFullYear()).slice(-2);
  return `${day}-${mon}-${yr}`;
}

export function buildStudentPackageRecordsReport(params: {
  students: Student[];
  packages: Package[];
  attendance: Attendance[];
  coaches: Coach[];
  centres: Centre[];
  tiers: Tier[];
  invoices: Invoice[];
}): StudentPackageRecordsReport {
  const { students, packages, attendance, coaches, centres, tiers, invoices } = params;

  const coachMap = new Map<string, Coach>();
  coaches.forEach(c => coachMap.set(c.id, c));

  const centreMap = new Map<string, Centre>();
  centres.forEach(c => centreMap.set(c.id, c));

  const tierMap = new Map<string, Tier>();
  tiers.forEach(t => tierMap.set(t.id, t));

  const invoiceByPkg = new Map<string, Invoice>();
  invoices.forEach(inv => {
    if (inv.package_id) invoiceByPkg.set(inv.package_id, inv);
  });

  // Group present attendance by student_id sorted oldest-first
  // Note: "Classes used = attendance (Present, by class duration) allocated oldest-first to packages in payment order."
  const presentAttByStudent = new Map<string, Attendance[]>();
  let latestAttIso: string | null = null;

  attendance.forEach(att => {
    if (att.status !== 'present') return;
    const iso = toIsoDate(att.date);
    if (iso && (!latestAttIso || iso > latestAttIso)) {
      latestAttIso = iso;
    }
    const list = presentAttByStudent.get(att.student_id) || [];
    list.push(att);
    presentAttByStudent.set(att.student_id, list);
  });

  presentAttByStudent.forEach(list => {
    list.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  });

  // Group valid class packages by student_id (exclude tournament & unbilled/settled placeholders)
  const pkgsByStudent = new Map<string, Package[]>();
  packages.forEach(pkg => {
    if (pkg.kind === 'tournament' || pkg.kind === 'unbilled' || pkg.kind === 'settled') return;
    const list = pkgsByStudent.get(pkg.student_id) || [];
    list.push(pkg);
    pkgsByStudent.set(pkg.student_id, list);
  });

  pkgsByStudent.forEach(list => {
    list.sort((a, b) => {
      const da = a.start_date ? new Date(a.start_date).getTime() : 0;
      const db = b.start_date ? new Date(b.start_date).getTime() : 0;
      if (da !== db) return da - db;
      return a.id.localeCompare(b.id);
    });
  });

  const records: StudentPackageRecord[] = [];
  const centreNamesSet = new Set<string>();

  students.forEach(s => {
    const centre = centreMap.get(s.centre_id);
    const centreName = centre?.name || (s.centre_id === 'c-2' ? 'JLT' : 'Bay Avenue');
    centreNamesSet.add(centreName);

    const coach = s.coach_id ? coachMap.get(s.coach_id) : undefined;
    const coachName = coach?.name || 'Unassigned';

    const prefix = centreName.slice(0, 3).toUpperCase();
    const customId = (s.flags as any)?.custom_student_id;
    const displayId = customId
      ? String(customId)
      : s.fide_id
      ? (s.fide_id.includes('-') ? s.fide_id : `${prefix}-${s.fide_id}`)
      : 'no ID';

    const isActiveInZoho = s.status === 'active' && !(s.flags as any)?.inactive;
    const zohoStatusLabel: 'Active' | 'Inactive' = isActiveInZoho ? 'Active' : 'Inactive';

    const studentAtts = presentAttByStudent.get(s.id) || [];
    const studentPkgs = pkgsByStudent.get(s.id) || [];

    // Expand each attendance into unit-level or duration-weighted consumption
    const attendedTotal = studentAtts.reduce((sum, a) => sum + (Number(a.duration) || 1), 0);
    const boughtTotal = studentPkgs.reduce((sum, p) => sum + p.classes_total + (p.bonus_classes || 0), 0);

    // Allocate attended classes oldest-first across packages in payment order
    let attUnitsRemaining = attendedTotal;
    let attIdx = 0;
    let attUnitInCurrent = 0; // how many units of studentAtts[attIdx] have been consumed

    const getNextAttendanceDate = (unitsNeeded: number): { firstDate: string | null; lastDate: string | null } => {
      if (unitsNeeded <= 0 || attIdx >= studentAtts.length) {
        return { firstDate: null, lastDate: null };
      }
      let firstDate: string | null = null;
      let lastDate: string | null = null;
      let left = unitsNeeded;

      while (left > 0 && attIdx < studentAtts.length) {
        const currentAtt = studentAtts[attIdx];
        const currentDur = Number(currentAtt.duration) || 1;
        const availInCurrent = Math.max(0, currentDur - attUnitInCurrent);
        const attDate = toIsoDate(currentAtt.date);

        if (!firstDate && attDate) firstDate = attDate;
        if (attDate) lastDate = attDate;

        if (availInCurrent <= left) {
          left -= availInCurrent;
          attIdx++;
          attUnitInCurrent = 0;
        } else {
          attUnitInCurrent += left;
          left = 0;
        }
      }
      return { firstDate, lastDate };
    };

    const allocatedPkgs: AllocatedPackageRow[] = [];
    let lastRatePerClass = 0;

    studentPkgs.forEach((pkg, idx) => {
      const pkgNo = (pkg as any).package_number || idx + 1;
      const noOfClasses = pkg.classes_total + (pkg.bonus_classes || 0);
      const classesUsed = Math.min(noOfClasses, Math.max(0, attUnitsRemaining));
      attUnitsRemaining = Math.max(0, attUnitsRemaining - classesUsed);
      const remaining = Math.max(0, noOfClasses - classesUsed);

      const { firstDate, lastDate } = getNextAttendanceDate(classesUsed);

      const pkgInvoice = invoiceByPkg.get(pkg.id);
      let amountAed = 0;
      if (pkgInvoice && pkgInvoice.amount !== undefined && pkgInvoice.amount !== null) {
        amountAed = Number(pkgInvoice.amount);
      } else if (pkg.tier_id) {
        const tier = tierMap.get(pkg.tier_id);
        if (tier?.price) {
          const disc = pkg.discount_pct ? Number(pkg.discount_pct) : 0;
          amountAed = Math.round(Number(tier.price) * (1 - disc / 100));
        }
      }
      const ratePerClassAed = noOfClasses > 0 && amountAed > 0 ? Math.round(amountAed / noOfClasses) : 95;
      if (ratePerClassAed > 0) lastRatePerClass = ratePerClassAed;

      let status: 'Finished' | 'Active' | 'Not started' = 'Active';
      if (remaining === 0 && noOfClasses > 0) {
        status = 'Finished';
      } else if (classesUsed === 0) {
        status = 'Not started';
      } else {
        status = 'Active';
      }

      const packageDateTaken = toIsoDate(pkg.start_date);
      const startDate =
        toIsoDate((pkg as any).first_class_date) ||
        firstDate ||
        (classesUsed > 0 ? packageDateTaken : null);

      const endDate =
        status === 'Finished'
          ? toIsoDate(pkg.ended_at) || lastDate || toIsoDate(pkg.expiry_date)
          : null;

      allocatedPkgs.push({
        packageId: pkg.id,
        pkgNo,
        packageDateTaken,
        noOfClasses,
        startDate,
        endDate,
        status,
        classesUsed,
        remaining,
        amountAed,
        ratePerClassAed,
      });
    });

    // Any remaining attendance beyond all bought packages is overdue!
    const overdueCount = Math.max(0, attendedTotal - boughtTotal);
    let overdueSince: string | null = null;
    if (overdueCount > 0 && attIdx < studentAtts.length) {
      overdueSince = toIsoDate(studentAtts[attIdx].date);
    }

    const remainingTotal = Math.max(0, boughtTotal - attendedTotal);
    const estRate = lastRatePerClass > 0 ? lastRatePerClass : 95;
    const overdueValueAed = overdueCount * estRate;

    // Determine renewal chase group & banner
    let group: RenewalGroupKey;
    let statusBannerType: 'overdue' | 'active' | 'finished' | 'no_package';
    let statusBannerText: string;

    if (overdueCount > 0) {
      group = 'overdue';
      statusBannerType = 'overdue';
      statusBannerText = overdueSince
        ? `OVERDUE – attending with no package left (since ${formatShortDate(overdueSince)})`
        : 'OVERDUE – attending with no package left';
    } else if (studentPkgs.length === 0) {
      group = 'no_package';
      statusBannerType = 'no_package';
      statusBannerText = 'No package on record';
    } else if (remainingTotal === 0) {
      group = 'finished_not_attending';
      statusBannerType = 'finished';
      statusBannerText = 'All packages finished – nothing remaining, no extra classes';
    } else {
      // Has remaining classes > 0
      const allNotStarted = allocatedPkgs.every(p => p.status === 'Not started');
      if (allNotStarted) {
        group = 'not_started';
      } else if (remainingTotal <= 5) {
        group = '1_to_5';
      } else if (remainingTotal <= 10) {
        group = '6_to_10';
      } else if (remainingTotal <= 20) {
        group = '11_to_20';
      } else {
        group = '20_plus';
      }
      statusBannerType = 'active';
      statusBannerText = 'ACTIVE – classes remaining';
    }

    const finishedPackages = allocatedPkgs.filter(p => p.status === 'Finished');
    // For Active packages sheet: show non-finished packages, or if none (e.g. overdue / finished_not_attending), show the latest package
    const nonFinished = allocatedPkgs.filter(p => p.status !== 'Finished');
    const activePackagesForChase =
      nonFinished.length > 0
        ? nonFinished
        : allocatedPkgs.length > 0
        ? [allocatedPkgs[allocatedPkgs.length - 1]]
        : [];

    records.push({
      studentId: s.id,
      name: s.name,
      displayId,
      centreId: s.centre_id,
      centreName,
      isActiveInZoho,
      zohoStatusLabel,
      coachName,
      attendedTotal,
      boughtTotal,
      remainingTotal,
      overdueCount,
      overdueSince,
      overdueValueAed,
      group,
      statusBannerType,
      statusBannerText,
      packages: allocatedPkgs,
      finishedPackages,
      activePackagesForChase,
    });
  });

  // Sort records alphabetically by student name
  records.sort((a, b) => a.name.localeCompare(b.name));

  // Order centres: Bay Avenue first, then JLT, then any others alphabetically
  const orderedCentres = Array.from(centreNamesSet).sort((a, b) => {
    if (a === 'Bay Avenue') return -1;
    if (b === 'Bay Avenue') return 1;
    if (a === 'JLT') return -1;
    if (b === 'JLT') return 1;
    return a.localeCompare(b);
  });

  // Compute Centre Summaries
  const centreSummaries: CentreSummaryRow[] = orderedCentres.map(cName => {
    const cRecs = records.filter(r => r.centreName === cName);
    return {
      centreName: cName,
      students: cRecs.length,
      activeInZoho: cRecs.filter(r => r.isActiveInZoho).length,
      greenRemaining: cRecs.filter(r => r.remainingTotal > 0).length,
      redOverdue: cRecs.filter(r => r.overdueCount > 0).length,
      finishedNothingLeft: cRecs.filter(r => r.group === 'finished_not_attending').length,
      noPackage: cRecs.filter(r => r.group === 'no_package').length,
      classesRemainingTotal: cRecs.reduce((s, r) => s + r.remainingTotal, 0),
      overdueClassesTotal: cRecs.reduce((s, r) => s + r.overdueCount, 0),
      overdueValueAed: cRecs.reduce((s, r) => s + r.overdueValueAed, 0),
    };
  });

  const totalSummary: CentreSummaryRow = {
    centreName: 'Total',
    students: centreSummaries.reduce((s, c) => s + c.students, 0),
    activeInZoho: centreSummaries.reduce((s, c) => s + c.activeInZoho, 0),
    greenRemaining: centreSummaries.reduce((s, c) => s + c.greenRemaining, 0),
    redOverdue: centreSummaries.reduce((s, c) => s + c.redOverdue, 0),
    finishedNothingLeft: centreSummaries.reduce((s, c) => s + c.finishedNothingLeft, 0),
    noPackage: centreSummaries.reduce((s, c) => s + c.noPackage, 0),
    classesRemainingTotal: centreSummaries.reduce((s, c) => s + c.classesRemainingTotal, 0),
    overdueClassesTotal: centreSummaries.reduce((s, c) => s + c.overdueClassesTotal, 0),
    overdueValueAed: centreSummaries.reduce((s, c) => s + c.overdueValueAed, 0),
  };

  // Compute Renewal Chase List Summary
  const chaseListSummary: ChaseListSummaryRow[] = RENEWAL_GROUPS.filter(g => g.inActivePackagesSheet).map(g => {
    const byCentre: Record<string, { all: number; activeInZoho: number }> = {};
    orderedCentres.forEach(cName => {
      const matching = records.filter(r => r.centreName === cName && r.group === g.key);
      byCentre[cName] = {
        all: matching.length,
        activeInZoho: matching.filter(r => r.isActiveInZoho).length,
      };
    });
    return {
      key: g.key,
      label: g.label,
      byCentre,
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    latestAttendanceDate: latestAttIso,
    centres: orderedCentres,
    records,
    centreSummaries,
    totalSummary,
    chaseListSummary,
  };
}
