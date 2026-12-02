import * as XLSX from 'xlsx';
import {
  StudentPackageRecordsReport,
  StudentPackageRecord,
  AllocatedPackageRow,
  RENEWAL_GROUPS,
  formatShortDate,
} from './studentPackageRecords';

const PKG_HEADER = [
  'No of package',
  'Package date taken',
  'No of classes',
  'Start date',
  'End date',
  'Status',
  'Classes used',
  'Remaining',
];

function formatDateCell(iso: string | null): string | null {
  if (!iso) return null;
  return formatShortDate(iso);
}

function appendStudentBlock(
  rows: any[][],
  rec: StudentPackageRecord,
  pkgs: AllocatedPackageRow[],
  mode: 'students' | 'active' | 'finished'
) {
  rows.push([
    `${rec.name}   ·   ${rec.displayId}   ·   Status: ${rec.zohoStatusLabel}   ·   Coach: ${rec.coachName}   ·   Attended: ${rec.attendedTotal} of ${rec.boughtTotal} bought`,
  ]);

  if (pkgs.length > 0) {
    rows.push(PKG_HEADER);
    pkgs.forEach(p => {
      rows.push([
        p.pkgNo,
        formatDateCell(p.packageDateTaken),
        p.noOfClasses,
        formatDateCell(p.startDate),
        formatDateCell(p.endDate),
        p.status,
        p.classesUsed,
        p.remaining,
      ]);
    });
  }

  if (mode === 'finished') {
    const totalFinished = pkgs.reduce((s, p) => s + p.noOfClasses, 0);
    rows.push(['Total classes in finished packages', null, null, null, null, null, null, totalFinished]);
  } else if (rec.statusBannerType === 'overdue') {
    rows.push([rec.statusBannerText, null, null, null, null, null, 'Overdue', -rec.overdueCount]);
  } else if (rec.statusBannerType === 'active') {
    rows.push([rec.statusBannerText, null, null, null, null, null, 'Remaining', rec.remainingTotal]);
  } else if (rec.statusBannerType === 'finished') {
    rows.push([rec.statusBannerText, null, null, null, null, null, 'Remaining', 0]);
  } else {
    rows.push(['No package on record', null, null, null, null, null, 'Remaining', 0]);
  }

  rows.push([]);
}

function setColWidths(ws: XLSX.WorkSheet, widths: number[]) {
  ws['!cols'] = widths.map(wch => ({ wch }));
}

export function exportStudentPackageRecordsXlsx(report: StudentPackageRecordsReport) {
  const wb = XLSX.utils.book_new();
  const asOfLabel = report.latestAttendanceDate ? formatShortDate(report.latestAttendanceDate) : formatShortDate(report.generatedAt.split('T')[0]);
  const centresJoined = report.centres.join(' & ');

  // 1. Summary Sheet
  const summaryRows: any[][] = [];
  summaryRows.push([`Student package records – ${centresJoined} (as of ${asOfLabel} attendance)`]);
  summaryRows.push([]);
  summaryRows.push([
    'Centre',
    'Students',
    'Active Students',
    'Green: classes remaining',
    'Red: overdue',
    'Finished, nothing left',
    'No package',
    'Classes remaining (total)',
    'Overdue classes (total)',
    'Overdue value AED (approx.)',
  ]);

  report.centreSummaries.forEach(c => {
    summaryRows.push([
      c.centreName,
      c.students,
      c.activeInZoho,
      c.greenRemaining,
      c.redOverdue,
      c.finishedNothingLeft,
      c.noPackage,
      c.classesRemainingTotal,
      c.overdueClassesTotal,
      c.overdueValueAed,
    ]);
  });

  const t = report.totalSummary;
  summaryRows.push([
    t.centreName,
    t.students,
    t.activeInZoho,
    t.greenRemaining,
    t.redOverdue,
    t.finishedNothingLeft,
    t.noPackage,
    t.classesRemainingTotal,
    t.overdueClassesTotal,
    t.overdueValueAed,
  ]);

  summaryRows.push([]);
  summaryRows.push(['Renewal chase list (Active packages sheets are sorted in this order)']);

  const chaseHeader = ['Group'];
  report.centres.forEach(c => {
    chaseHeader.push(`${c} – all`);
    chaseHeader.push(`${c} – Active`);
  });
  summaryRows.push(chaseHeader);

  report.chaseListSummary.forEach(row => {
    const r: any[] = [row.label];
    report.centres.forEach(c => {
      const counts = row.byCentre[c] || { all: 0, activeInZoho: 0 };
      r.push(counts.all);
      r.push(counts.activeInZoho);
    });
    summaryRows.push(r);
  });

  summaryRows.push([]);
  summaryRows.push(['Each centre has three sheets:']);
  summaryRows.push(['  • Students – every student, all packages, last line = remaining (green) or overdue (red).']);
  summaryRows.push(['  • Active packages – sorted for renewals: overdue first (most overdue on top), then 1–5, 6–10, 11–20, 20+ classes left, then not started.']);
  summaryRows.push(['  • Finished packages – packages fully used, per student.']);
  summaryRows.push(['Overdue students also include those marked Inactive – check status before chasing. Families sharing one package can look overdue per child.']);
  summaryRows.push(['Tournament entries are not class packages and are excluded.']);

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  setColWidths(wsSummary, [48, 16, 18, 22, 16, 20, 14, 22, 22, 24]);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  // 2. Per-centre sheets
  report.centres.forEach(centreName => {
    const centreRecs = report.records.filter(r => r.centreName === centreName);
    const shortCentre = centreName.slice(0, 12); // keep sheet names <= 31 chars

    // 2a. <Centre> – Students
    const studentRows: any[][] = [];
    studentRows.push([
      `${centreName} – student package record (all students)`,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      `${centreRecs.length} students`,
    ]);
    studentRows.push([
      `Classes used = attendance (Present, by class duration) allocated oldest-first to packages in payment order. Attendance to ${asOfLabel}. Green = classes remaining · Red = overdue (attending with no classes left).`,
    ]);
    studentRows.push([]);
    centreRecs.forEach(rec => appendStudentBlock(studentRows, rec, rec.packages, 'students'));
    const wsStudents = XLSX.utils.aoa_to_sheet(studentRows);
    setColWidths(wsStudents, [16, 18, 14, 14, 14, 14, 14, 12, 6, 16]);
    XLSX.utils.book_append_sheet(wb, wsStudents, `${shortCentre} – Students`.slice(0, 31));

    // 2b. <Centre> – Active packages
    const activeRecs = centreRecs.filter(r => r.group !== 'no_package');
    const activeRows: any[][] = [];
    activeRows.push([
      `${centreName} – active packages & what is left / overdue`,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      `${activeRecs.length} students`,
    ]);
    activeRows.push([
      `Classes used = attendance (Present, by class duration) allocated oldest-first to packages in payment order. Attendance to ${asOfLabel}. Green = classes remaining · Red = overdue (attending with no classes left).`,
    ]);
    activeRows.push([]);

    RENEWAL_GROUPS.filter(g => g.inActivePackagesSheet).forEach(g => {
      const groupRecs = activeRecs.filter(r => r.group === g.key);
      if (g.key === 'overdue') {
        groupRecs.sort((a, b) => b.overdueCount - a.overdueCount || a.name.localeCompare(b.name));
      } else {
        groupRecs.sort((a, b) => a.remainingTotal - b.remainingTotal || a.name.localeCompare(b.name));
      }

      activeRows.push([`${g.label}   (${groupRecs.length} students)`]);
      activeRows.push([]);
      groupRecs.forEach(rec => appendStudentBlock(activeRows, rec, rec.activePackagesForChase, 'active'));
    });

    const wsActive = XLSX.utils.aoa_to_sheet(activeRows);
    setColWidths(wsActive, [16, 18, 14, 14, 14, 14, 14, 12, 6, 16]);
    XLSX.utils.book_append_sheet(wb, wsActive, `${shortCentre} – Active packages`.slice(0, 31));

    // 2c. <Centre> – Finished packages
    const finishedRecs = centreRecs.filter(r => r.finishedPackages.length > 0);
    const finishedRows: any[][] = [];
    finishedRows.push([
      `${centreName} – finished packages`,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      `${finishedRecs.length} students`,
    ]);
    finishedRows.push([
      `Classes used = attendance (Present, by class duration) allocated oldest-first to packages in payment order. Attendance to ${asOfLabel}.`,
    ]);
    finishedRows.push([]);
    finishedRecs.forEach(rec => appendStudentBlock(finishedRows, rec, rec.finishedPackages, 'finished'));

    const wsFinished = XLSX.utils.aoa_to_sheet(finishedRows);
    setColWidths(wsFinished, [16, 18, 14, 14, 14, 14, 14, 12, 6, 16]);
    XLSX.utils.book_append_sheet(wb, wsFinished, `${shortCentre} – Finished packages`.slice(0, 31));
  });

  const todayStr = formatShortDate(new Date().toISOString().split('T')[0]).replace(/-/g, ' ');
  XLSX.writeFile(wb, `Master Moves – Student Package Records (${todayStr}).xlsx`);
}
