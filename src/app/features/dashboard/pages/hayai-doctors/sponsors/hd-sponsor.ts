import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import {
  HD_VOUCHER_STATUSES, HdPackage, HdSettlement, HdSmallCount, HdSponsor, HdSponsorReport, HdUnsettledMeta,
  HdUnsettledRow, HdVoucher, HdVoucherBatch, hdErrorCode, hdFieldErrors
} from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, fieldErr, intOrNull, sameJson, textOrNull } from '../hd-shared';

type Tab = 'details' | 'packages' | 'codes' | 'report' | 'settle' | 'settlements';
const TABS: Tab[] = ['details', 'packages', 'codes', 'report', 'settle', 'settlements'];

interface EditForm {
  name_en: string; name_ar: string; contact_name: string; contact_phone: string; contact_email: string; notes: string; voucher_cap: string;
}
interface IssueForm { care_package_id: string; count: string; phone: string; country_code: string; expires_in_days: string; }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * P5 L: one sponsor — its record, its sponsored packages, the codes it pays
 * for, its monthly report and its bill. Codes are shown once, in the answer
 * that issued them, and never kept anywhere on this page after the dialog
 * closes. The report shows the sponsor's figures exactly as sent ("<5" and
 * null stay what they are); HAYAI's exact figures sit in their own panel and
 * never go into the CSV.
 */
@Component({
  selector: 'app-hd-sponsor',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink, PaginationComponent],
  templateUrl: './hd-sponsor.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdSponsorPage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tabs = TABS;
  readonly voucherStatuses = HD_VOUCHER_STATUSES;
  readonly id = Number(this.route.snapshot.paramMap.get('id'));

  sp = signal<HdSponsor | null>(null);
  loading = signal(true);
  notFound = signal(false);
  tab = signal<Tab>('details');
  busy = signal(false);

  // ---- details
  editForm = signal<EditForm | null>(null);
  editErrors = signal<Record<string, string>>({});
  editError = signal<string | null>(null);

  // ---- packages
  packages = signal<HdPackage[]>([]);
  packagesLoading = signal(false);
  packagesFailed = signal(false);

  // ---- codes
  vf = signal({ status: '', package_id: '', batch_id: '' });
  vouchers = signal<HdVoucher[]>([]);
  vTotal = signal(0);
  vPage = signal(1);
  vLoading = signal(false);
  vFailed = signal(false);
  vBatchError = signal(false);
  issue = signal<IssueForm | null>(null);
  issueErrors = signal<Record<string, string>>({});
  issueError = signal<string | null>(null);
  /** The codes of the batch just issued. In memory only, cleared on close. */
  batch = signal<HdVoucherBatch | null>(null);
  copied = signal(false);

  // ---- report
  report = signal<HdSponsorReport | null>(null);
  month = signal<string>('');
  months = signal<string[]>([]);
  rLoading = signal(false);
  rError = signal<string | null>(null);
  csvBusy = signal(false);

  // ---- settle
  to = signal('');
  unsettled = signal<HdUnsettledRow[]>([]);
  uMeta = signal<HdUnsettledMeta | null>(null);
  uLoading = signal(false);
  uFailed = signal(false);
  chosen = signal<Set<number>>(new Set());
  /** Ids the server refused in the last settlement attempt. */
  refused = signal<Set<number>>(new Set());
  sRef = signal('');
  sNote = signal('');
  sErrors = signal<Record<string, string>>({});
  sError = signal<string | null>(null);

  // ---- settlements
  settlements = signal<HdSettlement[]>([]);
  stTotal = signal(0);
  stPage = signal(1);
  stLoading = signal(false);
  stFailed = signal(false);

  readonly chosenTotal = computed(() => {
    const c = this.chosen();
    return this.unsettled().filter(r => c.has(r.subscription_id)).reduce((n, r) => n + Number(r.amount || 0), 0);
  });
  readonly allChosen = computed(() => this.unsettled().length > 0 && this.unsettled().every(r => this.chosen().has(r.subscription_id)));

  constructor() {
    super();
    const t = this.route.snapshot.queryParamMap.get('tab') as Tab;
    if (TABS.includes(t)) this.tab.set(t);
    this.svc.sponsor(this.id).subscribe({
      next: s => { this.sp.set(s); this.loading.set(false); this.loadTab(); },
      error: e => { this.loading.set(false); if ((e as { status?: number })?.status === 404) this.notFound.set(true); else this.fail(e); }
    });
  }

  setTab(t: Tab): void {
    this.tab.set(t);
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { tab: t === 'details' ? null : t } });
    this.loadTab();
  }

  private loadTab(): void {
    switch (this.tab()) {
      case 'packages': this.loadPackages(); break;
      case 'codes': this.loadPackages(); this.loadVouchers(); break;
      case 'report': if (!this.report()) this.loadReport(null); break;
      case 'settle': this.loadUnsettled(); break;
      case 'settlements': this.loadSettlements(); break;
    }
  }

  kindName(k: string, l?: string): string {
    const key = 'hd.spn.k.' + k;
    const t = this.i18n.translate(key);
    return t === key ? (l || k) : t;
  }

  // ------------------------------------------------------------ details

  startEdit(): void {
    const s = this.sp();
    if (!s) return;
    this.editForm.set(formOf(s));
    this.editErrors.set({});
    this.editError.set(null);
  }

  setEdit(k: keyof EditForm, v: string): void {
    const f = this.editForm();
    if (f) this.editForm.set({ ...f, [k]: v });
  }

  editErr(k: string): string | null { return fieldErr(this.editErrors(), k); }

  saveEdit(): void {
    const s = this.sp(); const f = this.editForm();
    if (!s || !f || this.busy()) return;
    const e: Record<string, string> = {};
    if (!f.name_en.trim()) e['name_en'] = 'hd.err.required';
    if (!f.name_ar.trim()) e['name_ar'] = 'hd.err.required';
    const cap = intOrNull(f.voucher_cap);
    if (s.kind === 'hospital' && (cap === null || isNaN(cap) || cap < 0 || cap > 100000)) e['voucher_cap'] = 'hd.spn.err.cap';
    if (f.contact_email.trim() && !EMAIL.test(f.contact_email.trim())) e['contact_email'] = 'hd.spn.err.email';
    this.editErrors.set(e);
    if (Object.keys(e).length) return;
    const now = bodyOf(f, s.kind === 'hospital');
    const was = bodyOf(formOf(s), s.kind === 'hospital');
    const diff: Record<string, unknown> = {};
    for (const k of Object.keys(now)) if (!sameJson(now[k], was[k])) diff[k] = now[k];
    if (!Object.keys(diff).length) { this.editForm.set(null); return; }
    this.busy.set(true);
    this.svc.updateSponsor(s.id, diff).subscribe({
      next: row => { this.busy.set(false); this.sp.set(row); this.editForm.set(null); this.dialog.toast('success', 'hd.saved'); },
      error: err => {
        this.busy.set(false);
        const fe = hdFieldErrors(err);
        if (fe) { this.editErrors.set(fe); return; }
        this.editError.set(this.errorText(err));
      }
    });
  }

  async setStatus(on: boolean): Promise<void> {
    const s = this.sp();
    if (!s || this.busy()) return;
    const ok = await this.dialog.confirm({
      title: on ? 'hd.spn.activate_title' : 'hd.spn.suspend_title',
      text: on ? 'hd.spn.activate_text' : 'hd.spn.suspend_text',
      confirmText: on ? 'hd.spn.activate' : 'hd.spn.suspend', danger: !on, params: { name: s.name }
    });
    if (!ok) return;
    this.busy.set(true);
    this.svc.setSponsorStatus(s.id, on).subscribe({
      next: row => { this.busy.set(false); this.sp.set(row); this.dialog.toast('success', on ? 'hd.spn.done.activated' : 'hd.spn.done.suspended'); },
      error: e => { this.busy.set(false); this.fail(e); }
    });
  }

  // ------------------------------------------------------------ packages

  /** No sponsor filter on the server: by the sponsor's package type, then by id here. */
  loadPackages(): void {
    const s = this.sp();
    if (!s) return;
    this.packagesLoading.set(true);
    this.packagesFailed.set(false);
    this.svc.packages({ type: s.package_type, per_page: 100 }).subscribe({
      next: r => { this.packages.set(r.items.filter(p => p.care_sponsor_id === s.id || p.sponsor?.id === s.id)); this.packagesLoading.set(false); },
      error: () => { this.packages.set([]); this.packagesFailed.set(true); this.packagesLoading.set(false); }
    });
  }

  newPackageLink(): Record<string, string | number> {
    const s = this.sp();
    return s ? { new: s.package_type, sponsor: s.id } : {};
  }

  // ------------------------------------------------------------ codes

  setVf(k: 'status' | 'package_id' | 'batch_id', v: string): void {
    this.vf.set({ ...this.vf(), [k]: v.trim() });
    this.vPage.set(1);
    this.loadVouchers();
  }

  loadVouchers(): void {
    const f = this.vf();
    this.vBatchError.set(!!f.batch_id && !UUID.test(f.batch_id));
    if (this.vBatchError()) return;
    this.vLoading.set(true);
    this.vFailed.set(false);
    this.svc.vouchers(this.id, { status: f.status || null, package_id: f.package_id || null, batch_id: f.batch_id || null, page: this.vPage(), per_page: 20 }).subscribe({
      next: r => { this.vouchers.set(r.items); this.vTotal.set(r.pagination.total); this.vLoading.set(false); },
      error: () => { this.vouchers.set([]); this.vTotal.set(0); this.vFailed.set(true); this.vLoading.set(false); }
    });
  }

  /** Open by date (not revoked, before its expiry), used or not: the same rule as the server. */
  revocable(v: HdVoucher): boolean {
    if (v.revoked_at || v.status === 'revoked' || v.status === 'expired') return false;
    return !v.expires_at || v.expires_at > this.cairoNow();
  }

  private cairoNow(): string {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date()).reduce<Record<string, string>>((a, x) => { a[x.type] = x.value; return a; }, {});
    return `${p['year']}-${p['month']}-${p['day']} ${p['hour']}:${p['minute']}`;
  }

  async revoke(v: HdVoucher): Promise<void> {
    const ok = await this.dialog.confirm({
      title: 'hd.spn.revoke_title', text: v.status === 'redeemed' ? 'hd.spn.revoke_used_text' : 'hd.spn.revoke_text',
      confirmText: 'hd.spn.revoke', danger: true, params: { last4: v.code_last4 }
    });
    if (!ok) return;
    this.svc.revokeVoucher(v.id).subscribe({
      next: row => { this.vouchers.update(l => l.map(x => x.id === v.id ? { ...x, ...row } : x)); this.dialog.toast('success', 'hd.spn.done.revoked'); },
      error: e => { this.fail(e); if (hdErrorCode(e) === 'VOUCHER_NOT_REVOCABLE') this.loadVouchers(); }
    });
  }

  openIssue(): void {
    const only = this.packages().filter(p => p.is_active);
    this.issue.set({ care_package_id: only.length === 1 ? String(only[0].id) : '', count: '1', phone: '', country_code: '', expires_in_days: '' });
    this.issueErrors.set({});
    this.issueError.set(null);
    this.batch.set(null);
    this.copied.set(false);
  }

  setIssue(k: keyof IssueForm, v: string): void {
    const f = this.issue();
    if (f) this.issue.set({ ...f, [k]: v });
  }

  issueErr(k: string): string | null { return fieldErr(this.issueErrors(), k); }

  submitIssue(): void {
    const f = this.issue();
    if (!f || this.busy()) return;
    const e: Record<string, string> = {};
    if (!intOrNull(f.care_package_id)) e['care_package_id'] = 'hd.err.required';
    const count = intOrNull(f.count);
    if (count === null || isNaN(count) || count < 1 || count > 500) e['count'] = 'hd.spn.err.count';
    if (f.phone.trim().length > 32) e['phone'] = 'hd.spn.err.phone';
    if (f.country_code.trim().length > 6) e['country_code'] = 'hd.spn.err.country_code';
    const days = intOrNull(f.expires_in_days);
    if (days !== null && (isNaN(days) || days < 1 || days > 365)) e['expires_in_days'] = 'hd.spn.err.days';
    this.issueErrors.set(e);
    if (Object.keys(e).length) return;
    const body: Record<string, unknown> = { care_package_id: intOrNull(f.care_package_id), count };
    if (f.phone.trim()) body['phone'] = f.phone.trim();
    if (f.country_code.trim()) body['country_code'] = f.country_code.trim();
    if (days !== null) body['expires_in_days'] = days;
    this.busy.set(true);
    this.issueError.set(null);
    this.svc.issueVouchers(this.id, body).subscribe({
      next: b => { this.busy.set(false); this.batch.set(b); this.issue.set(null); },
      error: err => {
        this.busy.set(false);
        const code = hdErrorCode(err);
        if (code === 'DISCHARGE_PHONE_INVALID') { this.issueErrors.set({ phone: 'hd.code.DISCHARGE_PHONE_INVALID' }); return; }
        if (code === 'SPONSORED_PACKAGE_INACTIVE') { this.issueErrors.set({ care_package_id: 'hd.code.SPONSORED_PACKAGE_INACTIVE' }); return; }
        const fe = hdFieldErrors(err);
        if (fe && !code) { this.issueErrors.set(fe); return; }
        this.issueError.set(this.errorText(err));
        if (code === 'SPONSOR_SUSPENDED') this.svc.sponsor(this.id).subscribe({ next: s => this.sp.set(s), error: () => {} });
      }
    });
  }

  private codesText(): string { return (this.batch()?.vouchers ?? []).map(v => v.code).join('\n'); }

  async copyAll(): Promise<void> {
    try { await navigator.clipboard.writeText(this.codesText()); this.copied.set(true); }
    catch { this.dialog.toast('error', 'hd.spn.copy_failed'); }
  }

  /** Built here from the answer: the codes never travel anywhere else. */
  downloadCodes(): void {
    const b = this.batch();
    if (!b) return;
    const q = (v: string) => '"' + v.replace(/"/g, '""') + '"';
    const rows = [['code', 'package', 'expires_at'].map(q).join(',')]
      .concat(b.vouchers.map(v => [v.code, b.package?.title ?? '', b.expires_at].map(q).join(',')));
    this.saveBlob(new Blob(['\ufeff' + rows.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }), `hayai-sponsor-${this.id}-codes-${b.batch_id.slice(0, 8)}.csv`);
  }

  async closeBatch(): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.spn.close_codes_title', text: 'hd.spn.close_codes_text', confirmText: 'hd.spn.close_codes', danger: true });
    if (!ok) return;
    this.batch.set(null);
    this.copied.set(false);
    this.loadVouchers();
  }

  private saveBlob(blob: Blob, name: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ------------------------------------------------------------ report

  loadReport(month: string | null): void {
    this.rLoading.set(true);
    this.rError.set(null);
    this.svc.sponsorReport(this.id, month).subscribe({
      next: r => {
        this.report.set(r);
        this.month.set(r.month);
        // A sponsor created this month has no closed month to pick yet; keep the default one listed.
        const m = r.available_months?.length ? r.available_months : [r.month];
        this.months.set(m.includes(r.month) ? m : [r.month, ...m]);
        this.rLoading.set(false);
      },
      error: e => { this.rLoading.set(false); this.rError.set(this.errorText(e)); }
    });
  }

  /** A count as the server sent it: a number, "<5", or hidden. Never turned back into a number. */
  small(v: HdSmallCount | undefined): string {
    if (v === null || v === undefined) return this.i18n.translate('hd.spn.hidden', { n: this.report()?.min_group ?? 5 });
    return String(v);
  }
  isHidden(v: HdSmallCount | undefined): boolean { return v === null || v === undefined || typeof v === 'string'; }

  downloadCsv(): void {
    if (this.csvBusy()) return;
    const m = this.month() || null;
    this.csvBusy.set(true);
    this.svc.sponsorReportCsv(this.id, m).subscribe({
      next: blob => { this.csvBusy.set(false); this.saveBlob(blob, `hayai-sponsor-${this.id}-report-${m ?? this.report()?.month ?? 'latest'}.csv`); },
      error: async e => {
        this.csvBusy.set(false);
        // A blob error body is not JSON yet: read it so the refusal reads as a sentence.
        let err: unknown = e;
        try { const text = await (e?.error as Blob).text(); err = { ...e, error: JSON.parse(text) }; } catch { /* keep e */ }
        this.fail(err);
      }
    });
  }

  // ------------------------------------------------------------ settle

  loadUnsettled(): void {
    this.uLoading.set(true);
    this.uFailed.set(false);
    this.svc.unsettled(this.id, this.to() || null).subscribe({
      next: r => {
        this.unsettled.set(r.data ?? []);
        this.uMeta.set(r.meta ?? null);
        const ids = new Set((r.data ?? []).map(x => x.subscription_id));
        this.chosen.set(new Set([...this.chosen()].filter(id => ids.has(id))));
        this.uLoading.set(false);
      },
      error: () => { this.unsettled.set([]); this.uMeta.set(null); this.uFailed.set(true); this.uLoading.set(false); }
    });
  }

  setTo(v: string): void { this.to.set(v); this.chosen.set(new Set()); this.refused.set(new Set()); this.loadUnsettled(); }

  toggleRow(id: number, on: boolean): void {
    const s = new Set(this.chosen());
    if (on) s.add(id); else s.delete(id);
    this.chosen.set(s);
  }
  toggleAll(on: boolean): void { this.chosen.set(on ? new Set(this.unsettled().map(r => r.subscription_id)) : new Set()); }

  async settle(): Promise<void> {
    const ids = [...this.chosen()];
    const e: Record<string, string> = {};
    const ref = this.sRef().trim();
    if (!ids.length) e['subscription_ids'] = 'hd.spn.err.choose_rows';
    if (ref.length < 2 || ref.length > 100) e['reference'] = 'hd.sb.err.reference';
    if (this.sNote().length > 500) e['note'] = 'hd.spn.err.note500';
    this.sErrors.set(e);
    if (Object.keys(e).length || this.busy()) return;
    const cur = this.uMeta()?.currency || 'EGP';
    const ok = await this.dialog.confirm({
      title: 'hd.spn.settle_title', text: 'hd.spn.settle_text', confirmText: 'hd.spn.settle',
      params: { n: ids.length, total: this.money(this.chosenTotal(), cur), ref }
    });
    if (!ok) return;
    this.busy.set(true);
    this.sError.set(null);
    this.svc.settle(this.id, { subscription_ids: ids, reference: ref, note: textOrNull(this.sNote()) }).subscribe({
      next: () => {
        this.busy.set(false);
        this.chosen.set(new Set()); this.refused.set(new Set());
        this.sRef.set(''); this.sNote.set('');
        this.dialog.toast('success', 'hd.spn.done.settled');
        this.loadUnsettled();
      },
      error: err => {
        this.busy.set(false);
        if (hdErrorCode(err) === 'SETTLEMENT_SUBSCRIPTIONS_INVALID') {
          const bad = ((err as { error?: { subscription_ids?: number[] } })?.error?.subscription_ids ?? []).map(Number);
          this.refused.set(new Set(bad));
          this.chosen.set(new Set(ids.filter(i => !bad.includes(i))));
          this.sError.set('hd.code.SETTLEMENT_SUBSCRIPTIONS_INVALID');
          this.loadUnsettled();
          return;
        }
        const fe = hdFieldErrors(err);
        if (fe) { this.sErrors.set(fe); return; }
        this.sError.set(this.errorText(err));
      }
    });
  }

  // ------------------------------------------------------------ settlements

  loadSettlements(): void {
    this.stLoading.set(true);
    this.stFailed.set(false);
    this.svc.settlements(this.id, { page: this.stPage(), per_page: 20 }).subscribe({
      next: r => { this.settlements.set(r.items); this.stTotal.set(r.pagination.total); this.stLoading.set(false); },
      error: () => { this.settlements.set([]); this.stTotal.set(0); this.stFailed.set(true); this.stLoading.set(false); }
    });
  }
}

const str = (v: string | number | null | undefined) => v === null || v === undefined ? '' : String(v);

function formOf(s: HdSponsor): EditForm {
  return {
    name_en: str(s.name_en), name_ar: str(s.name_ar), contact_name: str(s.contact_name), contact_phone: str(s.contact_phone),
    contact_email: str(s.contact_email), notes: str(s.notes), voucher_cap: str(s.voucher_cap)
  };
}

function bodyOf(f: EditForm, hospital: boolean): Record<string, unknown> {
  const b: Record<string, unknown> = {
    name_en: f.name_en.trim(), name_ar: f.name_ar.trim(),
    contact_name: textOrNull(f.contact_name), contact_phone: textOrNull(f.contact_phone),
    contact_email: textOrNull(f.contact_email), notes: textOrNull(f.notes)
  };
  if (hospital) b['voucher_cap'] = intOrNull(f.voucher_cap);
  return b;
}
