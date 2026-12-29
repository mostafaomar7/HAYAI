import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { HdCoordinationRequest, HdHandover, HdLookup, HdMembership, HdSpecialty, hdErrorCode, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage, textOrNull } from '../hd-shared';
import { HdAppointmentsPanel } from './hd-appointments';
import { HdEscalationsPanel, HdSafetyEventsPanel } from './hd-escalations';
import { HdLabAlertsPanel, HdReferralsPanel } from './hd-p3-panels';
import { HdLeadPhysicianCard } from '../handovers/hd-lead-physician';
import { HdDischargesPanel } from './hd-discharges';

type Tab = 'open' | 'unassigned' | 'waiting' | 'closed' | 'all' | 'appointments' | 'late' | 'urgent' | 'lab' | 'referrals' | 'discharges';
/** Tabs that are their own lists (phase 1B), not filters of the request queue. */
const PANEL_TABS: Tab[] = ['appointments', 'late', 'urgent', 'lab', 'referrals', 'discharges'];

/** Where the transfer dialog sends the request: a plain transfer, or a medical handover (P3 H). */
type MoveKind = 'transfer' | 'handover';

/**
 * The request queue across teams. Rows are metadata only — who, which
 * specialty, who holds it and when things happened. There is no intake or
 * clinical data on these endpoints and none is shown.
 */
@Component({
  selector: 'app-hd-coordination',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink, PaginationComponent, HdAppointmentsPanel, HdEscalationsPanel, HdSafetyEventsPanel, HdLabAlertsPanel, HdReferralsPanel, HdLeadPhysicianCard, HdDischargesPanel],
  templateUrl: './hd-coordination.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdCoordinationPage extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_coordination';
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tabs: Tab[] = ['open', 'unassigned', 'waiting', 'closed', 'all', 'appointments', 'late', 'urgent', 'lab', 'referrals', 'discharges'];
  readonly isPanel = computed(() => PANEL_TABS.includes(this.tab()));
  /** "Waiting" has no server filter: a bigger page of open requests, narrowed here. */
  readonly perPage = 20;
  readonly waitingPerPage = 100;

  /** Specialty names and member links need `hayai_doctors.view`; a coordinator may not have it. */
  readonly canSeeMembers = computed(() => this.access.can('hayai_doctors'));

  loading = signal(true);
  failed = signal(false);
  raw = signal<HdCoordinationRequest[]>([]);
  total = signal(0);
  page = signal(1);
  tab = signal<Tab>('open');
  specialtyId = signal('');
  membershipId = signal('');
  specialties = signal<HdSpecialty[]>([]);

  readonly items = computed(() => this.tab() === 'waiting' ? this.raw().filter(r => !r.first_human_response_at) : this.raw());

  // ---- drawer
  selected = signal<HdCoordinationRequest | null>(null);
  // ---- transfer
  transferring = signal(false);
  candidates = signal<HdMembership[]>([]);
  candidatesLoading = signal(false);
  /** The members list is `hayai_doctors`; a coordinator without it types the member number instead. */
  candidatesFailed = signal(false);
  tTarget = signal('');
  tReason = signal('');
  tSaving = signal(false);
  tError = signal<string | null>(null);
  moveKind = signal<MoveKind>('transfer');
  /** After a medical handover: the handover row, or null when the server built none. */
  handoverDone = signal<{ handover: HdHandover | null } | null>(null);
  /** Rows to highlight, from a staff notification (lists without an id filter). */
  labHighlight = signal<number | null>(null);
  safetyHighlight = signal<number | null>(null);
  /** P5 E: a discharge file to open (`?tab=discharges&open=<id>`). */
  dischargeOpen = signal<number | null>(null);

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    const t = qp.get('tab') as Tab;
    this.tab.set(this.tabs.includes(t) ? t : 'open');
    this.specialtyId.set(qp.get('care_specialty_id') || '');
    this.membershipId.set(qp.get('care_membership_id') || '');
    this.page.set(Number(qp.get('page')) || 1);
    if (this.canSeeMembers()) this.svc.specialties().subscribe({ next: l => this.specialties.set(l ?? []), error: () => {} });
    this.load();
    const hl = (k: string) => { const n = Number(qp.get(k)); return Number.isInteger(n) && n > 0 ? n : null; };
    this.labHighlight.set(hl('lab_critical_alert_id'));
    this.safetyHighlight.set(hl('safety_event_id'));
    // From an overdue-reply notification: `?tab=late&open=<care_request_id>`.
    // On the appointments tab `open` is an appointment id: that panel reads it.
    const open = Number(qp.get('open'));
    if (this.tab() === 'discharges') { if (Number.isInteger(open) && open > 0) this.dischargeOpen.set(open); }
    else if (this.tab() !== 'appointments' && Number.isInteger(open) && open > 0) {
      this.svc.request(open).subscribe({ next: r => { if (r) this.selected.set(r); }, error: () => {} });
    }
  }

  private query(): Record<string, string | number | null> {
    const t = this.tab();
    return {
      status: t === 'all' ? null : t === 'closed' ? 'closed' : 'open',
      unassigned: t === 'unassigned' ? 1 : null,
      care_specialty_id: this.specialtyId() || null,
      care_membership_id: this.membershipId() || null,
      page: t === 'waiting' ? 1 : this.page(),
      per_page: t === 'waiting' ? this.waitingPerPage : this.perPage
    };
  }

  load(): void {
    if (this.isPanel()) return;
    this.loading.set(true);
    this.failed.set(false);
    this.svc.requests(this.query()).subscribe({
      next: r => { this.raw.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.raw.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  private sync(): void {
    this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: {
        tab: this.tab() === 'open' ? null : this.tab(),
        care_specialty_id: this.specialtyId() || null,
        care_membership_id: this.membershipId() || null,
        page: this.page() > 1 ? this.page() : null
      }
    });
    this.load();
  }

  setTab(t: Tab): void { this.tab.set(t); this.page.set(1); this.labHighlight.set(null); this.safetyHighlight.set(null); this.sync(); }

  /** From a panel row: open that request's drawer. */
  openRequestId(id: number | null | undefined): void {
    if (!id) return;
    this.svc.request(id).subscribe({ next: r => { if (r) this.selected.set(r); }, error: e => this.fail(e) });
  }

  /** A lab alert's escalation lives in the "late" list. */
  openEscalationsFor(_requestId: number): void { this.setTab('late'); }
  setSpecialty(v: string): void { this.specialtyId.set(v); this.page.set(1); this.sync(); }
  clearMember(): void { this.membershipId.set(''); this.page.set(1); this.sync(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); }

  statusLabel(r: HdCoordinationRequest): string { return this.label('request_statuses', r.status, r.status_label); }

  placementName(p: HdCoordinationRequest['placement']): string {
    if (!p) return '—';
    if (typeof p === 'string') return this.lk('placements', p);
    return this.pick(p as HdLookup);
  }

  closedBy(r: HdCoordinationRequest): string {
    const c = r.closed_by;
    if (!c) return '—';
    return typeof c === 'string' ? c : c.name;
  }

  isOpen(r: HdCoordinationRequest): boolean { return !r.closed_at; }

  // ------------------------------------------------------------ drawer

  openRow(r: HdCoordinationRequest): void {
    this.selected.set(r);
    // The list row is enough to draw; the single read brings the full assignment history.
    this.svc.request(r.id).subscribe({ next: full => { if (this.selected()?.id === r.id && full) this.selected.set(full); }, error: () => {} });
  }

  closeDrawer(): void { this.selected.set(null); }

  private replace(row: HdCoordinationRequest): void {
    this.raw.update(l => l.map(x => x.id === row.id ? row : x));
    if (this.selected()?.id === row.id) this.selected.set(row);
  }

  // ---------------------------------------------------------- transfer

  openTransfer(kind: MoveKind = 'transfer'): void {
    const r = this.selected();
    if (!r) return;
    this.moveKind.set(kind);
    this.handoverDone.set(null);
    this.tTarget.set(''); this.tReason.set(''); this.tError.set(null);
    this.transferring.set(true);
    this.candidatesLoading.set(true);
    this.candidatesFailed.set(false);
    this.svc.memberships({ care_specialty_id: r.specialty.id, status: 'active', per_page: 100 }).subscribe({
      next: res => {
        this.candidates.set(res.items.filter(m => m.id !== r.holder?.membership_id));
        this.candidatesLoading.set(false);
      },
      error: () => { this.candidates.set([]); this.candidatesFailed.set(true); this.candidatesLoading.set(false); }
    });
  }

  candidateLabel(m: HdMembership): string {
    const load = `${m.new_requests ?? 0}/${m.max_daily_requests ?? '∞'} · ${m.active_patients ?? 0}/${m.max_active_cases ?? '∞'}`;
    const avail = this.label('availability', m.availability_status, m.availability_status_label);
    return `${m.doctor.name} — ${m.team ? this.pick(m.team) + ' — ' : ''}${avail} — ${load}`;
  }

  submitTransfer(): void {
    const r = this.selected();
    if (!r || this.tSaving()) return;
    if (!this.tTarget()) { this.tError.set('hd.co.err.pick_member'); return; }
    this.tSaving.set(true);
    this.tError.set(null);
    const body = { membership_id: Number(this.tTarget()), reason: textOrNull(this.tReason()) };
    if (this.moveKind() === 'handover') { this.submitHandover(r, body); return; }
    this.svc.transfer(r.id, body).subscribe({
      next: row => {
        this.tSaving.set(false);
        this.transferring.set(false);
        this.dialog.toast('success', 'hd.co.done.transferred');
        if (row?.id) this.replace(row);
        this.load();
      },
      error: e => {
        this.tSaving.set(false);
        if (hdErrorCode(e) === 'TRANSFER_TARGET_INVALID') { this.tError.set('hd.code.TRANSFER_TARGET_INVALID'); return; }
        const fe = hdFieldErrors(e);
        this.tError.set(fe ? Object.values(fe)[0] : this.errorText(e));
      }
    });
  }

  private submitHandover(r: HdCoordinationRequest, body: { membership_id: number; reason: string | null }): void {
    this.svc.medicalHandover(r.id, body).subscribe({
      next: res => {
        this.tSaving.set(false);
        this.handoverDone.set({ handover: res?.handover ?? null });
        this.dialog.toast('success', res?.handover ? 'hd.ho.done' : 'hd.ho.done_none');
        // The single read brings the new holder and the assignment history.
        this.svc.request(r.id).subscribe({ next: full => { if (full) this.replace(full); }, error: () => {} });
        this.load();
      },
      error: e => {
        this.tSaving.set(false);
        const code = hdErrorCode(e);
        if (code === 'TRANSFER_TARGET_INVALID' || code === 'HANDOVER_REQUEST_NOT_ACTIVE') { this.tError.set('hd.code.' + code); return; }
        const fe = hdFieldErrors(e);
        this.tError.set(fe ? Object.values(fe)[0] : this.errorText(e));
      }
    });
  }

  closeMove(): void { this.transferring.set(false); this.handoverDone.set(null); }

  async reject(): Promise<void> {
    const r = this.selected();
    if (!r) return;
    const reason = await this.dialog.prompt({
      title: 'hd.co.reject_title', text: 'hd.co.reject_text', inputType: 'textarea', danger: true,
      confirmText: 'common.reject', required: true, params: { patient: r.patient?.name ?? '#' + r.id }
    });
    if (reason === null) return;
    this.svc.rejectRequest(r.id, reason.trim()).subscribe({
      next: row => {
        this.dialog.toast('success', 'hd.co.done.rejected');
        if (row?.id) this.replace(row);
        this.load();
      },
      error: e => this.fail(e)
    });
  }
}
