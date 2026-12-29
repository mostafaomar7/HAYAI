import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HD_PLAN_STATUSES, HdCarePlan } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage } from '../hd-shared';

/**
 * Part D: care plans, metadata only — never the plan's title or content,
 * the doctor's reasons or the patient's answers. Read only.
 */
@Component({
  selector: 'app-hd-plans',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  template: `
    <div class="page-container">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>{{ 'hd.cp.title' | t }}</h2>
            <p class="sub">{{ 'hd.cp.subtitle' | t }}</p>
          </div>
          <div class="actions-area filters">
            <label class="field">
              <span>{{ 'common.status' | t }}</span>
              <select data-filter="status" (change)="setFilter('status', $any($event.target).value)">
                <option value="">{{ 'common.all' | t }}</option>
                @for (s of statuses; track s) { <option [value]="s" [selected]="status() === s">{{ 'hd.cp.st.' + s | t }}</option> }
              </select>
            </label>
            @if (specs().length) {
              <label class="field">
                <span>{{ 'hd.sp.specialty' | t }}</span>
                <select data-filter="specialty" (change)="setFilter('specialty', $any($event.target).value)">
                  <option value="">{{ 'common.all' | t }}</option>
                  @for (sp of specs(); track sp.id) { <option [value]="sp.id" [selected]="specialty() === '' + sp.id">{{ pick(sp) }}</option> }
                </select>
              </label>
            }
            <label class="field">
              <span>{{ 'hd.co.request' | t }}</span>
              <input type="number" min="1" dir="ltr" data-filter="request" [value]="request()" (change)="setFilter('request', $any($event.target).value)" />
            </label>
          </div>
        </div>
        <div class="metadata-note" style="margin:12px 20px 0">{{ 'hd.cp.metadata' | t }}</div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{{ 'hd.co.request' | t }}</th>
                <th>{{ 'hd.sp.specialty' | t }}</th>
                <th>{{ 'hd.cp.member' | t }}</th>
                <th>{{ 'common.status' | t }}</th>
                <th>{{ 'hd.cp.version' | t }}</th>
                <th>{{ 'hd.cp.started' | t }}</th>
                <th>{{ 'hd.cp.ended' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @if (loading()) {
                <tr><td colspan="8" class="table-hint">{{ 'common.loading' | t }}</td></tr>
              } @else if (failed()) {
                <tr><td colspan="8" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
              } @else {
                @for (p of items(); track p.id) {
                  <tr class="clickable" [attr.data-plan]="p.id" (click)="open(p)">
                    <td class="num">{{ p.id }}</td>
                    <td class="num">#{{ p.care_request_id }}<span class="sub">{{ 'hd.cp.patient_n' | t : { id: p.patient_id ?? '—' } }}</span></td>
                    <td>{{ p.care_specialty_id ? specName(p.care_specialty_id) : specNameByKey(p.specialty_key) }}</td>
                    <td class="num">{{ p.care_membership_id ? '#' + p.care_membership_id : '—' }}</td>
                    <td><span class="pill" [ngClass]="'pill-cp-' + p.status">{{ 'hd.cp.st.' + p.status | t }}</span>@if (p.end_reason) { <span class="sub">{{ 'hd.cp.er.' + p.end_reason | t }}</span> }</td>
                    <td class="num">{{ p.latest_version_no ?? '—' }}</td>
                    <td class="nowrap"><bdi dir="ltr">{{ when(p.started_at) }}</bdi></td>
                    <td class="nowrap"><bdi dir="ltr">{{ when(p.ended_at) }}</bdi></td>
                  </tr>
                } @empty { <tr><td colspan="8" class="table-hint">{{ 'hd.cp.empty' | t }}</td></tr> }
              }
            </tbody>
          </table>
        </div>
        <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="goToPage($event)" />
      </div>
    </div>

    @if (selected(); as p) {
      <div class="drawer-backdrop" (click)="selected.set(null)">
        <aside class="drawer" (click)="$event.stopPropagation()" data-drawer="plan">
          <div class="drawer-head">
            <h3>{{ 'hd.cp.plan_n' | t : { id: p.id } }}</h3>
            <button class="modal-close" (click)="selected.set(null)">×</button>
          </div>
          <div class="section">
            <dl class="kv">
              <dt>{{ 'common.status' | t }}</dt><dd><span class="pill" [ngClass]="'pill-cp-' + p.status">{{ 'hd.cp.st.' + p.status | t }}</span></dd>
              <dt>{{ 'hd.co.request' | t }}</dt><dd>#{{ p.care_request_id }}</dd>
              <dt>{{ 'hd.cp.member' | t }}</dt><dd>{{ p.care_membership_id ? '#' + p.care_membership_id : '—' }}</dd>
              <dt>{{ 'hd.cp.plan_type' | t }}</dt><dd>{{ p.plan_type }}</dd>
              <dt>{{ 'common.created_at' | t }}</dt><dd><bdi dir="ltr">{{ when(p.created_at) }}</bdi></dd>
              <dt>{{ 'hd.cp.published' | t }}</dt><dd><bdi dir="ltr">{{ when(p.published_at) }}</bdi></dd>
              <dt>{{ 'hd.cp.accepted' | t }}</dt><dd><bdi dir="ltr">{{ when(p.accepted_at) }}</bdi></dd>
              <dt>{{ 'hd.cp.started' | t }}</dt><dd><bdi dir="ltr">{{ when(p.started_at) }}</bdi></dd>
              <dt>{{ 'hd.cp.ended' | t }}</dt><dd><bdi dir="ltr">{{ when(p.ended_at) }}</bdi>@if (p.end_reason) { · {{ 'hd.cp.er.' + p.end_reason | t }} }</dd>
            </dl>
          </div>
          @if (detailLoading()) { <div class="section hint">{{ 'common.loading' | t }}</div> }
          @else {
            <div class="section">
              <h3>{{ 'hd.cp.versions' | t }}</h3>
              <div class="table-responsive">
                <table class="data-table" data-versions>
                  <thead><tr><th>{{ 'hd.cp.version' | t }}</th><th>{{ 'common.status' | t }}</th><th>{{ 'hd.cp.dates' | t }}</th><th>{{ 'hd.cp.opened' | t }}</th><th>{{ 'hd.cp.responded' | t }}</th></tr></thead>
                  <tbody>
                    @for (v of p.versions ?? []; track v.version_no) {
                      <tr>
                        <td class="num">v{{ v.version_no }}</td>
                        <td><span class="pill" [ngClass]="'pill-cp-' + v.status">{{ 'hd.cp.st.' + v.status | t }}</span></td>
                        <td class="nowrap"><bdi dir="ltr">{{ v.start_date || '—' }} → {{ v.end_date || '—' }}</bdi></td>
                        <td class="nowrap"><bdi dir="ltr">{{ when(v.opened_at) }}</bdi></td>
                        <td class="nowrap"><bdi dir="ltr">{{ when(v.responded_at) }}</bdi></td>
                      </tr>
                    } @empty { <tr><td colspan="5" class="table-hint">—</td></tr> }
                  </tbody>
                </table>
              </div>
            </div>
            <div class="section">
              <h3>{{ 'hd.cp.events' | t }}</h3>
              <ol class="timeline" data-events>
                @for (x of p.events ?? []; track x.id) {
                  <li>
                    <div class="tl-head"><strong [attr.data-action]="x.action">{{ evName(x.action, x.action_label) }}</strong> <bdi dir="ltr" class="hint">{{ when(x.at) }}</bdi></div>
                    <div class="hint">{{ x.actor_name || '—' }}@if (x.actor_role) { · {{ x.actor_role }} }</div>
                  </li>
                } @empty { <li class="hint">—</li> }
              </ol>
            </div>
          }
        </aside>
      </div>
    }
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdPlansPage extends HdPage {
  /** Our label for the actions we know (`hd.cp.ev.<action>`), the server's otherwise. */
  evName(action: string, apiLabel?: string | null): string {
    const k = 'hd.cp.ev.' + action;
    const t = this.i18n.translate(k);
    return t !== k ? t : (apiLabel || action);
  }
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly statuses = HD_PLAN_STATUSES;
  readonly perPage = 20;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdCarePlan[]>([]);
  total = signal(0);
  page = signal(1);
  status = signal('');
  specialty = signal('');
  request = signal('');
  selected = signal<HdCarePlan | null>(null);
  detailLoading = signal(false);

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    this.status.set(qp.get('status') || '');
    this.specialty.set(qp.get('care_specialty_id') || '');
    this.request.set(qp.get('care_request_id') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.loadSpecs();
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.plans({
      status: this.status() || null, care_specialty_id: this.specialty() || null, care_request_id: this.request() || null,
      page: this.page(), per_page: this.perPage
    }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  private sync(): void {
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { status: this.status() || null, care_specialty_id: this.specialty() || null, care_request_id: this.request() || null, page: this.page() > 1 ? this.page() : null }
    });
    this.load();
  }

  setFilter(k: 'status' | 'specialty' | 'request', v: string): void { this[k].set(v); this.page.set(1); this.sync(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); }

  open(p: HdCarePlan): void {
    this.selected.set(p);
    this.detailLoading.set(true);
    this.svc.plan(p.id).subscribe({
      next: full => { if (this.selected()?.id === p.id && full) this.selected.set(full); this.detailLoading.set(false); },
      error: () => this.detailLoading.set(false)
    });
  }
}
