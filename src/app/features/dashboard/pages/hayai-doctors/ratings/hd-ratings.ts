import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HD_RATING_KINDS, HD_RATING_OCCASIONS, HdRating, HdRatingSummary } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage } from '../hd-shared';

const FILTERS = ['care_specialty_id', 'care_membership_id', 'kind', 'occasion', 'stars', 'min_stars', 'max_stars', 'has_comment', 'from', 'to', 'q'] as const;
type Filter = typeof FILTERS[number];

/**
 * Part F: what patients said. The admin sees the patient's name; the doctor
 * sees it only when the patient chose to share it.
 */
@Component({
  selector: 'app-hd-ratings',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent],
  template: `
    <div class="page-container">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>{{ 'hd.rt.title' | t }}</h2>
            <p class="sub">{{ 'hd.rt.subtitle' | t }}</p>
          </div>
        </div>
        <div class="section filters" style="border-top:0">
          @if (specs().length) {
            <label class="field"><span>{{ 'hd.sp.specialty' | t }}</span>
              <select data-filter="specialty" (change)="setFilter('care_specialty_id', $any($event.target).value)">
                <option value="">{{ 'common.all' | t }}</option>
                @for (sp of specs(); track sp.id) { <option [value]="sp.id" [selected]="f().care_specialty_id === '' + sp.id">{{ pick(sp) }}</option> }
              </select>
            </label>
          }
          <label class="field"><span>{{ 'hd.rt.what' | t }}</span>
            <select data-filter="kind" (change)="setFilter('kind', $any($event.target).value)">
              <option value="">{{ 'common.all' | t }}</option>
              @for (k of kinds; track k) { <option [value]="k" [selected]="f().kind === k">{{ 'hd.rt.kind.' + k | t }}</option> }
            </select>
          </label>
          <label class="field"><span>{{ 'hd.rt.occasion' | t }}</span>
            <select data-filter="occasion" (change)="setFilter('occasion', $any($event.target).value)">
              <option value="">{{ 'common.all' | t }}</option>
              @for (o of occasions; track o) { <option [value]="o" [selected]="f().occasion === o">{{ 'hd.rt.oc.' + o | t }}</option> }
            </select>
          </label>
          <label class="field"><span>{{ 'hd.rt.stars' | t }}</span>
            <select data-filter="stars" (change)="setFilter('stars', $any($event.target).value)">
              <option value="">{{ 'common.all' | t }}</option>
              @for (n of [5, 4, 3, 2, 1]; track n) { <option [value]="n" [selected]="f().stars === '' + n">{{ '★'.repeat(n) }}</option> }
            </select>
          </label>
          <label class="field"><span>{{ 'hd.rt.comment' | t }}</span>
            <select data-filter="has_comment" (change)="setFilter('has_comment', $any($event.target).value)">
              <option value="">{{ 'common.all' | t }}</option>
              <option value="1" [selected]="f().has_comment === '1'">{{ 'hd.rt.with_comment' | t }}</option>
              <option value="0" [selected]="f().has_comment === '0'">{{ 'hd.rt.without_comment' | t }}</option>
            </select>
          </label>
          <label class="field"><span>{{ 'common.from' | t }}</span><input type="date" dir="ltr" data-filter="from" [value]="f().from" (change)="setFilter('from', $any($event.target).value)" /></label>
          <label class="field"><span>{{ 'common.to' | t }}</span><input type="date" dir="ltr" data-filter="to" [value]="f().to" (change)="setFilter('to', $any($event.target).value)" /></label>
          <label class="field"><span>{{ 'common.search' | t }}</span><input type="search" maxlength="100" data-filter="q" [placeholder]="'hd.rt.search_ph' | t" [value]="f().q" (change)="setFilter('q', $any($event.target).value)" /></label>
          @if (f().care_membership_id) { <span class="chip-x">{{ 'hd.co.member_filter' | t : { id: f().care_membership_id } }} <button type="button" (click)="setFilter('care_membership_id', '')">×</button></span> }
        </div>

        <!-- summary -->
        <div class="section" data-summary>
          @if (summary(); as s) {
            <div class="tiles">
              @for (k of ['overall', 'doctor', 'service', 'conversation']; track k) {
                <div class="tile" [attr.data-avg]="k">
                  <p class="tile-label">{{ (k === 'overall' ? 'hd.rt.overall' : 'hd.rt.kind.' + k) | t }}</p>
                  <p class="tile-value">{{ avg(s, k) }}</p>
                  <span class="hint">{{ 'hd.rt.n_ratings' | t : { n: s.averages[k]?.count ?? 0 } }}</span>
                </div>
              }
            </div>
            <div class="dist-grid">
              @for (k of kinds; track k) {
                <div class="dist" [attr.data-dist]="k">
                  <strong>{{ 'hd.rt.kind.' + k | t }}</strong>
                  @for (n of [5, 4, 3, 2, 1]; track n) {
                    <div class="dist-row">
                      <span class="dist-label">{{ n }}★</span>
                      <span class="dist-bar"><span [style.width.%]="share(s, k, n)"></span></span>
                      <span class="dist-n">{{ s.distribution[k]?.[n] ?? 0 }}</span>
                    </div>
                  }
                </div>
              }
            </div>
          } @else if (summaryFailed()) {
            <p class="hint">{{ 'hd.load_failed' | t }}</p>
          } @else { <p class="hint">{{ 'common.loading' | t }}</p> }
        </div>

        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>{{ 'hd.rt.stars' | t }}</th>
                <th>{{ 'hd.rt.what' | t }}</th>
                <th>{{ 'hd.rt.comment' | t }}</th>
                <th>{{ 'hd.ap.patient' | t }}</th>
                <th>{{ 'hd.ap.doctor' | t }}</th>
                <th>{{ 'hd.sp.specialty' | t }}</th>
                <th>{{ 'common.created_at' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @if (loading()) {
                <tr><td colspan="7" class="table-hint">{{ 'common.loading' | t }}</td></tr>
              } @else if (failed()) {
                <tr><td colspan="7" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
              } @else {
                @for (r of items(); track r.id) {
                  <tr [attr.data-rating]="r.id">
                    <td class="nowrap stars" [attr.aria-label]="r.stars + '/5'">{{ '★'.repeat(r.stars) }}<span class="off">{{ '★'.repeat(5 - r.stars) }}</span></td>
                    <td>{{ 'hd.rt.kind.' + r.kind | t }}<span class="sub">{{ 'hd.rt.oc.' + r.occasion | t }}</span></td>
                    <td class="text-cell">
                      @if (r.reasons.length) { <div class="chips" style="margin-bottom:4px">@for (c of r.reasons; track c.key) { <span class="chip-x">{{ c.label }}</span> }</div> }
                      {{ r.comment || '' }}
                    </td>
                    <td>{{ r.patient?.name || '—' }}@if (r.share_with_doctor) { <span class="pill pill-on" data-shared>{{ 'hd.rt.shared' | t }}</span> }</td>
                    <td>{{ r.doctor?.name || '—' }}</td>
                    <td>{{ r.specialty ? pick(r.specialty) : '—' }}</td>
                    <td class="nowrap"><bdi dir="ltr">{{ when(r.created_at) }}</bdi></td>
                  </tr>
                } @empty { <tr><td colspan="7" class="table-hint">{{ 'hd.rt.empty' | t }}</td></tr> }
              }
            </tbody>
          </table>
        </div>
        <app-pagination [page]="page()" [perPage]="perPage" [total]="total()" (pageChange)="goToPage($event)" />
      </div>
    </div>
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdRatingsPage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly kinds = HD_RATING_KINDS;
  readonly occasions = HD_RATING_OCCASIONS;
  readonly perPage = 20;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdRating[]>([]);
  total = signal(0);
  page = signal(1);
  f = signal<Record<Filter, string>>(Object.fromEntries(FILTERS.map(k => [k, ''])) as Record<Filter, string>);
  summary = signal<HdRatingSummary | null>(null);
  summaryFailed = signal(false);

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    this.f.set(Object.fromEntries(FILTERS.map(k => [k, qp.get(k) || ''])) as Record<Filter, string>);
    this.page.set(Number(qp.get('page')) || 1);
    this.loadSpecs();
    this.load();
  }

  private query(): Record<string, string | null> {
    const out: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(this.f())) out[k] = v || null;
    return out;
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.ratings({ ...this.query(), page: this.page(), per_page: this.perPage }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
    this.summaryFailed.set(false);
    this.svc.ratingSummary(this.query()).subscribe({
      next: s => this.summary.set(s),
      error: () => { this.summary.set(null); this.summaryFailed.set(true); }
    });
  }

  setFilter(k: Filter, v: string): void {
    this.f.update(f => ({ ...f, [k]: v }));
    this.page.set(1);
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { ...this.query(), page: null } });
    this.load();
  }

  goToPage(p: number): void {
    this.page.set(p);
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { ...this.query(), page: p > 1 ? p : null } });
    this.load();
  }

  avg(s: HdRatingSummary, k: string): string {
    const a = s.averages[k]?.average;
    return typeof a === 'number' ? a.toFixed(2) : '–';
  }

  share(s: HdRatingSummary, k: string, n: number): number {
    const d = s.distribution[k] ?? {};
    const total = Object.values(d).reduce((a, b) => a + (Number(b) || 0), 0);
    return total ? Math.round((Number(d[n]) || 0) / total * 100) : 0;
  }
}
