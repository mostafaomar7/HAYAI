import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import {
  HdAudit,
  HdLeave,
  HdMembership,
  HdRole,
  HdShift,
  HdTeam,
  hdErrorCode,
  hdFieldErrors,
  inputToCairo
} from '../../../../../core/services/hayai-doctors.service';
import { Observable } from 'rxjs';
import { SettingsService } from '../../../../../core/services/settings.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, intOrNull, textOrNull } from '../hd-shared';

type Tab = 'profile' | 'shifts' | 'leaves' | 'audit';

/**
 * One member: capacity, team, role, title and prices; suspend / reactivate /
 * end; availability; the weekly shifts; leaves; and the audit of every
 * change, by the doctor or an admin. A wrong state answers 409
 * MEMBERSHIP_STATE and the screen reloads.
 */
@Component({
  selector: 'app-hd-member',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink, PaginationComponent],
  templateUrl: './hd-member.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdMemberPage extends HdPage {
  private route = inject(ActivatedRoute);

  readonly id = Number(this.route.snapshot.paramMap.get('id'));
  readonly roles: HdRole[] = ['member', 'team_leader', 'medical_supervisor'];

  tab = signal<Tab>('profile');
  loading = signal(true);
  failed = signal(false);
  m = signal<HdMembership | null>(null);
  teams = signal<HdTeam[]>([]);
  acting = signal(false);

  readonly ended = computed(() => this.m()?.status === 'ended');
  readonly editable = computed(() => this.canManage() && !this.ended());

  // ---- profile form
  eDaily = signal('');
  eActive = signal('');
  eTeam = signal('');
  eRole = signal<HdRole>('member');
  eTitleEn = signal('');
  eTitleAr = signal('');
  ePrices = signal<{ consultation_type: string; amount: string }[]>([]);
  eSaving = signal(false);
  eErrors = signal<Record<string, string>>({});

  // ---- shifts
  timezone = signal('Africa/Cairo');
  shifts = signal<HdShift[]>([]);
  shiftsLoaded = signal(false);
  shiftsDirty = signal(false);
  shiftsSaving = signal(false);
  shiftErrors = signal<Record<string, string>>({});
  shiftsError = signal<string | null>(null);

  // ---- leaves
  leaves = signal<HdLeave[]>([]);
  leavesLoading = signal(false);
  addingLeave = signal(false);
  lStart = signal('');
  lEnd = signal('');
  lType = signal<'planned' | 'emergency'>('planned');
  lReason = signal('');
  lSaving = signal(false);
  lErrors = signal<Record<string, string>>({});
  lError = signal<string | null>(null);

  // ---- audit
  audits = signal<HdAudit[]>([]);
  auditTotal = signal(0);
  auditPage = signal(1);
  auditLoading = signal(false);
  readonly auditPerPage = 20;

  /** `hayai_doctors.activation_step_required`: null when the settings can't be read (then assume on). */
  activationOn = signal<boolean | null>(null);

  constructor() {
    super();
    this.load();
    if (this.access.can('platform_settings')) {
      inject(SettingsService).list().subscribe({
        next: rows => {
          const row = (rows ?? []).find(r => r.key === 'hayai_doctors.activation_step_required');
          if (row) this.activationOn.set(row.value === true || row.value === 1 || row.value === '1' || row.value === 'true');
        },
        error: () => {}
      });
    }
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.membership(this.id).subscribe({
      next: m => {
        this.adopt(m);
        this.loading.set(false);
        if (m?.specialty?.id) this.svc.teams(m.specialty.id).subscribe({ next: t => this.teams.set(t ?? []), error: () => {} });
        if (m?.shifts) { this.shifts.set(sortShifts(m.shifts)); this.shiftsLoaded.set(true); this.shiftsDirty.set(false); }
      },
      error: () => { this.failed.set(true); this.loading.set(false); }
    });
  }

  private adopt(m: HdMembership): void {
    this.m.set(m);
    this.eDaily.set(m.max_daily_requests === null || m.max_daily_requests === undefined ? '' : String(m.max_daily_requests));
    this.eActive.set(m.max_active_cases === null || m.max_active_cases === undefined ? '' : String(m.max_active_cases));
    this.eTeam.set(m.team ? String(m.team.id) : '');
    this.eRole.set(m.role);
    this.eTitleEn.set(m.display_title_en ?? '');
    this.eTitleAr.set(m.display_title_ar ?? '');
    this.ePrices.set((m.prices ?? []).map(p => ({ consultation_type: p.consultation_type, amount: String(p.amount) })));
    this.eErrors.set({});
  }

  setTab(t: Tab): void {
    this.tab.set(t);
    if (t === 'shifts' && !this.shiftsLoaded()) this.loadShifts();
    if (t === 'leaves') this.loadLeaves();
    if (t === 'audit') this.loadAudits();
  }

  /** Teams of this specialty: the active ones, plus the member's current one even if switched off. */
  teamOptions(): HdTeam[] {
    const cur = this.m()?.team?.id;
    return this.teams().filter(t => t.is_active || t.id === cur);
  }

  // ------------------------------------------------------------ status

  async suspend(): Promise<void> {
    const reason = await this.dialog.prompt({
      title: 'hd.mem.suspend_title', text: 'hd.mem.suspend_text', inputType: 'textarea',
      confirmText: 'hd.mem.suspend', danger: true, required: true, params: { name: this.m()!.doctor.name }
    });
    if (reason === null) return;
    this.run(this.svc.suspend(this.id, reason.trim()), 'hd.mem.done.suspended');
  }

  /**
   * Part K: a newly approved doctor stays hidden from patients until
   * activated. Not the same as reactivate, which lifts a suspension.
   */
  async activate(): Promise<void> {
    const reason = await this.askReason({ title: 'hd.mem.activate_title', text: 'hd.mem.activate_text', confirmText: 'hd.mem.activate', optional: true, params: { name: this.m()!.doctor.name } });
    if (reason === null) return;
    this.run(this.svc.activateMembership(this.id, reason || null), 'hd.mem.done.activated');
  }

  async deactivate(): Promise<void> {
    const reason = await this.askReason({ title: 'hd.mem.deactivate_title', text: 'hd.mem.deactivate_text', confirmText: 'hd.mem.deactivate', danger: true, optional: true, params: { name: this.m()!.doctor.name } });
    if (reason === null) return;
    this.run(this.svc.deactivateMembership(this.id, reason || null), 'hd.mem.done.deactivated');
  }

  async reactivate(): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.mem.reactivate_title', text: 'hd.mem.reactivate_text', params: { name: this.m()!.doctor.name } });
    if (!ok) return;
    this.run(this.svc.reactivate(this.id), 'hd.mem.done.reactivated');
  }

  async end(): Promise<void> {
    const reason = await this.dialog.prompt({
      title: 'hd.mem.end_title', text: 'hd.mem.end_text', inputType: 'textarea',
      confirmText: 'hd.mem.end', danger: true, placeholder: 'hd.mem.reason_optional', params: { name: this.m()!.doctor.name }
    });
    if (reason === null) return;
    this.run(this.svc.end(this.id, textOrNull(reason)), 'hd.mem.done.ended');
  }

  setAvailability(sel: HTMLSelectElement): void {
    const m = this.m();
    if (!m) return;
    const status = sel.value;
    if (status === m.availability_status) return;
    this.acting.set(true);
    this.svc.setAvailability(this.id, status).subscribe({
      next: row => {
        this.acting.set(false);
        this.m.set({ ...m, ...(row ?? {}), availability_status: row?.availability_status ?? status });
        this.dialog.toast('success', 'hd.saved');
      },
      error: e => { this.acting.set(false); sel.value = m.availability_status; this.onError(e); }
    });
  }

  private run(call: Observable<unknown>, done: string): void {
    this.acting.set(true);
    call.subscribe({
      next: () => { this.acting.set(false); this.dialog.toast('success', done); this.load(); },
      error: e => { this.acting.set(false); this.onError(e); }
    });
  }

  private onError(e: unknown): void {
    const code = hdErrorCode(e);
    if (code === 'SHIFTS_REQUIRED') {
      this.dialog.confirm({ title: 'hd.err.title', text: 'hd.code.SHIFTS_REQUIRED', confirmText: 'hd.mem.open_shifts', icon: 'error' })
        .then(go => { if (go) this.setTab('shifts'); });
      return;
    }
    if (code === 'ALREADY_ACTIVATED' || code === 'NOT_ACTIVATED') {
      this.dialog.error('hd.err.title', 'hd.code.' + code);
      this.load();
      return;
    }
    if (code === 'MEMBERSHIP_STATE') {
      this.dialog.error('hd.err.title', 'hd.code.MEMBERSHIP_STATE');
      this.load();
      return;
    }
    this.fail(e);
  }

  // ----------------------------------------------------------- profile

  addPrice(): void {
    const used = new Set(this.ePrices().map(p => p.consultation_type));
    const next = this.list('consultation_types').find(c => !used.has(c.key))?.key ?? '';
    this.ePrices.update(l => [...l, { consultation_type: next, amount: '' }]);
  }
  setPrice(i: number, k: 'consultation_type' | 'amount', v: string): void { this.ePrices.update(l => l.map((p, j) => j === i ? { ...p, [k]: v } : p)); }
  removePrice(i: number): void { this.ePrices.update(l => l.filter((_, j) => j !== i)); }

  saveProfile(): void {
    if (this.eSaving()) return;
    const errs: Record<string, string> = {};
    const daily = intOrNull(this.eDaily());
    const active = intOrNull(this.eActive());
    if (daily !== null && (isNaN(daily) || daily < 0)) errs['max_daily_requests'] = 'hd.err.whole_number';
    if (active !== null && (isNaN(active) || active < 0)) errs['max_active_cases'] = 'hd.err.whole_number';
    const seen = new Set<string>();
    const prices = this.ePrices().map((p, i) => {
      const amount = Number(p.amount);
      if (!p.consultation_type) errs[`prices.${i}.consultation_type`] = 'hd.err.required';
      else if (seen.has(p.consultation_type)) errs[`prices.${i}.consultation_type`] = 'hd.err.duplicate_key';
      seen.add(p.consultation_type);
      if (p.amount.trim() === '' || !Number.isFinite(amount) || amount < 0) errs[`prices.${i}.amount`] = 'hd.err.amount';
      return { consultation_type: p.consultation_type, amount };
    });
    if (Object.keys(errs).length) { this.eErrors.set(errs); return; }
    this.eSaving.set(true);
    this.eErrors.set({});
    this.svc.updateMembership(this.id, {
      max_daily_requests: daily,
      max_active_cases: active,
      care_team_id: this.eTeam() ? Number(this.eTeam()) : null,
      role: this.eRole(),
      display_title_en: textOrNull(this.eTitleEn()),
      display_title_ar: textOrNull(this.eTitleAr()),
      prices
    }).subscribe({
      next: m => {
        this.eSaving.set(false);
        const cur = this.m()!;
        this.adopt({ ...cur, ...(m ?? {}), shifts: m?.shifts ?? cur.shifts });
        this.dialog.toast('success', 'hd.saved');
      },
      error: e => {
        this.eSaving.set(false);
        const fe = hdFieldErrors(e);
        if (fe) { this.eErrors.set(fe); return; }
        this.onError(e);
      }
    });
  }

  // ------------------------------------------------------------- shifts

  loadShifts(): void {
    this.svc.shifts(this.id).subscribe({
      next: w => { this.timezone.set(w?.timezone || 'Africa/Cairo'); this.shifts.set(sortShifts(w?.shifts ?? [])); this.shiftsLoaded.set(true); this.shiftsDirty.set(false); },
      error: e => this.fail(e)
    });
  }

  addShift(day = 0): void {
    this.shifts.update(l => [...l, { day_of_week: day, start_time: '09:00', end_time: '17:00' }]);
    this.shiftsDirty.set(true);
  }
  setShift(i: number, k: 'day_of_week' | 'start_time' | 'end_time', v: string): void {
    this.shifts.update(l => l.map((s, j) => j === i ? { ...s, [k]: k === 'day_of_week' ? Number(v) : v, crosses_midnight: undefined } : s));
    this.shiftsDirty.set(true);
  }
  removeShift(i: number): void { this.shifts.update(l => l.filter((_, j) => j !== i)); this.shiftsDirty.set(true); }

  crosses(s: HdShift): boolean { return !!s.start_time && !!s.end_time && s.end_time <= s.start_time; }

  saveShifts(): void {
    if (this.shiftsSaving()) return;
    const errs: Record<string, string> = {};
    this.shifts().forEach((s, i) => {
      if (!/^\d{2}:\d{2}$/.test(s.start_time)) errs[`shifts.${i}.start_time`] = 'hd.err.time';
      if (!/^\d{2}:\d{2}$/.test(s.end_time)) errs[`shifts.${i}.end_time`] = 'hd.err.time';
      if (s.start_time && s.start_time === s.end_time) errs[`shifts.${i}.end_time`] = 'hd.mem.err.zero_shift';
    });
    if (Object.keys(errs).length) { this.shiftErrors.set(errs); return; }
    this.shiftsSaving.set(true);
    this.shiftErrors.set({});
    this.shiftsError.set(null);
    this.svc.replaceShifts(this.id, this.shifts()).subscribe({
      next: w => {
        this.shiftsSaving.set(false);
        this.timezone.set(w?.timezone || this.timezone());
        this.shifts.set(sortShifts(w?.shifts ?? this.shifts()));
        this.shiftsDirty.set(false);
        this.dialog.toast('success', 'hd.saved');
      },
      error: e => {
        this.shiftsSaving.set(false);
        if (hdErrorCode(e) === 'SHIFTS_OVERLAP') { this.shiftsError.set('hd.code.SHIFTS_OVERLAP'); return; }
        const fe = hdFieldErrors(e);
        if (fe) { this.shiftErrors.set(fe); this.shiftsError.set(fe['shifts'] ?? null); return; }
        this.onError(e);
      }
    });
  }

  // ------------------------------------------------------------- leaves

  loadLeaves(): void {
    this.leavesLoading.set(true);
    this.svc.leaves(this.id, { per_page: 100 }).subscribe({
      next: r => { this.leaves.set(r.items); this.leavesLoading.set(false); },
      error: () => { this.leaves.set([]); this.leavesLoading.set(false); }
    });
  }

  openLeave(): void {
    this.lStart.set(''); this.lEnd.set(''); this.lType.set('planned'); this.lReason.set('');
    this.lErrors.set({}); this.lError.set(null);
    this.addingLeave.set(true);
  }

  saveLeave(): void {
    if (this.lSaving()) return;
    const starts = inputToCairo(this.lStart());
    const ends = inputToCairo(this.lEnd());
    const errs: Record<string, string> = {};
    if (!starts) errs['starts_at'] = 'hd.err.required';
    if (!ends) errs['ends_at'] = 'hd.err.required';
    if (starts && ends && ends <= starts) errs['ends_at'] = 'hd.mem.err.leave_order';
    if (Object.keys(errs).length) { this.lErrors.set(errs); return; }
    this.lSaving.set(true);
    this.lErrors.set({});
    this.lError.set(null);
    this.svc.addLeave(this.id, { starts_at: starts!, ends_at: ends!, type: this.lType(), reason: textOrNull(this.lReason()) }).subscribe({
      next: () => { this.lSaving.set(false); this.addingLeave.set(false); this.dialog.toast('success', 'hd.saved'); this.loadLeaves(); },
      error: e => {
        this.lSaving.set(false);
        const fe = hdFieldErrors(e);
        if (fe) { this.lErrors.set(fe); return; }
        this.lError.set(this.errorText(e));
      }
    });
  }

  /** Our own word for the statuses we know; the API's label otherwise. */
  leaveStatus(l: HdLeave): string {
    const st = l.cancelled_at ? 'cancelled' : l.status;
    if (!st) return '—';
    const key = 'hd.mem.leave_status.' + st;
    return this.i18n.translate(key) === key ? (l.status_label || st) : key;
  }

  isCancellable(l: HdLeave): boolean {
    if (l.cancelled_at || l.status === 'cancelled') return false;
    return !l.status || l.status === 'active' || l.status === 'upcoming' || l.status === 'scheduled' || l.status === 'planned';
  }

  async cancelLeave(l: HdLeave): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.mem.leave_cancel_title', text: 'hd.mem.leave_cancel_text', danger: true, params: { from: this.when(l.starts_at), to: this.when(l.ends_at) } });
    if (!ok) return;
    this.svc.cancelLeave(this.id, l.id).subscribe({
      next: () => { this.dialog.toast('success', 'hd.saved'); this.loadLeaves(); },
      error: e => this.onError(e)
    });
  }

  // -------------------------------------------------------------- audit

  loadAudits(): void {
    this.auditLoading.set(true);
    this.svc.audits(this.id, { page: this.auditPage(), per_page: this.auditPerPage }).subscribe({
      next: r => { this.audits.set(r.items); this.auditTotal.set(r.pagination.total); this.auditLoading.set(false); },
      error: () => { this.audits.set([]); this.auditLoading.set(false); }
    });
  }
  auditGoTo(p: number): void { this.auditPage.set(p); this.loadAudits(); }

  auditAction(a: string): string {
    const key = 'hd.audit.' + a;
    return this.i18n.translate(key) === key ? a : key;
  }

  /** Before → after, only the keys that differ, as short text. */
  auditDiff(a: HdAudit): string {
    const b = (a.before ?? {}) as Record<string, unknown>;
    const n = (a.after ?? {}) as Record<string, unknown>;
    if (typeof b !== 'object' || typeof n !== 'object') return `${JSON.stringify(a.before)} → ${JSON.stringify(a.after)}`;
    const keys = [...new Set([...Object.keys(b), ...Object.keys(n)])];
    const lines = keys
      .filter(k => JSON.stringify(b[k]) !== JSON.stringify(n[k]))
      .map(k => `${k}: ${short(b[k])} → ${short(n[k])}`);
    return lines.join('\n') || '—';
  }
}

function sortShifts(list: HdShift[]): HdShift[] {
  return [...list].sort((a, b) => a.day_of_week - b.day_of_week || a.start_time.localeCompare(b.start_time));
}

function short(v: unknown): string {
  if (v === undefined) return '∅';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 80 ? s.slice(0, 77) + '…' : s;
}
