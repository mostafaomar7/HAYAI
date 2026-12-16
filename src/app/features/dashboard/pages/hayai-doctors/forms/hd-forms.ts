import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { HD_FORM_PURPOSES, HdFormTemplate } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage } from '../hd-shared';

type Tab = 'draft' | 'approved' | 'archived' | 'all';

/**
 * Part E: the questionnaires doctors send to patients. Each row is one
 * version: a form can list as approved v1 and draft v2 at once. Doctors'
 * own forms never appear here.
 */
/** P2: seeded from the requirements; they do nothing until approved. */
const NUTRITION_FORMS = ['nutrition_assessment', 'sports_nutrition_assessment', 'nutrition_weekly_checkin'];

@Component({
  selector: 'app-hd-forms',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink, PaginationComponent],
  template: `
    <div class="page-container">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>{{ 'hd.fm.title' | t }}</h2>
            <p class="sub">{{ 'hd.fm.subtitle' | t }}</p>
          </div>
          <div class="actions-area filters">
            <label class="field">
              <span>{{ 'common.search' | t }}</span>
              <input type="search" data-filter="q" maxlength="100" [placeholder]="'hd.fm.search_ph' | t" [value]="q()" (change)="setFilter('q', $any($event.target).value)" />
            </label>
            <label class="field">
              <span>{{ 'hd.fm.scope' | t }}</span>
              <select data-filter="scope" (change)="setFilter('scope', $any($event.target).value)">
                <option value="">{{ 'common.all' | t }}</option>
                <option value="hayai" [selected]="scope() === 'hayai'">{{ 'hd.fm.sc.hayai' | t }}</option>
                <option value="specialty" [selected]="scope() === 'specialty'">{{ 'hd.fm.sc.specialty' | t }}</option>
              </select>
            </label>
            <label class="field">
              <span>{{ 'hd.fm.purpose' | t }}</span>
              <select data-filter="purpose" (change)="setFilter('purpose', $any($event.target).value)">
                <option value="">{{ 'common.all' | t }}</option>
                @for (p of purposes; track p) { <option [value]="p" [selected]="purpose() === p">{{ 'hd.fm.pu.' + p | t }}</option> }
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
            @if (canManage()) { <a class="btn-primary" data-act="new-form" routerLink="/dashboard/hayai-doctors/forms/new">{{ 'hd.fm.add' | t }}</a> }
          </div>
        </div>
        @if (waiting().length) {
          <div class="notice warn" data-note="nutrition-waiting" style="margin:12px 20px 0">
            <strong>{{ 'hd.fm.nutrition_waiting' | t }}</strong>
            <span class="block">{{ 'hd.fm.nutrition_waiting_hint' | t }}</span>
            <span class="chips" style="margin-top:6px">
              @for (w of waiting(); track w.id) {
                <a class="chip-btn" [attr.data-waiting-form]="w.key" [routerLink]="['/dashboard/hayai-doctors/forms', w.id]">{{ pick(w, 'title') || w.key }} · v{{ w.version }}</a>
              }
            </span>
          </div>
        }
        <div class="tabs">
          @for (t of tabs; track t) {
            <button type="button" class="tab" [attr.data-tab]="t" [class.active]="tab() === t" (click)="setTab(t)">{{ 'hd.pw.tab.' + t | t }}</button>
          }
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>{{ 'hd.fm.form' | t }}</th>
                <th>{{ 'hd.fm.version' | t }}</th>
                <th>{{ 'hd.fm.scope' | t }}</th>
                <th>{{ 'hd.fm.purpose' | t }}</th>
                <th>{{ 'hd.fm.questions' | t }}</th>
                <th>{{ 'common.status' | t }}</th>
                <th>{{ 'common.updated_at' | t }}</th>
                <th>{{ 'common.actions' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @if (loading()) {
                <tr><td colspan="8" class="table-hint">{{ 'common.loading' | t }}</td></tr>
              } @else if (failed()) {
                <tr><td colspan="8" class="table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></td></tr>
              } @else {
                @for (f of items(); track f.id) {
                  <tr [attr.data-form]="f.id">
                    <td class="name-cell"><a [routerLink]="['/dashboard/hayai-doctors/forms', f.id]">{{ pick(f, 'title') || f.key }}</a><span class="sub mono-key" dir="ltr">{{ f.key }}</span></td>
                    <td class="num">v{{ f.version }}</td>
                    <td>{{ f.scope === 'specialty' ? specName(f.care_specialty_id) : ('hd.fm.sc.hayai' | t) }}</td>
                    <td>{{ 'hd.fm.pu.' + f.purpose | t }}</td>
                    <td class="num">{{ num(f.questions_count) }}</td>
                    <td><span class="pill" [ngClass]="'pill-' + f.approval_status">{{ 'hd.pw.st.' + f.approval_status | t }}</span></td>
                    <td class="nowrap"><bdi dir="ltr">{{ when(f.updated_at) }}</bdi></td>
                    <td>
                      <div class="row-actions">
                        <a class="link-btn" data-act="edit" [routerLink]="['/dashboard/hayai-doctors/forms', f.id]">{{ (canManage() && f.approval_status !== 'archived' ? 'common.edit' : 'common.view') | t }}</a>
                        @if (canManage() && f.approval_status === 'draft') { <button class="link-btn" data-act="approve" (click)="approve(f)">{{ 'common.approve' | t }}</button> }
                        @if (canManage() && f.approval_status !== 'archived') { <button class="link-btn danger" data-act="archive" (click)="archive(f)">{{ 'hd.pw.archive' | t }}</button> }
                      </div>
                    </td>
                  </tr>
                } @empty { <tr><td colspan="8" class="table-hint">{{ 'hd.fm.empty' | t }}</td></tr> }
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
export class HdFormsPage extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_content';
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tabs: Tab[] = ['draft', 'approved', 'archived', 'all'];
  readonly purposes = HD_FORM_PURPOSES;
  readonly perPage = 20;

  tab = signal<Tab>('all');
  loading = signal(true);
  failed = signal(false);
  items = signal<HdFormTemplate[]>([]);
  total = signal(0);
  page = signal(1);
  q = signal('');
  scope = signal('');
  purpose = signal('');
  specialty = signal('');

  /** P2: the seeded nutrition forms still waiting for the medical team. */
  waiting = signal<HdFormTemplate[]>([]);

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    const t = qp.get('tab') as Tab;
    this.tab.set(this.tabs.includes(t) ? t : 'all');
    this.q.set(qp.get('q') || '');
    this.scope.set(qp.get('scope') || '');
    this.purpose.set(qp.get('purpose') || '');
    this.specialty.set(qp.get('care_specialty_id') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.loadSpecs();
    this.load();
    this.loadWaiting();
  }

  /** The list has no key filter: drafts, then the nutrition keys picked here. */
  loadWaiting(): void {
    this.svc.formTemplates({ status: 'draft', per_page: 50 }).subscribe({
      next: r => this.waiting.set(r.items.filter(f => NUTRITION_FORMS.includes(f.key))),
      error: () => this.waiting.set([])
    });
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.formTemplates({
      status: this.tab() === 'all' ? null : this.tab(), scope: this.scope() || null, purpose: this.purpose() || null,
      care_specialty_id: this.specialty() || null, q: this.q().trim() || null, page: this.page(), per_page: this.perPage
    }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  private sync(): void {
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: {
        tab: this.tab() === 'all' ? null : this.tab(), q: this.q().trim() || null, scope: this.scope() || null,
        purpose: this.purpose() || null, care_specialty_id: this.specialty() || null, page: this.page() > 1 ? this.page() : null
      }
    });
    this.load();
  }

  setTab(t: Tab): void { this.tab.set(t); this.page.set(1); this.sync(); }
  setFilter(k: 'q' | 'scope' | 'purpose' | 'specialty', v: string): void { this[k].set(v); this.page.set(1); this.sync(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); }

  async approve(f: HdFormTemplate): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.fm.approve_title', text: 'hd.fm.approve_text', confirmText: 'common.approve', params: { key: f.key, v: f.version } });
    if (!ok) return;
    this.svc.approveFormTemplate(f.id).subscribe({
      next: () => { this.dialog.toast('success', 'hd.fm.done.approved'); this.load(); this.loadWaiting(); },
      error: e => { this.fail(e); this.load(); }
    });
  }

  async archive(f: HdFormTemplate): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.fm.archive_title', text: 'hd.fm.archive_text', confirmText: 'hd.pw.archive', danger: true, params: { key: f.key, v: f.version } });
    if (!ok) return;
    this.svc.archiveFormTemplate(f.id).subscribe({
      next: () => { this.dialog.toast('success', 'hd.fm.done.archived'); this.load(); },
      error: e => { this.fail(e); this.load(); }
    });
  }
}
