"use client";

import React, { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { db } from '../lib/db';
import type { User, Student, Package, Attendance, Coach, Centre, Tier, Invoice } from '../lib/db';
import { syncDatabaseToClient } from '../app/actions';
import {
  buildStudentPackageRecordsReport,
  RENEWAL_GROUPS,
  RenewalGroupKey,
  StudentPackageRecord,
  AllocatedPackageRow,
  formatShortDate,
} from '../lib/studentPackageRecords';
import { exportStudentPackageRecordsXlsx } from '../lib/studentPackageRecordsExport';
import { exportToPDF } from '../lib/export';

interface StudentPackageRecordsProps {
  currentUser: User;
  activeCentre: string;
}

type ViewTab = 'summary' | 'active' | 'students' | 'finished';

export const StudentPackageRecords: React.FC<StudentPackageRecordsProps> = ({
  currentUser,
  activeCentre,
}) => {
  const router = useRouter();
  const [students, setStudents] = useState<Student[]>([]);
  const [packages, setPackages] = useState<Package[]>([]);
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [coaches, setCoaches] = useState<Coach[]>([]);
  const [centres, setCentres] = useState<Centre[]>([]);
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);

  const [activeTab, setActiveTab] = useState<ViewTab>('summary');
  const [centreFilter, setCentreFilter] = useState<string>('All');
  const [zohoFilter, setZohoFilter] = useState<'All' | 'Active' | 'Inactive'>('All');
  const [coachFilter, setCoachFilter] = useState<string>('All');
  const [groupFilter, setGroupFilter] = useState<RenewalGroupKey | 'All'>('All');
  const [search, setSearch] = useState<string>('');
  const [pageLimit, setPageLimit] = useState<number>(60);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  const loadData = () => {
    setStudents(db.getStudents());
    setPackages(db.getPackages());
    setAttendance(db.getAttendance());
    setCoaches(db.getCoaches());
    setCentres(db.getCentres());
    setTiers(db.getTiers());
    setInvoices(db.get<Invoice>('invoices') || []);
  };

  const handleFullRefresh = async () => {
    setIsSyncing(true);
    try {
      Object.keys(localStorage)
        .filter(k => k.startsWith('mmos_') && k !== 'mmos_active_user_id')
        .forEach(k => localStorage.removeItem(k));
      const fresh = await syncDatabaseToClient();
      db.syncFromNeon(fresh);
      loadData();
    } catch (e) {
      console.error('Failed to refresh data from DB:', e);
    } finally {
      setIsSyncing(false);
    }
  };

  useEffect(() => {
    loadData();
    handleFullRefresh();
    window.addEventListener('db-synced', loadData);
    return () => window.removeEventListener('db-synced', loadData);
  }, []);

  useEffect(() => {
    if (activeCentre && activeCentre !== 'All') {
      const match = db.getCentres().find(c => c.id === activeCentre);
      if (match) setCentreFilter(match.name);
    } else {
      setCentreFilter('All');
    }
  }, [activeCentre]);

  useEffect(() => {
    setPageLimit(60);
  }, [activeTab, centreFilter, zohoFilter, coachFilter, groupFilter, search]);

  const report = useMemo(() => {
    return buildStudentPackageRecordsReport({
      students,
      packages,
      attendance,
      coaches,
      centres,
      tiers,
      invoices,
    });
  }, [students, packages, attendance, coaches, centres, tiers, invoices]);

  const uniqueCoaches = useMemo(() => {
    const set = new Set<string>();
    report.records.forEach(r => set.add(r.coachName));
    return Array.from(set).sort();
  }, [report.records]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return report.records.filter(r => {
      if (centreFilter !== 'All' && r.centreName !== centreFilter) return false;
      if (zohoFilter !== 'All' && r.zohoStatusLabel !== zohoFilter) return false;
      if (coachFilter !== 'All' && r.coachName !== coachFilter) return false;
      if (groupFilter !== 'All' && r.group !== groupFilter) return false;
      if (q) {
        const hay = `${r.name} ${r.displayId} ${r.coachName} ${r.centreName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [report.records, centreFilter, zohoFilter, coachFilter, groupFilter, search]);

  const asOfDisplay = report.latestAttendanceDate
    ? formatShortDate(report.latestAttendanceDate)
    : formatShortDate(report.generatedAt.split('T')[0]);

  const renderStudentCard = (
    rec: StudentPackageRecord,
    pkgs: AllocatedPackageRow[],
    mode: 'students' | 'active' | 'finished'
  ) => {
    const bannerClasses =
      rec.statusBannerType === 'overdue'
        ? 'bg-red-50 text-red-800 border-red-200'
        : rec.statusBannerType === 'active'
        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
        : 'bg-slate-50 text-slate-700 border-slate-200';

    const headerBg = rec.isActiveInZoho
      ? 'bg-fd text-white'
      : 'bg-canvas text-ink border-b border-line';

    const totalFinished = pkgs.reduce((s, p) => s + p.noOfClasses, 0);

    return (
      <div
        key={`${mode}-${rec.studentId}`}
        className="bg-surface border border-line rounded-xl overflow-hidden shadow-xs"
      >
        <div
          className={`px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-medium ${headerBg}`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => router.push(`/student-dashboard?studentId=${rec.studentId}`)}
              className="font-bold text-sm hover:underline text-left cursor-pointer font-display"
            >
              {rec.name}
            </button>
            <span className="opacity-60">·</span>
            <span className="font-mono text-[11px] opacity-90">{rec.displayId}</span>
            <span className="opacity-60">·</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${
                rec.isActiveInZoho
                  ? 'bg-forest text-mint border border-mint/30'
                  : 'bg-line text-muted-custom'
              }`}
            >
              {rec.zohoStatusLabel}
            </span>
            <span className="opacity-60">·</span>
            <span>Coach: {rec.coachName}</span>
            <span className="opacity-60">·</span>
            <span className="opacity-85">{rec.centreName}</span>
          </div>
          <div className="text-xs font-semibold">
            Attended: <span className="font-bold">{rec.attendedTotal}</span> of{' '}
            <span className="font-bold">{rec.boughtTotal}</span> bought
          </div>
        </div>

        {pkgs.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 px-3 text-left font-bold">No of package</th>
                  <th className="py-2 px-3 text-left font-bold">Package date taken</th>
                  <th className="py-2 px-3 text-right font-bold">No of classes</th>
                  <th className="py-2 px-3 text-left font-bold">Start date</th>
                  <th className="py-2 px-3 text-left font-bold">End date</th>
                  <th className="py-2 px-3 text-left font-bold">Status</th>
                  <th className="py-2 px-3 text-right font-bold">Classes used</th>
                  <th className="py-2 px-3 text-right font-bold">Remaining</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pkgs.map(p => (
                  <tr key={p.packageId} className="hover:bg-slate-50/70">
                    <td className="py-2 px-3 font-semibold text-slate-800">{p.pkgNo}</td>
                    <td className="py-2 px-3 text-slate-600">
                      {p.packageDateTaken ? formatShortDate(p.packageDateTaken) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right font-medium text-slate-800">
                      {p.noOfClasses}
                    </td>
                    <td className="py-2 px-3 text-slate-600">
                      {p.startDate ? formatShortDate(p.startDate) : '—'}
                    </td>
                    <td className="py-2 px-3 text-slate-600">
                      {p.endDate ? formatShortDate(p.endDate) : '—'}
                    </td>
                    <td className="py-2 px-3">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          p.status === 'Finished'
                            ? 'bg-slate-100 text-slate-600'
                            : p.status === 'Not started'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right text-slate-700">{p.classesUsed}</td>
                    <td className="py-2 px-3 text-right font-bold text-slate-900">
                      {p.remaining}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {mode === 'finished' ? (
          <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs font-semibold text-slate-700">
            <span>Total classes in finished packages</span>
            <span className="font-bold text-slate-900">{totalFinished}</span>
          </div>
        ) : (
          <div
            className={`px-4 py-2 border-t flex items-center justify-between text-xs font-semibold ${bannerClasses}`}
          >
            <span>{rec.statusBannerText}</span>
            <span className="font-bold">
              {rec.statusBannerType === 'overdue'
                ? `Overdue: -${rec.overdueCount}`
                : `Remaining: ${rec.remainingTotal}`}
            </span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="p-6 md:p-8 max-w-7xl mx-auto w-full space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded bg-brass2 text-ink text-[10px] font-bold uppercase tracking-wider">
              Special Report
            </span>
            <span className="text-xs text-muted-custom">
              {currentUser.role === 'owner' ? 'Admin Panel' : 'Front Desk Panel'}
            </span>
          </div>
          <h1 className="text-2xl font-bold font-display text-ink mt-1">
            Student Package Records
          </h1>
          <p className="text-xs text-muted-custom mt-0.5">
            Classes used = attendance (Present, by class duration) allocated oldest-first to packages in payment order. Attendance as of{' '}
            <span className="font-semibold text-ink">{asOfDisplay}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleFullRefresh}
            disabled={isSyncing}
            className="px-3.5 py-2 rounded-lg bg-fd hover:bg-fdd disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
          >
            {isSyncing ? 'Syncing Live DB...' : '↻ Refresh Full Data'}
          </button>
          <button
            type="button"
            onClick={() => exportStudentPackageRecordsXlsx(report)}
            className="px-4 py-2 rounded-lg bg-forest hover:bg-fd text-white text-xs font-bold shadow-xs transition cursor-pointer flex items-center gap-2"
          >
            <span>↓ Export Full Excel (.xlsx)</span>
          </button>
          <button
            type="button"
            onClick={() => exportToPDF()}
            className="px-3.5 py-2 rounded-lg bg-surface border border-line hover:bg-canvas text-ink text-xs font-semibold transition cursor-pointer"
          >
            Print / PDF
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line pb-3">
        {(
          [
            { id: 'summary', label: 'Summary & Chase List' },
            { id: 'active', label: 'Active Packages (Chase Order)' },
            { id: 'students', label: `All Students (${report.records.length})` },
            { id: 'finished', label: 'Finished Packages' },
          ] as { id: ViewTab; label: string }[]
        ).map(tab => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              activeTab === tab.id
                ? 'bg-forest text-white'
                : 'bg-surface text-muted-custom border border-line hover:bg-canvas hover:text-ink'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Summary Tab */}
      {activeTab === 'summary' && (
        <div className="space-y-6">
          {/* Centre Breakdown Table */}
          <div className="bg-surface border border-line rounded-xl overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-line bg-canvas/60 flex items-center justify-between">
              <h2 className="text-sm font-bold font-display text-ink">
                Student package records – {report.centres.join(' & ')} (as of {asOfDisplay} attendance)
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-line bg-canvas/40 text-[10px] uppercase tracking-wider text-muted-custom">
                    <th className="py-2.5 px-4 text-left font-bold">Centre</th>
                    <th className="py-2.5 px-3 text-right font-bold">Students</th>
                    <th className="py-2.5 px-3 text-right font-bold">Active Students</th>
                    <th className="py-2.5 px-3 text-right font-bold text-ok-custom">Green: remaining</th>
                    <th className="py-2.5 px-3 text-right font-bold text-hot-custom">Red: overdue</th>
                    <th className="py-2.5 px-3 text-right font-bold">Finished, 0 left</th>
                    <th className="py-2.5 px-3 text-right font-bold">No package</th>
                    <th className="py-2.5 px-3 text-right font-bold">Classes remaining</th>
                    <th className="py-2.5 px-3 text-right font-bold text-hot-custom">Overdue classes</th>
                    <th className="py-2.5 px-4 text-right font-bold text-hot-custom">Overdue value AED</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {report.centreSummaries.map(c => (
                    <tr key={c.centreName} className="hover:bg-canvas/50">
                      <td className="py-2.5 px-4 font-bold text-ink">{c.centreName}</td>
                      <td className="py-2.5 px-3 text-right font-semibold">{c.students}</td>
                      <td className="py-2.5 px-3 text-right">{c.activeInZoho}</td>
                      <td className="py-2.5 px-3 text-right font-semibold text-ok-custom">{c.greenRemaining}</td>
                      <td className="py-2.5 px-3 text-right font-semibold text-hot-custom">{c.redOverdue}</td>
                      <td className="py-2.5 px-3 text-right">{c.finishedNothingLeft}</td>
                      <td className="py-2.5 px-3 text-right">{c.noPackage}</td>
                      <td className="py-2.5 px-3 text-right font-bold">{c.classesRemainingTotal.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-bold text-hot-custom">{c.overdueClassesTotal.toLocaleString()}</td>
                      <td className="py-2.5 px-4 text-right font-bold text-hot-custom">{c.overdueValueAed.toLocaleString()}</td>
                    </tr>
                  ))}
                  <tr className="bg-fd text-white font-bold">
                    <td className="py-2.5 px-4">{report.totalSummary.centreName}</td>
                    <td className="py-2.5 px-3 text-right">{report.totalSummary.students}</td>
                    <td className="py-2.5 px-3 text-right">{report.totalSummary.activeInZoho}</td>
                    <td className="py-2.5 px-3 text-right text-mint">{report.totalSummary.greenRemaining}</td>
                    <td className="py-2.5 px-3 text-right text-red-300">{report.totalSummary.redOverdue}</td>
                    <td className="py-2.5 px-3 text-right">{report.totalSummary.finishedNothingLeft}</td>
                    <td className="py-2.5 px-3 text-right">{report.totalSummary.noPackage}</td>
                    <td className="py-2.5 px-3 text-right">{report.totalSummary.classesRemainingTotal.toLocaleString()}</td>
                    <td className="py-2.5 px-3 text-right text-red-300">{report.totalSummary.overdueClassesTotal.toLocaleString()}</td>
                    <td className="py-2.5 px-4 text-right text-red-300">{report.totalSummary.overdueValueAed.toLocaleString()}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Renewal Chase List Table */}
          <div className="bg-surface border border-line rounded-xl overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-line bg-canvas/60">
              <h2 className="text-sm font-bold font-display text-ink">
                Renewal chase list (Active packages tab is sorted in this order)
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-line bg-canvas/40 text-[10px] uppercase tracking-wider text-muted-custom">
                    <th className="py-2.5 px-4 text-left font-bold">Group</th>
                    {report.centres.map(c => (
                      <React.Fragment key={c}>
                        <th className="py-2.5 px-3 text-right font-bold">{c} – all</th>
                        <th className="py-2.5 px-3 text-right font-bold">{c} – Active</th>
                      </React.Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {report.chaseListSummary.map(row => (
                    <tr
                      key={row.key}
                      onClick={() => {
                        setGroupFilter(row.key);
                        setActiveTab('active');
                      }}
                      className="hover:bg-brass2/30 cursor-pointer transition"
                    >
                      <td className="py-2.5 px-4 font-semibold text-ink">{row.label}</td>
                      {report.centres.map(c => {
                        const counts = row.byCentre[c] || { all: 0, activeInZoho: 0 };
                        return (
                          <React.Fragment key={c}>
                            <td className="py-2.5 px-3 text-right font-bold text-ink">{counts.all}</td>
                            <td className="py-2.5 px-3 text-right text-muted-custom">{counts.activeInZoho}</td>
                          </React.Fragment>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Notes */}
          <div className="bg-canvas/70 border border-line rounded-xl p-4 text-xs text-muted-custom space-y-1">
            <p className="font-bold text-ink">Report Notes:</p>
            <p>• <strong>Students</strong> – every student, all packages, last line = remaining (green) or overdue (red).</p>
            <p>• <strong>Active packages</strong> – sorted for renewals: overdue first (most overdue on top), then 1–5, 6–10, 11–20, 20+ classes left, then not started. Light name bar = Inactive student.</p>
            <p>• <strong>Finished packages</strong> – packages fully used, per student.</p>
            <p>• Overdue students also include those marked Inactive – check status before chasing. Families sharing one package can look overdue per child.</p>
            <p>• Tournament entries are not class packages and are excluded.</p>
          </div>
        </div>
      )}

      {/* Filter Bar for Detail Tabs */}
      {activeTab !== 'summary' && (
        <div className="bg-surface border border-line rounded-xl p-4 flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search student name, ID, or coach..."
            className="px-3 py-1.5 rounded-lg border border-line text-xs w-64 bg-white text-ink focus:outline-none focus:ring-2 focus:ring-forest"
          />

          <select
            value={centreFilter}
            onChange={e => setCentreFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-line text-xs bg-white text-ink"
          >
            <option value="All">All Centres</option>
            {report.centres.map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <select
            value={zohoFilter}
            onChange={e => setZohoFilter(e.target.value as any)}
            className="px-3 py-1.5 rounded-lg border border-line text-xs bg-white text-ink"
          >
            <option value="All">Status: All</option>
            <option value="Active">Status: Active</option>
            <option value="Inactive">Status: Inactive</option>
          </select>

          <select
            value={coachFilter}
            onChange={e => setCoachFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
          >
            <option value="All">All Coaches</option>
            {uniqueCoaches.map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          {activeTab === 'active' && (
            <select
              value={groupFilter}
              onChange={e => setGroupFilter(e.target.value as any)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
            >
              <option value="All">All Chase Groups</option>
              {RENEWAL_GROUPS.filter(g => g.inActivePackagesSheet).map(g => (
                <option key={g.key} value={g.key}>{g.shortLabel}</option>
              ))}
            </select>
          )}

          {(centreFilter !== 'All' || zohoFilter !== 'All' || coachFilter !== 'All' || groupFilter !== 'All' || search) && (
            <button
              type="button"
              onClick={() => {
                setCentreFilter('All');
                setZohoFilter('All');
                setCoachFilter('All');
                setGroupFilter('All');
                setSearch('');
              }}
              className="px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:underline cursor-pointer"
            >
              Reset
            </button>
          )}

          <span className="ml-auto text-xs text-slate-500 font-medium">
            Showing {filteredRecords.length} students
          </span>
        </div>
      )}

      {/* Active Packages (Chase Order) */}
      {activeTab === 'active' && (
        <div className="space-y-8">
          {RENEWAL_GROUPS.filter(
            g => g.inActivePackagesSheet && (groupFilter === 'All' || groupFilter === g.key)
          ).map(g => {
            const groupRecs = filteredRecords
              .filter(r => r.group === g.key)
              .sort((a, b) =>
                g.key === 'overdue'
                  ? b.overdueCount - a.overdueCount || a.name.localeCompare(b.name)
                  : a.remainingTotal - b.remainingTotal || a.name.localeCompare(b.name)
              );

            if (groupRecs.length === 0) return null;

            const visible = groupRecs.slice(0, pageLimit);

            return (
              <div key={g.key} className="space-y-3">
                <div className="flex items-center justify-between bg-slate-100 px-4 py-2.5 rounded-lg border border-slate-200">
                  <h3 className="text-sm font-bold text-slate-900">{g.label}</h3>
                  <span className="text-xs font-bold text-slate-600">{groupRecs.length} students</span>
                </div>
                <div className="space-y-3">
                  {visible.map(rec => renderStudentCard(rec, rec.activePackagesForChase, 'active'))}
                </div>
                {groupRecs.length > pageLimit && (
                  <button
                    type="button"
                    onClick={() => setPageLimit(p => p + 60)}
                    className="w-full py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Show more in {g.shortLabel} ({groupRecs.length - pageLimit} remaining)
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* All Students Tab */}
      {activeTab === 'students' && (
        <div className="space-y-3">
          {filteredRecords.slice(0, pageLimit).map(rec => renderStudentCard(rec, rec.packages, 'students'))}
          {filteredRecords.length > pageLimit && (
            <button
              type="button"
              onClick={() => setPageLimit(p => p + 60)}
              className="w-full py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
            >
              Load more students ({filteredRecords.length - pageLimit} remaining)
            </button>
          )}
        </div>
      )}

      {/* Finished Packages Tab */}
      {activeTab === 'finished' && (
        <div className="space-y-3">
          {(() => {
            const finishedRecs = filteredRecords.filter(r => r.finishedPackages.length > 0);
            return (
              <>
                {finishedRecs
                  .slice(0, pageLimit)
                  .map(rec => renderStudentCard(rec, rec.finishedPackages, 'finished'))}
                {finishedRecs.length > pageLimit && (
                  <button
                    type="button"
                    onClick={() => setPageLimit(p => p + 60)}
                    className="w-full py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Load more students ({finishedRecs.length - pageLimit} remaining)
                  </button>
                )}
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
};
