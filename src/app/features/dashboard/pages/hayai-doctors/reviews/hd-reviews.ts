import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HD_REPORT_TYPES, HdCountGroup, HdCountRow, HdFileReviewRow, HdMedReviewSetting, HdReportRow } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage } from '../hd-shared';

type Tab = 'reports' | 'file-reviews' | 'medication';
const TABS: Tab[] = ['reports', 'file-reviews', 'medication'];

interface Bucket { key: string; label: string; total: number }
interface RFilter { status: string; type: string; care_specialty_id: string; care_request_id: string; patient_id: string; from: string; to: string }

/**
 * P3 C, E, G: what doctors wrote, as metadata only (A8). No report title,
 * section, PDF, finding, medicine or recommendation reaches this screen;
 * there is no "view report" button. A super admin may open one record
 * through the logged break-glass page.
 */
@Component({
  selector: 'app-hd-reviews',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink, PaginationComponent],
  template: `
    <div class="page-container">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>{{ 'hd.rv.title' | t }}</h2>
            <p class="sub">{{ 'hd.rv.subtitle' | t }}</p>
          </div>
        </div>
        <div class="tabs">
          @for (t of tabs; track t) {
            <button type="button" class="tab" [attr.data-tab]="t" [class.active]="tab() === t" (click)="setTab(t)">{{ 'hd.rv.tab.' + t | t }}</button>
          }
        </div>
        <div class="notice info" style="margin:12px 20px 0" data-note="metadata">{{ 'hd.rv.metadata_only' | t }}</div>

        @if (tab() !== 'medication') {
          <div class="section filters" style="border-top:0">
            <label class="field">
              <span>{{ 'common.status' | t }}</span>
              <select data-filter="status" (change)="setF('status', $any($event.target).value)">
                <option value="">{{ 'common.all' | t }}</option>
                @for (s of statuses(); track s) { <option [value]="s" [selected]="f().status === s">{{ ('hd.rv.st.' + s) | t }}</option> }
              </select>
            </label>
            @if (tab() === 'reports') {
              <label class="field">
                <span>{{ 'hd.rt.type' | t }}</span>
                <select data-filter="type" (change)="setF('type', $any($event.target).value)">
                  <option value="">{{ 'common.all' | t }}</option>
                  @for (k of reportTypes; track k) { <option [value]="k" [selected]="f().type === k">{{ ('hd.rt.type.' + k) | t }}</option> }
                </select>
              </label>
            }
            <label class="field">
              <span>{{ 'hd.sp.specialty' | t }}</span>
              <select data-filter="care_specialty_id" (change)="setF('care_specialty_id', $any($event.target).value)">
                <option value="">{{ 'common.all' | t }}</option>
                @for (sp of specs(); track sp.id) { <option [value]="sp.id" [selected]="f().care_specialty_id === '' + sp.id">{{ pick(sp) }}</option> }
              </select>
            </label>
            <label class="field"><span>{{ 'hd.co.request' | t }} #</span><input type="number" min="1" dir="ltr" data-filter="care_request_id" style="width:110px" [value]="f().care_request_id" (change)="setF('care_request_id', $any($event.target).value)" /></label>
            <label class="field"><span>{{ 'hd.rv.patient_id' | t }}</span><input type="number" min="1" dir="ltr" data-filter="patient_id" style="width:110px" [value]="f().patient_id" (change)="setF('patient_id', $any($event.target).value)" /></label>
            <label class="field"><span>{{ 'hd.an.from' | t }}</span><input type="date" dir="ltr" data-filter="from" [value]="f().from" (change)="setF('from', $any($event.target).value)" /></label>
            <label class="field"><span>{{ 'hd.an.to' | t }}</span><input type="date" dir="ltr" data-filter="to" [value]="f().to" (change)="setF('to', $any($event.target).value)" /></label>
          </div>

          <div class="count-grid" data-block="counts">
            <div class="count-card" data-count="total"><h4>{{ 'hd.rv.total' | t }}</h4><div class="big">{{ num(counts()?.total) }}</div>
              @if (tab() === 'file-reviews') { <span class="hint">{{ 'hd.rv.with_report' | t : { n: num(withReport()) } }}</span> }
            </div>
            @for (g of groups(); track g.dim) {
              <div class="count-card" [attr.data-count]="g.dim">
                <h4>{{ ('hd.rv.by.' + g.dim) | t }}</h4>
                <ul>
                  @for (b of g.rows; track b.key) { <li [class.zero]="!b.total" [attr.data-bucket]="b.key"><span>{{ b.label }}</span><b>{{ num(b.total) }}</b></li> }
                </ul>
              </div>
            }
          </div>

          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  @if (tab() === 'reports') { <th>{{ 'hd.rt.type' | t }}</th> }
                  <th>{{ 'common.status' | t }}</th>
                  <th>{{ 'hd.sp.specialty' | t }}</th>
                  <th>{{ 'hd.co.request' | t }}</th>
                  <th>{{ 'hd.rv.patient_id' | t }}</th>
                  @if (tab() === 'reports') { <th>{{ 'hd.rv.template' | t }}</th> } @else { <th>{{ 'hd.rv.has_report' | t }}</th> }
                  <th>{{ 'hd.rv.dates' | t }}</th>
                  @if (isSuper()) { <th></th> }
                </tr>
              </thead>
              <tbody>
                @if (loading()) {
                  <tr><td colspan="9" class="table-hint">{{ 'common.loading' | t }}</td></tr>
                } @else if (failed()) {
                  <tr><td colspan="9" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
                } @else if (tab() === 'reports') {
                  @for (r of reports(); track r.id) {
                    <tr [attr.data-report]="r.id">
                      <td class="num">{{ r.id }}</td>
                      <td>{{ typeName(r.type, r.type_label) }}
                        @if (r.corrects_id) { <span class="sub">{{ 'hd.rv.corrects' | t : { id: r.corrects_id } }}</span> }
                        @if (r.superseded_by_id) { <span class="sub">{{ 'hd.rv.superseded_by' | t : { id: r.superseded_by_id } }}</span> }
                      </td>
                      <td><span class="pill" [ngClass]="'pill-' + r.status">{{ stName(r.status, r.status_label) }}</span></td>
                      <td>{{ r.specialty?.name ? specNameByKey(r.specialty!) : '—' }}</td>
                      <td class="num">#{{ r.care_request_id }}@if (r.care_membership_id) { <span class="sub">{{ 'hd.esc.member' | t : { id: r.care_membership_id } }}</span> }</td>
                      <td class="num">#{{ r.patient_id }}</td>
                      <td>@if (r.template_key) { <span class="mono-key" dir="ltr">{{ r.template_key }} · v{{ r.template_version }}</span> } @else { <span class="hint">{{ 'hd.rv.basic' | t }}</span> }</td>
                      <td class="nowrap"><bdi dir="ltr">{{ when(r.issued_at || r.created_at) }}</bdi>@if (r.superseded_at) { <span class="sub">{{ 'hd.rv.superseded_at' | t }} <bdi dir="ltr">{{ when(r.superseded_at) }}</bdi></span> }</td>
                      @if (isSuper()) { <td><a class="link-btn danger" data-act="bg-report" [routerLink]="['/dashboard/hayai-doctors/break-glass']" [queryParams]="{ type: 'report', id: r.id }">{{ 'hd.bg.short' | t }}</a></td> }
                    </tr>
                  } @empty { <tr><td colspan="9" class="table-hint">{{ 'hd.rv.empty' | t }}</td></tr> }
                } @else {
                  @for (r of fileReviews(); track r.id) {
                    <tr [attr.data-file-review]="r.id">
                      <td class="num">{{ r.id }}</td>
                      <td><span class="pill" [ngClass]="'pill-' + r.status">{{ stName(r.status, r.status_label) }}</span></td>
                      <td>{{ r.care_specialty_id ? specName(r.care_specialty_id) : '—' }}</td>
                      <td class="num">#{{ r.care_request_id }}@if (r.care_membership_id) { <span class="sub">{{ 'hd.esc.member' | t : { id: r.care_membership_id } }}</span> }</td>
                      <td class="num">#{{ r.patient_id }}</td>
                      <td>{{ (r.has_report ? 'common.yes' : 'common.no') | t }}</td>
                      <td class="nowrap"><bdi dir="ltr">{{ when(r.completed_at || r.created_at) }}</bdi></td>
                      @if (isSuper()) { <td><a class="link-btn danger" data-act="bg-file-review" [routerLink]="['/dashboard/hayai-doctors/break-glass']" [queryParams]="{ type: 'file_review', id: r.id }">{{ 'hd.bg.short' | t }}</a></td> }
                    </tr>
                  } @empty { <tr><td colspan="9" class="table-hint">{{ 'hd.rv.empty' | t }}</td></tr> }
                }
              </tbody>
            </table>
          </div>
          <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="page.set($event); sync(); load()" />
        } @else {
          <div class="count-grid" data-block="med-counts">
            @for (g of medGroups(); track g.key) {
              <div class="count-card" [attr.data-count]="g.key">
                <h4>{{ ('hd.rv.mg.' + g.key) | t }}</h4>
                <div class="big">{{ num(g.total) }}</div>
                <ul>@for (b of g.rows; track b.key) { <li [class.zero]="!b.total" [attr.data-bucket]="b.key"><span>{{ b.label }}</span><b>{{ num(b.total) }}</b></li> }</ul>
              </div>
            }
          </div>
          <div class="section">
            <h3>{{ 'hd.rv.auth_title' | t }}</h3>
            <p class="hint">{{ 'hd.rv.auth_hint' | t }}</p>
            <div class="table-responsive">
              <table class="data-table">
                <thead><tr><th>{{ 'hd.sp.specialty' | t }}</th><th>{{ 'hd.rv.auth_col' | t }}</th></tr></thead>
                <tbody>
                  @if (settingsLoading()) { <tr><td colspan="2" class="table-hint">{{ 'common.loading' | t }}</td></tr> }
                  @for (s of settings(); track s.specialty.id) {
                    <tr [attr.data-med-setting]="s.specialty.key">
                      <td>{{ pick(s.specialty) }}</td>
                      <td>
                        <label class="switch" [class.readonly]="!canManage()">
                          <input type="checkbox" data-f="can_authorise" [disabled]="!canManage() || busy() === s.specialty.id" [checked]="s.can_authorise_medication_changes" (change)="toggleAuth(s, $any($event.target))" />
                          {{ (s.can_authorise_medication_changes ? 'hd.rv.auth_on' : 'hd.rv.auth_off') | t }}
                        </label>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        }
      </div>
    </div>
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdReviewsPage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tabs = TABS;
  readonly reportTypes = HD_REPORT_TYPES;
  readonly perPage = 20;
  readonly isSuper = computed(() => this.access.isSuperAdmin());

  tab = signal<Tab>('reports');
  f = signal<RFilter>({ status: '', type: '', care_specialty_id: '', care_request_id: '', patient_id: '', from: '', to: '' });
  page = signal(1);
  loading = signal(true);
  failed = signal(false);
  reports = signal<HdReportRow[]>([]);
  fileReviews = signal<HdFileReviewRow[]>([]);
  total = signal(0);
  counts = signal<(HdCountGroup & { with_report?: number }) | null>(null);
  med = signal<Record<string, HdCountGroup & Record<string, unknown>> | null>(null);
  settings = signal<HdMedReviewSetting[]>([]);
  settingsLoading = signal(false);
  busy = signal<number | null>(null);

  readonly statuses = computed(() => this.tab() === 'reports' ? ['draft', 'issued', 'superseded'] : ['draft', 'completed']);
  readonly withReport = computed(() => this.counts()?.with_report ?? 0);
  readonly groups = computed(() => groupsOf(this.counts(), (dim, r) => this.bucketLabel(dim, r)));
  readonly medGroups = computed(() => {
    const m = this.med();
    if (!m) return [] as { key: string; total: number; rows: Bucket[] }[];
    const out: { key: string; total: number; rows: Bucket[] }[] = [];
    for (const [key, g] of Object.entries(m)) {
      if (!g || typeof g !== 'object') continue;
      if (key === 'drug_catalog') {
        for (const sub of ['ingredients', 'products', 'interactions']) {
          const sg = (g as Record<string, unknown>)[sub] as HdCountGroup | undefined;
          if (sg) out.push({ key: 'drug_' + sub, total: sg.total ?? 0, rows: groupsOf(sg, (d, r) => this.bucketLabel(d, r))[0]?.rows ?? [] });
        }
        continue;
      }
      out.push({ key, total: (g as HdCountGroup).total ?? 0, rows: groupsOf(g as HdCountGroup, (d, r) => this.bucketLabel(d, r))[0]?.rows ?? [] });
    }
    return out;
  });

  constructor() {
    super();
    this.loadSpecs();
    const qp = this.route.snapshot.queryParamMap;
    const t = qp.get('tab') as Tab;
    if (TABS.includes(t)) this.tab.set(t);
    const cur = this.f();
    const next = { ...cur };
    for (const k of Object.keys(cur) as (keyof RFilter)[]) next[k] = qp.get(k) || '';
    this.f.set(next);
    this.page.set(Number(qp.get('page')) || 1);
    this.load();
  }

  setTab(t: Tab): void {
    this.tab.set(t);
    this.f.set({ status: '', type: '', care_specialty_id: '', care_request_id: '', patient_id: '', from: '', to: '' });
    this.page.set(1);
    this.sync();
    this.load();
  }
  setF(k: keyof RFilter, v: string): void { this.f.set({ ...this.f(), [k]: v }); this.page.set(1); this.sync(); this.load(); }

  sync(): void {
    const q: Record<string, string | number | null> = { tab: this.tab() === 'reports' ? null : this.tab(), page: this.page() > 1 ? this.page() : null };
    for (const [k, v] of Object.entries(this.f())) q[k] = v || null;
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: q });
  }

  private query(): Record<string, string | number | null> {
    const f = this.f();
    return {
      status: f.status || null, type: this.tab() === 'reports' ? (f.type || null) : null, care_specialty_id: f.care_specialty_id || null,
      care_request_id: f.care_request_id || null, patient_id: f.patient_id || null, from: f.from || null, to: f.to || null
    };
  }

  load(): void {
    if (this.tab() === 'medication') { this.loadMed(); return; }
    this.loading.set(true);
    this.failed.set(false);
    const q = this.query();
    const fail = () => { this.reports.set([]); this.fileReviews.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); };
    if (this.tab() === 'reports') {
      this.svc.reports({ ...q, page: this.page(), per_page: this.perPage }).subscribe({
        next: r => { this.reports.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); }, error: fail
      });
      this.svc.reportCounts(q).subscribe({ next: c => this.counts.set(c), error: () => this.counts.set(null) });
    } else {
      this.svc.fileReviews({ ...q, page: this.page(), per_page: this.perPage }).subscribe({
        next: r => { this.fileReviews.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); }, error: fail
      });
      this.svc.fileReviewCounts(q).subscribe({ next: c => this.counts.set(c), error: () => this.counts.set(null) });
    }
  }

  private loadMed(): void {
    this.svc.medReviewCounts().subscribe({ next: c => this.med.set(c), error: () => this.med.set(null) });
    this.settingsLoading.set(true);
    this.svc.medReviewSettings().subscribe({
      next: l => { this.settings.set(l); this.settingsLoading.set(false); },
      error: () => { this.settings.set([]); this.settingsLoading.set(false); }
    });
  }

  async toggleAuth(s: HdMedReviewSetting, box: HTMLInputElement): Promise<void> {
    const on = box.checked;
    box.checked = !on; // stays as it was until the server answers
    const ok = await this.dialog.confirm({
      title: on ? 'hd.rv.auth_on_title' : 'hd.rv.auth_off_title', text: on ? 'hd.rv.auth_on_text' : 'hd.rv.auth_off_text',
      confirmText: on ? 'hd.rv.auth_turn_on' : 'hd.rv.auth_turn_off', danger: on, params: { specialty: this.pick(s.specialty) }
    });
    if (!ok) return;
    this.busy.set(s.specialty.id);
    this.svc.setMedReviewSetting(s.specialty.id, on).subscribe({
      next: r => {
        this.busy.set(null);
        this.settings.update(l => l.map(x => x.specialty.id === s.specialty.id ? { ...x, can_authorise_medication_changes: r?.can_authorise_medication_changes ?? on } : x));
        this.dialog.toast('success', 'hd.saved');
      },
      error: e => { this.busy.set(null); this.fail(e); }
    });
  }

  // ------------------------------------------------------------ labels

  private tr(prefix: string, key: string | null | undefined, apiLabel?: string | null): string {
    if (!key) return '—';
    const k = prefix + key;
    const t = this.i18n.translate(k);
    return t === k ? (apiLabel || key) : t;
  }
  typeName(k: string, l?: string): string { return this.tr('hd.rt.type.', k, l); }
  stName(k: string, l?: string): string { return this.tr('hd.rv.st.', k, l); }

  /** Our wording for the values we know; the server's label otherwise; a specialty by its name. */
  bucketLabel(dim: string, r: HdCountRow): string {
    const key = String(r[dim] ?? r['key'] ?? '');
    if (dim === 'specialty') return r['care_specialty_id'] ? this.specName(Number(r['care_specialty_id'])) : String(r['name'] ?? key);
    const prefix = dim === 'type' ? 'hd.rt.type.' : dim === 'severity' ? 'hd.rv.sev.' : dim === 'approval_status' ? 'hd.pw.st.' : 'hd.rv.st.';
    return this.tr(prefix, key, (r[dim + '_label'] as string) ?? null);
  }
}

/** Every `by_<dim>` array of a counts group, in the server's order. */
function groupsOf(g: HdCountGroup | null | undefined, label: (dim: string, r: HdCountRow) => string): { dim: string; rows: Bucket[] }[] {
  if (!g) return [];
  const out: { dim: string; rows: Bucket[] }[] = [];
  for (const [k, v] of Object.entries(g)) {
    if (!k.startsWith('by_') || !Array.isArray(v)) continue;
    const dim = k.slice(3);
    out.push({ dim, rows: v.map(r => ({ key: String(r[dim] ?? r['key'] ?? r['care_specialty_id'] ?? ''), label: label(dim, r), total: Number(r.total ?? 0) })) });
  }
  return out;
}
